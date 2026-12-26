import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isProcessAlive } from '../config.mjs'
import { restrictToOwner } from '../runtime/file-access.mjs'
import { readDaemonPid } from '../runtime/daemon-process.mjs'
import { readCommandLines } from '../runtime/processes.mjs'
import { systemExe } from '../runtime/windows-tools.mjs'
import { writePrivateFile, writePrivateJson } from '../storage/private-file.mjs'

// pbridge card 의 파일. 형식은 skill-kanban 저장소 docs/executor-contract.md(실행기 상태 계약 v1)를 따른다.
//   <homeDir>/cards/<sessionId>.json   상태. 계약 2절의 필드 21개와 이 실행기만 쓰는 필드(bin · provider · profile · betweenTurns 등)
//   <homeDir>/cards/<sessionId>.jsonl  대화 기록(계약 4절)
//   <homeDir>/cards/<sessionId>.log    감독 프로세스의 stdout · stderr(진행 줄)
//   <homeDir>/cards/resume.lock        --resume 이 한 번에 하나씩 확인하고 적게 하는 잠금(withResumeLock)
//   <homeDir>/cards/<sessionId>.turn.json  등록한 컴퓨터에 띄운 세션에만: 이쪽에서 실행한 between-turns 명령의 마지막 결과
// 등록한 컴퓨터에 띄운 세션(remote 가 있다)의 상태와 대화 기록은 그 컴퓨터가 보낸 것을 pbridged 가 적는다(remote/cards.mjs).
// 대화 기록과 env 가 비밀 값을 담을 수 있으므로 디렉터리는 0700, 파일은 0600 이다.

export const CARD_EXECUTOR = 'peer-bridge'
export const CARD_SCHEMA_VERSION = 1
// 계약 머리 표에서 peer-bridge 가 맡는 service 값. cc 카드는 uk 가 `claude --bg` 로 띄운다.
export const SERVICE_BIN_KEYS = { agy: 'agyBin', codex: 'codexBin' }
export const CARD_SERVICES = Object.keys(SERVICE_BIN_KEYS)

// unknown 은 끝나지 않은 것으로 본다. 두 경우에 쓴다:
//   다른 컴퓨터에 띄운 세션(remote 가 있다)의 상태를 지금 확인할 수 없다
//   감독 프로세스는 있지만 승인을 기다리느라 아직 시작하지 않았다(detail 이 WAITING_DETAIL)
const RUNNING_STATES = ['working', 'idle', 'unknown']
export const WAITING_DETAIL = 'waiting_for_approval'
const DIR_MODE = 0o700
const HOST_READ_TIMEOUT_MS = 5000
// 감독 프로세스가 상태 파일에 pid 를 적기까지 기다리는 시간
export const LAUNCH_WAIT_MS = 10_000
const RESUME_LOCK_WAIT_MS = 15_000
const RESUME_LOCK_POLL_MS = 50
const SQLITE_BUSY = 5
const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const STATE_SUFFIX = '.json'

export const cardsDir = (config) => path.join(config.homeDir, 'cards')
export const statePathOf = (dir, sessionId) => path.join(dir, `${sessionId}.json`)
export const transcriptPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.jsonl`)
export const logPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.log`)
export const turnPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.turn.json`)
export const shortIdOf = (sessionId) => sessionId.slice(0, 8)
export const isSessionId = (value) => typeof value == 'string' && SESSION_ID.test(value)
export const isRunningState = (state) => RUNNING_STATES.includes(state)
export const isWaitingForApproval = ({ state, detail }) => state == 'unknown' && detail == WAITING_DETAIL

// 계약 2.1절의 host 값: 운영체제가 기계마다 두는 id. 외부 명령은 절대 경로로 부른다.
const readMachineId = () => {
  const run = (command, args) =>
    execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: HOST_READ_TIMEOUT_MS })
  if (process.platform == 'darwin') {
    return run('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']).match(/"IOPlatformUUID"\s*=\s*"([^"]*)"/)?.[1]
  }
  if (process.platform == 'linux') return fs.readFileSync('/etc/machine-id', 'utf8')
  if (process.platform != 'win32') return null
  return run(systemExe('reg.exe'), ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid']).match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1]
}

const hostnameId = () => `hostname:${os.hostname().toLowerCase()}`

const hostCache = { id: null }

// 프로세스마다 한 번 읽는다. 읽지 못하면 hostname: 값이다.
export const hostId = () => {
  if (hostCache.id) return hostCache.id
  const read = () => {
    try {
      return readMachineId()?.trim().toLowerCase() || ''
    } catch {
      return ''
    }
  }
  hostCache.id = read() || hostnameId()
  return hostCache.id
}

// 같은 기계 판정(계약 2.1절): 이 기계의 id, null, 이 기계의 hostname: 값
export const isThisHost = (host) => host == null || host == hostId() || host == hostnameId()

export const ensureCardsDir = (dir) => {
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE })
  restrictToOwner(dir)
}

export const writeState = (dir, state) => writePrivateJson(statePathOf(dir, state.sessionId), state)

export const readState = (dir, sessionId) => JSON.parse(fs.readFileSync(statePathOf(dir, sessionId), 'utf8'))

// 계약 4절: 줄마다 JSON.stringify 의 출력 그대로. stop_reason 은 assistant 줄에만 둔다.
export const appendTranscript = (state, role, content, stopReason = null) => {
  const message = { role, content, ...(role == 'assistant' ? { stop_reason: stopReason } : {}) }
  const line = { type: role, cwd: state.cwd, timestamp: new Date().toISOString(), sessionId: state.sessionId, message }
  writePrivateFile(state.transcriptPath, `${JSON.stringify(line)}\n`, 'a')
}

// 파일의 offset 부터 최대 READ_CHUNK_BYTES. 파일이 없거나 더 쓴 것이 없으면 빈 Buffer
export const READ_CHUNK_BYTES = 256 * 1024
export const readFrom = (file, offset, maxBytes = READ_CHUNK_BYTES) => {
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0
  const buffer = Buffer.alloc(Math.max(0, Math.min(size - offset, maxBytes)))
  if (buffer.length == 0) return buffer
  const fd = fs.openSync(file, 'r')
  try {
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, offset))
  } finally {
    fs.closeSync(fd)
  }
}

const readAllStates = (dir) => {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(STATE_SUFFIX) && isSessionId(name.slice(0, -STATE_SUFFIX.length)))
    .flatMap((name) => {
      try {
        return [JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))]
      } catch {
        // rename 중이거나 JSON 이 아닌 파일은 이번 목록에서 뺀다
        return []
      }
    })
}

// 명령줄로 확인한 pid 와 그 명령줄에 있어야 하는 글(감독 프로세스는 sessionId, 데몬은 pbridge). 프로세스가 살아 있는 동안에는 그 pid 가 다른 프로세스로 바뀌지 않으므로,
// 끝난 것을 볼 때까지 명령줄을 다시 읽지 않는다(Windows 는 읽을 때마다 PowerShell 을 띄운다). 그 프로세스가 끝나고
// 다음 확인 전에 그 pid 를 다른 프로세스가 받으면 이 확인은 그것을 놓친다
const confirmedProcesses = new Set()

// pid 가 남은 파일은 다른 프로세스의 pid 일 수 있으므로, 명령줄에 word 가 있어야 그 프로세스다.
// commands 는 readCommandLines 의 결과다. 여러 카드를 볼 때 한 번에 읽어 넘긴다.
// 명령줄을 읽지 못했으면(null) pid 가 살아 있는 것으로 판정한다. 실행 중인 카드를 failed 로 내지 않는다
const isProcessOf = async (pid, word, commands = undefined) => {
  const key = `${pid}:${word}`
  if (!isProcessAlive(pid)) {
    confirmedProcesses.delete(key)
    return false
  }
  if (confirmedProcesses.has(key)) return true
  const read = commands === undefined ? await readCommandLines([pid]) : commands
  if (read == null) return true
  const confirmed = (read.get(pid) ?? '').includes(word)
  if (confirmed) confirmedProcesses.add(key)
  return confirmed
}

export const isSupervisorAlive = (pid, sessionId, commands = undefined) => isProcessOf(pid, sessionId, commands)

// 이 호스트의 항목 중 아직 확인하지 않은 살아 있는 pid 의 명령줄을 한 번에 읽는다
const readSupervisorCommands = (entries) =>
  readCommandLines(
    entries
      .filter((e) => !e.remote && isThisHost(e.host) && isProcessAlive(e.pid) && !confirmedProcesses.has(`${e.pid}:${e.sessionId}`))
      .map((e) => e.pid),
  )

// 등록한 컴퓨터에 띄운 세션. 끝난 상태는 그 컴퓨터가 확인한 것이므로 그대로 낸다. 끝나지 않은 상태는 그것을 적은 pbridged 가 지금도
// 실행 중일 때만 맞다. 그 pbridged 는 연결이 끊기면 파일의 state 를 unknown 으로 바꾼다. 파일만 읽고 네트워크를 쓰지 않는다
const observedRemoteState = async (dir, entry) => {
  if (!isRunningState(entry.state) || (entry.state == 'unknown' && !isWaitingForApproval(entry))) return entry
  const pid = readDaemonPid(path.join(path.dirname(dir), 'pbridged.pid'))
  if (pid == entry.remote.daemonPid && (await isProcessOf(pid, 'pbridge'))) return entry
  return { ...entry, pid: null, status: null, state: 'unknown', detail: null }
}

// 상태 파일을 만들었지만 감독 프로세스가 아직 pid 를 적지 않은 세션. 시간이 지나도 pid 가 없으면 감독 프로세스가 시작하지 못한 것이다
const isStarting = ({ state, pid, startedAt }) => isRunningState(state) && pid == null && Date.now() - startedAt < LAUNCH_WAIT_MS

// 목록에 낼 상태(계약 3절). 시작 중인 항목은 적힌 그대로 낸다. 감독 프로세스가 사라진 working · idle 항목은 상태 파일을 한 번 더 읽고,
// 그래도 working · idle 이면 failed · error · process_gone 이다. 다른 기계의 항목은 적힌 그대로 낸다. 파일은 바꾸지 않는다.
export const observedState = async (dir, entry, commands = undefined) => {
  if (entry.remote) return observedRemoteState(dir, entry)
  if (!isThisHost(entry.host) || isStarting(entry)) return entry
  if (await isSupervisorAlive(entry.pid, entry.sessionId, commands)) return entry
  const current = isRunningState(entry.state) ? readState(dir, entry.sessionId) : entry
  if (!isRunningState(current.state)) return { ...current, pid: null, status: null }
  return { ...current, pid: null, status: null, state: 'failed', exitReason: 'error', detail: 'process_gone' }
}

// 등록한 컴퓨터에 띄운 세션의 항목에만 더하는 필드. name 은 그 컴퓨터의 이름, cwd 는 그 컴퓨터에서 쓴 폴더, confirmedAt 은 그 컴퓨터가
// 마지막으로 상태를 보낸 시각(ms), lastState 는 그때의 state 다. 한 번도 확인하지 못했으면 뒤의 두 값이 null 이다
const remoteEntry = ({ name, cwd, confirmedAt, lastState }) => ({ name, cwd, confirmedAt, lastState })

// 로그의 offset 뒤에 온 줄과, 그 세션이 끝나지 않았는지. 상태를 먼저 읽어야 끝나기 직전에 쓴 줄이 빠지지 않는다
export const readLog = async (dir, sessionId, offset) => {
  const isRunning = isRunningState((await observedState(dir, readState(dir, sessionId))).state)
  const data = readFrom(logPathOf(dir, sessionId), offset)
  return { data, next: offset + data.length, isRunning }
}

// cards --json 의 항목: 계약 2절 표의 필드 21개를 그 차례로. 등록한 컴퓨터에 띄운 세션이면 remote 를 더한다
export const contractEntry = (e) => ({
  schemaVersion: CARD_SCHEMA_VERSION,
  executor: CARD_EXECUTOR,
  service: e.service,
  host: e.host ?? null,
  sessionId: e.sessionId,
  shortId: e.shortId,
  name: e.name,
  cwd: e.cwd,
  pid: e.pid ?? null,
  state: e.state,
  status: e.status ?? null,
  startedAt: e.startedAt,
  endedAt: e.endedAt ?? null,
  exitReason: e.exitReason ?? null,
  detail: e.detail ?? null,
  model: e.model ?? null,
  effort: e.effort ?? null,
  transcriptPath: e.transcriptPath ?? null,
  resumedFrom: e.resumedFrom ?? null,
  serviceSessionId: e.serviceSessionId ?? null,
  costUsd: e.costUsd ?? null,
  ...(e.remote ? { remote: remoteEntry(e.remote) } : {}),
})

// 등록한 컴퓨터에 띄운 세션의 상태 파일에 적힌 그대로
export const listRemoteStates = (dir) => readAllStates(dir).filter((entry) => entry.remote)

// 상태 파일의 항목을 observedState 로 고쳐 startedAt 내림차순으로 낸다. archivedAt 처럼 계약 밖의 필드도 담는다
export const listCardStates = async (dir, { all = false } = {}) => {
  const entries = readAllStates(dir)
  const commands = await readSupervisorCommands(entries)
  const states = await Promise.all(entries.map((entry) => observedState(dir, entry, commands)))
  return states
    .filter((entry) => all || isRunningState(entry.state))
    .sort((a, b) => b.startedAt - a.startedAt)
}

// all 이 아니면 끝나지 않은 항목(state working · idle · unknown)만. 끝난 항목은 지우지 않는다(계약 2절).
export const listCards = async (dir, opts) => (await listCardStates(dir, opts)).map(contractEntry)

// id 는 sessionId 또는 shortId
export const findCard = (dir, id) => {
  const matches = readAllStates(dir).filter((s) => s.sessionId == id || s.shortId == id)
  if (matches.length == 0) throw new Error(`No card session "${id}" in ${dir}`)
  if (matches.length > 1) throw new Error(`"${id}" matches ${matches.length} card sessions; give the full session id`)
  return matches[0]
}

// 같은 서비스 세션(service · serviceSessionId)을 쓰는 카드. --resume 으로 이어 쓴 카드가 함께 묶인다.
// 서비스 세션 id 가 없는 카드는 그 카드 하나다. 항목은 observedState 로 고친 값이다
export const cardsOfServiceSession = async (dir, id) => {
  const card = findCard(dir, id)
  const cards = card.serviceSessionId
    ? readAllStates(dir).filter((s) => s.service == card.service && s.serviceSessionId == card.serviceSessionId)
    : [card]
  const commands = await readSupervisorCommands(cards)
  return Promise.all(cards.map((entry) => observedState(dir, entry, commands)))
}

// 같은 서비스 세션을 이어 가는 요청 둘이 서로를 보지 못하고 함께 띄우지 않게, 확인하고 상태 파일을 적는 동안(run) 이 폴더를 잠근다.
// pbridge card 와 pbridged 가 다른 프로세스이므로 SQLite 의 쓰기 잠금을 쓴다. 쥔 프로세스가 끝나면 운영체제가 푼다
export const withResumeLock = async (dir, run) => {
  const db = new DatabaseSync(path.join(dir, 'resume.lock'))
  const deadline = Date.now() + RESUME_LOCK_WAIT_MS
  const lock = async () => {
    try {
      db.exec('BEGIN IMMEDIATE')
    } catch (err) {
      if (err.errcode != SQLITE_BUSY || Date.now() > deadline) throw err
      await new Promise((resolve) => setTimeout(resolve, RESUME_LOCK_POLL_MS))
      await lock()
    }
  }
  try {
    await lock()
    return await run()
  } finally {
    db.close()
  }
}

// 끝나지 않은 카드를 숨기지 않는 이유에 적는 말
export const runningPhrase = (card) => {
  if (isWaitingForApproval(card)) return 'is waiting for approval'
  return card.state == 'unknown' ? `may still be running on ${card.remote.name}` : 'is running'
}

// pbridge tui 에서 카드 세션을 숨기거나(archived true) 다시 보이게 한다(false). 같은 서비스 세션을 쓰는 카드를 함께 바꾼다.
// 상태 파일의 archivedAt 에만 적으므로 카드 기록 · 대화 기록 · 서비스 세션은 그대로이고, cards --json 의 항목(계약 2절의 필드)도
// 바뀌지 않는다. 도는 카드가 있으면 거절한다. 감독 프로세스가 그 상태 파일을 다시 쓰기 때문이다. 반환: 바꾼 카드의 shortId
export const setCardsArchived = async (dir, id, archived) => {
  const cards = await cardsOfServiceSession(dir, id)
  const running = cards.find((card) => isRunningState(card.state))
  if (running) throw new Error(`Card session ${running.shortId} (${running.name}) ${runningPhrase(running)}; stop it first: pbridge card stop ${running.shortId}`)
  const archivedAt = archived ? Date.now() : null
  for (const card of cards) writeState(dir, { ...readState(dir, card.sessionId), archivedAt })
  return cards.map((card) => card.shortId)
}

// shortId 도 겹치지 않게 고른다
export const newSessionId = (dir) => {
  const taken = new Set(readAllStates(dir).map((s) => s.shortId))
  const next = () => {
    const id = randomUUID()
    return taken.has(shortIdOf(id)) ? next() : id
  }
  return next()
}
