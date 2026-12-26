import path from 'node:path'
import { RpcError } from '../protocol.mjs'
import { EXEC_POLL_MS, startCommand } from '../runtime/command-run.mjs'
import { inheritedEnv } from '../runtime/session-env.mjs'
import { endSession, readSession, writeSession } from '../session/store.mjs'
import { assertFolder } from './origin.mjs'
import { mapPath } from './registry.mjs'

// pbridge remote exec. 한 pbridged 가 두 가지 일을 모두 한다.
//   부른 쪽        이 컴퓨터의 CLI(exec-cli.mjs)가 보낸 remote.exec_* 를 상대에 exec.* 로 넘긴다. CLI 의 연결이 닫히면 상대의 명령을 멈춘다
//   실행하는 쪽    exec.start 로 명령을 시작하고(runtime/command-run.mjs), 그 뒤의 exec.* 를 그 명령을 시작한 컴퓨터에서만 받는다
// execId 는 CLI 가 정한다. 같은 execId 의 exec.start 가 다시 와도 명령은 한 번만 실행한다.
// 연결이 끊기면 부른 쪽은 LOST_MS 동안 다시 묻고, 실행하는 쪽은 ORPHAN_MS 동안 부른 쪽을 기다린 뒤 명령을 멈춘다

// 상대의 read · write 는 EXEC_POLL_MS 안에 답한다. 이만큼 답이 없으면 연결을 확인하고(exchange.mjs) 다시 묻는다
const ATTEMPT_MS = EXEC_POLL_MS + 5000
const RETRY_MS = 1000
const LOST_MS = 45_000
// LOST_MS 보다 길어야 한다. 부른 쪽이 아직 기다리는 명령을 멈추지 않는다
const ORPHAN_MS = 60_000
// 연결을 받기만 하는 쪽은 ssh 가 끊긴 것을 알지 못할 수 있어, 명령이 도는 동안 이 간격으로 확인한다
const ALIVE_CHECK_MS = 15_000

// 카드 세션을 알아보는 값. 부른 쪽의 환경 변수 가운데 이것만 넘긴다
const CARD_ENV_KEYS = ['UK_SESSION_ID', 'UK_EXECUTOR']
// 답을 받지 못한 오류. 같은 요청을 다시 보내도 된다
const LOST_CODES = ['REMOTE_RESULT_UNKNOWN', 'REMOTE_UNREACHABLE']

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const pickCardEnv = (env) => Object.fromEntries(CARD_ENV_KEYS.filter((key) => typeof env?.[key] == 'string').map((key) => [key, env[key]]))

// 이 컴퓨터의 환경 변수에, 부른 카드 세션의 값과 부른 세션의 id 를 넣는다. pbridged 가 다른 카드 세션에서 시작돼 갖고 있는 값은 쓰지 않는다
const commandEnv = (cardEnv, session) => {
  const env = inheritedEnv()
  for (const key of CARD_ENV_KEYS) delete env[key]
  return { ...env, ...pickCardEnv(cardEnv), ...(session ? { PBRIDGE_SESSION: session } : {}) }
}

export class RemoteExecs {
  constructor({ hub, config }) {
    this.hub = hub
    this.config = config
    // 부른 쪽: execId → { homeId, signal }
    this.calls = new Map()
    // 실행하는 쪽: execId → { homeId, session(부른 세션의 id), starting(CommandRun 의 Promise), orphanTimer }
    this.runs = new Map()
    this.aliveTimer = null
  }

  // 이 pbridged 가 멈춘다. 실행 중인 명령에 멈춤을 요청한다
  stop() {
    clearInterval(this.aliveTimer)
    for (const execId of [...this.runs.keys()]) this._endRun(execId)
  }

  // ---- 부른 쪽 ----

  async handle(method, params, ctx) {
    switch (method) {
      case 'remote.exec_start':
        return this._start(params, ctx)
      case 'remote.exec_read':
        return this._relay('exec.read', params)
      case 'remote.exec_write':
        return this._relay('exec.write', params)
      case 'remote.exec_stop':
        return this._relay('exec.stop', params)
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`)
    }
  }

  // remote 는 등록한 컴퓨터의 이름이다. 없으면 cardSessionId 의 카드 세션을 띄운 컴퓨터에, 그 카드의 폴더에서 실행한다
  async _start({ execId, remote, cardSessionId, argv, cwd, timeoutSec, env }, { signal, caller, onWaiting }) {
    const computer = remote ? this.hub.computerNamed(remote) : this.hub.computerOf(this.hub.cards.launcherOf(cardSessionId))
    const { name, home_id: homeId, paths, connect } = computer.entry
    // 연결을 받기만 하는 쪽이면 상대가 다시 연결하기를 기다린다(exchange.request). 이쪽 사용자가 끊었으면 기다려도 연결되지 않는다
    if (connect || computer.isPaused) await computer.ensureConnected()
    if (signal.aborted) throw new RpcError('ABORTED', 'The caller is gone')
    this.calls.set(execId, { homeId, signal })
    signal.addEventListener('abort', () => this._release(execId), { once: true })
    const params = { execId, argv, cwd: cwd && mapPath(paths, cwd), timeoutSec, env: pickCardEnv(env), cardSessionId: remote ? null : cardSessionId }
    try {
      return await computer.exchange.request('exec.start', params, { timeoutMs: connect ? LOST_MS : ATTEMPT_MS, signal, caller: this.hub.outgoingCaller(caller), onWaiting: (approval) => onWaiting?.({ ...approval, computer: name }) })
    } catch (err) {
      if (err.code == 'METHOD_NOT_FOUND') throw new RpcError(err.code, `peer-bridge on ${name} cannot run commands for another computer. Upgrade peer-bridge there and run "pbridge daemon stop" on it.`)
      // 연결을 받기만 하는 쪽이 상대의 연결을 기다리다 끝났다. 끊긴 이유를 함께 낸다
      if (err.code == 'REMOTE_UNREACHABLE' && !computer.isConnected && computer.lastError) throw new RpcError(err.code, `${name} is not connected: ${computer.lastError}`)
      throw err
    }
  }

  // CLI 가 끝났다. 명령이 이미 끝났어도 상대가 둔 기록을 지우게 한다
  async _release(execId) {
    const call = this.calls.get(execId)
    if (!call) return
    this.calls.set(execId, { ...call, signal: null })
    try {
      await this._relay('exec.stop', { execId })
    } catch {
      // 연결이 없으면 상대가 ORPHAN_MS 뒤에 스스로 멈춘다
    }
    this.calls.delete(execId)
  }

  // 답을 받을 때까지 LOST_MS 동안 같은 요청을 다시 보낸다. 상대가 같은 요청을 순번으로 가리므로 두 번 처리되지 않는다
  async _relay(method, params) {
    const call = this.calls.get(params.execId)
    if (!call) throw new RpcError('EXEC_NOT_FOUND', 'No such command.')
    const deadline = Date.now() + LOST_MS
    for (;;) {
      const computer = this.hub.computerOf(call.homeId)
      try {
        return await computer.exchange.request(method, params, { timeoutMs: ATTEMPT_MS, signal: call.signal })
      } catch (err) {
        const isGone = err.code == 'EXEC_NOT_FOUND' || computer.isQuiet || this.hub.isStopping
        if (!isGone && !LOST_CODES.includes(err.code)) throw err
        if (isGone || Date.now() >= deadline) throw new RpcError('REMOTE_RESULT_UNKNOWN', `Lost contact with ${computer.entry.name}: ${computer.lastError ?? err.message}`)
      }
      await sleep(RETRY_MS)
    }
  }

  // 부른 쪽이 출력을 읽지 않는 동안에는 exec.read 가 없으므로, 다시 연결되면 아직 기다린다고 알린다
  handleLinked(homeId) {
    for (const [execId, call] of this.calls) if (call.homeId == homeId && call.signal) this._keep(execId)
  }

  async _keep(execId) {
    try {
      await this._relay('exec.keep', { execId })
    } catch {
      // 잃은 명령은 다음 exec.read 가 알린다
    }
  }

  // ---- 실행하는 쪽 ----

  async answer(entry, method, params, { caller }) {
    if (method == 'exec.start') return this._runStart(entry, params, caller)
    const run = this.runs.get(params.execId)
    if (run?.homeId != entry.home_id) throw new RpcError('EXEC_NOT_FOUND', `No such command on ${entry.self_name}. It ended, or pbridged there restarted.`)
    clearTimeout(run.orphanTimer)
    switch (method) {
      case 'exec.read': {
        const { chunks, exit } = await (await run.starting).read(params.seq)
        return { chunks: chunks.map(({ stream, data }) => ({ stream, data: data.toString('base64') })), exit }
      }
      case 'exec.write':
        return (await run.starting).write({ offset: params.offset, data: Buffer.from(params.data, 'base64'), isEnd: params.isEnd == true })
      case 'exec.keep':
        return { kept: true }
      case 'exec.stop':
        await this._endRun(params.execId)
        return { stopped: true }
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`)
    }
  }

  // 명령이 부르는 pbridge 에 그 세션의 제한이 그대로 걸리도록 부른 세션의 기록을 이 컴퓨터에도 적는다. 이 컴퓨터가 이미 가진 peer · 카드의
  // 기록은 바꾸지 않는다
  _recordCaller(caller) {
    const existing = readSession(this.config, caller.id)
    if (existing && existing.kind != 'remote') return
    writeSession(this.config, { ...caller, kind: 'remote', createdAt: existing?.createdAt ?? new Date().toISOString(), endedAt: null })
  }

  // 그 세션의 다른 명령이 없으면 _recordCaller 가 적은 기록에 끝난 시각을 적는다
  _forget(execId) {
    const { session } = this.runs.get(execId)
    this.runs.delete(execId)
    if (!session || [...this.runs.values()].some((run) => run.session == session)) return
    if (readSession(this.config, session)?.kind == 'remote') endSession(this.config, session)
  }

  // 명령을 실행할 폴더. --home 이면 그 카드 세션의 폴더가 기준이다
  folderFor({ home_id: homeId, self_name: selfName }, { cwd, cardSessionId }) {
    const base = cardSessionId ? this.hub.cards.folderOf(homeId, cardSessionId) : null
    if (!base && !(typeof cwd == 'string' && path.isAbsolute(cwd))) throw new RpcError('REMOTE_CWD_NOT_FOUND', `${cwd} is not an absolute path on ${selfName}. Pass --cwd with a folder there.`)
    // 카드의 폴더를 기준으로 푸는 것은 상대 경로뿐이다
    const isRelative = base && !path.isAbsolute(cwd ?? '')
    return assertFolder(isRelative ? path.resolve(base, cwd ?? '') : cwd, selfName)
  }

  async _runStart(entry, { execId, argv, cwd, timeoutSec, env, cardSessionId }, caller) {
    const isArgv = Array.isArray(argv) && argv.length > 0 && argv.every((arg) => typeof arg == 'string') && argv[0] != ''
    if (typeof execId != 'string' || !isArgv) throw new RpcError('INVALID_PARAMS', 'The command must be a list of strings')
    if (!this.runs.has(execId)) {
      const folder = this.folderFor(entry, { cwd, cardSessionId })
      if (caller) this._recordCaller(caller)
      const starting = startCommand({ argv, cwd: folder, env: commandEnv(env, caller?.id), timeoutSec, isDetached: true })
      this.runs.set(execId, { homeId: entry.home_id, session: caller?.id ?? null, starting, orphanTimer: null })
      this.aliveTimer ??= setInterval(() => this._checkLinks(), ALIVE_CHECK_MS)
    }
    try {
      await this.runs.get(execId).starting
    } catch (err) {
      this._forget(execId)
      throw err
    }
    return { started: true }
  }

  async _endRun(execId) {
    const run = this.runs.get(execId)
    if (!run) return
    clearTimeout(run.orphanTimer)
    try {
      await (await run.starting).stop()
    } catch {
      // 시작하지 못한 명령이다
    }
    if (this.runs.has(execId)) this._forget(execId)
  }

  handleUnlinked(homeId) {
    // 상대가 pbridge daemon stop 으로 멈췄거나 등록을 풀었으면 다시 연결되지 않는다
    const waitMs = this.hub.computers.get(homeId)?.isQuiet == false ? ORPHAN_MS : 0
    for (const [execId, run] of this.runs) {
      if (run.homeId != homeId) continue
      clearTimeout(run.orphanTimer)
      run.orphanTimer = setTimeout(() => this._endRun(execId), waitMs)
    }
  }

  _checkLinks() {
    if (this.runs.size == 0) {
      clearInterval(this.aliveTimer)
      this.aliveTimer = null
    }
    for (const homeId of new Set([...this.runs.values()].map((run) => run.homeId))) {
      const computer = this.hub.computers.get(homeId)
      if (computer?.isConnected) computer.closeIfDead()
    }
  }
}
