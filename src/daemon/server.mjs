import fs from 'node:fs';
import net from 'node:net';
import { ensureHomeDir, getConfig, isNamedPipePath, isProcessAlive } from '../config.mjs';
import { PROTOCOL_VERSION, RpcError, createLineSplitter, encodeFrame } from '../protocol.mjs';
import { PeerBroker } from './broker.mjs';

// How often PeerBroker.closeEndedPeers() runs while no request comes, so monitor subscribers see
// peer.closed for a peer whose process ended.
const ENDED_PEER_CHECK_MS = 5_000;

export class BrokerServer {
  constructor(options = {}) {
    this.config = getConfig(options.config || {});
    this.broker = options.broker || new PeerBroker({ config: this.config, ...options });
    this.server = null;
    this.sockets = new Set();
    this.closing = false;
    this.endedPeerTimer = null;
  }

  async start() {
    ensureHomeDir(this.config.homeDir);

    // Check for existing live daemon
    if (fs.existsSync(this.config.pidPath)) {
      const existingPid = Number(fs.readFileSync(this.config.pidPath, 'utf8').trim());
      if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
        throw new Error(`pbridged is already running (pid=${existingPid})`);
      }
      fs.rmSync(this.config.pidPath, { force: true });
    }

    const namedPipe = isNamedPipePath(this.config.sockPath);
    if (!namedPipe && fs.existsSync(this.config.sockPath)) {
      fs.rmSync(this.config.sockPath, { force: true });
    }

    this.server = net.createServer((socket) => this._handleConnection(socket));
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.config.sockPath, () => {
        this.server.removeListener('error', reject);
        resolve();
      });
    });

    if (!namedPipe) {
      try {
        fs.chmodSync(this.config.sockPath, 0o600);
      } catch {
        // ignore chmod failures on exotic filesystems
      }
    }

    fs.writeFileSync(this.config.pidPath, `${process.pid}\n`, { mode: 0o600 });
    this.broker.closeEndedPeers();
    this.endedPeerTimer = setInterval(() => this.broker.closeEndedPeers(), ENDED_PEER_CHECK_MS);
    this.endedPeerTimer.unref();
    return this.broker.getStatus();
  }

  _handleConnection(socket) {
    this.sockets.add(socket);
    const ac = new AbortController();
    const unsubscribes = [];

    const cleanup = () => {
      this.sockets.delete(socket);
      ac.abort();
      for (const unsub of unsubscribes) {
        try {
          unsub();
        } catch {
          // ignore
        }
      }
      unsubscribes.length = 0;
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);

    const writeSafe = (obj) => {
      if (!socket.destroyed && socket.writable) {
        socket.write(encodeFrame(obj));
      }
    };

    const onLine = async (line) => {
      let req;
      try {
        req = JSON.parse(line);
      } catch {
        writeSafe({
          jsonrpc: '2.0',
          id: null,
          error: { code: 'PARSE_ERROR', message: 'Invalid JSON frame' },
        });
        return;
      }

      const { id, method, params = {} } = req;
      try {
        const result = await this._dispatch(method, params, {
          signal: ac.signal,
          push: (ev) => writeSafe({ jsonrpc: '2.0', method: 'channel.push', params: ev }),
          onUnsubscribe: (fn) => unsubscribes.push(fn),
        });
        if (id !== undefined) {
          writeSafe({ jsonrpc: '2.0', id, result });
        }
      } catch (err) {
        const code = err instanceof RpcError ? err.code : 'INTERNAL_ERROR';
        const data = err instanceof RpcError ? err.data : undefined;
        if (id !== undefined) {
          writeSafe({
            jsonrpc: '2.0',
            id,
            error: { code, message: err.message, ...(data !== undefined ? { data } : {}) },
          });
        }
      }
    };

    socket.on('data', createLineSplitter(onLine));
  }

  async _dispatch(method, params, ctx) {
    // A peer started again under the name of one whose process just ended sends at once; closing the
    // ended row first keeps that send from failing with AMBIGUOUS_TARGET before the timer runs.
    this.broker.closeEndedPeers();
    switch (method) {
      case 'daemon.ping':
        return { pong: true, pid: process.pid, protocol_version: PROTOCOL_VERSION };
      case 'daemon.status':
        return this.broker.getStatus();
      case 'daemon.shutdown':
        setImmediate(() => this.stop());
        return { shutting_down: true };
      case 'peer.register':
        return this.broker.registerPeer(params);
      case 'peer.heartbeat':
        return this.broker.heartbeatPeer(params);
      case 'peer.list':
        return this.broker.listPeers(params);
      case 'peer.resolve':
        return this.broker.resolvePeer(params);
      case 'peer.spawn':
        return this.broker.spawnPeer(params);
      case 'peer.close':
        return this.broker.closePeer(params);
      case 'message.send':
        return this.broker.sendMessage(params, { signal: ctx.signal });
      case 'message.poll':
        return this.broker.pollMessages(params);
      case 'message.wait':
        return this.broker.waitForMessages(params, ctx.signal);
      case 'channel.subscribe': {
        const sub = this.broker.subscribeChannel(params, ctx.push);
        ctx.onUnsubscribe(sub.unsubscribe);
        return { subscribed: true, peer_id: sub.peer_id, handle: sub.handle };
      }
      case 'monitor.snapshot':
        return this.broker.getMonitorSnapshot(params);
      case 'monitor.subscribe': {
        const sub = await this.broker.subscribeMonitor(params, ctx.push);
        ctx.onUnsubscribe(sub.unsubscribe);
        return { subscribed: true, snapshot: sub.snapshot };
      }
      case 'task.create':
        return this.broker.delegateTask(params);
      case 'task.complete':
        return this.broker.completeTask(params);
      case 'task.get':
        return this.broker.getTask(params);
      case 'task.list':
        return this.broker.listTasks(params);
      case 'task.wait':
        return this.broker.waitForTask(params, ctx.signal);
      case 'workflow.run':
        return this.broker.runWorkflow(params);
      case 'workflow.get':
        return this.broker.getWorkflow(params);
      case 'workflow.list':
        return this.broker.listWorkflows(params);
      case 'workflow.wait':
        return this.broker.waitForWorkflow(params, ctx.signal);
      case 'workflow.cancel':
        return this.broker.cancelWorkflow(params);
      case 'logs.tail':
        return this.broker.tailLogs(params);
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`);
    }
  }

  async stop() {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.endedPeerTimer);

    for (const sock of this.sockets) {
      try {
        sock.destroy();
      } catch {
        // ignore
      }
    }
    this.sockets.clear();

    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
    }

    await this.broker.shutdown();

    try {
      if (!isNamedPipePath(this.config.sockPath) && fs.existsSync(this.config.sockPath)) {
        fs.rmSync(this.config.sockPath, { force: true });
      }
    } catch {
      // ignore
    }
    try {
      if (fs.existsSync(this.config.pidPath)) fs.rmSync(this.config.pidPath, { force: true });
    } catch {
      // ignore
    }
  }
}
