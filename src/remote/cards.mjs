import fs from 'node:fs'
import { BETWEEN_TURNS_GRACE_MS, runBetweenTurns } from '../card/between-turns.mjs'
import { CardUsageError, STOP_WAIT_MS, assertNewSessionId, checkRequest, isStarting, launchCard, newCardState, readPrevious, recordCardSession, stopCard } from '../card/service.mjs'
import {
  CARD_EXECUTOR,
  READ_CHUNK_BYTES,
  cardsDir,
  ensureCardsDir,
  findCard,
  isRunningState,
  isWaitingForApproval,
  isSessionId,
  listRemoteStates,
  newSessionId,
  observedState,
  readFrom,
  readState,
  statePathOf,
  turnPathOf,
  writeState,
} from '../card/store.mjs'
import { getConfig } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { inheritedEnv } from '../runtime/session-env.mjs'
import { openPrivateFile, writePrivateJson } from '../storage/private-file.mjs'
import { mapPath } from './registry.mjs'

// 등록한 컴퓨터에 띄운 카드 세션. 한 pbridged 가 두 가지 일을 모두 한다.
//   띄운 쪽(home)   자기 cards/ 에 기록을 두고, 상대가 보낸 상태와 대화 기록을 적고, between-turns 명령을 실행한다
//   실행하는 쪽     자기 cards/ 에 로컬 세션과 같은 세션을 띄우고, 바뀐 상태와 대화 기록을 home 에 보낸다
// 두 쪽의 sessionId 는 같다. home 이 정해 보내므로 같은 요청을 다시 보내도 세션이 둘 생기지 않는다.
//
// 연결로 보내는 요청: home → 상대 card.launch · card.stop · card.log · card.settle, 상대 → home card.update · card.between_turns
// 로컬 소켓의 요청: remote.card_new_id · remote.card_launch · remote.card_stop · remote.card_log · remote.card_connect(remote/card-cli.mjs),
//   remote.card_between_turns(감독 프로세스)
//
// 확인하지 못한 상태는 unknown 이다. 상대가 확인한 것만 끝난 상태로 적는다

// 상대의 상태 파일과 대화 기록을 다시 읽어 바뀐 것을 보내는 간격
const PUSH_INTERVAL_MS = 1000
const UPDATE_TIMEOUT_MS = 15_000
const SETTLE_TIMEOUT_MS = 15_000
const SETTLE_RETRY_MS = 5000
// 연결을 받기만 하는 쪽은 ssh 가 끊긴 것을 알지 못할 수 있어, 끝나지 않은 세션이 있는 동안 이 간격으로 확인한다
const ALIVE_CHECK_MS = 15_000
const DETAIL_MAX = 500
const MAX_TIMER_MS = 2_147_483_647

// 요청을 보내지 못한 오류(computer.mjs)
const UNSENT_CODES = ['REMOTE_UNREACHABLE', 'REMOTE_NOT_CONNECTED', 'REMOTE_PAUSED']

// 상대의 상태 파일에서 home 의 기록에 그대로 옮기는 필드. 나머지(name · cwd · startedAt · transcriptPath · resumedFrom …)는 home 의 값이다
const MIRRORED_FIELDS = ['host', 'pid', 'state', 'status', 'endedAt', 'exitReason', 'detail', 'model', 'effort', 'serviceSessionId', 'costUsd']

const pick = (value, fields) => Object.fromEntries(fields.map((field) => [field, value[field] ?? null]))

const cardNotFound = (sessionId) => new RpcError('CARD_NOT_FOUND', `No card session ${sessionId} there`)

// offset 부터 이어지는 완성된 줄. 한 줄이 READ_CHUNK_BYTES 보다 길면 그 줄이 다 들어올 때까지 늘려 읽는다
const readLines = (file, offset, maxBytes = READ_CHUNK_BYTES) => {
  const data = readFrom(file, offset, maxBytes)
  const end = data.lastIndexOf(0x0a) + 1
  if (end == 0 && data.length == maxBytes) return readLines(file, offset, maxBytes * 2)
  return { text: data.subarray(0, end).toString('utf8'), next: offset + end }
}

export class RemoteCards {
  constructor({ hub, config }) {
    this.hub = hub
    this.config = config
    this.dir = cardsDir(config)
    // home: card.launch 의 답을 기다리는 sessionId. 그동안 card.settle 로 묻지 않는다
    this.launching = new Set()
    // home: 실행 중인 between-turns 명령. sessionId → { seq, promise, cancel }
    this.turns = new Map()
    // 실행하는 쪽: 상태를 보내고 있는 세션. sessionId → { homeId, offset, sent, pushing }
    this.watches = new Map()
    // 실행하는 쪽: 띄우는 중인 세션. 상태 파일이 아직 없을 수 있다. sessionId → { homeId, promise }
    this.starting = new Map()
    // 실행하는 쪽: card.settle 에 「받지 않음」 으로 답한 sessionId. 그 뒤에 늦게 도착한 card.launch 를 거절한다
    this.refused = new Set()
    // home: 발급했고 아직 쓰지 않은 sessionId
    this.issuedIds = new Set()
    this.pushTimer = null
    this.aliveTimer = setInterval(() => this._checkLinks(), ALIVE_CHECK_MS)
    this.aliveTimer.unref()
    // 앞의 pbridged 가 적은 상태는 지금 확인한 것이 아니다
    for (const card of this._unsettled()) this._markUnknown(card)
  }

  stop() {
    clearInterval(this.aliveTimer)
    clearInterval(this.pushTimer)
  }

  // ---- home: 기록 ----

  // 등록한 컴퓨터에 띄웠고 끝난 것을 확인하지 못한 세션. homeId 를 주면 그 컴퓨터의 것만
  _unsettled(homeId = null) {
    return listRemoteStates(this.dir).filter(({ state, remote }) => isRunningState(state) && (homeId == null || remote.homeId == homeId))
  }

  _ownCard(homeId, sessionId) {
    const card = this._findOwn(sessionId)
    if (card.remote.homeId != homeId) throw cardNotFound(sessionId)
    return card
  }

  // 이 컴퓨터가 homeId 에 띄운 카드 세션의 이쪽 폴더. pbridge remote exec --home 이 쓴다(execs.mjs)
  folderOf(homeId, sessionId) {
    return this._ownCard(homeId, sessionId).cwd
  }

  // 이 컴퓨터에서 도는 카드 세션을 띄운 컴퓨터의 home_id
  launcherOf(sessionId) {
    return findCard(this.dir, sessionId).launchedBy
  }

  _findOwn(sessionId) {
    const card = isSessionId(sessionId) && fs.existsSync(statePathOf(this.dir, sessionId)) ? readState(this.dir, sessionId) : null
    if (!card?.remote) throw cardNotFound(sessionId)
    return card
  }

  _markUnknown(card) {
    if (card.state == 'unknown' && card.status == null && card.pid == null && card.detail == null) return
    writeState(this.dir, { ...card, pid: null, status: null, state: 'unknown', detail: null })
  }

  _fail(sessionId, detail) {
    const card = readState(this.dir, sessionId)
    writeState(this.dir, { ...card, pid: null, status: null, state: 'failed', exitReason: 'error', detail: String(detail).slice(0, DETAIL_MAX), endedAt: Date.now() })
    fs.rmSync(turnPathOf(this.dir, sessionId), { force: true })
  }

  // 상대의 대화 기록 줄을 이쪽 파일에 옮긴다. 이쪽 파일의 cwd 는 이쪽의 폴더다: uk 의 recover 가 마지막 줄의 cwd 에서 이어 간다.
  // 상대 파일에서 읽은 위치(offset)와 이쪽 파일의 크기(size)를 기록에 함께 적는다. 줄을 쓴 뒤 기록하기 전에 pbridged 가 끝났으면
  // 파일이 size 보다 크므로, 다음에 쓸 때 size 로 잘라 같은 줄이 두 번 남지 않게 한다
  _appendTranscript(card, { offset, next, text }) {
    const { transcript } = card.remote
    if (offset != transcript.offset) return card
    const lines = text.trimEnd().split('\n').map((line) => JSON.stringify({ ...JSON.parse(line), cwd: card.cwd }))
    const data = Buffer.from(`${lines.join('\n')}\n`, 'utf8')
    const fd = openPrivateFile(card.transcriptPath, 'a')
    try {
      // Windows 는 추가 모드로 연 fd 의 ftruncate 를 EPERM 으로 거절하므로 경로로 자른다
      fs.truncateSync(card.transcriptPath, Math.min(transcript.size, fs.fstatSync(fd).size))
      fs.writeFileSync(fd, data)
    } finally {
      fs.closeSync(fd)
    }
    const saved = { ...card, remote: { ...card.remote, transcript: { offset: next, size: transcript.size + data.length } } }
    writeState(this.dir, saved)
    return saved
  }

  // 상대가 보낸 상태(state)와 대화 기록의 줄(transcript). 상대는 끝난 상태를 대화 기록 다음에 보낸다
  _receiveUpdate(homeId, { sessionId, transcript, state }) {
    const card = this._ownCard(homeId, sessionId)
    // 끝난 상태를 이미 적었으면 응답이 전달되지 않아 다시 온 것이다
    if (!isRunningState(card.state)) return { offset: card.remote.transcript.offset }
    const appended = transcript ? this._appendTranscript(card, transcript) : card
    if (state) {
      const remote = { ...appended.remote, name: this.hub.computerOf(homeId).entry.name, cwd: state.cwd, confirmedAt: Date.now(), lastState: state.state, daemonPid: process.pid }
      writeState(this.dir, { ...appended, ...pick(state, MIRRORED_FIELDS), remote })
      if (!isRunningState(state.state)) fs.rmSync(turnPathOf(this.dir, sessionId), { force: true })
    }
    return { offset: appended.remote.transcript.offset }
  }

  // ---- home: 띄우기 · 멈추기 ----

  // 띄울 세션의 id. 요청한 세션이 고르게 하면 다른 세션의 id 를 넣어 그 세션의 기록을 만들거나 바꿀 수 있다.
  // 따로 먼저 내는 이유는 launch 의 답을 받지 못한 pbridge card launch 가 이 id 로 기록을 찾기 때문이다
  issueSessionId() {
    ensureCardsDir(this.dir)
    const sessionId = newSessionId(this.dir)
    this.issuedIds.add(sessionId)
    return { sessionId }
  }

  // 기록을 먼저 만들고 보낸다. 보낸 뒤 답을 받지 못하면 실패로 적지 않고 unknown 으로 둔다(confirmed 거짓).
  // 다시 연결되면 card.settle 이 그 세션이 있는지 물어 상태를 맞춘다. 상대가 승인을 기다리는 동안에도 confirmed 는 거짓이다
  // caller 는 띄우는 세션이다. 조상과 제한은 두 쪽이 각자 적고, 요청의 확인은 상대가 한다
  async launch({ remote, sessionId, request, timeoutMs }, caller) {
    const deadline = Date.now() + timeoutMs
    if (!this.issuedIds.delete(sessionId)) throw new RpcError('CARD_REFUSED', `${sessionId} was not issued for a new card session. Nothing ran.`)
    const previous = await readPrevious(this.dir, request)
    const service = checkRequest(request, previous)
    const computer = previous ? this.hub.computerOf(previous.remote.homeId, previous.remote.name) : this.hub.computerNamed(remote)
    const { name, home_id: homeId, host_id: host, paths } = computer.entry
    const cwd = mapPath(paths, request.cwd)
    ensureCardsDir(this.dir)
    writeState(this.dir, {
      ...newCardState({ dir: this.dir, sessionId, request, service, previous }),
      host,
      state: 'unknown',
      status: null,
      remote: { name, homeId, cwd, confirmedAt: null, lastState: null, daemonPid: process.pid, transcript: { offset: 0, size: 0 } },
    })
    const notice = recordCardSession(this.config, { sessionId, request, service, previous, caller, home: homeId })
    // between-turns 명령은 이쪽에서 실행한다. homeBetweenTurns 는 상대에서 승인하는 쪽에 보여 줄 값이다
    const { betweenTurns, ...sent } = request
    const params = { ...sent, sessionId, service: previous ? null : service, cwd, hasBetweenTurns: betweenTurns != null, homeBetweenTurns: betweenTurns }
    this.launching.add(sessionId)
    try {
      await computer.callWithin('card.launch', params, { deadline, isDurable: true, caller: this.hub.outgoingCaller(caller) })
      // 답을 기다리는 동안 연결이 바뀌었으면 상대가 상태를 보내던 것도 끊겼다
      const card = this._findOwn(sessionId)
      if (isWaitingForApproval(card)) return { sessionId, confirmed: false, notice }
      if (card.state == 'unknown') this._settleLater(homeId, 0)
      return { sessionId, confirmed: true, notice }
    } catch (err) {
      if (err.code == 'REMOTE_RESULT_UNKNOWN') {
        this._settleLater(homeId)
        return { sessionId, confirmed: false, notice }
      }
      // 상대가 띄우다가 실패한 것이면 상대에 기록이 있을 수 있다. 그 기록의 상태를 따른다
      if (err.code == 'INTERNAL_ERROR') this._settleLater(homeId, 0)
      else this._fail(sessionId, UNSENT_CODES.includes(err.code) ? 'remote_unreachable' : err.message)
      if (err.code == 'METHOD_NOT_FOUND') throw new RpcError(err.code, `peer-bridge on ${name} cannot run card sessions for another computer. Upgrade peer-bridge there and run "pbridge daemon stop" on it.`)
      throw err
    } finally {
      this.launching.delete(sessionId)
    }
  }

  // 상대가 멈춘 뒤의 기록을 낸다. 연결하지 못하면 기록을 바꾸지 않고 실패한다
  async requestStop(sessionId, { caller, signal, onWaiting }) {
    const { remote } = this._findOwn(sessionId)
    const computer = this.hub.computerOf(remote.homeId, remote.name)
    const deadline = Date.now() + SETTLE_TIMEOUT_MS + STOP_WAIT_MS + UPDATE_TIMEOUT_MS
    await computer.ensureConnected()
    // 상대가 그 세션을 받지 않았으면 여기서 끝난 상태가 된다
    await this._settle(computer, sessionId)
    if (isRunningState(this._findOwn(sessionId).state)) await computer.callWithin('card.stop', { sessionId }, { deadline, signal, caller: this.hub.outgoingCaller(caller), onWaiting })
    return { sessionId }
  }

  async requestLog({ sessionId, offset }) {
    const { remote } = this._findOwn(sessionId)
    return this.hub.computerOf(remote.homeId, remote.name).callWithin('card.log', { sessionId, offset }, { deadline: Date.now() + UPDATE_TIMEOUT_MS })
  }

  // 상대가 데몬을 멈춰 자동으로 다시 연결하지 않는 상태(stopped)면 이 요청이 연결한다
  async connect(sessionId) {
    const { remote } = this._findOwn(sessionId)
    await this.hub.computerOf(remote.homeId, remote.name).ensureConnected()
    return { connected: true }
  }

  // ---- home: 연결 상태 ----

  handleLinked(homeId) {
    this._settleAll(homeId)
  }

  handleUnlinked(homeId) {
    for (const [sessionId, watch] of this.watches) if (watch.homeId == homeId) this.watches.delete(sessionId)
    for (const card of this._unsettled(homeId)) this._markUnknown(card)
  }

  // 끝나지 않은 세션마다 상대에 묻는다. 상대는 이쪽이 받은 곳(offset) 뒤의 대화 기록과 지금 상태를 보내기 시작한다
  async _settle(computer, sessionId) {
    const card = this._findOwn(sessionId)
    const { received } = await computer.requestNow('card.settle', { sessionId, offset: card.remote.transcript.offset }, SETTLE_TIMEOUT_MS)
    if (received) return
    // 한 번 확인한 세션이 상대에 없으면 상대의 기록이 지워진 것이다
    if (isRunningState(this._findOwn(sessionId).state)) this._fail(sessionId, card.remote.confirmedAt ? 'session_not_found' : 'launch_not_received')
  }

  async _settleAll(homeId) {
    const computer = this.hub.computers.get(homeId)
    if (!computer?.isConnected) return
    for (const { sessionId } of this._unsettled(homeId)) {
      if (this.launching.has(sessionId)) continue
      try {
        await this._settle(computer, sessionId)
      } catch (err) {
        // 연결이 끊겼으면 다음 연결에서 다시 묻는다. 상대가 이 요청을 모르는 옛 판이면 다시 물어도 같다
        if (err.code != 'METHOD_NOT_FOUND') this._settleLater(homeId)
        return
      }
    }
  }

  _settleLater(homeId, delayMs = SETTLE_RETRY_MS) {
    setTimeout(() => !this.hub.isStopping && this._settleAll(homeId), delayMs).unref()
  }

  _checkLinks() {
    const homes = new Set(this._unsettled().map(({ remote }) => remote.homeId))
    for (const homeId of homes) {
      const computer = this.hub.computers.get(homeId)
      if (computer?.isConnected) computer.closeIfDead()
    }
  }

  // ---- home: between-turns ----

  // 상대의 세션이 턴을 마칠 때마다 seq 를 하나씩 늘려 묻는다. 결과를 파일에 적은 뒤에 보내고, 같은 seq 를 다시 물으면 다시 실행하지 않고
  // 그 결과를 낸다. uk inbox --turn 은 낸 코멘트를 전달한 것으로 적으므로, 다시 실행하면 그 코멘트를 잃는다
  async _answerBetweenTurns(homeId, { sessionId, seq }, { signal }) {
    const card = this._ownCard(homeId, sessionId)
    if (!card.betweenTurns) throw new RpcError('INVALID_PARAMS', `Card session ${card.shortId} has no between-turns command`)
    const file = turnPathOf(this.dir, sessionId)
    const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
    if (saved?.seq == seq) return saved.result
    const current = this.turns.get(sessionId)
    const turn = current?.seq == seq ? current : this._startTurn(card, seq)
    signal.addEventListener('abort', () => turn.cancel(), { once: true })
    return turn.promise
  }

  _startTurn({ sessionId, betweenTurns, betweenTurnsTimeoutSec, cwd }, seq) {
    const control = { isCancelled: false, stop: null }
    const env = { ...inheritedEnv(), UK_SESSION_ID: sessionId, UK_EXECUTOR: CARD_EXECUTOR, PBRIDGE_SESSION: sessionId }
    const onStart = (stop) => {
      control.stop = stop
    }
    const run = async () => {
      const result = await runBetweenTurns({ argv: betweenTurns, cwd, env, timeoutSec: betweenTurnsTimeoutSec, onStart })
      this.turns.delete(sessionId)
      if (control.isCancelled) throw new RpcError('ABORTED', 'The between-turns command was cancelled')
      writePrivateJson(turnPathOf(this.dir, sessionId), { seq, result })
      return result
    }
    const cancel = () => {
      if (control.isCancelled) return
      control.isCancelled = true
      control.stop?.('SIGTERM')
    }
    const turn = { seq, cancel, promise: run() }
    this.turns.set(sessionId, turn)
    return turn
  }

  // ---- 실행하는 쪽 ----

  async _runLaunch(homeId, { sessionId, ...request }, ctx) {
    if (this.refused.has(sessionId)) throw new RpcError('CARD_REFUSED', 'That launch was already reported as not received')
    // 그 컴퓨터가 이미 띄웠거나 띄우는 중인 세션이면 같은 요청이 다시 온 것이다(응답이 전달되지 않았다)
    const starting = this.starting.get(sessionId)
    if (starting?.homeId == homeId) await starting.promise
    else if (!this._findLaunched(homeId, sessionId)) await this._startLaunch(homeId, sessionId, request, ctx)
    await this._watch(homeId, sessionId, 0)
    return { received: true }
  }

  async _startLaunch(homeId, sessionId, { hasBetweenTurns, homeBetweenTurns = null, ...request }, { caller, waitsFor }) {
    assertNewSessionId(this.config, sessionId)
    if (this.starting.has(sessionId)) throw new RpcError('CARD_REFUSED', `A session ${sessionId} already exists. Nothing ran.`)
    // 이 데몬이 시작한 뒤에 설치한 서비스도 찾는다
    const config = getConfig({ homeDir: this.config.homeDir })
    const promise = launchCard({ ...request, betweenTurns: null }, config, { sessionId, launchedBy: homeId, hasRemoteBetweenTurns: hasBetweenTurns, homeBetweenTurns, caller, waitsFor })
    this.starting.set(sessionId, { homeId, promise })
    try {
      await promise
    } finally {
      this.starting.delete(sessionId)
    }
  }

  _findLaunched(homeId, sessionId) {
    const hasState = isSessionId(sessionId) && fs.existsSync(statePathOf(this.dir, sessionId))
    return hasState && readState(this.dir, sessionId).launchedBy == homeId
  }

  async _runStop(sessionId) {
    const stopped = await stopCard(this.dir, findCard(this.dir, sessionId))
    // 답하기 전에 끝난 상태를 보내, 응답을 받은 home 의 기록이 이미 stopped 이게 한다
    await this._push(sessionId)
    return { state: stopped.state }
  }

  async _answerSettle(homeId, { sessionId, offset }) {
    // 띄우는 중이면 상태 파일이 생기거나 실패한 것을 본 뒤에 답한다
    await Promise.allSettled([this.starting.get(sessionId)?.promise])
    if (!fs.existsSync(statePathOf(this.dir, sessionId))) {
      this.refused.add(sessionId)
      return { received: false }
    }
    await this._watch(homeId, sessionId, offset)
    return { received: true }
  }

  // 그 세션의 상태와 offset 뒤의 대화 기록을 한 번 보내고, 끝날 때까지 바뀔 때마다 보낸다
  _watch(homeId, sessionId, offset) {
    this.watches.set(sessionId, { homeId, offset, sent: null, pushing: null })
    this.pushTimer ??= setInterval(() => this._pushAll(), PUSH_INTERVAL_MS)
    return this._push(sessionId)
  }

  _pushAll() {
    if (this.watches.size == 0) {
      clearInterval(this.pushTimer)
      this.pushTimer = null
    }
    for (const [sessionId, watch] of this.watches) if (!watch.pushing) this._push(sessionId)
  }

  // 앞의 보내기가 끝난 뒤에 지금 상태를 보낸다
  async _push(sessionId) {
    const watch = this.watches.get(sessionId)
    if (!watch) return
    const sending = this._sendAfter(watch.pushing, sessionId, watch)
    watch.pushing = sending
    await sending
    if (watch.pushing === sending) watch.pushing = null
  }

  async _sendAfter(previous, sessionId, watch) {
    await previous
    await this._send(sessionId, watch)
  }

  async _send(sessionId, watch) {
    const computer = this.hub.computers.get(watch.homeId)
    const update = (params) => computer.requestNow('card.update', { sessionId, ...params }, UPDATE_TIMEOUT_MS)
    try {
      // 상태를 먼저 읽는다. 감독 프로세스는 대화 기록을 쓴 뒤 끝난 상태를 쓰므로, 끝난 상태를 읽었으면 그 뒤에 읽는 대화 기록이 전부다
      const written = readState(this.dir, sessionId)
      // 아직 확인할 상태가 없다. 다음 간격에 보낸다
      if (isStarting(written)) return
      const card = await observedState(this.dir, written)
      const state = { cwd: card.cwd, ...pick(card, MIRRORED_FIELDS) }
      for (;;) {
        const { text, next } = readLines(card.transcriptPath, watch.offset)
        if (!text) break
        watch.offset = (await update({ transcript: { offset: watch.offset, next, text } })).offset
      }
      const encoded = JSON.stringify(state)
      if (encoded != watch.sent) await update({ state })
      watch.sent = encoded
      if (!isRunningState(card.state)) this._unwatch(sessionId, watch)
    } catch (err) {
      // home 에 그 기록이 없으면 보낼 곳이 없다. 끊긴 연결은 handleUnlinked 가 정리하고, 그 밖의 실패는 다음 간격에 다시 보낸다
      if (err.code == 'CARD_NOT_FOUND') this._unwatch(sessionId, watch)
    }
  }

  _unwatch(sessionId, watch) {
    if (this.watches.get(sessionId) === watch) this.watches.delete(sessionId)
  }

  // 감독 프로세스가 물은 것을 그 세션을 띄운 컴퓨터에 넘긴다. 연결이 없으면 새로 연결하지 않고 실패한다: 상대 사용자가 멈춘 데몬을
  // 되살리지 않아야 하고, 끊긴 연결은 computer.mjs 가 다시 잇는다
  async _askBetweenTurns({ sessionId, seq }, { signal }) {
    const card = findCard(this.dir, sessionId)
    const computer = this.hub.computerOf(card.launchedBy)
    if (!computer.isConnected) throw new RpcError('REMOTE_NOT_CONNECTED', `${computer.entry.name} is not connected`)
    const timeoutMs = card.betweenTurnsTimeoutSec * 1000 + BETWEEN_TURNS_GRACE_MS + UPDATE_TIMEOUT_MS
    return computer.callWithin('card.between_turns', { sessionId, seq }, { deadline: Date.now() + Math.min(timeoutMs, MAX_TIMER_MS), signal })
  }

  // ---- 요청 나누기 ----

  // 로컬 소켓에서 온 remote.card_*
  async handle(method, params, ctx) {
    switch (method) {
      case 'remote.card_new_id':
        return this.issueSessionId()
      case 'remote.card_launch':
        return this._withUsageCode(() => this.launch(params, ctx.caller))
      case 'remote.card_stop':
        return this.requestStop(params.sessionId, ctx)
      case 'remote.card_log':
        return this.requestLog(params)
      case 'remote.card_connect':
        return this.connect(params.sessionId)
      case 'remote.card_between_turns':
        return this._askBetweenTurns(params, ctx)
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`)
    }
  }

  // 등록한 컴퓨터에서 온 card.*
  async answer(homeId, method, params, ctx) {
    switch (method) {
      case 'card.launch':
        return this._withUsageCode(() => this._runLaunch(homeId, params, ctx))
      case 'card.stop':
        return this._runStop(params.sessionId)
      case 'card.log':
        return this.hub.broker.readCardLog(params)
      case 'card.settle':
        return this._answerSettle(homeId, params)
      case 'card.update':
        return this._receiveUpdate(homeId, params)
      case 'card.between_turns':
        return this._answerBetweenTurns(homeId, params, ctx)
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`)
    }
  }

  // 인자 오류는 두 연결을 지나도 pbridge card 의 종료 코드 2 가 되어야 한다
  async _withUsageCode(run) {
    try {
      return await run()
    } catch (err) {
      throw err instanceof CardUsageError ? new RpcError('CARD_USAGE', err.message) : err
    }
  }
}
