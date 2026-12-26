import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isWindowsSshSession, runOutsideWindowsSession } from '../client/ssh-session.mjs'
import { ensureHomeDir } from '../config.mjs'
import { CODEX_PROVIDER_ID, EFFORT_VALUE, RpcError, codexProfileProblem } from '../protocol.mjs'
import { requestTermination, signalProcessGroup } from '../runtime/processes.mjs'
import { createChild, describeNarrowed, readPreviousSession } from '../session/caller.mjs'
import { readSession, writeSession } from '../session/store.mjs'
import { openPrivateFile, writePrivateFile } from '../storage/private-file.mjs'
import {
  CARD_EXECUTOR,
  CARD_SCHEMA_VERSION,
  CARD_SERVICES,
  LAUNCH_WAIT_MS,
  SERVICE_BIN_KEYS,
  WAITING_DETAIL,
  cardsDir,
  cardsOfServiceSession,
  ensureCardsDir,
  findCard,
  hostId,
  isRunningState,
  isSessionId,
  isSupervisorAlive,
  isThisHost,
  isWaitingForApproval,
  logPathOf,
  newSessionId,
  observedState,
  readState,
  runningPhrase,
  shortIdOf,
  statePathOf,
  transcriptPathOf,
  withResumeLock,
  writeState,
} from './store.mjs'

// 카드 세션을 이 컴퓨터에서 띄우고 멈춘다. pbridge card launch · stop(cli.mjs)과, 등록한 컴퓨터가 보낸 card.launch · card.stop 을
// 처리하는 pbridged(remote/cards.mjs)가 함께 쓴다.
//
// request: cli.mjs 가 인자에서 읽은 값. { service, name, cwd, model, effort, provider, profile, resume, prompt, env, betweenTurns,
//   idlePollSec, idleTimeoutSec, betweenTurnsTimeoutSec, allow, ask }. 없는 값은 null 이다

// 인자 오류. pbridge card 의 종료 코드 2 다
export class CardUsageError extends Error {}

export const usage = (message) => new CardUsageError(message)

const CLI_ENTRY = fileURLToPath(new URL('../../bin/pbridge.mjs', import.meta.url))
// 감독 프로세스가 between-turns 명령(5초)과 서비스 프로세스(최대 3.5초)를 멈추고 끝나기까지 기다리는 시간
export const STOP_WAIT_MS = 15_000
const POLL_MS = 100

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// --resume 의 이전 세션: 끝났고, 이어 갈 서비스 세션 id 가 있고, 그 서비스 세션을 쓰는 다른 카드도 끝났어야 한다. 이 컴퓨터에서 돌았거나, 이 컴퓨터가 등록한 컴퓨터에 띄운
// 세션(remote 가 있다)이다
export const readPrevious = async (dir, { resume, service, provider, profile }) => {
  if (!resume) return null
  const previous = (() => {
    try {
      return findCard(dir, resume)
    } catch (err) {
      throw usage(`--resume: ${err.message}`)
    }
  })()
  if (!previous.remote && !isThisHost(previous.host)) throw usage(`--resume: card session ${previous.shortId} ran on another host (${previous.host})`)
  const observed = await observedState(dir, previous)
  if (isWaitingForApproval(observed)) throw usage(`--resume: card session ${previous.shortId} is waiting for approval to start; stop it first`)
  if (observed.state == 'unknown') throw usage(`--resume: whether card session ${previous.shortId} on ${previous.remote.name} has ended is unknown until that computer is connected`)
  if (isRunningState(observed.state)) throw usage(`--resume: card session ${previous.shortId} is still ${observed.state}; stop it first`)
  if (service && service != previous.service) throw usage(`--resume: card session ${previous.shortId} ran service "${previous.service}", not "${service}"`)
  if (!previous.serviceSessionId) throw usage(`--resume: card session ${previous.shortId} has no ${previous.service} session id to continue`)
  const user = (await cardsOfServiceSession(dir, previous.sessionId)).find(({ state }) => isRunningState(state))
  if (user) throw usage(`--resume: card session ${user.shortId} (${user.name}) already continues ${previous.shortId} and ${runningPhrase(user)}; wait for it to end or stop it first`)
  // provider · profile 은 그 codex 대화에 묶인 값이다. 이전 세션의 값을 다시 쓰고, 새로 받지 않는다
  if (provider) throw usage('--provider cannot be given with --resume; the session keeps the provider it started with')
  if (profile) throw usage('--profile cannot be given with --resume; the session keeps the profile it started with')
  return previous
}

// 어느 컴퓨터에서 실행하든 같은 규칙. 그 세션의 service 를 낸다
export const checkRequest = ({ name, effort, provider, profile, ...request }, previous) => {
  const service = previous?.service ?? request.service
  if (!service) throw usage('--service is required')
  if (!CARD_SERVICES.includes(service)) throw usage(`--service must be one of ${CARD_SERVICES.join(', ')}, got "${service}"`)
  if (!name) throw usage('--name is required')
  if (effort && !EFFORT_VALUE.test(effort)) throw usage(`--effort must be letters, digits, "_" or "-", got "${effort}"`)
  if (provider && service != 'codex') throw usage(`--provider is only for service "codex", got "${service}"`)
  if (provider && !CODEX_PROVIDER_ID.test(provider)) throw usage(`--provider must be a codex model provider id (letters, digits, "_" or "-"), got "${provider}"`)
  if (profile && service != 'codex') throw usage(`--profile is only for service "codex", got "${service}"`)
  return service
}

const isDirectory = (dir) => fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() == true

export const assertDirectory = (cwd) => {
  if (!isDirectory(cwd)) throw usage(`--cwd ${cwd} is not a directory`)
}

const logTail = (dir, sessionId) => {
  try {
    return fs.readFileSync(logPathOf(dir, sessionId), 'utf8').trim().split('\n').slice(-20).join('\n')
  } catch {
    return ''
  }
}

// 새 상태 파일의 내용 가운데 어느 컴퓨터에서 실행하든 같은 것. 끝나지 않은 세션의 첫 상태다
export const newCardState = ({ dir, sessionId, request, service, previous }) => ({
  schemaVersion: CARD_SCHEMA_VERSION,
  executor: CARD_EXECUTOR,
  service,
  host: hostId(),
  sessionId,
  shortId: shortIdOf(sessionId),
  name: request.name,
  cwd: request.cwd,
  pid: null,
  state: 'working',
  status: 'busy',
  startedAt: Date.now(),
  endedAt: null,
  exitReason: null,
  detail: null,
  model: request.model ?? previous?.model ?? null,
  effort: request.effort ?? previous?.effort ?? null,
  transcriptPath: transcriptPathOf(dir, sessionId),
  resumedFrom: previous?.sessionId ?? null,
  serviceSessionId: previous?.serviceSessionId ?? null,
  costUsd: null,
  betweenTurns: request.betweenTurns,
  betweenTurnsTimeoutSec: request.betweenTurnsTimeoutSec,
})

// 이 카드 세션의 조상과 제한을 적는다(session/store.mjs). caller 는 띄우는 세션이고, home 은 다른 컴퓨터에 띄울 때 그 컴퓨터의 home_id 다.
// 적은 것보다 좁아진 기능이 있으면 그것을 알리는 문장을, 없으면 null 을 낸다
// 등록한 컴퓨터가 보낸 sessionId 가 새 것인지 확인한다. 이미 있는 세션의 상태 파일과 권한 기록을 덮어쓰지 않는다
export const assertNewSessionId = (config, sessionId) => {
  if (!isSessionId(sessionId)) throw new RpcError('INVALID_PARAMS', '"sessionId" must be a UUID')
  if (fs.existsSync(statePathOf(cardsDir(config), sessionId)) || readSession(config, sessionId)) throw new RpcError('CARD_REFUSED', `A session ${sessionId} already exists. Nothing ran.`)
}

export const recordCardSession = (config, { sessionId, request, service, previous, caller, home = null }) => {
  const child = createChild({
    id: sessionId,
    kind: 'card',
    name: `${service}:${request.name}`,
    caller,
    allow: request.allow,
    ask: request.ask,
    previous: previous && readPreviousSession(config, previous.sessionId),
    home,
  })
  writeSession(config, child.record)
  return describeNarrowed(child, caller?.name)
}

// 감독 프로세스를 detached 로 띄우고, 프롬프트와 env 값을 stdin 으로 넘긴다
const spawnSupervisor = async (config, sessionId, { cwd, prompt, env }) => {
  const logFd = openPrivateFile(logPathOf(cardsDir(config), sessionId), 'a')
  const child = spawn(process.execPath, [CLI_ENTRY, 'card', 'supervise', sessionId], {
    cwd,
    detached: true,
    stdio: ['pipe', logFd, logFd],
    env: { ...process.env, PBRIDGE_HOME: config.homeDir },
    windowsHide: true,
  })
  fs.closeSync(logFd)
  await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.stdin.on('error', reject)
    child.stdin.end(JSON.stringify({ prompt, env }), resolve)
  })
  return child
}

const inputPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.input`)

// `pbridge card start-supervisor <sessionId>`: 아래 startOutside 가 SSH 세션 밖에서 실행하는 명령. 파일을 읽어 지우고 감독 프로세스를 띄운다
export const startSupervisorFromFile = async (config, sessionId) => {
  const file = inputPathOf(cardsDir(config), sessionId)
  const input = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.rmSync(file)
  const child = await spawnSupervisor(config, sessionId, input)
  child.unref()
}

// Windows 의 SSH 세션이면 감독 프로세스를 그 세션 밖에 띄운다(client/ssh-session.mjs). 안에 띄우면 연결이 끝날 때 카드도 끝난다.
// 밖의 프로세스에는 stdin 을 넘길 수 없어 이 사용자만 읽는 파일로 넘긴다. 밖에 띄우지 못했으면 거짓이다
const startOutside = (config, sessionId, input) => {
  const file = inputPathOf(cardsDir(config), sessionId)
  if (!isWindowsSshSession()) return false
  writePrivateFile(file, JSON.stringify(input), 'w')
  if (runOutsideWindowsSession(['card', 'start-supervisor', sessionId], { config, env: { ...process.env, PBRIDGE_HOME: config.homeDir } })) return true
  fs.rmSync(file, { force: true })
  return false
}

// 요청을 확인하고 상태 파일과 권한 기록을 적는다. 아직 아무것도 띄우지 않는다
const createCard = async (request, config, { sessionId, launchedBy, hasRemoteBetweenTurns, homeBetweenTurns, caller, waitsFor }) => {
  const dir = cardsDir(config)
  const previous = await readPrevious(dir, request)
  const service = checkRequest(request, previous)
  assertDirectory(request.cwd)
  // 프로필 파일은 감독 프로세스가 받을 env(--env-json 을 더한 env)의 CODEX_HOME 에서 찾는다
  const profileProblem = request.profile ? codexProfileProblem(request.profile, { ...process.env, ...request.env }) : null
  if (profileProblem) throw usage(`--profile: ${profileProblem}`)
  const bin = config[SERVICE_BIN_KEYS[service]]
  if (!path.isAbsolute(bin) || !fs.existsSync(bin)) throw usage(`${service} executable "${bin}" was not found on PATH`)

  const id = sessionId ?? newSessionId(dir)
  writeState(dir, {
    ...newCardState({ dir, sessionId: id, request, service, previous }),
    bin,
    provider: previous?.provider ?? request.provider,
    profile: previous ? previous.profile ?? null : request.profile,
    idlePollSec: request.idlePollSec,
    idleTimeoutSec: request.idleTimeoutSec,
    ...(launchedBy ? { launchedBy, hasRemoteBetweenTurns } : {}),
    ...(waitsFor ? { waitsFor, homeBetweenTurns, state: 'unknown', status: null, detail: WAITING_DETAIL } : {}),
  })
  return { id, notice: recordCardSession(config, { sessionId: id, request, service, previous, caller }) }
}

// 감독 프로세스를 detached 로 띄우고, 그 프로세스가 상태 파일에 pid 를 적거나 끝 상태를 적으면 그 상태(state)를 반환한다. notice 는
// recordCardSession 의 문장이다.
// waitsFor 는 승인이 필요한 기능이다. 있으면 감독 프로세스가 승인을 받은 뒤에 서비스를 시작한다. 그동안의 상태는 unknown 이다.
// launchedBy 는 이 세션을 띄운 다른 컴퓨터의 home_id 다. hasRemoteBetweenTurns 면 between-turns 명령을 그 컴퓨터가 실행하고, homeBetweenTurns 는
// 승인하는 쪽에 보여 줄 그 명령이다
export const launchCard = async (request, config, { sessionId = null, launchedBy = null, hasRemoteBetweenTurns = false, homeBetweenTurns = null, caller = null, waitsFor = null } = {}) => {
  const dir = cardsDir(config)
  ensureHomeDir(config.homeDir)
  ensureCardsDir(dir)
  const create = () => createCard(request, config, { sessionId, launchedBy, hasRemoteBetweenTurns, homeBetweenTurns, caller, waitsFor })
  const { id, notice } = await (request.resume ? withResumeLock(dir, create) : create())
  const input = { cwd: request.cwd, prompt: request.prompt, env: request.env }
  // 밖에 띄웠으면 null 이다. 그때는 상태 파일의 pid 만 본다
  const child = startOutside(config, id, input) ? null : await spawnSupervisor(config, id, input)
  const exited = { value: null }
  child?.on('exit', (code, signal) => {
    exited.value = { code, signal }
  })
  const deadline = Date.now() + LAUNCH_WAIT_MS
  const started = async () => {
    const current = readState(dir, id)
    const isStarted = child ? current.pid == child.pid : current.pid != null
    if (isStarted || !isRunningState(current.state)) return current
    if (exited.value || Date.now() > deadline) {
      const why = exited.value ? `exited (code ${exited.value.code}, signal ${exited.value.signal})` : 'did not start'
      throw new Error(`Card supervisor ${why}. Log ${logPathOf(dir, id)}:\n${logTail(dir, id)}`)
    }
    await sleep(POLL_MS)
    return started()
  }
  const state = await started()
  child?.unref()
  return { state, notice }
}

// 감독 프로세스에 멈춤을 요청하고 끝난 상태를 낸다(requestTermination). macOS · Linux 는 SIGTERM 이라 감독 프로세스가 between-turns 명령과
// 서비스 프로세스를 멈추고 state stopped 를 적는다. Windows 는 감독 프로세스와 그 자손을 taskkill /T /F 로 끝낸다.
// STOP_WAIT_MS 안에 끝나지 않거나 감독 프로세스가 state 를 적지 못했으면(Windows) 여기서 stopped 를 적는다.
// 끝나지 않으면 그 프로세스 그룹(감독 프로세스와 서비스 프로세스)에 SIGKILL 을 보낸다.
export const stopCard = async (dir, card) => {
  if (!isThisHost(card.host) && isRunningState(card.state)) throw new Error(`Card session ${card.shortId} runs on host ${card.host}; stop it there`)
  if (!(await isSupervisorAlive(card.pid, card.sessionId))) return observedState(dir, card)
  requestTermination(card.pid)
  const deadline = Date.now() + STOP_WAIT_MS
  while ((await isSupervisorAlive(card.pid, card.sessionId)) && Date.now() < deadline) await sleep(POLL_MS)
  if (await isSupervisorAlive(card.pid, card.sessionId)) {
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
  return current
}
