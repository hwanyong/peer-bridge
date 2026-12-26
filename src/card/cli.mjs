import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveFolder } from '../project.mjs'
import { readOtherReaders } from '../runtime/file-access.mjs'
import { readCaller, readPreviousSession, readTarget, sessionFromEnv } from '../session/caller.mjs'
import { assertSessionAllowed, parseAllowFlag, parseAskFlag } from '../session/permission.mjs'
import { readSessionHandle } from '../storage/db.mjs'
import { CardUsageError, launchCard, readPrevious, startSupervisorFromFile, stopCard, usage } from './service.mjs'
import {
  cardsDir,
  contractEntry,
  findCard,
  isRunningState,
  isThisHost,
  isWaitingForApproval,
  listCards,
  observedState,
  readLog,
  readState,
  setCardsArchived,
  statePathOf,
} from './store.mjs'
import { runCardSupervisor } from './supervisor.mjs'

// pbridge card launch · stop · tail · wait · archive · unarchive · supervise 와 pbridge cards. 인자와 종료 코드의 원본은 이 파일이다(실행기 계약 2).
// 종료 코드: 0 성공 · 2 인자 오류(서비스 실행 파일 없음 포함) · 1 그 밖. wait 만 3 · 4 를 더 쓴다. 이 컴퓨터의 세션은 pbridged 데몬 없이 돈다.
// 등록한 컴퓨터에 띄우거나(--on) 띄운 세션이면 remote/card-cli.mjs 가 이 컴퓨터의 pbridged 를 거쳐 처리한다. 그때만 읽어 들인다

// 계약 6절의 기본값(초)과 상한. 2147483 초는 2^31-1 ms 이고 Node setTimeout 이 받는 최대값이다.
const IDLE_POLL_DEFAULT_SEC = 15
const IDLE_TIMEOUT_DEFAULT_SEC = 1800
const BETWEEN_TURNS_TIMEOUT_DEFAULT_SEC = 120
const MAX_SECONDS = 2147483
const POLL_MS = 500
// card wait: 상태를 확인할 수 없는 시간이 이만큼 이어지면 종료 코드 3 으로 끝낸다
const WAIT_UNKNOWN_MS = 60_000
const WAIT_UNKNOWN_CODE = 3
const WAIT_TIMEOUT_CODE = 4
const RESUME_DEFAULT_PROMPT = 'Continue the task from where it stopped.'

const LAUNCH_FLAGS = [
  'service', 'name', 'cwd', 'prompt-file', 'model', 'effort', 'provider', 'profile', 'resume', 'env-json', 'pass-env',
  'between-turns', 'idle-poll', 'idle-timeout', 'between-turns-timeout', 'on', 'allow', 'ask', 'json',
]
const FLAGS_OF = {
  launch: LAUNCH_FLAGS,
  stop: ['json'],
  tail: ['follow'],
  wait: ['timeout', 'json'],
  archive: ['json'],
  unarchive: ['json'],
  list: ['json', 'all'],
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const rejectUnknownFlags = (sub, flags) => {
  const unknown = Object.keys(flags).filter((key) => !FLAGS_OF[sub].includes(key))
  if (unknown.length > 0) throw usage(`Unknown option for "${sub}": ${unknown.map((key) => `--${key}`).join(', ')}`)
}

// 값을 받는 플래그. 값 없이 주면(true) 인자 오류다. 아래 secondsFlag 와 함께 remote/exec-cli.mjs 도 쓴다
export const textFlag = (flags, key) => {
  const value = flags[key]
  if (value == undefined) return null
  if (typeof value != 'string' || value == '') throw usage(`--${key} needs a value`)
  return value
}

export const secondsFlag = (flags, key, fallback) => {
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

// --pass-env NAME[,NAME] 의 이름과 이 프로세스의 값. 여러 번 줄 수 있다
const readPassEnv = (values = []) => {
  if (values.some((value) => typeof value != 'string')) throw usage('--pass-env needs a variable name')
  const names = values.flatMap((value) => value.split(',')).map((name) => name.trim()).filter(Boolean)
  const unset = names.filter((name) => process.env[name] == undefined)
  if (unset.length > 0) throw usage(`--pass-env: not set in this environment: ${unset.join(', ')}`)
  return Object.fromEntries(names.map((name) => [name, process.env[name]]))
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

const readLimitFlags = (flags) => {
  try {
    return { allow: parseAllowFlag(flags.allow), ask: parseAskFlag(flags.ask) }
  } catch (err) {
    throw usage(err.message)
  }
}

// 계약 7절의 공통 인자에 pbridge 만 --service 와 --provider · --profile(codex) · --on · --pass-env · --allow · --ask 를 더 받는다.
// --env-json 과 --pass-env 에 같은 이름이 있으면 --env-json 의 값이다
const readRequest = (flags, flagValues) => {
  const resume = textFlag(flags, 'resume')
  return {
    service: textFlag(flags, 'service'),
    name: textFlag(flags, 'name'),
    cwd: resolveFolder(textFlag(flags, 'cwd') ?? ''),
    model: textFlag(flags, 'model'),
    effort: textFlag(flags, 'effort'),
    provider: textFlag(flags, 'provider'),
    profile: textFlag(flags, 'profile'),
    resume,
    prompt: readPrompt(textFlag(flags, 'prompt-file'), resume != null),
    env: { ...readPassEnv(flagValues['pass-env']), ...readEnvJson(textFlag(flags, 'env-json')) },
    betweenTurns: readBetweenTurns(flags),
    idlePollSec: secondsFlag(flags, 'idle-poll', IDLE_POLL_DEFAULT_SEC),
    idleTimeoutSec: secondsFlag(flags, 'idle-timeout', IDLE_TIMEOUT_DEFAULT_SEC),
    betweenTurnsTimeoutSec: secondsFlag(flags, 'between-turns-timeout', BETWEEN_TURNS_TIMEOUT_DEFAULT_SEC),
    ...readLimitFlags(flags),
  }
}

const remoteCli = () => import('../remote/card-cli.mjs')

// --resume 의 이전 세션이 등록한 컴퓨터에 띄운 것이면 그 컴퓨터에서 이어 간다. 서비스의 대화가 그 컴퓨터에만 있다
const remoteOf = (on, resume, dir) => {
  const previous = (() => {
    try {
      return resume ? findCard(dir, resume) : null
    } catch {
      // 없는 id 의 오류는 readPrevious 가 낸다
      return null
    }
  })()
  if (!previous) return on ? { name: on } : null
  const ranOn = previous.remote?.name ?? 'this computer'
  if (on && on != previous.remote?.name) throw usage(`--resume: card session ${previous.shortId} ran on ${ranOn}, so it can continue only there. Drop --on ${on}`)
  return previous.remote ?? null
}

// 이 명령을 실행한 세션. 등록한 컴퓨터의 카드에 대한 요청은 pbridged 가 같은 값을 읽는다(client/rpc.mjs)
const ownCaller = (config) => readCaller(config, sessionFromEnv(), (id) => readSessionHandle(config.dbPath, id))

const launchHere = async (request, config) => {
  const caller = ownCaller(config)
  const waitsFor = assertSessionAllowed(caller, 'card.launch', request)
  const { assertLimitsSupported, isDaemonAbsent, startDaemonDetached } = await import('../client/rpc.mjs')
  // 카드는 pbridged 없이 띄우지만, 카드가 pbridge 로 보내는 요청은 pbridged 가 제한한다. 제한은 이 명령을 실행한 세션과 이어 갈 세션에서도 온다
  const previous = await readPrevious(cardsDir(config), request)
  const limits = [request, caller, previous && readPreviousSession(config, previous.sessionId)].map((source) => ({ allow: source?.allow, ask: source?.ask }))
  await assertLimitsSupported(limits, config).catch((err) => {
    if (!isDaemonAbsent(err)) throw err
  })
  if (!waitsFor) return launchCard(request, config, { caller })
  // 승인은 pbridged 가 받는다. 감독 프로세스가 요청하고 기다리므로 이 명령은 기다리지 않고 끝난다
  await startDaemonDetached({ config })
  return { ...(await launchCard(request, config, { caller, waitsFor })), extra: { confirmed: false } }
}

const launch = async (flags, flagValues, config) => {
  const request = readRequest(flags, flagValues)
  const remote = remoteOf(textFlag(flags, 'on'), request.resume, cardsDir(config))
  const { state, notice, extra = {} } = remote ? await (await remoteCli()).launchRemote(remote, request, config) : await launchHere(request, config)
  const { sessionId, shortId, transcriptPath } = state
  const launched = { sessionId, shortId, statePath: statePathOf(cardsDir(config), sessionId), transcriptPath, ...extra }
  if (notice) process.stderr.write(`${notice}\n`)
  if (isWaitingForApproval(state)) process.stderr.write(`${shortId} starts only after it is approved (pbridge approvals). Do not launch it again; follow it with "pbridge card wait ${shortId}".\n`)
  const unconfirmed = extra.confirmed == false ? ' unconfirmed' : ''
  process.stdout.write(flags.json ? `${JSON.stringify(launched)}\n` : `${sessionId} ${shortId}${unconfirmed}\n`)
  return 0
}

const printEntry = (entry, flags, format = contractEntry) =>
  process.stdout.write(flags.json ? `${JSON.stringify(format(entry), null, 2)}\n` : `${entry.shortId} ${entry.state} ${entry.exitReason ?? '-'}\n`)

const stopHere = async (dir, card, config) => {
  const capability = assertSessionAllowed(ownCaller(config), 'card.stop', {}, () => [readTarget(config, [card.sessionId])])
  if (!capability) return stopCard(dir, card)
  // 승인은 pbridged 가 받고, 승인되면 pbridged 가 멈춘다
  const { callRpc, startDaemonDetached } = await import('../client/rpc.mjs')
  await startDaemonDetached({ config })
  await callRpc('card.stop', { sessionId: card.sessionId }, { config })
  return observedState(dir, readState(dir, card.sessionId))
}

const stop = async (positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage('pbridge card stop <sessionId|shortId>')
  const dir = cardsDir(config)
  const card = findCard(dir, id)
  const stopped = card.remote ? await (await remoteCli()).stopRemote(card, config) : await stopHere(dir, card, config)
  // 이 컴퓨터의 세션은 지금까지처럼 상태 파일의 내용을 그대로 낸다
  printEntry(stopped, flags, card.remote ? contractEntry : (entry) => entry)
  return 0
}

// 감독 프로세스의 로그(서비스의 진행 줄). --follow 면 세션이 끝날 때까지 이어서 낸다.
const tail = async (positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage('pbridge card tail <sessionId|shortId> [--follow]')
  const dir = cardsDir(config)
  const card = findCard(dir, id)
  const read = card.remote
    ? (await remoteCli()).remoteLogReader(card, config)
    : (offset) => readLog(dir, card.sessionId, offset)
  let offset = 0
  for (;;) {
    const { data, next, isRunning } = await read(offset)
    process.stdout.write(data)
    offset = next
    if (data.length > 0) continue
    if (!flags.follow || !isRunning) break
    await sleep(POLL_MS)
  }
  return 0
}

// 세션이 끝날 때까지 기다린다. 어떻게 끝났는지는 출력의 state 다.
// 종료 코드: 0 끝남 · 3 상태를 확인할 수 없는 시간이 WAIT_UNKNOWN_MS 이어짐 · 4 --timeout 이 지나도 끝나지 않음
const wait = async (positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage('pbridge card wait <sessionId|shortId> [--timeout <sec>]')
  const timeoutSec = secondsFlag(flags, 'timeout', null)
  const dir = cardsDir(config)
  const { sessionId, remote } = findCard(dir, id)
  if (remote && isRunningState(readState(dir, sessionId).state)) await (await remoteCli()).connectRemote(sessionId, config)
  const startedAt = Date.now()
  const finish = (entry, code, message) => {
    printEntry(entry, flags)
    if (message) process.stderr.write(`${message}\n`)
    return code
  }
  let knownAt = startedAt
  for (;;) {
    const entry = await observedState(dir, readState(dir, sessionId))
    if (!isRunningState(entry.state)) return finish(entry, 0)
    // 다른 기계가 적은 항목(remote 없음)은 적힌 state 가 지금도 맞는지 확인할 방법이 없다
    const isKnown = isWaitingForApproval(entry) || (entry.state != 'unknown' && (entry.remote || isThisHost(entry.host)))
    if (isKnown) knownAt = Date.now()
    if (timeoutSec != null && Date.now() - startedAt >= timeoutSec * 1000) return finish(entry, WAIT_TIMEOUT_CODE, `Still ${isWaitingForApproval(entry) ? 'waiting for approval' : entry.state} after ${timeoutSec}s.`)
    if (Date.now() - knownAt >= WAIT_UNKNOWN_MS) return finish(entry, WAIT_UNKNOWN_CODE, `The state of ${entry.shortId} has been unknown for ${WAIT_UNKNOWN_MS / 1000}s. The session may still be running.`)
    await sleep(POLL_MS)
  }
}

// pbridge tui 에서 같은 서비스 세션을 쓰는 카드를 숨기거나(archive) 다시 보이게 한다(unarchive). TUI 의 [x] 와 같은 일이다.
// 상태 파일의 archivedAt 만 바꾸고 파일은 지우지 않으며, cards --json 의 출력은 바뀌지 않는다
const archive = async (sub, positionals, flags, config) => {
  const id = positionals[2]
  if (!id) throw usage(`pbridge card ${sub} <sessionId|shortId>`)
  const archived = sub == 'archive'
  const shortIds = await setCardsArchived(cardsDir(config), id, archived)
  process.stdout.write(flags.json ? `${JSON.stringify({ archived, shortIds })}\n` : `${shortIds.join(' ')} ${archived ? 'archived' : 'unarchived'}\n`)
  return 0
}

const list = async (flags, config) => {
  const entries = await listCards(cardsDir(config), { all: Boolean(flags.all) })
  if (flags.json) {
    process.stdout.write(`${JSON.stringify(entries, null, 2)}\n`)
    return 0
  }
  for (const e of entries) {
    const started = new Date(e.startedAt).toISOString().replace('T', ' ').slice(0, 19)
    const state = isWaitingForApproval(e) ? 'waiting for approval' : [e.state, e.exitReason].filter(Boolean).join(' ')
    process.stdout.write(`${e.shortId}  ${e.service.padEnd(7)}${state.padEnd(22)}${e.name.padEnd(12)}${(e.model ?? '-').padEnd(24)}${(e.effort ?? '-').padEnd(8)}${started}\n`)
  }
  return 0
}

// cmd 는 'card' 또는 'cards'. 반환값은 종료 코드다.
export const runCardCommand = async ({ cmd, positionals, flags, flagValues, config }) => {
  const sub = cmd == 'cards' ? 'list' : positionals[1]
  if (sub == 'supervise') return runCardSupervisor({ config, sessionId: positionals[2] })
  if (sub == 'start-supervisor') {
    await startSupervisorFromFile(config, positionals[2])
    return 0
  }
  try {
    if (!FLAGS_OF[sub] || sub == 'list' && cmd != 'cards') throw usage(`pbridge card <launch|stop|tail|wait|archive|unarchive> …, or pbridge cards; got "${sub ?? ''}"`)
    rejectUnknownFlags(sub, flags)
    if (sub == 'launch') return await launch(flags, flagValues, config)
    if (sub == 'stop') return await stop(positionals, flags, config)
    if (sub == 'tail') return await tail(positionals, flags, config)
    if (sub == 'wait') return await wait(positionals, flags, config)
    if (sub == 'archive' || sub == 'unarchive') return await archive(sub, positionals, flags, config)
    return await list(flags, config)
  } catch (err) {
    // 세션의 제한 때문에 거절한 오류는 데몬을 거친 명령과 같이 코드를 적는다
    const code = String(err.code).startsWith('SESSION_') ? `[${err.code}] ` : ''
    process.stderr.write(`Error: ${code}${err.message}\n`)
    return err instanceof CardUsageError ? 2 : 1
  }
}
