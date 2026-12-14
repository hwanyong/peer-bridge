import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureHomeDir, getConfig, isProcessAlive } from '../config.mjs';
import { PROTOCOL_VERSION, RpcError, createLineSplitter, encodeFrame } from '../protocol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAEMON_BIN = path.resolve(__dirname, '../../bin/pbridged.mjs');

export function callRpc(method, params = {}, options = {}) {
  const config = getConfig(options.config || {});
  const timeoutMs = Number(options.timeoutMs ?? 60_000);
  const id = Math.floor(Math.random() * 1e9);

  return new Promise((resolve, reject) => {
    const socket = net.createConnection(config.sockPath);
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(val);
    };

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            finish(new RpcError('RPC_TIMEOUT', `RPC "${method}" timed out after ${timeoutMs}ms`));
          }, timeoutMs)
        : null;

    socket.on('error', (err) => {
      finish(
        new RpcError(
          'DAEMON_UNREACHABLE',
          `Cannot connect to pbridged at ${config.sockPath}: ${err.message}`,
        ),
      );
    });

    // 응답 전에 연결이 닫히면(pbridged 가 멈췄거나 죽었다) 응답은 오지 않는다. timeoutMs 까지 기다리지 않고 실패한다.
    // 응답을 받은 뒤의 close 는 finish 가 이미 끝냈으므로 아무 일도 하지 않는다
    socket.on('close', () => {
      finish(new RpcError('DAEMON_UNREACHABLE', `pbridged closed the connection before answering "${method}"`))
    })

    socket.on('connect', () => {
      socket.write(encodeFrame({ jsonrpc: '2.0', id, method, params }));
    });

    socket.on(
      'data',
      createLineSplitter((line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (msg.id !== id) return;
        if (msg.error) {
          finish(new RpcError(msg.error.code || 'RPC_ERROR', msg.error.message, msg.error.data));
        } else {
          finish(null, msg.result);
        }
      }),
    );
  });
}

export function subscribeChannel(params = {}, onPush, options = {}) {
  const config = getConfig(options.config || {});
  const id = Math.floor(Math.random() * 1e9);
  const socket = net.createConnection(config.sockPath);

  const ready = new Promise((resolve, reject) => {
    let settled = false;
    socket.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(new RpcError('DAEMON_UNREACHABLE', err.message));
      }
    });
    socket.on('connect', () => {
      socket.write(encodeFrame({ jsonrpc: '2.0', id, method: 'channel.subscribe', params }));
    });
    socket.on(
      'data',
      createLineSplitter((line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (!settled && msg.id === id) {
          settled = true;
          if (msg.error) reject(new RpcError(msg.error.code, msg.error.message, msg.error.data));
          else resolve(msg.result);
          return;
        }
        if (msg.method === 'channel.push' && typeof onPush === 'function') {
          onPush(msg.params);
        }
      }),
    );
  });

  return {
    ready,
    close: () => socket.destroy(),
  };
}

export function subscribeMonitor(params = {}, onPush, options = {}) {
  const config = getConfig(options.config || {});
  const onDisconnect = typeof options.onDisconnect === 'function' ? options.onDisconnect : null;
  const id = Math.floor(Math.random() * 1e9);
  const socket = net.createConnection(config.sockPath);

  let settled = false;
  let closed = false;
  const notifyDisconnect = () => {
    if (!settled || closed) return;
    closed = true;
    if (onDisconnect) onDisconnect();
  };

  const ready = new Promise((resolve, reject) => {
    socket.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(new RpcError('DAEMON_UNREACHABLE', err.message));
      } else {
        notifyDisconnect();
      }
    });
    socket.on('close', () => {
      notifyDisconnect();
    });
    socket.on('connect', () => {
      socket.write(encodeFrame({ jsonrpc: '2.0', id, method: 'monitor.subscribe', params }));
    });
    socket.on(
      'data',
      createLineSplitter((line) => {
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          return;
        }
        if (!settled && msg.id === id) {
          settled = true;
          if (msg.error) reject(new RpcError(msg.error.code, msg.error.message, msg.error.data));
          else resolve(msg.result);
          return;
        }
        if (msg.method === 'channel.push' && typeof onPush === 'function') {
          onPush(msg.params);
        }
      }),
    );
  });

  return {
    ready,
    close: () => {
      closed = true;
      socket.destroy();
    },
  };
}

export async function isDaemonRunning(options = {}) {
  try {
    const res = await callRpc('daemon.ping', {}, { ...options, timeoutMs: 1500 });
    return Boolean(res?.pong);
  } catch {
    return false;
  }
}

// A daemon left running across an upgrade speaks an older protocol; using it would fail later in less
// obvious ways, so stop here with the fix.
async function assertDaemonProtocol(config) {
  const ping = await callRpc('daemon.ping', {}, { config, timeoutMs: 1500 });
  const version = Number(ping?.protocol_version ?? 0);
  if (version === PROTOCOL_VERSION) return;
  throw new Error(
    `pbridged (pid ${ping?.pid}) speaks protocol ${version}, this client speaks ${PROTOCOL_VERSION}. ` +
      'Restart it: pbridge daemon stop && pbridge daemon start',
  );
}

export async function startDaemonDetached(options = {}) {
  const config = getConfig(options.config || {});
  if (await isDaemonRunning({ config })) {
    await assertDaemonProtocol(config);
    return callRpc('daemon.status', {}, { config, timeoutMs: 3000 });
  }

  ensureHomeDir(config.homeDir);
  const logFd = fs.openSync(config.logPath, 'a');
  const child = spawn(config.nodeBin, [DAEMON_BIN], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', logFd, logFd],
    env: {
      ...process.env,
      PBRIDGE_HOME: config.homeDir,
      PBRIDGE_CLAUDE_DIR: config.claudeDir,
      PBRIDGE_CODEX_DIR: config.codexDir,
    },
  });
  child.unref();
  fs.closeSync(logFd);

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (await isDaemonRunning({ config })) {
      return callRpc('daemon.status', {}, { config, timeoutMs: 3000 });
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  throw new Error(`Timed out waiting for pbridged to start. Check logs at ${config.logPath}`);
}

export async function stopDaemon(options = {}) {
  const config = getConfig(options.config || {});
  if (await isDaemonRunning({ config })) {
    await callRpc('daemon.shutdown', {}, { config, timeoutMs: 3000 }).catch(() => {});
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (!(await isDaemonRunning({ config }))) return { stopped: true };
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  if (fs.existsSync(config.pidPath)) {
    const pid = Number(fs.readFileSync(config.pidPath, 'utf8').trim());
    if (pid && isProcessAlive(pid)) {
      try {
        if (process.platform === 'win32') process.kill(pid);
        else process.kill(pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    fs.rmSync(config.pidPath, { force: true });
  }
  if (fs.existsSync(config.sockPath)) {
    fs.rmSync(config.sockPath, { force: true });
  }
  return { stopped: true };
}
