import { RpcError, nowIso } from '../protocol.mjs'
import { RequestExchange } from './exchange.mjs'
import { dialLink } from './link.mjs'
import { toRemoteMessage } from './outbound.mjs'

// 등록한 컴퓨터 하나의 연결 상태. 연결을 거는 쪽(entry.connect 가 있다)이면 끊길 때마다 다시 연결하고,
// 보내지 못한 답장을 보관했다가 다시 연결되면 보낸다.
// state: connected · connecting · disconnected · stopped(상대 사용자가 데몬을 멈췄다) · rejected(상대가 등록을 풀었다) ·
//   paused(이쪽 사용자가 remote.disconnect 로 연결을 끊었다. 등록 파일의 is_paused).
// stopped · rejected 에서는 자동으로 다시 연결하지 않고, 새 요청이 있을 때 한 번 시도한다.
// paused 에서는 remote.connect 를 받을 때까지 새 요청도 상대가 건 연결도 거절한다
export const DIAL_TIMEOUT_MS = 15_000
const RETRY_FIRST_MS = 1000
const RETRY_MAX_MS = 60_000
// 연결이 이보다 오래 이어졌으면 다음 재시도 간격을 처음부터 센다
const STABLE_LINK_MS = 10_000
// 답을 기다리지 않는 message.send 의 제한 시간(연결 시간을 더한 값). Claude Code 훅의 제한 시간 20초보다 짧다
const SEND_TIMEOUT_MS = 18_000
const TURN_DEFAULT_TIMEOUT_MS = 180_000
// 워커 턴의 제한 시간이 지난 뒤 상대가 그 결과를 보낼 때까지의 여유
const TURN_MARGIN_MS = 5000
const REPLY_KEEP_MS = 24 * 60 * 60_000

// 상대 사용자가 remote.disconnect 로 이 컴퓨터와의 연결을 끊었을 때의 이유. 시작 줄의 거절(hub.mjs)도 같은 글을 쓴다
export const PAUSED_THERE = 'the user of that computer disconnected this one'

const isQuietState = (state) => ['stopped', 'rejected', 'paused'].includes(state)

export class RemoteComputer {
  // identity() 는 시작 줄에 넣을 이쪽의 home_id · boot_id 등이다
  // onLinked · onUnlinked 는 쓸 수 있는 연결이 생겼을 때와 없어졌을 때 불린다
  // onChanged 는 describe() 의 state · last_error · next_retry_at 이 바뀔 때마다 불린다
  // callerOf(id) 는 세션 id 로 상대에 보낼 caller 를 만든다
  constructor({ entry, broker, identity, callerOf, onRequest, onLinked, onUnlinked, onChanged }) {
    this.entry = entry
    this.onLinked = onLinked
    this.onUnlinked = onUnlinked
    this.onChanged = onChanged
    this.broker = broker
    this.db = broker.db
    this.identity = identity
    this.callerOf = callerOf
    this.exchange = new RequestExchange({ onRequest, onBye: (reason) => this._handleBye(reason) })
    this.link = null
    this.state = entry.is_paused ? 'paused' : 'disconnected'
    this.lastError = null
    this.lastConnectedAt = null
    this.linkedAt = 0
    this.dialing = null
    this.retryTimer = null
    this.retryMs = RETRY_FIRST_MS
    // 다음 자동 재연결 시각(ms). 예약한 것이 없으면 null
    this.nextRetryAt = null
    this.isStopped = false
    // 진행 중인 연결 시도를 거두는 함수
    this.abortDial = () => {}
    this.isFlushing = false
    // 앞의 pbridged 가 보내는 중에 끝난 메시지. 상대가 받았는지 알 수 없다
    for (const row of this.db.listRemoteMessages(entry.name, 'sending')) this.db.updateMessageStatus(row.msg_id, 'unknown', 'REMOTE_RESULT_UNKNOWN')
  }

  // 자동으로 다시 연결하지 않는 상태
  get isQuiet() {
    return isQuietState(this.state)
  }

  get isConnected() {
    return this.link != null
  }

  start() {
    if (this.entry.connect && !this.isPaused) this._dialInBackground()
  }

  get isPaused() {
    return this.state == 'paused'
  }

  _setState(state, lastError) {
    this.state = state
    this.lastError = lastError
    this.onChanged()
  }

  _cancelRetry() {
    clearTimeout(this.retryTimer)
    this.nextRetryAt = null
  }

  // 이쪽 사용자가 연결을 끊는다. 상대에는 이유를 알려, 기다리던 요청이 바로 끝나게 한다
  pause() {
    this._setState('paused', null)
    this._cancelRetry()
    this.abortDial()
    this.link?.send({ jsonrpc: '2.0', method: 'link.bye', params: { reason: 'paused' } })
    this.exchange.failAll('the user of this computer disconnected it')
    this.link?.close()
  }

  // pause 를 푼다. 연결을 거는 쪽이면 부르는 쪽이 이어서 ensureConnected 를 부르고, 받는 쪽이면 상대가 다음 재시도에 연결한다
  resume() {
    this.retryMs = RETRY_FIRST_MS
    if (this.isPaused) this._setState('disconnected', null)
  }

  stop({ announce }) {
    this.isStopped = true
    this.abortDial()
    this._cancelRetry()
    if (announce) this.link?.send({ jsonrpc: '2.0', method: 'link.bye', params: { reason: 'daemon_stop' } })
    this.exchange.stop()
    this.link?.close()
  }

  describe() {
    this._expireReplies()
    const { name, home_id, self_name, platform, paths, connect } = this.entry
    return {
      name,
      home_id,
      state: this.state,
      last_connected_at: this.lastConnectedAt,
      last_error: this.lastError,
      next_retry_at: this.nextRetryAt && new Date(this.nextRetryAt).toISOString(),
      queued_replies: this._queuedReplies().length,
      can_dial: Boolean(connect),
      self_name,
      platform,
      paths,
    }
  }

  // 시작 줄을 마친 연결을 쓴다
  attach(link, bootId) {
    link.onClose = () => this._handleClose(link)
    const previous = this.link
    this._cancelRetry()
    this.link = link
    this.lastConnectedAt = nowIso()
    this._setState('connected', null)
    this.linkedAt = Date.now()
    previous?.close()
    this.exchange.attach(link, bootId)
    if (!link.isOpen) return this._handleClose(link)
    this._flushReplies()
    this.onLinked()
  }

  _handleClose(link) {
    this.exchange.detach(link)
    if (this.link !== link) return
    this.link = null
    this.onUnlinked()
    if (Date.now() - this.linkedAt > STABLE_LINK_MS) this.retryMs = RETRY_FIRST_MS
    if (isQuietState(this.state)) return
    this._scheduleRetry()
    // 상대가 연결을 끊었으면(_handleBye) 그 이유를 둔다
    this._setState('disconnected', this.state == 'disconnected' ? this.lastError : 'The connection closed.')
  }

  // reason 이 paused 이면 상대 사용자가 연결만 끊은 것이다. 언제 다시 받을지 알려 주지 않으므로 평소의 간격으로 다시 시도한다.
  // 그 밖은 pbridge daemon stop 이다. 다시 연결하면 그 데몬이 다시 뜨므로 새 요청이 있을 때까지 연결하지 않는다
  _handleBye(reason) {
    const isPausedThere = reason == 'paused'
    const why = isPausedThere ? PAUSED_THERE : 'pbridged on that computer was stopped'
    this._setState(isPausedThere ? 'disconnected' : 'stopped', `${why}.`)
    this.exchange.failAll(why)
    this.link?.close()
  }

  closeIfDead() {
    return this.exchange.closeIfDead(this.link)
  }

  _scheduleRetry() {
    if (this.isStopped || !this.entry.connect) return
    clearTimeout(this.retryTimer)
    this.nextRetryAt = Date.now() + this.retryMs
    this.retryTimer = setTimeout(() => this._dialInBackground(), this.retryMs)
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS)
  }

  // 실패한 이유는 lastError 에 남는다
  async _dialInBackground() {
    if (this.isStopped) return
    try {
      await this.ensureConnected()
    } catch (err) {
      if (!(err instanceof RpcError)) this._setState(this.state, err.message)
    }
  }

  // 연결이 없으면 한 번 시도한다. 이미 시도하는 중이면 그 결과를 함께 기다린다
  async ensureConnected() {
    if (this.link) return
    if (this.isPaused) throw this._pausedError()
    if (!this.entry.connect) throw this._connectionError('REMOTE_NOT_CONNECTED', `${this.entry.name} is not connected. It connects to this computer by itself`)
    this.dialing ??= this._dial()
    await this.dialing
  }

  async _dial() {
    this._cancelRetry()
    const stateBefore = this.state
    const dialing = new AbortController()
    this.abortDial = () => dialing.abort()
    if (this.isStopped) this.abortDial()
    this._setState('connecting', this.lastError)
    const identity = this.identity()
    try {
      const { link, hello } = await dialLink({
        argv: this.entry.connect.argv,
        identity,
        timeoutMs: DIAL_TIMEOUT_MS,
        signal: dialing.signal,
        opening: (hello) => {
          if (hello.home_id != this.entry.home_id) throw new RpcError('REMOTE_NOT_REGISTERED', 'That destination is now a different PBRIDGE_HOME. Register it again with "pbridge remote add".')
          return { op: 'attach', home_id: identity.home_id, key: this.entry.key, boot_id: identity.boot_id }
        },
      })
      if (this.isStopped || this.isPaused) link.close()
      if (this.isPaused) throw this._pausedError()
      if (this.isStopped) return
      this.attach(link, hello.boot_id)
    } catch (err) {
      if (this.isPaused) throw this._pausedError()
      const next = this._stateAfterFailure(stateBefore, err)
      if (!isQuietState(next)) this._scheduleRetry()
      this._setState(next, err.message)
      throw this._connectionError(err.code || 'REMOTE_UNREACHABLE', `Cannot connect to ${this.entry.name}: ${err.message}`)
    } finally {
      this.dialing = null
      // 맺은 연결까지 닫는 신호다. 남겨 두면 pause · stop 이 link.bye 를 보내기 전에 연결이 닫혀 상대가 이유를 받지 못한다
      this.abortDial = () => {}
    }
  }

  _stateAfterFailure(stateBefore, { code }) {
    if (code == 'REMOTE_NOT_REGISTERED') return 'rejected'
    // 상대 사용자가 연결을 다시 허용하면 이쪽의 재시도로 연결된다
    if (code == 'REMOTE_PAUSED') return 'disconnected'
    return isQuietState(stateBefore) ? stateBefore : 'disconnected'
  }

  _pausedError() {
    return this._connectionError('REMOTE_PAUSED', `${this.entry.name} was disconnected on this computer. Connect it again with "pbridge remote connect ${this.entry.name}"`)
  }

  _connectionError(code, message) {
    const data = { remote: this.entry.name, last_error: this.lastError, last_connected_at: this.lastConnectedAt }
    const detail = data.last_connected_at ? `last connected ${data.last_connected_at}` : 'not connected since this pbridged started'
    return new RpcError(code, `${message} (${detail}).`, data)
  }

  // 상대에서 승인을 기다린다는 것을 부른 쪽에 알릴 때 이 컴퓨터의 이름을 붙인다
  _waitingOf(onWaiting) {
    return onWaiting && ((approval) => onWaiting({ ...approval, computer: this.entry.name }))
  }

  // 아래 네 함수의 caller 는 상대에 보낼 모양이다(hub.outgoingCaller).
  // 상대의 메서드 하나를 실행한다. 로컬 클라이언트가 연결을 끊으면(ctx.signal) 상대의 실행도 취소한다
  async call(method, params, { timeoutMs, ctx, caller }) {
    await this.ensureConnected()
    return this.exchange.request(method, params, { timeoutMs, signal: ctx.signal, onPush: ctx.push, onSubscribed: ctx.onUnsubscribe, onWaiting: this._waitingOf(ctx.onWaiting), caller })
  }

  // 연결이 없으면 연결하고, deadline(ms)까지 응답을 기다린다. isDurable 은 exchange.mjs 의 것과 같다
  async callWithin(method, params, { deadline, signal = null, isDurable = false, caller = null, onWaiting = null }) {
    await this.ensureConnected()
    return this.exchange.request(method, params, { timeoutMs: Math.max(1, deadline - Date.now()), signal, isDurable, caller, onWaiting: this._waitingOf(onWaiting) })
  }

  // 지금 연결에만 보낸다. 그 연결이 끊기면 다시 보내지 않고 실패한다
  async requestNow(method, params, timeoutMs) {
    if (!this.link) throw this._connectionError('REMOTE_NOT_CONNECTED', `${this.entry.name} is not connected`)
    return this.exchange.request(method, params, { timeoutMs, link: this.link })
  }

  // 상대의 등록 항목도 지운다. 지웠으면 참이다
  async requestUnpair(timeoutMs) {
    try {
      await this.exchange.request('remote.unpair', {}, { timeoutMs, link: this.link })
      return true
    } catch {
      return false
    }
  }

  // broker.sendMessage 의 전달 단계. 답장은 연결이 없으면 보관하고, 그 밖의 메시지는 이유와 함께 실패한다.
  // 상대가 받았는지 모르면 실패로 적지 않고 delivery_status 를 unknown 으로 낸다
  // waitsForTurn 이면 상대의 워커가 턴을 마칠 때까지(turnTimeoutMs) 응답을 기다린다
  async deliver({ row, skipGuards, waitsForTurn, turnTimeoutMs, signal, onWaiting, caller }) {
    const isReply = this._isReply(row)
    if (isReply && this.state != 'rejected' && (!this.link || this._queuedReplies().length > 0)) return this._queueReply(row, caller)
    const message = {
      ...toRemoteMessage(this.broker, row, skipGuards),
      ...(waitsForTurn ? { await_delivery: true } : {}),
      ...(turnTimeoutMs ? { timeout_ms: turnTimeoutMs } : {}),
    }
    const turnMs = DIAL_TIMEOUT_MS + (turnTimeoutMs || TURN_DEFAULT_TIMEOUT_MS) + TURN_MARGIN_MS
    const deadline = Date.now() + (waitsForTurn ? turnMs : SEND_TIMEOUT_MS)
    try {
      await this.ensureConnected()
      const receipt = await this.exchange.request('message.send', message, { timeoutMs: Math.max(1, deadline - Date.now()), signal, isDurable: true, caller, onWaiting: this._waitingOf(onWaiting) })
      return this._recordReceipt(row, receipt)
    } catch (err) {
      const isUndecided = err.code == 'REMOTE_RESULT_UNKNOWN' || err.code == 'ABORTED'
      // 같은 msg_id 는 상대가 한 번만 받으므로 답장은 다시 보내도 된다
      if (isReply && (isUndecided || err.code == 'REMOTE_UNREACHABLE')) return this._queueReply(row, caller)
      if (!isUndecided) {
        this._recordDelivery(row, 'failed', err.message)
        throw err
      }
      this._recordDelivery(row, 'unknown', err.message)
      return { ok: false, delivery_status: 'unknown', channel: 'remote', target_state: 'unknown', message: err.message }
    }
  }

  _recordDelivery(row, status, error = null) {
    this.db.updateMessageStatus(row.msg_id, status, error)
    this.db.insertDelivery({ msg_id: row.msg_id, peer_id: row.to_peer_id, channel: 'remote', status, error })
  }

  // 상대 broker 의 응답. 이쪽 messages 의 delivered 는 「상대 broker 가 받았다」 이고, 상대 안에서의 상태는 delivery_status 로 낸다
  _recordReceipt(row, receipt) {
    const status = receipt.blocked ? 'blocked' : receipt.ok ? 'delivered' : 'failed'
    this._recordDelivery(row, status, receipt.ok ? null : receipt.code || receipt.error || receipt.worker_result?.error || null)
    return receipt
  }

  // 답장인가: kind 가 reply 이거나, 받을 쪽이 같은 스레드로 보낸 적이 있거나, 24시간 안에 답을 바라고 보낸 적이 있다
  // (thread_id 없이 답하는 AI 가 있다)
  _isReply(row) {
    if (row.kind == 'reply') return true
    const separator = row.to_peer_id.indexOf(':')
    const from = { runtime: row.to_peer_id.slice(0, separator), name: row.to_peer_id.slice(separator + 1) }
    if (this.db.hasMessageFrom({ ...from, threadId: row.thread_id })) return true
    return this.db.hasMessageFrom({ ...from, toPeerId: row.from_peer_id, since: new Date(Date.now() - REPLY_KEEP_MS).toISOString() })
  }

  _queuedReplies() {
    return this.db.listRemoteMessages(this.entry.name, 'queued')
  }

  _queueReply(row, caller) {
    if (caller) this.db.insertMessageSender(row.msg_id, caller.id)
    this.db.updateMessageStatus(row.msg_id, 'queued')
    this.db.insertDelivery({ msg_id: row.msg_id, peer_id: row.to_peer_id, channel: 'remote-queue', status: 'queued' })
    if (this.link) this._flushReplies()
    else this._dialInBackground()
    return {
      ok: true,
      delivery_status: 'queued',
      channel: 'remote-queue',
      target_state: 'unknown',
      expires_at: new Date(Date.parse(row.created_at) + REPLY_KEEP_MS).toISOString(),
    }
  }

  _expireReplies() {
    for (const row of this._queuedReplies()) {
      if (Date.parse(row.created_at) + REPLY_KEEP_MS < Date.now()) this._recordDelivery(row, 'expired', 'REMOTE_REPLY_EXPIRED')
    }
  }

  // 등록을 풀 때 보낼 곳이 없어진 답장
  dropReplies() {
    for (const row of this._queuedReplies()) this._recordDelivery(row, 'failed', 'REMOTE_NOT_REGISTERED')
  }

  // 보관한 답장을 오래된 것부터 하나씩 보낸다. 연결이 끊기거나 결과를 모르면 남은 것을 두고 멈춘다. 다음 연결에서 이어 간다
  async _flushReplies() {
    if (this.isFlushing) return
    this.isFlushing = true
    this._expireReplies()
    while (this.link && !this.isStopped) {
      const [row] = this._queuedReplies()
      if (!row) break
      if (!(await this._sendQueued(row))) break
    }
    this.isFlushing = false
  }

  async _sendQueued(row) {
    // 이쪽 broker 의 반복 차단 검사를 이미 지난 메시지다
    const message = toRemoteMessage(this.broker, row, true)
    try {
      const caller = this.callerOf(this.db.getMessageSender(row.msg_id))
      const receipt = await this.exchange.request('message.send', message, { timeoutMs: SEND_TIMEOUT_MS, isDurable: true, caller })
      if (!this.isStopped) this._recordReceipt(row, receipt)
      return true
    } catch (err) {
      if (this.isStopped || ['REMOTE_RESULT_UNKNOWN', 'REMOTE_UNREACHABLE'].includes(err.code)) return false
      this._recordDelivery(row, 'failed', err.message)
      return true
    }
  }
}
