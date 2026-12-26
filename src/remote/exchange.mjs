import crypto from 'node:crypto'
import { RpcError, toRpcErrorFields } from '../protocol.mjs'

// 등록한 컴퓨터 하나와 주고받는 요청 · 응답. 연결(link.mjs)이 끊겼다 다시 이어져도 이어 간다.
//   보낸 요청: 응답이 올 때까지 pending 에 두고, 다시 연결되면 같은 request_key 로 다시 보낸다
//   받은 요청: request_key 마다 실행 중인 Promise 와 결과를 끝난 뒤 RESULT_KEEP_MS 까지 둔다. 같은 key 가 다시 오면
//     다시 실행하지 않고 그 결과를 보낸다. 연결이 끊겨도 실행 중인 요청은 멈추지 않는다. UNKEPT_METHODS 의 결과는 끝나면 바로 버린다
// 상대 pbridged 가 다시 시작했으면(boot_id 가 바뀌었다) 상대가 둔 결과도 없다. 이미 보낸 요청은 REMOTE_RESULT_UNKNOWN 으로
// 끝내고, isDurable 인 것(DB 에 남는 msg_id 로 중복을 가리는 message.send)만 다시 보낸다
// caller 는 요청한 세션이다(session/caller.mjs). 세션을 모르는 요청과 pbridged 가 스스로 보내는 요청에는 없다
const RESULT_KEEP_MS = 10 * 60_000
const PING_TIMEOUT_MS = 3000
// setTimeout 이 받는 최대값
const MAX_TIMER_MS = 2_147_483_647
// 응답 뒤에도 link.push 로 이벤트가 이어지는 메서드. 끊기면 상대가 구독을 풀고, 다시 연결되면 이쪽이 다시 구독한다
const SUBSCRIBE_METHODS = ['channel.subscribe', 'monitor.subscribe']
// 명령의 입출력을 나르는 메서드. 결과를 RESULT_KEEP_MS 동안 두면 출력의 크기만큼 메모리가 는다. 다시 온 요청은 순번(seq · offset)으로
// 가린다(runtime/command-run.mjs)
const UNKEPT_METHODS = ['exec.read', 'exec.write']

const toFrame = ({ id, key, method, params, caller }) => ({ jsonrpc: '2.0', id, request_key: key, method, params, ...(caller ? { caller } : {}) })

export class RequestExchange {
  // onRequest(method, params, ctx) 는 받은 요청을 실행한다. onBye(reason) 는 상대가 직접 멈춘다고 알렸을 때 불린다
  constructor({ onRequest, onBye }) {
    this.onRequest = onRequest
    this.onBye = onBye
    this.link = null
    this.peerBootId = null
    this.nextId = 1
    this.pending = new Map()
    this.subscriptions = new Map()
    this.runs = new Map()
    // 지금 연결로 받은 요청. link.cancel 의 id 로 찾는다
    this.activeRuns = new Map()
    // 이쪽이 거둔 요청의 request_key. 끊긴 동안 거뒀으면 link.cancel 이 전달되지 않으므로 다음 연결에서 한 번 더 보낸다
    this.cancelledKeys = new Set()
    this.isStopped = false
  }

  attach(link, bootId) {
    const isRebooted = this.peerBootId != null && this.peerBootId != bootId
    this.link = link
    this.peerBootId = bootId
    // 다시 시작한 상대에는 승인을 기다리던 요청을 보낸 쪽이 남아 있지 않다. 나중에 승인되어 실행되지 않게 거둔다
    if (isRebooted) for (const run of this.runs.values()) if (run.approval) run.stop()
    link.start((msg) => this._receive(link, msg))
    for (const key of this.cancelledKeys) link.send({ jsonrpc: '2.0', method: 'link.cancel', params: { request_key: key } })
    this.cancelledKeys.clear()
    for (const request of [...this.pending.values()]) {
      if (request.isSent && isRebooted && !request.isDurable) request.fail(this._unknownResult(request, 'pbridged on that computer restarted'))
      else this._transmit(request)
    }
    for (const [id, subscription] of this.subscriptions) {
      link.send(toFrame({ id, key: crypto.randomUUID(), ...subscription }))
    }
  }

  detach(link) {
    if (this.link !== link) return
    this.link = null
    for (const run of this.activeRuns.values()) {
      if (run.isSubscription) run.stop()
    }
    this.activeRuns.clear()
    for (const request of [...this.pending.values()]) {
      if (request.link) request.fail(new RpcError('REMOTE_UNREACHABLE', 'The connection closed.'))
    }
  }

  // 결과를 기다리는 요청을 모두 끝낸다. 상대가 멈췄거나, 등록을 풀었거나, 이쪽 pbridged 가 멈출 때다
  failAll(reason) {
    for (const request of [...this.pending.values()]) {
      request.fail(request.isSent ? this._unknownResult(request, reason) : new RpcError('REMOTE_UNREACHABLE', reason))
    }
    this.subscriptions.clear()
  }

  // 이쪽 pbridged 가 멈추거나 등록을 풀었다. 보낸 요청은 실패시키고 받은 요청은 모두 멈춘다. activeRuns 에는 지금 연결로 받은 것만 있으므로,
  // 끊긴 동안 승인을 기다리는 요청은 runs 에서 멈춘다. 뒤에 온 요청을 받으면 그 제한 시간이 지날 때까지 pbridged 의 프로세스가 끝나지 않는다
  stop() {
    this.isStopped = true
    this.failAll('this pbridged closed the connection')
    for (const run of this.runs.values()) {
      clearTimeout(run.keepTimer)
      run.stop()
    }
    for (const run of this.activeRuns.values()) run.stop()
    this.runs.clear()
    this.activeRuns.clear()
  }

  _unknownResult({ method }, reason) {
    return new RpcError('REMOTE_RESULT_UNKNOWN', `"${method}" was sent but its result is unknown: ${reason}. It may have run.`)
  }

  _transmit(request) {
    if (!this.link) return
    if (request.link && request.link !== this.link) return
    request.isSent = true
    this.link.send(toFrame(request))
  }

  // 응답을 기다린다. 연결이 없으면 다시 연결될 때 보낸다. timeoutMs 안에 끝나지 않으면, 보낸 요청은 REMOTE_RESULT_UNKNOWN 이고
  // 보내지 못한 요청은 REMOTE_UNREACHABLE 이다. link 를 주면 그 연결에만 보내고 그 연결이 끊기면 실패한다.
  // 구독 메서드면 응답 뒤에 구독을 푸는 함수를 onSubscribed 에 넘긴다.
  // 상대에서 승인을 기다리면 그 시간만큼 제한 시간을 늘리고 onWaiting 을 부른다
  request(method, params, { timeoutMs, signal = null, onPush = null, onSubscribed = null, isDurable = false, link = null, caller = null, onWaiting = null }) {
    if (this.isStopped) return Promise.reject(new RpcError('REMOTE_UNREACHABLE', 'This pbridged closed the connection.'))
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      const finish = (settle, value) => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
        this.pending.delete(id)
        settle(value)
      }
      const request = {
        id,
        key: crypto.randomUUID(),
        method,
        params,
        caller,
        link,
        isDurable,
        isSent: false,
        onPush,
        succeed: (result) => {
          finish(resolve, result)
          if (!onSubscribed || !SUBSCRIBE_METHODS.includes(method)) return
          this.subscriptions.set(id, { method, params, caller, onPush })
          onSubscribed(() => this.cancel(id))
        },
        fail: (err) => finish(reject, err),
        wait: (approval) => {
          clearTimeout(timer)
          timer = setTimeout(onTimeout, Math.min(approval.remaining_ms + timeoutMs, MAX_TIMER_MS))
          onWaiting?.(approval)
        },
      }
      const onAbort = () => {
        this.cancel(id)
        request.fail(new RpcError('ABORTED', `"${method}" was cancelled`))
      }
      const onTimeout = () => {
        const reason = `no answer in ${Math.round(timeoutMs / 1000)}s`
        request.fail(request.isSent ? this._unknownResult(request, reason) : new RpcError('REMOTE_UNREACHABLE', reason))
        // 응답이 없는 까닭이 끊긴 연결일 수 있다. 확인용 요청(link)이 아니면 연결을 확인해 끊긴 것이면 닫는다
        if (!link && this.link) this.closeIfDead(this.link)
      }
      let timer = setTimeout(onTimeout, timeoutMs)
      this.pending.set(id, request)
      if (signal?.aborted) return onAbort()
      signal?.addEventListener('abort', onAbort, { once: true })
      this._transmit(request)
    })
  }

  cancel(id) {
    this.subscriptions.delete(id)
    const request = this.pending.get(id)
    if (request?.isSent && !request.link) this.cancelledKeys.add(request.key)
    this.link?.send({ jsonrpc: '2.0', method: 'link.cancel', params: { id } })
  }

  async isAlive(link) {
    try {
      await this.request('daemon.ping', {}, { timeoutMs: PING_TIMEOUT_MS, link })
      return true
    } catch {
      return false
    }
  }

  async closeIfDead(link) {
    if (await this.isAlive(link)) return false
    link.close()
    return true
  }

  _receive(link, msg) {
    if (msg.method == 'link.push') {
      const request = this.subscriptions.get(msg.params?.id) || this.pending.get(msg.params?.id)
      return request?.onPush?.(msg.params.event)
    }
    if (msg.method == 'link.waiting') return this.pending.get(msg.params?.id)?.wait(msg.params.approval)
    if (msg.method == 'link.cancel') return (this.activeRuns.get(msg.params?.id) ?? this.runs.get(msg.params?.request_key))?.stop()
    if (msg.method == 'link.bye') return this.onBye(msg.params?.reason)
    if (msg.method) return this._answer(link, msg)
    const request = this.pending.get(msg.id)
    if (!request) return
    if (msg.error) return request.fail(new RpcError(msg.error.code || 'RPC_ERROR', msg.error.message, msg.error.data))
    request.succeed(msg.result)
  }

  async _answer(link, { id, request_key: key, method, params, caller }) {
    const known = this.runs.get(key)
    const run = known || this._run(link, { id, key, method, params: params || {}, caller })
    this.activeRuns.set(id, run)
    // 다시 연결한 상대는 앞의 연결로 보낸 link.waiting 을 받지 못했을 수 있다
    if (known?.approval) link.send({ jsonrpc: '2.0', method: 'link.waiting', params: { id, approval: { ...run.approval, remaining_ms: Math.max(0, run.approval.expiresAt - Date.now()) } } })
    const outcome = await run.outcome
    if (!run.isSubscription && this.activeRuns.get(id) === run) this.activeRuns.delete(id)
    link.send({ jsonrpc: '2.0', id, ...outcome })
  }

  _run(link, { id, key, method, params, caller }) {
    const controller = new AbortController()
    const unsubscribes = []
    const isSubscription = SUBSCRIBE_METHODS.includes(method)
    const run = {
      isSubscription,
      keepTimer: null,
      // 승인을 기다리기 시작했으면 { id, computer, remaining_ms, expiresAt }
      approval: null,
      stop: () => {
        controller.abort()
        for (const unsubscribe of unsubscribes.splice(0)) unsubscribe()
      },
    }
    const execute = async () => {
      try {
        const result = await this.onRequest(method, params, {
          caller,
          signal: controller.signal,
          push: (event) => link.send({ jsonrpc: '2.0', method: 'link.push', params: { id, event } }),
          onUnsubscribe: (unsubscribe) => unsubscribes.push(unsubscribe),
          onWaiting: (approval) => {
            run.approval = { ...approval, expiresAt: Date.now() + approval.remaining_ms }
            link.send({ jsonrpc: '2.0', method: 'link.waiting', params: { id, approval } })
          },
        })
        // 구독을 여는 동안 연결이 끊기거나 취소됐으면 바로 푼다
        if (controller.signal.aborted) run.stop()
        return { result: result ?? null }
      } catch (err) {
        return { error: toRpcErrorFields(err) }
      } finally {
        if (UNKEPT_METHODS.includes(method)) this.runs.delete(key)
        else if (key && !isSubscription) {
          run.keepTimer = setTimeout(() => this.runs.delete(key), RESULT_KEEP_MS)
          run.keepTimer.unref()
        }
      }
    }
    if (key && !isSubscription) this.runs.set(key, run)
    run.outcome = execute()
    return run
  }
}
