import { RpcError } from '../protocol.mjs'
import { assertApproval } from '../session/approval-request.mjs'

// 승인 요청을 컴퓨터 사이에 알린다. 요청을 기다리는 곳은 확인을 한 컴퓨터 하나이고(daemon/approvals.mjs), 조상 세션이나 사용자가 있는 컴퓨터는
// 그 사본을 목록에 두었다가 답을 그 컴퓨터에 넘긴다. 답할 수 있는 세션인지는 기다리는 컴퓨터가 확인한다.
//   approval.notify   기다리는 쪽 → 알릴 쪽. 알렸으면 told 가 참이다
//   approval.closed   기다리는 쪽 → 알린 쪽. 끝났으므로 목록에서 뺀다
//   approval.answer   알린 쪽 → 기다리는 쪽
// 연결이 끊기면 받은 사본을 버리고, 다시 연결되면 기다리는 쪽이 다시 보낸다(target 'list')
const NOTIFY_TIMEOUT_MS = 15_000
const ANSWER_TIMEOUT_MS = 30_000
// setTimeout 이 받는 가장 긴 시간
const MAX_REMAINING_MS = 2 ** 31 - 1

export class RemoteApprovals {
  constructor(hub) {
    this.hub = hub
    // 기다리는 쪽: 이 요청을 목록에 둔 컴퓨터. id → Set(home_id)
    this.told = new Map()
    // 알린 쪽: 다른 컴퓨터가 기다리는 요청. id → { homeId, record, timer }
    this.received = new Map()
  }

  stop() {
    for (const { timer } of this.received.values()) clearTimeout(timer)
    this.received.clear()
  }

  get _approvals() {
    return this.hub.broker.approvals
  }

  // ---- 기다리는 쪽 ----

  // 연결된 컴퓨터의 세션(sessionId) 또는 사용자(null)에게 알린다. 연결이 없거나 그 세션이 받을 수 없으면 거짓이다
  async tell(homeId, record, sessionId) {
    return this._send(homeId, record, sessionId == null ? { target: 'user' } : { target: 'session', session_id: sessionId })
  }

  async _send(homeId, { id, capability, caller, parents, request, createdAt, expiresAt }, target) {
    const computer = this.hub.computers.get(homeId)
    if (!computer?.isConnected) return false
    const self = this.hub.registry.selfHomeId()
    const outgoing = (session) => ({ ...session, home: session.home ?? self })
    const approval = { id, capability, caller: outgoing(caller), parents: parents.map(outgoing), request, created_at: createdAt, remaining_ms: Date.parse(expiresAt) - Date.now() }
    try {
      const { told } = await computer.requestNow('approval.notify', { ...target, approval }, NOTIFY_TIMEOUT_MS)
      if (!told) return false
    } catch {
      // 연결이 끊겼거나 승인을 모르는 옛 판이다
      return false
    }
    this.told.set(id, (this.told.get(id) ?? new Set()).add(homeId))
    // 알리는 동안 끝났으면 close 가 먼저 지나갔다
    if (!this._approvals.pending.has(id)) this.close(id)
    return true
  }

  close(id) {
    for (const homeId of this.told.get(id) ?? []) this._sendClosed(homeId, id)
    this.told.delete(id)
  }

  async _sendClosed(homeId, id) {
    try {
      await this.hub.computers.get(homeId)?.requestNow('approval.closed', { id }, NOTIFY_TIMEOUT_MS)
    } catch {
      // 연결이 끊겼으면 상대가 이미 버렸다
    }
  }

  // 연결이 끊긴 동안 상대가 버린 사본을 다시 보낸다. 알림은 다시 내지 않는다
  handleLinked(homeId) {
    for (const [id, homes] of this.told) if (homes.has(homeId)) this._send(homeId, this._approvals.pending.get(id).record, { target: 'list' })
  }

  // ---- 알린 쪽 ----

  handleUnlinked(homeId) {
    for (const [id, entry] of this.received) if (entry.homeId == homeId) this._drop(id)
  }

  _drop(id) {
    const entry = this.received.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    this.received.delete(id)
    this._approvals._changed(id)
  }

  has(id) {
    return this.received.has(id)
  }

  _viewOf({ homeId, record }) {
    return this._approvals.viewOf(record, this.hub.nameOf(homeId))
  }

  list() {
    return [...this.received.values()].map((entry) => this._viewOf(entry))
  }

  async answer({ id, approve }, caller) {
    const { homeId } = this.received.get(id)
    return this.hub.computerOf(homeId).callWithin('approval.answer', { id, approve }, { deadline: Date.now() + ANSWER_TIMEOUT_MS, caller: this.hub.outgoingCaller(caller) })
  }

  // 등록한 컴퓨터에서 온 approval.notify · approval.closed
  async receive(homeId, method, params) {
    if (method == 'approval.closed') {
      if (this.received.get(params.id)?.homeId == homeId) this._drop(params.id)
      return { ok: true }
    }
    return { told: await this._receiveNotice(homeId, params) }
  }

  async _receiveNotice(homeId, { target, session_id: sessionId, approval }) {
    const { id, capability, caller, parents, request, created_at: createdAt, remaining_ms: remainingMs } = approval
    assertApproval(approval)
    if (!(remainingMs <= MAX_REMAINING_MS)) throw new RpcError('INVALID_PARAMS', '"remaining_ms" is out of range')
    const known = this.received.get(id)
    if (known && known.homeId != homeId) throw new RpcError('INVALID_PARAMS', `Another computer already sent ${id}`)
    const self = this.hub.registry.selfHomeId()
    const incoming = (session) => ({ ...session, home: session.home == self ? null : session.home })
    const record = { id, capability, caller: incoming(caller), parents: parents.map(incoming), request, createdAt, expiresAt: new Date(Date.now() + remainingMs).toISOString() }
    const entry = { homeId, record, timer: null }
    // 세션이 답하는 명령을 실행할 때 목록에 있어야 하므로 먼저 넣는다
    this._drop(id)
    this.received.set(id, entry)
    entry.timer = setTimeout(() => this._drop(id), Math.max(1, remainingMs))
    this._approvals._changed(id)
    if (target == 'user') this._approvals.tellUser(this._viewOf(entry))
    if (target != 'session' || (await this._approvals.tellSession(sessionId, this._viewOf(entry)))) return true
    this._drop(id)
    return false
  }
}
