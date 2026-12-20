import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureHomeDir } from '../config.mjs'
import { CODEX_PROVIDER_ID, EFFORT_VALUE, codexProfileProblem } from '../protocol.mjs'
import {
  CARD_EXECUTOR,
  CARD_SCHEMA_VERSION,
  CARD_SERVICES,
  SERVICE_BIN_KEYS,
  cardsDir,
  ensureCardsDir,
  findCard,
  hostId,
  isRunningState,
  isSupervisorAlive,
  isThisHost,
  listCards,
  logPathOf,
  newSessionId,
  observedState,
  openCardFile,
  readState,
  setCardsArchived,
  shortIdOf,
  statePathOf,
  transcriptPathOf,
  writeState,
} from './store.mjs'
import { readOtherReaders } from '../runtime/file-access.mjs'
import { requestTermination, signalProcessGroup } from '../runtime/processes.mjs'
import { runCardSupervisor } from './supervisor.mjs'

// pbridge card launch · stop · tail · archive · unarchive · supervise 와 pbridge cards. 인자와 종료 코드의 원본은 이 파일이다(실행기 계약 2).
// 종료 코드: 0 성공 · 2 인자 오류(서비스 실행 파일 없음 포함) · 1 그 밖. pbridged 데몬 없이 돈다.

class CardUsageError extends Error {}

const CLI_ENTRY = fileURLToPath(new URL('../../bin/pbridge.mjs', import.meta.url))
// 계약 6절의 기본값(초)과 상한. 2147483 초는 2^31-1 ms 이고 Node setTimeout 이 받는 최대값이다.
const IDLE_POLL_DEFAULT_SEC = 15
const IDLE_TIMEOUT_DEFAULT_SEC = 1800
const BETWEEN_TURNS_TIMEOUT_DEFAULT_SEC = 120
const MAX_SECONDS = 2147483
const LAUNCH_WAIT_MS = 10_000
// 감독 프로세스가 between-turns 명령(5초)과 서비스 프로세스(최대 3.5초)를 멈추고 끝나기까지 기다리는 시간
const STOP_WAIT_MS = 15_000
const TAIL_POLL_MS = 500
const POLL_MS = 100
const RESUME_DEFAULT_PROMPT = 'Continue the task from where it stopped.'

const LAUNCH_FLAGS = [
  'service', 'name', 'cwd', 'prompt-file', 'model', 'effort', 'provider', 'profile', 'resume', 'env-json',
  'between-turns', 'idle-poll', 'idle-timeout', 'between-turns-timeout', 'json',
]
const FLAGS_OF = { launch: LAUNCH_FLAGS, stop: ['json'], tail: ['follow'], archive: ['json'], unarchive: ['json'], list: ['json', 'all'] }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const usage = (message) => new CardUsageError(message)

const rejectUnknownFlags = (sub, flags) => {
  const unknown = Object.keys(flags).filter((key) => !FLAGS_OF[sub].includes(key))
  if (unknown.length > 0) throw usage(`Unknown option for "${sub}": ${unknown.map((key) => `--${key}`).join(', ')}`)
}

// 값을 받는 플래그. 값 없이 주면(true) 인자 오류다.
const textFlag = (flags, key) => {
  const value = flags[key]
  if (value == undefined) return null
  if (typeof value != 'string' || value == '') throw usage(`--${key} needs a value`)
  return value
}

const secondsFlag = (flags, key, fallback) => {
  const value = textFlag(flags, key)
  if (value == null) return fallback
  const seconds = /^\d+$/.test(value) ? Number(value) : NaN
  if (!(seconds >= 1 && seconds <= MAX_SECONDS)) throw usage(`--${key} must be an integer from 1 to ${MAX_SECONDS} seconds, got "${value}"`)
  return seconds
}

const readBetweenTurns = (flags) => {
  const value = textFlag(flags, 'between-turns')
  if (value == null) return null
  const argv = (() => {
    try {
      return JSON.parse(value)
    } catch {
      return null
    }
  })()
  const valid = Array.isArray(argv) && argv.length > 0 && argv.every((arg) => typeof arg == 'string') && argv[0] != ''
  if (!valid) throw usage('--between-turns must be a JSON array of strings (argv), with the command first')
  return argv
}

// 계약 7절: JSON 객체 하나, 값은 문자열 또는 null. 다른 사용자가 읽을 수 있으면 거절한다(readOtherReaders).
// 오류 메시지에는 경로와 오류 코드만 넣는다. 파일 내용(비밀 값)을 내지 않는다.
const readEnvJson = (file) => {
  if (file == null) return {}
  const stat = (() => {
    try {
      return fs.statSync(file)
    } catch (err) {
      throw usage(`Cannot read --env-json ${file}: ${err.code || 'read error'}`)
    }
  })()
  const readers = readOtherReaders(file)
  if (readers.length > 0 && process.platform == 'win32') {
    throw usage(`--env-json ${file} can be read by ${readers.join(', ')}; only you may read it (icacls "${file}" /inheritance:r /grant:r "${os.userInfo().username}:F")`)
  }
  if (readers.length > 0) {
    throw usage(`--env-json ${file} has mode ${(stat.mode & 0o777).toString(8)}; group and other permission bits must be off (chmod 600)`)
  }
  const values = (() => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      throw usage(`--env-json ${file} is not valid JSON`)
    }
  })()
  if (values == null || typeof values != 'object' || Array.isArray(values)) throw usage(`--env-json ${file} must hold one JSON object`)
  const bad = Object.entries(values).filter(([key, value]) => key == '' || key.includes('=') || (value != null && typeof value != 'string'))
  if (bad.length > 0) throw usage(`--env-json ${file}: values must be strings or null, keys non-empty without "=" (${bad.map(([key]) => JSON.stringify(key)).join(', ')})`)
  return values
}

const readPrompt = (file, resuming) => {
  if (file == null) {
    if (resuming) return RESUME_DEFAULT_PROMPT
    throw usage('--prompt-file is required')
  }
  const text = (() => {
    try {
      return fs.readFileSync(file, 'utf8')
    } catch (err) {
      throw usage(`Cannot read --prompt-file ${file}: ${err.code || 'read error'}`)
    }
  })()
  if (!text.trim()) throw usage(`--prompt-file ${file} is empty`)
  return text
}

// --resume 의 이전 세션: 이 기계의 것이고, 끝났고, 이어 갈 서비스 세션 id 가 있어야 한다
const readPrevious = (dir, id, service) => {
  const previous = (() => {
    try {
      return findCard(dir, id)
    } catch (err) {
      throw usage(`--resume: ${err.message}`)
    }
  })()
  if (!isThisHost(previous.host)) throw usage(`--resume: card session ${previous.shortId} ran on another host (${previous.host})`)
  const observed = observedState(dir, previous)
  if (isRunningState(observed.state)) throw usage(`--resume: card session ${previous.shortId} is still ${observed.state}; stop it first`)
  if (service && service != previous.service) throw usage(`--resume: card session ${previous.shortId} ran service "${previous.service}", not "${service}"`)
  if (!previous.serviceSessionId) throw usage(`--resume: card session ${previous.shortId} has no ${previous.service} session id to continue`)
  return previous
}

// 계약 7절의 공통 인자에 pbridge 만 --service 와 --provider · --profile(codex)을 더 받는다
const launchOptions = (flags, config) => {
  const resume = textFlag(flags, 'resume')
  const dir = cardsDir(config)
  const previous = resume ? readPrevious(dir, resume, textFlag(flags, 'service')) : null
  const service = previous?.service ?? textFlag(flags, 'service')
  if (!service) throw usage('--service is required')
  if (!CARD_SERVICES.includes(service)) throw usage(`--service must be one of ${CARD_SERVICES.join(', ')}, got "${service}"`)
  const name = textFlag(flags, 'name')
  if (!name) throw usage('--name is required')
  const cwd = path.resolve(textFlag(flags, 'cwd') ?? process.cwd())
  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw usage(`--cwd ${cwd} is not a directory`)

  const effort = textFlag(flags, 'effort') ?? previous?.effort ?? null
  if (effort && !EFFORT_VALUE.test(effort)) throw usage(`--effort must be letters, digits, "_" or "-", got "${effort}"`)

  // provider 는 codex 대화에 묶인 값이다. --resume 은 이전 세션의 값을 다시 쓰고, 새로 받지 않는다.
  const providerFlag = textFlag(flags, 'provider')
  if (providerFlag && service != 'codex') throw usage(`--provider is only for service "codex", got "${service}"`)
  if (providerFlag && !CODEX_PROVIDER_ID.test(providerFlag)) throw usage(`--provider must be a codex model provider id (letters, digits, "_" or "-"), got "${providerFlag}"`)
  if (providerFlag && previous) throw usage('--provider cannot be given with --resume; the session keeps the provider it started with')

  // profile 도 provider 와 같이 그 세션에 묶이고, 감독 프로세스가 받을 env(--env-json)의 CODEX_HOME 에서 파일을 찾는다
  const profileFlag = textFlag(flags, 'profile')
  const env = readEnvJson(textFlag(flags, 'env-json'))
  if (profileFlag && service != 'codex') throw usage(`--profile is only for service "codex", got "${service}"`)
  if (profileFlag && previous) throw usage('--profile cannot be given with --resume; the session keeps the profile it started with')
  const profileProblem = profileFlag ? codexProfileProblem(profileFlag, { ...process.env, ...(env || {}) }) : null
  if (profileProblem) throw usage(`--profile: ${profileProblem}`)

  const bin = config[SERVICE_BIN_KEYS[service]]
  if (!path.isAbsolute(bin) || !fs.existsSync(bin)) throw usage(`${service} executable "${bin}" was not found on PATH`)

  return {
    dir,
    previous,
    service,
    name,
    cwd,
    bin,
    effort,
    model: textFlag(flags, 'model') ?? previous?.model ?? null,
    provider: previous?.provider ?? providerFlag,
    profile: previous ? previous.profile ?? null : profileFlag,
    prompt: readPrompt(textFlag(flags, 'prompt-file'), Boolean(previous)),
    env,
    betweenTurns: readBetweenTurns(flags),
    idlePollSec: secondsFlag(flags, 'idle-poll', IDLE_POLL_DEFAULT_SEC),
    idleTimeoutSec: secondsFlag(flags, 'idle-timeout', IDLE_TIMEOUT_DEFAULT_SEC),
    betweenTurnsTimeoutSec: secondsFlag(flags, 'between-turns-timeout', BETWEEN_TURNS_TIMEOUT_DEFAULT_SEC),
  }
}

const logTail = (dir, sessionId) => {
  try {
    return fs.readFileSync(logPathOf(dir, sessionId), 'utf8').trim().split('\n').slice(-20).join('\n')
  } catch {
    return ''
  }
}

// 감독 프로세스를 detached 로 띄우고, 그 프로세스가 상태 파일에 pid 를 적거나 끝 상태를 적으면 반환한다
const launch = async (flags, config) => {
  const opts = launchOptions(flags, config)
  ensureHomeDir(config.homeDir)
  ensureCardsDir(opts.dir)
  const sessionId = newSessionId(opts.dir)
  const state = {
    schemaVersion: CARD_SCHEMA_VERSION,
    executor: CARD_EXECUTOR,
    service: opts.service,
    host: hostId(),
    sessionId,
    shortId: shortIdOf(sessionId),
    name: opts.name,
    cwd: opts.cwd,
    pid: null,
    state: 'working',
    status: 'busy',
    startedAt: Date.now(),
    endedAt: null,
    exitReason: null,
    detail: null,
    model: opts.model,
    effort: opts.effort,
    transcriptPath: transcriptPathOf(opts.dir, sessionId),
    resumedFrom: opts.previous?.sessionId ?? null,
    serviceSessionId: opts.previous?.serviceSessionId ?? null,
    costUsd: null,
    bin: opts.bin,
    provider: opts.provider,
    profile: opts.profile,
    betweenTurns: opts.betweenTurns,
    idlePollSec: opts.idlePollSec,
    idleTimeoutSec: opts.idleTimeoutSec,
    betweenTurnsTimeoutSec: opts.betweenTurnsTimeoutSec,
  }
  writeState(opts.dir, state)
  const logFd = openCardFile(logPathOf(opts.dir, sessionId), 'a')
  const child = spawn(process.execPath, [CLI_ENTRY, 'card', 'supervise', sessionId], {
    cwd: opts.cwd,
    detached: true,
    stdio: ['pipe', logFd, logFd],
    env: { ...process.env, PBRIDGE_HOME: config.homeDir },
    windowsHide: true,
  })
  fs.closeSync(logFd)
  const exited = { value: null }
  child.on('exit', (code, signal) => {
    exited.value = { code, signal }
  })
  await new Promise((resolve, reject) => {
    child.stdin.on('error', reject)
    child.stdin.end(JSON.stringify({ prompt: opts.prompt, env: opts.env }), resolve)
  })
  const deadline = Date.now() + LAUNCH_WAIT_MS
  const started = async () => {
    const current = readState(opts.dir, sessionId)
    if (current.pid == child.pid || !isRunningState(current.state)) return
    if (exited.value || Date.now() > deadline) {
      const why = exited.value ? `exited (code ${exited.value.code}, signal ${exited.value.signal})` : 'did not start'
      throw new Error(`Card supervisor ${why}. Log ${logPathOf(opts.dir, sessionId)}:\n${logTail(opts.dir, sessionId)}`)
    }
    await sleep(POLL_MS)
    return started()
  }
  await started()
  child.unref()
  const launched = { sessionId, shortId: state.shortId, statePath: statePathOf(opts.dir, sessionId), transcriptPath: state.transcriptPath }
  process.stdout.write(flags.json ? `${JSON.stringify(launched)}\n` : `${sessionId} ${state.shortId}\n`)
  return 0
}

// 감독 프로세스에 멈춤을 요청한다(requestTermination). macOS · Linux 는 SIGTERM 이라 감독 프로세스가 between-turns 명령과
// 서비스 프로세스를 멈추고 state stopped 를 적는다. Windows 는 감독 프로세스와 그 자손을 taskkill /T /F 로 끝낸다.
// STOP_WAIT_MS 안에 끝나지 않거나 감독 프로세스가 state 를 적지 못했으면(Windows) 여기서 stopped 를 적는다.
// 끝나지 않으면 그 프로세스 그룹(감독 프로세스와 서비스 프로세스)에 SIGKILL 을 보낸다.
const stop = async (positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage('pbridge card stop <sessionId|shortId>')
  const dir = cardsDir(config)
  const card = findCard(dir, id)
  if (!isThisHost(card.host) && isRunningState(card.state)) throw new Error(`Card session ${card.shortId} runs on host ${card.host}; stop it there`)
  const print = (entry) => {
    process.stdout.write(flags.json ? `${JSON.stringify(entry, null, 2)}\n` : `${entry.shortId} ${entry.state} ${entry.exitReason ?? '-'}\n`)
    return 0
  }
  if (!isSupervisorAlive(card.pid, card.sessionId)) return print(observedState(dir, card))
  requestTermination(card.pid)
  const deadline = Date.now() + STOP_WAIT_MS
  while (isSupervisorAlive(card.pid, card.sessionId) && Date.now() < deadline) await sleep(POLL_MS)
  if (isSupervisorAlive(card.pid, card.sessionId)) {
    try {
      signalProcessGroup(card.pid, 'SIGKILL')
    } catch {
      process.kill(card.pid, 'SIGKILL')
    }
  }
  const current = readState(dir, card.sessionId)
  if (current.state != 'stopped') {
    Object.assign(current, { state: 'stopped', exitReason: 'stopped', pid: null, status: null, endedAt: Date.now() })
    writeState(dir, current)
  }
  return print(current)
}

// 감독 프로세스의 로그(서비스의 진행 줄). --follow 면 세션이 끝날 때까지 이어서 낸다.
const tail = async (positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage('pbridge card tail <sessionId|shortId> [--follow]')
  const dir = cardsDir(config)
  const card = findCard(dir, id)
  const file = logPathOf(dir, card.sessionId)
  const readFrom = (offset) => {
    const size = fs.existsSync(file) ? fs.statSync(file).size : 0
    if (size <= offset) return offset
    const fd = fs.openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(size - offset)
      fs.readSync(fd, buffer, 0, buffer.length, offset)
      process.stdout.write(buffer)
    } finally {
      fs.closeSync(fd)
    }
    return size
  }
  const running = () => isRunningState(observedState(dir, readState(dir, card.sessionId)).state)
  let offset = readFrom(0)
  if (!flags.follow) return 0
  while (running()) {
    await sleep(TAIL_POLL_MS)
    offset = readFrom(offset)
  }
  readFrom(offset)
  return 0
}

// pbridge tui 에서 같은 서비스 세션을 쓰는 카드를 숨기거나(archive) 다시 보이게 한다(unarchive). TUI 의 [x] 와 같은 일이다.
// 상태 파일의 archivedAt 만 바꾸고 파일은 지우지 않으며, cards --json 의 출력은 바뀌지 않는다
const archive = (sub, positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage(`pbridge card ${sub} <sessionId|shortId>`)
  const archived = sub == 'archive'
  const shortIds = setCardsArchived(cardsDir(config), id, archived)
  process.stdout.write(flags.json ? `${JSON.stringify({ archived, shortIds })}\n` : `${shortIds.join(' ')} ${archived ? 'archived' : 'unarchived'}\n`)
  return 0
}

const list = (flags, config) => {
  const entries = listCards(cardsDir(config), { all: Boolean(flags.all) })
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(entries, null, 2)}\n`)
    return 0
  }
  for (const e of entries) {
    const started = new Date(e.startedAt).toISOString().replace('T', ' ').slice(0, 19)
    const reason = e.exitReason ? ` ${e.exitReason}` : ''
    process.stdout.write(`${e.shortId}  ${e.service.padEnd(7)}${(e.state + reason).padEnd(22)}${e.name.padEnd(12)}${(e.model ?? '-').padEnd(24)}${(e.effort ?? '-').padEnd(8)}${started}\n`)
  }
  return 0
}

// cmd 는 'card' 또는 'cards'. 반환값은 종료 코드다.
export const runCardCommand = async ({ cmd, positionals, flags, config }) => {
  const sub = cmd == 'cards' ? 'list' : positionals[1]
  if (sub == 'supervise') return runCardSupervisor({ config, sessionId: positionals[2] })
  try {
    if (!FLAGS_OF[sub] || sub == 'list' && cmd != 'cards') throw usage(`pbridge card <launch|stop|tail|archive|unarchive> …, or pbridge cards; got "${sub ?? ''}"`)
    rejectUnknownFlags(sub, flags)
    if (sub == 'launch') return await launch(flags, config)
    if (sub == 'stop') return await stop(positionals, flags, config)
    if (sub == 'tail') return await tail(positionals, flags, config)
    if (sub == 'archive' || sub == 'unarchive') return archive(sub, positionals, flags, config)
    return list(flags, config)
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`)
    return err instanceof CardUsageError ? 2 : 1
  }
}
