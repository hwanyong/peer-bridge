import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isProcessAlive } from '../config.mjs'
import { restrictToOwner } from '../runtime/file-access.mjs'
import { readCommandLines } from '../runtime/processes.mjs'
import { systemExe } from '../runtime/windows-tools.mjs'

// pbridge card 의 파일. 형식은 skill-kanban 저장소 docs/executor-contract.md(실행기 상태 계약 v1)를 따른다.
//   <homeDir>/cards/<sessionId>.json   상태. 계약 2절의 필드 21개와 이 실행기만 쓰는 필드(bin · provider · profile · betweenTurns 등)
//   <homeDir>/cards/<sessionId>.jsonl  대화 기록(계약 4절)
//   <homeDir>/cards/<sessionId>.log    감독 프로세스의 stdout · stderr(진행 줄)
// 대화 기록과 env 가 비밀 값을 담을 수 있으므로 디렉터리는 0700, 파일은 0600 이다.

export const CARD_EXECUTOR = 'peer-bridge'
export const CARD_SCHEMA_VERSION = 1
// 계약 머리 표에서 peer-bridge 가 맡는 service 값. cc 카드는 uk 가 `claude --bg` 로 띄운다.
export const SERVICE_BIN_KEYS = { agy: 'agyBin', codex: 'codexBin' }
export const CARD_SERVICES = Object.keys(SERVICE_BIN_KEYS)

const RUNNING_STATES = ['working', 'idle']
const DIR_MODE = 0o700
const FILE_MODE = 0o600
const HOST_READ_TIMEOUT_MS = 5000
const SESSION_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/

export const cardsDir = (config) => path.join(config.homeDir, 'cards')
export const statePathOf = (dir, sessionId) => path.join(dir, `${sessionId}.json`)
export const transcriptPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.jsonl`)
export const logPathOf = (dir, sessionId) => path.join(dir, `${sessionId}.log`)
export const shortIdOf = (sessionId) => sessionId.slice(0, 8)
export const isRunningState = (state) => RUNNING_STATES.includes(state)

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

// open 의 mode 는 umask 를 거치므로 fchmod 로 0600 을 맞춘다
export const openCardFile = (file, flags) => {
  const fd = fs.openSync(file, flags, FILE_MODE)
  fs.fchmodSync(fd, FILE_MODE)
  return fd
}

const writeCardFile = (file, data, flags) => {
  const fd = openCardFile(file, flags)
  try {
    fs.writeFileSync(fd, data)
  } finally {
    fs.closeSync(fd)
  }
}

// 읽는 쪽이 쓰다 만 파일을 보지 않게 임시 파일에 쓰고 rename 한다
export const writeState = (dir, state) => {
  const target = statePathOf(dir, state.sessionId)
  const tmp = `${target}.${process.pid}.tmp`
  writeCardFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'w')
  fs.renameSync(tmp, target)
}

export const readState = (dir, sessionId) => JSON.parse(fs.readFileSync(statePathOf(dir, sessionId), 'utf8'))

// 계약 4절: 줄마다 JSON.stringify 의 출력 그대로. stop_reason 은 assistant 줄에만 둔다.
export const appendTranscript = (state, role, content, stopReason = null) => {
  const message = { role, content, ...(role == 'assistant' ? { stop_reason: stopReason } : {}) }
  const line = { type: role, cwd: state.cwd, timestamp: new Date().toISOString(), sessionId: state.sessionId, message }
  writeCardFile(state.transcriptPath, `${JSON.stringify(line)}\n`, 'a')
}

const readAllStates = (dir) => {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((name) => SESSION_FILE.test(name))
    .flatMap((name) => {
      try {
        return [JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'))]
      } catch {
        // rename 중이거나 JSON 이 아닌 파일은 이번 목록에서 뺀다
        return []
      }
    })
}

// 감독 프로세스로 확인한 pid 와 sessionId. 프로세스가 살아 있는 동안에는 그 pid 가 다른 프로세스로 바뀌지 않으므로,
// 끝난 것을 볼 때까지 명령줄을 다시 읽지 않는다(Windows 는 읽을 때마다 PowerShell 을 띄운다). 감독 프로세스가 끝나고
// 다음 확인 전에 그 pid 를 다른 프로세스가 받으면 이 확인은 그것을 놓친다
const confirmedSupervisors = new Set()

// pid 가 남은 상태 파일은 다른 프로세스의 pid 일 수 있으므로, 명령줄에 sessionId 가 있어야 이 카드의 감독 프로세스다.
// commands 는 readCommandLines 의 결과다. 여러 카드를 볼 때 한 번에 읽어 넘긴다.
// 명령줄을 읽지 못했으면(null) pid 가 살아 있는 것으로 판정한다. 실행 중인 카드를 failed 로 내지 않는다
export const isSupervisorAlive = (pid, sessionId, commands = undefined) => {
  const key = `${pid}:${sessionId}`
  if (!isProcessAlive(pid)) {
    confirmedSupervisors.delete(key)
    return false
  }
  if (confirmedSupervisors.has(key)) return true
  const read = commands === undefined ? readCommandLines([pid]) : commands
  if (read == null) return true
  const confirmed = (read.get(pid) ?? '').includes(sessionId)
  if (confirmed) confirmedSupervisors.add(key)
  return confirmed
}

// 이 호스트의 항목 중 아직 확인하지 않은 살아 있는 pid 의 명령줄을 한 번에 읽는다
const readSupervisorCommands = (entries) =>
  readCommandLines(
    entries
      .filter((e) => isThisHost(e.host) && isProcessAlive(e.pid) && !confirmedSupervisors.has(`${e.pid}:${e.sessionId}`))
      .map((e) => e.pid),
  )

// 목록에 낼 상태(계약 3절). 감독 프로세스가 사라진 working · idle 항목은 상태 파일을 한 번 더 읽고,
// 그래도 working · idle 이면 failed · error · process_gone 이다. 다른 기계의 항목은 적힌 그대로 낸다. 파일은 바꾸지 않는다.
export const observedState = (dir, entry, commands = undefined) => {
  if (!isThisHost(entry.host)) return entry
  if (isSupervisorAlive(entry.pid, entry.sessionId, commands)) return entry
  const current = isRunningState(entry.state) ? readState(dir, entry.sessionId) : entry
  if (!isRunningState(current.state)) return { ...current, pid: null, status: null }
  return { ...current, pid: null, status: null, state: 'failed', exitReason: 'error', detail: 'process_gone' }
}

// cards --json 의 항목: 계약 2절 표의 필드 21개를 그 차례로
const contractEntry = (e) => ({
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
})

// 상태 파일의 항목을 observedState 로 고쳐 startedAt 내림차순으로 낸다. archivedAt 처럼 계약 밖의 필드도 담는다
export const listCardStates = (dir, { all = false } = {}) => {
  const entries = readAllStates(dir)
  const commands = readSupervisorCommands(entries)
  return entries
    .map((entry) => observedState(dir, entry, commands))
    .filter((entry) => all || isRunningState(entry.state))
    .sort((a, b) => b.startedAt - a.startedAt)
}

// all 이 아니면 끝나지 않은 항목(state working · idle)만. 끝난 항목은 지우지 않는다(계약 2절).
export const listCards = (dir, opts) => listCardStates(dir, opts).map(contractEntry)

// id 는 sessionId 또는 shortId
export const findCard = (dir, id) => {
  const matches = readAllStates(dir).filter((s) => s.sessionId == id || s.shortId == id)
  if (matches.length == 0) throw new Error(`No card session "${id}" in ${dir}`)
  if (matches.length > 1) throw new Error(`"${id}" matches ${matches.length} card sessions; give the full session id`)
  return matches[0]
}

// 같은 서비스 세션(service · serviceSessionId)을 쓰는 카드. --resume 으로 이어 쓴 카드가 함께 묶인다.
// 서비스 세션 id 가 없는 카드는 그 카드 하나다. 항목은 observedState 로 고친 값이다
export const cardsOfServiceSession = (dir, id) => {
  const card = findCard(dir, id)
  const cards = card.serviceSessionId
    ? readAllStates(dir).filter((s) => s.service == card.service && s.serviceSessionId == card.serviceSessionId)
    : [card]
  const commands = readSupervisorCommands(cards)
  return cards.map((entry) => observedState(dir, entry, commands))
}

// pbridge tui 에서 카드 세션을 숨기거나(archived true) 다시 보이게 한다(false). 같은 서비스 세션을 쓰는 카드를 함께 바꾼다.
// 상태 파일의 archivedAt 에만 적으므로 카드 기록 · 대화 기록 · 서비스 세션은 그대로이고, cards --json 의 항목(계약 2절의 필드)도
// 바뀌지 않는다. 도는 카드가 있으면 거절한다. 감독 프로세스가 그 상태 파일을 다시 쓰기 때문이다. 반환: 바꾼 카드의 shortId
export const setCardsArchived = (dir, id, archived) => {
  const cards = cardsOfServiceSession(dir, id)
  const running = cards.find((card) => isRunningState(card.state))
  if (running) throw new Error(`Card session ${running.shortId} (${running.name}) is running; stop it first: pbridge card stop ${running.shortId}`)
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
