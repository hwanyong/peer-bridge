import fs from 'node:fs';
import net from 'node:net';
import { setImmediate as nextTurn } from 'node:timers/promises'
import { ensureHomeDir, getConfig, isNamedPipePath } from '../config.mjs';
import { PROTOCOL_VERSION, RpcError, createLineSplitter, encodeFrame, toRpcErrorFields } from '../protocol.mjs';
import { findDaemonProcess, unknownDaemonMessage } from '../runtime/daemon-process.mjs'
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
    this.remoteLoading = null
  }

  // src/remote/ 는 등록한 컴퓨터가 있거나 remote.* 요청이 왔을 때만 읽어 들인다. 그 전에는 broker.remote 가 null 이다
  _loadRemote() {
    this.remoteLoading ??= this._createRemote()
    return this.remoteLoading
  }

  async _createRemote() {
    const { RemoteHub } = await import('../remote/hub.mjs')
    const hub = new RemoteHub({
      broker: this.broker,
      config: this.config,
      dispatch: (method, params, ctx) => this._dispatch(method, params, ctx),
    })
    this.broker.remote = hub
    hub.start()
    return hub
  }

  // 등록 파일을 읽지 못해도 이 컴퓨터 안의 기능은 그대로 쓴다. 이유는 로그에 남고, pbridge remote 명령도 같은 오류를 낸다
  async _loadRegisteredRemotes() {
    if (!fs.existsSync(this.config.remotesPath)) return
    try {
      const { readRemoteCount } = await import('../remote/registry.mjs')
      if (readRemoteCount(this.config) > 0) await this._loadRemote()
    } catch (err) {
      this.remoteLoading = null
      process.stderr.write(`Cannot load ${this.config.remotesPath}: ${err.message}\n`)
    }
  }

  async start() {
    ensureHomeDir(this.config.homeDir);

    // Check for existing live daemon
    const existing = await findDaemonProcess(this.config)
    if (existing.state == 'running') throw new Error(`pbridged is already running (pid=${existing.pid})`)
    if (existing.state == 'unknown') throw new Error(unknownDaemonMessage(this.config, existing.pid))
    fs.rmSync(this.config.pidPath, { force: true });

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
    await this._loadRegisteredRemotes()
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

      // session 은 요청한 세션의 id 다(client/rpc.mjs). 다른 컴퓨터만 적는 caller 는 로컬 소켓에서 읽지 않는다
      const { id, method, params = {}, session } = req;
      if (method == 'remote.accept') return acceptRemote(id)
      try {
        const caller = this.broker.readCaller(session)
        const named = this.broker.withLimitedSender(caller, method, params)
        // 승인을 기다리는 동안 클라이언트가 제한 시간을 늘리고 기다리는 중임을 알릴 수 있게 한다(client/rpc.mjs)
        const waiting = { signal: ac.signal, onWaiting: (approval) => writeSafe({ jsonrpc: '2.0', method: 'request.waiting', params: { id, approval } }) }
        const approval = this.broker.authorize(caller, method, named, waiting)
        if (approval) await approval
        const result = await this._dispatch(method, named, {
          caller,
          ...waiting,
          push: (ev) => writeSafe({ jsonrpc: '2.0', method: 'channel.push', params: ev }),
          onUnsubscribe: (fn) => unsubscribes.push(fn),
        });
        if (id !== undefined) {
          writeSafe({ jsonrpc: '2.0', id, result });
        }
      } catch (err) {
        if (id !== undefined) writeSafe({ jsonrpc: '2.0', id, error: toRpcErrorFields(err) })
      }
    };

    const splitLines = createLineSplitter(onLine)
    socket.on('data', splitLines)

    // pbridge remote serve 의 연결. 이 줄 뒤로는 로컬 RPC 가 아니라 다른 컴퓨터와의 연결(src/remote/link.mjs)이다.
    // 닫는 것도 그 모듈이 맡으므로 stop() 이 바로 끊는 sockets 에서 뺀다
    const acceptRemote = async (id) => {
      socket.off('data', splitLines)
      socket.pause()
      try {
        const hub = await this._loadRemote()
        this.sockets.delete(socket)
        await hub.accept(socket)
      } catch (err) {
        this.remoteLoading = this.broker.remote ? this.remoteLoading : null
        writeSafe({ jsonrpc: '2.0', id, error: toRpcErrorFields(err) })
        socket.end()
      }
    }
  }

  // ctx.caller 는 요청한 세션이다. 할 수 있는 일은 부르는 쪽(소켓 요청 처리, remote/hub.mjs)이 이미 확인했다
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
        setImmediate(() => this.stop({ announce: true }));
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
        return this.broker.spawnPeer(params, { caller: ctx.caller, signal: ctx.signal, onWaiting: ctx.onWaiting });
      case 'peer.close':
        return this.broker.closePeer(params);
      case 'message.send':
        return this.broker.sendMessage(params, { signal: ctx.signal, onWaiting: ctx.onWaiting, inbound: ctx.inbound, caller: ctx.caller });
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
        return this.broker.runWorkflow(params, { caller: ctx.caller });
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
      case 'approval.list':
        return { approvals: this.broker.approvals.list() }
      case 'approval.answer':
        return this.broker.approvals.answer(params, ctx)
      case 'card.approval':
        return this.broker.waitForCardApproval(params, ctx)
      case 'card.stop':
        return this.broker.stopCard(params)
      case 'card.log':
        return this.broker.readCardLog(params)
      default:
        if (String(method).startsWith('remote.')) return (await this._loadRemote()).handle(method, params, ctx)
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`);
    }
  }

  // announce: 사용자가 멈춘 것(daemon.shutdown)이면 등록한 컴퓨터에 알려, 상대가 자동으로 다시 연결해 이 데몬을 되살리지 않게 한다
  async stop({ announce = false } = {}) {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.endedPeerTimer);
    // 승인을 기다리던 쪽이 연결이 끊기기 전에 취소됐다는 답을 받게 한다
    this.broker.approvals.stop()
    await nextTurn()
    this.broker.remote?.stop({ announce })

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
