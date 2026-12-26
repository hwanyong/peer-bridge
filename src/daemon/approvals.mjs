import { RpcError } from '../protocol.mjs'
import { showUserNotice } from '../runtime/user-notice.mjs'
import { approvalLines, approvalSummary, describeRequest } from '../session/approval-request.mjs'
import { cleanApprovals, newApprovalId, readApproval, writeApproval } from '../session/approval-store.mjs'
import { levelOf } from '../session/permission.mjs'
import { isSessionKey, readSession } from '../session/store.mjs'

// --ask 로 띄운 세션의 요청이 승인을 기다리는 곳(docs/04-session-permissions.md 7절). 요청을 확인한 컴퓨터의 pbridged 가 요청한 쪽의
// 연결을 붙들고 기다리다가, 승인되면 그 요청을 이어서 실행한다. 그래서 승인 하나로 두 번 실행될 수 없다. 기다리는 동안 요청한 쪽이 끝나거나 이
// pbridged 가 멈추면 실행하지 않는다.
// 다른 컴퓨터에 알리고, 다른 컴퓨터에서 받은 요청을 목록에 두는 것은 remote/approvals.mjs 가 한다

// 조상 세션에게 보내는 글에 넣는 프롬프트와 인자의 글자 수. 전체는 pbridge approvals show 가 낸다
const MESSAGE_CHARS = 2000
const NOTICE_CHARS = 200
// 메시지를 받을 수 있는 peer 의 상태
const ACTIVE_STATES = ['starting', 'idle', 'busy', 'waiting']

const ENDINGS = {
  denied: ['SESSION_APPROVAL_DENIED', (id, by) => `${by} denied this request (${id}). Nothing ran. Do not send it again unless you are told to.`],
  expired: ['SESSION_APPROVAL_TIMEOUT', (id) => `Nobody answered this request (${id}) in time. Nothing ran.`],
  cancelled: ['SESSION_APPROVAL_CANCELLED', (id) => `This request (${id}) ended before anyone answered it. Nothing ran.`],
}

export class Approvals {
  constructor({ broker, config }) {
    this.broker = broker
    this.config = config
    // 기다리는 요청. id → { record, finish(state, answeredBy), isCallerConnected() }
    this.pending = new Map()
    this.isStopped = false
    cleanApprovals(config)
  }

  // pbridged 가 멈춘다
  stop() {
    this.isStopped = true
    for (const { finish } of [...this.pending.values()]) finish('cancelled')
  }

  // 승인될 때까지 기다린다. 거절 · 시간 초과 · 취소면 RpcError 다. signal 은 요청한 쪽의 연결이 닫히면 abort 된다. isCallerConnected 는 다른
  // 컴퓨터에서 온 요청이면 그 컴퓨터와 연결되어 있는지 알려 주는 함수다. onWaiting 은 기다리기
  // 시작할 때 { id, computer, remaining_ms } 로 한 번 불린다
  async waitForApproval({ caller, capability, method, params, signal = null, onWaiting = null, isCallerConnected = () => true, timeoutMs = Infinity }) {
    if (signal?.aborted) throw new RpcError('ABORTED', 'The caller is gone')
    if (this.isStopped) throw new RpcError('SESSION_APPROVAL_CANCELLED', 'pbridged is stopping. Nothing ran.')
    const waitMs = Math.max(1, Math.min(timeoutMs, this.config.approvalTimeoutMs))
    const { id, name, home, parents } = caller
    const record = writeApproval(this.config, {
      id: newApprovalId(this.config),
      state: 'pending',
      capability,
      caller: { id, name, home },
      parents,
      request: this._nameTarget(describeRequest(method, params)),
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + waitMs).toISOString(),
      endedAt: null,
      answeredBy: null,
    })
    const answered = this._waitForAnswer(record, { waitMs, signal, isCallerConnected })
    onWaiting?.({ id: record.id, computer: null, remaining_ms: waitMs })
    this._changed(record.id)
    this._notify(record)
    return answered
  }

  // 대상이 세션 id 면(card stop · close <peer_id>) 그 기록의 이름을 붙인다
  _nameTarget(request) {
    const session = isSessionKey(request.target) ? readSession(this.config, request.target) : null
    return session ? { ...request, target: `${session.name} (${request.target})` } : request
  }

  _waitForAnswer(record, { waitMs, signal, isCallerConnected }) {
    return new Promise((resolve, reject) => {
      const save = (state, answeredBy) => {
        try {
          writeApproval(this.config, { ...record, state, answeredBy, endedAt: new Date().toISOString() })
        } catch (err) {
          // 승인을 적지 못했으면 실행하지 않는다. 답한 쪽이 오류를 받고 요청은 계속 기다린다
          if (state == 'approved') throw err
          process.stderr.write(`Cannot record that ${record.id} is ${state}: ${err.message}\n`)
        }
      }
      const finish = (state, answeredBy = null) => {
        save(state, answeredBy)
        clearTimeout(timer)
        signal?.removeEventListener('abort', cancel)
        this.pending.delete(record.id)
        this.broker.remote?.approvals.close(record.id)
        this._changed(record.id)
        if (state == 'approved') return resolve()
        const [code, describe] = ENDINGS[state]
        reject(new RpcError(code, describe(record.id, answeredBy), { approval_id: record.id }))
      }
      const cancel = () => finish('cancelled')
      const timer = setTimeout(() => finish('expired'), waitMs)
      signal?.addEventListener('abort', cancel, { once: true })
      this.pending.set(record.id, { record, finish, isCallerConnected })
    })
  }

  _changed(id) {
    this.broker._emitMonitorEvent('approval.updated', { approval_id: id })
  }

  // 클라이언트에 내는 모양. computer 는 실행할 컴퓨터이고 null 이면 이 컴퓨터다
  viewOf({ id, capability, caller, parents, request, createdAt, expiresAt }, computer = null) {
    const [parent] = parents
    return {
      id,
      capability,
      caller: this.broker._callerHandle(caller),
      started_by: parent ? this.broker._callerHandle(parent) : null,
      computer,
      request,
      created_at: createdAt,
      expires_at: expiresAt,
      remaining_ms: Math.max(0, Date.parse(expiresAt) - Date.now()),
    }
  }

  // 기다리는 요청. 먼저 온 것이 앞이다
  list() {
    const own = [...this.pending.values()].map(({ record }) => this.viewOf(record))
    return [...own, ...(this.broker.remote?.approvals.list() ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  // 답할 수 있는 쪽은 사용자(caller 가 없다)와, 그 기능이 허용된 세션이다. 승인이 필요한 세션과 그 자손은 그 기능이 allow 가 될 수 없으므로
  // (session/caller.mjs 의 createChild) 자기 요청에 답할 수 없다
  async answer({ id, approve }, { caller }) {
    if (typeof approve != 'boolean') throw new RpcError('INVALID_PARAMS', '"approve" must be true or false')
    const entry = this.pending.get(id)
    if (entry) {
      const { capability } = entry.record
      if (caller && levelOf(caller, capability) != 'allow') {
        throw new RpcError('SESSION_NOT_ALLOWED', `${caller.name} may not answer this request: it may not "${capability}" itself. Ask the user or the session that started you.`)
      }
      // 끊긴 동안 요청한 쪽이 요청을 거뒀을 수 있고, 그것은 다시 연결되어야 알 수 있다(remote/exchange.mjs 의 cancel)
      if (approve && !entry.isCallerConnected()) {
        throw new RpcError('REMOTE_NOT_CONNECTED', `The computer that sent ${id} is not connected, so it may have withdrawn the request. Approve it after it reconnects.`)
      }
      const answeredBy = caller ? this.broker._callerHandle(caller) : 'user'
      entry.finish(approve ? 'approved' : 'denied', answeredBy)
      return { id, state: approve ? 'approved' : 'denied', answered_by: answeredBy }
    }
    if (this.broker.remote?.approvals.has(id)) return this.broker.remote.approvals.answer({ id, approve }, caller)
    const ended = readApproval(this.config, id)
    if (ended) throw new RpcError('APPROVAL_ENDED', `${id} already ended: ${ended.state}${ended.answeredBy ? ` by ${ended.answeredBy}` : ''}.`)
    throw new RpcError('APPROVAL_NOT_FOUND', `No request "${id}" is waiting for approval.`)
  }

  // ---- 알림 ----

  // 조상 목록의 앞에서부터, 이 요청에 답할 수 있고 메시지를 받을 수 있는 첫 세션에게 알린다. 없으면 사용자에게 알린다. 알리지 못해도 요청은
  // 목록에 있고 시간이 지나면 거절된다
  async _notify(record) {
    try {
      const { parents } = record
      for (const { id, home } of parents) {
        const isTold = home ? await this.broker.remote?.approvals.tell(home, record, id) : await this.tellSession(id, this.viewOf(record))
        if (isTold) return
      }
      const home = parents.at(-1)?.home
      if (home && (await this.broker.remote?.approvals.tell(home, record, null))) return
      this.tellUser(this.viewOf(record))
    } catch (err) {
      process.stderr.write(`Cannot notify about ${record.id}: ${err.message}\n`)
    }
  }

  tellUser(view) {
    showUserNotice(this.config, { title: 'peer-bridge: approval needed', text: `${approvalSummary(view).slice(0, NOTICE_CHARS)}\npbridge approvals show ${view.id}` })
  }

  // 이 컴퓨터의 세션에게 메시지를 보낸다. 보냈으면 참이다. 카드 세션은 메시지를 받는 메서드가 없다
  async tellSession(sessionId, view) {
    const record = isSessionKey(sessionId) ? readSession(this.config, sessionId) : null
    if (record && (record.endedAt || record.kind == 'card' || levelOf(record, view.capability) != 'allow')) return false
    this.broker.closeEndedPeers()
    const peer = this.broker.db.getPeer(sessionId) ?? this.broker.db.getPeerBySession(null, sessionId)
    if (!peer || !ACTIVE_STATES.includes(peer.state)) return false
    const body = [
      'A session you started, or one below it, is waiting for approval. Approve only what you would do yourself; the text after "|" comes from that session.',
      '',
      ...approvalLines(view, { maxChars: MESSAGE_CHARS }),
      '',
      `Full request: pbridge approvals show ${view.id}`,
      `Approve: pbridge approvals approve ${view.id}`,
      `Deny: pbridge approvals deny ${view.id}`,
    ].join('\n')
    const { ok } = await this.broker.sendMessage({ to: peer.peer_id, from: { runtime: 'cli', name: 'approvals' }, body, kind: 'system', reply_expected: false })
    return ok
  }
}
