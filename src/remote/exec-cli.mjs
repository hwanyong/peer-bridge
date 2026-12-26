import { randomUUID } from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { secondsFlag, textFlag } from '../card/cli.mjs'
import { usage } from '../card/service.mjs'
import { CARD_EXECUTOR, cardsDir, findCard } from '../card/store.mjs'
import { callRpc, openRpcSession, startDaemonDetached } from '../client/rpc.mjs'
import { getConfig } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { startCommand } from '../runtime/command-run.mjs'
import { assertFolder } from './origin.mjs'
import { pickCardEnv } from './execs.mjs'

// pbridge remote exec (<name> | --home) [--cwd <dir>] [--timeout <s>] -- <command> [args...]
// 명령의 stdout · stderr · 종료 코드를 그대로 낸다. 신호로 끝난 명령은 128 + 신호 번호다. pbridge 가 정한 종료 코드는 아래와 같고,
// 그때는 stderr 에 「pbridge remote exec: [코드] 이유」 한 줄이 있다
const EXIT_UNKNOWN = 123
const EXIT_TIMEOUT = 124
const EXIT_NOT_STARTED = 125
const EXIT_NOT_EXECUTABLE = 126
const EXIT_NOT_FOUND = 127
const START_ERROR_EXITS = { COMMAND_NOT_FOUND: EXIT_NOT_FOUND, COMMAND_NOT_EXECUTABLE: EXIT_NOT_EXECUTABLE, REMOTE_RESULT_UNKNOWN: EXIT_UNKNOWN, DAEMON_UNREACHABLE: EXIT_UNKNOWN }

const FLAGS = ['home', 'cwd', 'timeout']
const USAGE = 'pbridge remote exec (<name> | --home) [--cwd <dir>] [--timeout <s>] -- <command> [args...]'
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP']
// Ctrl-C 뒤에 명령이 멈춘 것을 확인하느라 기다리는 최대 시간. 지나면 연결을 닫고, 멈추는 일은 두 pbridged 가 이어 한다
const STOP_WAIT_MS = 8000

const signalExit = (signal) => 128 + (os.constants.signals[signal] ?? 0)

const report = (code, message) => process.stderr.write(`pbridge remote exec: [${code}] ${message}\n`)

const readRequest = ({ positionals, flags, argv }) => {
  const names = positionals.slice(2, positionals.length - (argv?.length ?? 0))
  const unknown = Object.keys(flags).filter((key) => !FLAGS.includes(key))
  if (unknown.length > 0) throw usage(`Unknown option: ${unknown.map((key) => `--${key}`).join(', ')}. Options of the command itself go after "--". Usage: ${USAGE}`)
  const isHome = flags.home == true
  if (!argv?.length || names.length != (isHome ? 0 : 1) || (flags.home != undefined && !isHome)) throw usage(`Usage: ${USAGE}`)
  return { remote: names[0] ?? null, argv, cwd: textFlag(flags, 'cwd'), timeoutSec: secondsFlag(flags, 'timeout', null) }
}

// --home 을 부른 카드 세션의 기록. 이 컴퓨터에서 도는 세션이므로 이 컴퓨터의 cards/ 에 있다
const readOwnCard = (config) => {
  const { UK_SESSION_ID: sessionId, UK_EXECUTOR: executor } = process.env
  if (!sessionId || executor != CARD_EXECUTOR) throw usage('--home works only inside a session started with "pbridge card launch". Elsewhere, give the computer name.')
  return findCard(cardsDir(config), sessionId)
}

// 이 컴퓨터에서 실행한다. pbridged 를 쓰지 않으므로 Codex 의 sandbox 안에서도 된다. 명령은 이 프로세스의 그룹에 남아, 부른 쪽이 그 그룹을
// 끝내면 함께 끝난다
const openLocal = async ({ argv, cwd, timeoutSec }, card) => {
  const folder = assertFolder(path.resolve(card.cwd, cwd ?? ''), 'this computer')
  const run = await startCommand({ argv, cwd: folder, env: process.env, timeoutSec, isDetached: false })
  return { read: (seq) => run.read(seq), write: (part) => run.write(part), stop: () => run.stop() }
}

const assertSocketAllowed = async (config) => {
  try {
    await callRpc('daemon.ping', {}, { config, timeoutMs: 5000 })
  } catch (err) {
    if (!['EPERM', 'EACCES'].includes(err.data?.errno)) return
    throw new RpcError('SOCKET_BLOCKED', `${err.message}. A sandbox around this process blocks the connection (Codex blocks local sockets by default), so the command did not run.`)
  }
}

const openRemote = async (request, config) => {
  await assertSocketAllowed(config)
  await startDaemonDetached({ config })
  const session = openRpcSession(config)
  const execId = randomUUID()
  await session.request('remote.exec_start', { execId, ...request, env: pickCardEnv(process.env) })
  return {
    read: async (seq) => {
      const { chunks, exit } = await session.request('remote.exec_read', { execId, seq })
      return { chunks: chunks.map(({ stream, data }) => ({ stream, data: Buffer.from(data, 'base64') })), exit }
    },
    write: ({ data, ...part }) => session.request('remote.exec_write', { execId, ...part, data: data.toString('base64') }),
    stop: () => session.request('remote.exec_stop', { execId }),
  }
}

const open = (request, config) => {
  if (request.remote) return openRemote({ ...request, cwd: path.win32.isAbsolute(request.cwd ?? '') ? request.cwd : path.resolve(request.cwd ?? '') }, config)
  const card = readOwnCard(config)
  return card.launchedBy ? openRemote({ ...request, cardSessionId: card.sessionId }, config) : openLocal(request, card)
}

// 명령이 읽는 만큼만 이 프로세스의 stdin 을 읽어 보낸다. 명령이 끝나면 이 함수를 기다리지 않는다
const sendStdin = async (channel) => {
  const sent = { offset: 0 }
  // 명령이 앞의 것을 읽을 때까지 기다린다. 명령이 stdin 을 닫았으면 거짓이다
  const send = async (data, isEnd = false) => {
    const offset = sent.offset
    sent.offset += data.length
    const { isDrained, isClosed } = await channel.write({ offset, data, isEnd })
    if (isClosed) return false
    return isDrained || send(Buffer.alloc(0))
  }
  try {
    for await (const data of process.stdin) if (!(await send(data))) return
    await send(Buffer.alloc(0), true)
  } catch {
    // stdin 을 읽을 수 없거나 연결을 잃었다. 연결을 잃은 것은 출력을 받는 쪽이 알린다
  }
}

const writeOut = (stream, data) => new Promise((resolve) => stream.write(data, resolve))

const receiveOutput = async (channel) => {
  for (let seq = 1; ; seq++) {
    const { chunks, exit } = await channel.read(seq)
    for (const { stream, data } of chunks) await writeOut(process[stream], data)
    if (exit) return exit
  }
}

// 신호를 받았거나 이쪽의 출력을 받던 프로세스가 끝나면 명령을 멈춘다. onStop 은 이 프로세스의 종료 코드로 풀릴 Promise 를 받는다
const watchStop = (channel, onStop) => {
  const stop = async (signal) => {
    const timeout = new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS))
    await Promise.race([Promise.allSettled([channel.stop()]), timeout])
    return signalExit(signal)
  }
  for (const signal of STOP_SIGNALS) {
    process.once(signal, () => {
      // 두 번째 신호는 기다리지 않고 끝낸다
      process.once(signal, () => process.exit(signalExit(signal)))
      onStop(stop(signal))
    })
  }
  // 받은 묶음의 나머지를 쓰다가 오류가 또 올 수 있다. onStop 은 처음 것만 쓴다
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => onStop(stop('SIGPIPE')))
}

const exitCodeOf = ({ code, signal, isTimedOut }, { timeoutSec }) => {
  if (isTimedOut) report('TIMEOUT', `The command did not finish in ${timeoutSec}s and was stopped.`)
  if (isTimedOut) return EXIT_TIMEOUT
  return signal ? signalExit(signal) : code
}

// 멈추는 동안 명령이 끝나거나 답을 받지 못해도, 이 프로세스의 종료 코드는 멈춘 이유의 것이다
const follow = async (channel, request) => {
  const control = { stopped: null }
  watchStop(channel, (stopped) => {
    control.stopped ??= stopped
  })
  sendStdin(channel)
  try {
    const exit = await receiveOutput(channel)
    return control.stopped ?? exitCodeOf(exit, request)
  } catch (err) {
    if (control.stopped) return control.stopped
    report('REMOTE_RESULT_UNKNOWN', `${err.message} The command started, but its result is unknown.`)
    return EXIT_UNKNOWN
  }
}

export const runExecCommand = async (given) => {
  const config = getConfig()
  try {
    const request = readRequest(given)
    return await follow(await open(request, config), request)
  } catch (err) {
    report(err.code ?? 'NOT_STARTED', err.message)
    return START_ERROR_EXITS[err.code] ?? EXIT_NOT_STARTED
  }
}
