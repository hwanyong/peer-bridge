import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ensureHomeDir, getConfig } from '../config.mjs';
import { PROTOCOL_VERSION, RpcError, createLineSplitter, encodeFrame } from '../protocol.mjs';
import { terminateDaemonProcess } from '../runtime/daemon-process.mjs'
import { sessionFromEnv } from '../session/caller.mjs'
import { isAtLeast } from '../version.mjs'
import { startOutsideSession } from './ssh-session.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DAEMON_BIN = path.resolve(__dirname, '../../bin/pbridged.mjs');
// setTimeout 이 받는 최대값
const MAX_TIMER_MS = 2_147_483_647
const RESTART_HINT = 'Restart it (this ends the headless AI workers it runs): pbridge daemon stop && pbridge daemon start'
// allow · ask 를 읽는 pbridged 의 첫 판
const LIMITS_SINCE = '0.12.0'

// 요청 하나. session 은 이 프로세스를 실행한 세션의 id 이고, pbridged 가 그 세션이 할 수 있는 일을 확인하는 데 쓴다(session/caller.mjs).
// 사용자의 터미널처럼 세션이 없으면 넣지 않는다
const encodeRequest = (id, method, params) => {
  const session = sessionFromEnv()
  return encodeFrame({ jsonrpc: '2.0', id, method, params, ...(session ? { session } : {}) })
}

// pbridged 가 이 요청의 승인을 기다리기 시작했다(daemon/approvals.mjs). computer 는 기다리는 컴퓨터이고 null 이면 이 컴퓨터다.
// 다른 컴퓨터와 다시 연결되면 같은 승인 요청을 한 번 더 알려 오므로 한 번만 적는다
const reportedIds = new Set()
export const reportWaiting = ({ id, computer, remaining_ms: remainingMs }) => {
  if (reportedIds.has(id)) return
  reportedIds.add(id)
  const until = new Date(Date.now() + remainingMs).toLocaleTimeString([], { hour12: false })
  process.stderr.write(`Waiting for approval${computer ? ` on ${computer}` : ''} until ${until} (${id}). Stopping this command withdraws the request.\n`)
}

// pbridge 를 올린 뒤에도 옛 pbridged 가 계속 실행 중이면, 새로 생긴 메서드를 모른다고 답한다
const errorOf = ({ code, message, data }, method) => {
  const isUnknownHere = code == 'METHOD_NOT_FOUND' && message.includes(`"${method}"`)
  return new RpcError(code || 'RPC_ERROR', isUnknownHere ? `The running pbridged does not know "${method}", so it is older than this pbridge. ${RESTART_HINT}` : message, data)
}

// workflow.run 은 띄울 세션의 값을 author.spawn · tasks[].spawn 처럼 안쪽 객체로 받는다
const hasLimits = (value) => value != null && typeof value == 'object' && (value.allow != undefined || value.ask?.length > 0 || Object.values(value).some(hasLimits))

// 0.12.0 보다 낮은 pbridged 는 allow · ask 를 오류 없이 무시해 제한 없는 세션을 띄운다. 그런 pbridged 이면 요청을 보내지 않는다
export const assertLimitsSupported = async (params, config) => {
  if (!hasLimits(params)) return
  const { version, pid } = await sendRequest('daemon.status', {}, { config, timeoutMs: 3000 })
  if (version && isAtLeast(version, LIMITS_SINCE)) return
  throw new RpcError('DAEMON_OUTDATED', `The running pbridged (pid ${pid}) is older than this pbridge and would ignore "allow" and "ask". Nothing ran. ${RESTART_HINT}`)
}

// pbridged 가 실행 중이 아니어서 난 오류인지. 실행 중인데 답하지 않는 것(RPC_TIMEOUT)은 아니다
export const isDaemonAbsent = ({ code, data }) => code == 'DAEMON_UNREACHABLE' && ['ENOENT', 'ECONNREFUSED'].includes(data?.errno)

export const callRpc = async (method, params = {}, options = {}) => {
  await assertLimitsSupported(params, options.config)
  return sendRequest(method, params, options)
}

// 승인을 기다리면 options.timeoutMs 를 그 시간만큼 늘리고 options.onWaiting(기본값 reportWaiting)을 부른다.
// onWaiting 의 두 번째 인자는 연결을 닫아 요청을 거두는 함수다.
// options.canWait 가 거짓이면 기다리지 않고 SESSION_APPROVAL_NEEDED 로 실패하고, 연결을 닫아 요청을 거둔다
function sendRequest(method, params, options) {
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

    const startTimer = (extraMs) =>
      timeoutMs > 0
        ? setTimeout(() => {
            finish(new RpcError('RPC_TIMEOUT', `RPC "${method}" timed out after ${timeoutMs}ms`));
          }, Math.min(timeoutMs + extraMs, MAX_TIMER_MS))
        : null;
    let timer = startTimer(0);

    const onWaiting = (approval) => {
      if (options.canWait == false) return finish(new RpcError('SESSION_APPROVAL_NEEDED', `"${method}" needs approval, and this command cannot wait for it. Nothing ran.`))
      clearTimeout(timer);
      timer = startTimer(approval.remaining_ms);
      (options.onWaiting ?? reportWaiting)(approval, () => finish(new RpcError('ABORTED', `"${method}" was withdrawn while it waited for approval. Nothing ran.`)));
    };

    socket.on('error', (err) => {
      finish(
        new RpcError(
          'DAEMON_UNREACHABLE',
          `Cannot connect to pbridged at ${config.sockPath}: ${err.message}`,
          { errno: err.code },
        ),
      );
    });

    // 응답 전에 연결이 닫히면(pbridged 가 멈췄거나 죽었다) 응답은 오지 않는다. timeoutMs 까지 기다리지 않고 실패한다.
    // 응답을 받은 뒤의 close 는 finish 가 이미 끝냈으므로 아무 일도 하지 않는다
    socket.on('close', () => {
      finish(new RpcError('DAEMON_UNREACHABLE', `pbridged closed the connection before answering "${method}"`))
    })

    socket.on('connect', () => {
      socket.write(encodeRequest(id, method, params));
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
        if (msg.method == 'request.waiting' && msg.params.id == id) return onWaiting(msg.params.approval);
        if (msg.id !== id) return;
        if (msg.error) {
          finish(errorOf(msg.error, method));
        } else {
          finish(null, msg.result);
        }
      }),
    );
  });
}

// 연결 하나로 요청을 여러 번 보낸다. pbridged 는 이 연결이 닫히면 부른 프로세스가 끝난 것으로 본다(ctx.signal).
// 시간 제한은 없다. 연결이 닫히면 답을 받지 못한 요청이 DAEMON_UNREACHABLE 로 실패한다
export const openRpcSession = (config) => {
  const socket = net.createConnection(config.sockPath)
  const pending = new Map()
  const failAll = (reason) => {
    for (const { reject } of pending.values()) reject(new RpcError('DAEMON_UNREACHABLE', reason))
    pending.clear()
  }
  socket.on('error', (err) => failAll(`Cannot use pbridged at ${config.sockPath}: ${err.message}`))
  socket.on('close', () => failAll('pbridged closed the connection.'))
  socket.on(
    'data',
    createLineSplitter((line) => {
      const { id, result, error, method, params } = JSON.parse(line)
      if (method == 'request.waiting') return reportWaiting(params.approval)
      const request = pending.get(id)
      if (!request) return
      pending.delete(id)
      if (error) request.reject(errorOf(error, request.method))
      else request.resolve(result)
    }),
  )
  const ids = { next: 1 }
  return {
    request: (method, params) =>
      new Promise((resolve, reject) => {
        if (socket.destroyed) return reject(new RpcError('DAEMON_UNREACHABLE', 'pbridged closed the connection.'))
        const id = ids.next++
        pending.set(id, { method, resolve, reject })
        socket.write(encodeRequest(id, method, params))
      }),
    close: () => socket.destroy(),
  }
}

// channel.subscribe · monitor.subscribe 의 연결 하나. 구독 응답을 받으면 ready 가 풀리고, 그 뒤의 channel.push 는 onPush 로 넘긴다.
// 구독 응답 전에 연결이 닫히면 ready 가 DAEMON_UNREACHABLE 로 실패한다. 응답 뒤에 닫히면(pbridged 가 멈췄거나 다시 시작했다)
// options.onDisconnect 를 한 번 부른다. close() 로 닫은 연결에서는 부르지 않는다
const subscribeStream = (method, params, onPush, options) => {
  const config = getConfig(options.config || {})
  const onDisconnect = typeof options.onDisconnect == 'function' ? options.onDisconnect : null
  const id = Math.floor(Math.random() * 1e9)
  const socket = net.createConnection(config.sockPath)

  let settled = false
  let closed = false

  const ready = new Promise((resolve, reject) => {
    // net.Socket 은 error 뒤에 close 를 낸다. 구독이 선 뒤의 끊김은 close 처리에서 한 번만 알린다
    socket.on('error', (err) => {
      if (settled) return
      settled = true
      reject(new RpcError('DAEMON_UNREACHABLE', err.message))
    })
    socket.on('close', () => {
      if (!settled) {
        settled = true
        reject(new RpcError('DAEMON_UNREACHABLE', `pbridged closed the connection before answering "${method}"`))
        return
      }
      if (closed) return
      closed = true
      onDisconnect?.()
    })
    socket.on('connect', () => {
      socket.write(encodeRequest(id, method, params))
    })
    socket.on(
      'data',
      createLineSplitter((line) => {
        let msg
        try {
          msg = JSON.parse(line)
        } catch {
          return
        }
        if (!settled && msg.id == id) {
          settled = true
          if (msg.error) reject(new RpcError(msg.error.code, msg.error.message, msg.error.data))
          else resolve(msg.result)
          return
        }
        if (msg.method == 'channel.push' && typeof onPush == 'function') onPush(msg.params)
      }),
    )
  })

  return {
    ready,
    close: () => {
      closed = true
      socket.destroy()
    },
  }
}

export const subscribeChannel = (params = {}, onPush, options = {}) =>
  subscribeStream('channel.subscribe', params, onPush, options)

export const subscribeMonitor = (params = {}, onPush, options = {}) =>
  subscribeStream('monitor.subscribe', params, onPush, options)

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

const START_WAIT_MS = 5000
// SSH 세션 밖에 띄울 때는 「pbridge daemon start」 가 먼저 떠야 pbridged 가 뜬다
const OUTSIDE_WAIT_MS = 10_000

const waitUntilRunning = async (config, waitMs = START_WAIT_MS) => {
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    if (await isDaemonRunning({ config })) return true
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return false
}

const spawnDaemon = (config, env) => {
  const logFd = fs.openSync(config.logPath, 'a')
  const child = spawn(config.nodeBin, [DAEMON_BIN], { detached: true, windowsHide: true, stdio: ['ignore', logFd, logFd], env })
  child.unref()
  fs.closeSync(logFd)
}

export async function startDaemonDetached(options = {}) {
  const config = getConfig(options.config || {});
  if (await isDaemonRunning({ config })) {
    await assertDaemonProtocol(config);
    return callRpc('daemon.status', {}, { config, timeoutMs: 3000 });
  }

  ensureHomeDir(config.homeDir);
  // pbridged 는 자기를 시작한 세션이 아니다. 이 값을 남기면 pbridged 가 띄운 프로세스의 요청이 그 세션의 요청이 된다
  const { PBRIDGE_SESSION: _startedBy, ...inherited } = process.env
  const env = { ...inherited, PBRIDGE_HOME: config.homeDir, PBRIDGE_CLAUDE_DIR: config.claudeDir, PBRIDGE_CODEX_DIR: config.codexDir }
  const isStarted = await startOutsideSession({ config, env, waitUntilRunning: () => waitUntilRunning(config, OUTSIDE_WAIT_MS) })
  if (!isStarted) spawnDaemon(config, env)
  if (isStarted || (await waitUntilRunning(config))) return callRpc('daemon.status', {}, { config, timeoutMs: 3000 })

  throw new Error(`Timed out waiting for pbridged to start. Check logs at ${config.logPath}`);
}

export async function stopDaemon(options = {}) {
  const config = getConfig(options.config || {});
  if (await isDaemonRunning({ config })) {
    await callRpc('daemon.shutdown', {}, { config, timeoutMs: 3000 }).catch((err) => {
      // 이 세션은 pbridged 를 멈출 수 없다. 아래의 종료 요청으로 이어지면 거절해도 멈춘다
      if (['SESSION_NOT_ALLOWED', 'SESSION_RECORD_UNREADABLE', 'INVALID_PARAMS'].includes(err.code)) throw err
    });
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (!(await isDaemonRunning({ config }))) return { stopped: true };
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  await terminateDaemonProcess(config)
  fs.rmSync(config.pidPath, { force: true });
  if (fs.existsSync(config.sockPath)) {
    fs.rmSync(config.sockPath, { force: true });
  }
  return { stopped: true };
}
