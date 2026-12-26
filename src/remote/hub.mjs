import crypto from 'node:crypto'
import path from 'node:path'
import { hostId } from '../card/store.mjs'
import { RpcError, makeHandle, parseAddress } from '../protocol.mjs'
import { normalizeProjectPath } from '../project.mjs'
import { toIncomingCaller, toOutgoingCaller } from '../session/caller.mjs'
import { assertSessionAllowed } from '../session/permission.mjs'
import { PACKAGE_VERSION } from '../version.mjs'
import { RemoteApprovals } from './approvals.mjs'
import { RemoteCards } from './cards.mjs'
import { PAUSED_THERE, RemoteComputer } from './computer.mjs'
import { RemoteExecs } from './execs.mjs'
import { acceptLink, dialLink } from './link.mjs'
import { applyOrigin, assertFolders, withFolders } from './origin.mjs'
import { toRemoteParams } from './outbound.mjs'
import { RemoteRegistry, assertRemoteName, createKey, defaultSelfName, hashKey, isKeyOf, mapPath, withPath } from './registry.mjs'
import { assertDestination, openThroughSsh, remoteCommands, sshArgv } from './ssh.mjs'

// 등록한 컴퓨터들과의 연결을 pbridged 안에서 유지하고 remote.* 메서드를 처리한다. BrokerServer 가 등록한 컴퓨터가 있거나
// remote.* 요청이 왔을 때만 읽어 들인다. 등록한 컴퓨터는 로컬 소켓과 같은 메서드를 쓴다. 요청한 세션이 제한된 세션이면
// 로컬 요청과 같은 규칙으로 확인한다(session/permission.mjs). 그 확인은 _answer 한 곳에서 한다.
// 이 폴더의 예외는 그 연결을 끊는 것으로 끝나고 pbridged 를 멈추지 않는다

// 등록할 때 시작 줄을 마치는 데 쓰는 시간. ssh 의 ConnectTimeout(10초)과 상대 pbridged 를 띄우는 시간(최대 5초)보다 길다
const PAIR_TIMEOUT_MS = 20_000
// remote.add 를 부르는 쪽의 제한 시간. 상대의 셸 두 가지를 차례로 시도하는 시간보다 길다
export const ADD_TIMEOUT_MS = 45_000
const CALL_DEFAULT_TIMEOUT_MS = 60_000
const UNPAIR_TIMEOUT_MS = 3000
// 상대의 pbridged 만 보내는 메서드. 세션을 가리키는 caller 가 붙어 있으면 거절하고, remote.call 로도 보내지 않는다
const DAEMON_METHODS = [
  'card.update',
  'card.between_turns',
  'card.settle',
  'exec.read',
  'exec.write',
  'exec.keep',
  'exec.stop',
  'approval.notify',
  'approval.closed',
]
const daemonOnly = (method) => new RpcError('METHOD_NOT_FOUND', `Only pbridged sends "${method}". Nothing ran.`)
// 다른 컴퓨터를 거쳐 가는 요청이라 연결로는 받지 않는다. 두 컴퓨터를 직접 등록해야 한다
const isRelayMethod = (method) => ['remote.call', 'remote.accept'].includes(method) || isLocalCardMethod(method) || isLocalExecMethod(method)
// 이 컴퓨터의 CLI 와 감독 프로세스만 부르는 원격 카드 세션 요청(cards.mjs). 연결로 오는 것은 card.* 이다
const isLocalCardMethod = (method) => String(method).startsWith('remote.card_')
// 이 컴퓨터의 pbridge remote exec 만 부르는 요청(execs.mjs). 연결로 오는 것은 exec.* 이다
const isLocalExecMethod = (method) => String(method).startsWith('remote.exec_')

// ssh 자신의 실패(255)와 로그인 셸이 pbridge 를 찾지 못한 것(127)은 명령을 바꿔도 같다
const FINAL_EXIT_CODES = [255, 127]

// 등록할 때 차례로 시도할 argv. command(argv 전체)를 주면 그것 하나다
const connectCandidates = ({ destination, command }) => {
  if (command != undefined) {
    const isArgv = Array.isArray(command) && command.length > 0 && command.every((arg) => typeof arg == 'string' && arg != '')
    if (isArgv) return [command]
    throw new RpcError('INVALID_PARAMS', '--command must be a JSON array of non-empty strings')
  }
  assertDestination(destination)
  return remoteCommands('pbridge remote serve').map((line) => sshArgv(destination, line))
}

export class RemoteHub {
  // dispatch(method, params, ctx) 는 BrokerServer._dispatch 다
  constructor({ broker, config, dispatch }) {
    this.broker = broker
    this.dispatch = dispatch
    this.registry = new RemoteRegistry(config)
    this.bootId = crypto.randomUUID()
    this.isStopping = false
    // 시작 줄을 마치지 않은 소켓
    this.openings = new Set()
    this.cards = new RemoteCards({ hub: this, config })
    this.execs = new RemoteExecs({ hub: this, config })
    this.approvals = new RemoteApprovals(this)
    this.computers = new Map(this.registry.list().map((entry) => [entry.home_id, this._createComputer(entry)]))
  }

  start() {
    for (const computer of this.computers.values()) computer.start()
  }

  // announce 는 사용자가 daemon.shutdown 으로 멈출 때만 참이다. 상대는 그때만 자동으로 다시 연결하지 않는다
  stop({ announce }) {
    this.isStopping = true
    for (const socket of this.openings) socket.destroy()
    for (const computer of this.computers.values()) computer.stop({ announce })
    this.cards.stop()
    this.execs.stop()
    this.approvals.stop()
  }

  _createComputer(entry) {
    return new RemoteComputer({
      entry,
      broker: this.broker,
      identity: () => this._identity(),
      callerOf: (id) => this.outgoingCaller(this.broker.readCaller(id)),
      onRequest: (method, params, ctx) => this._answer(entry.home_id, method, params, ctx),
      onLinked: () => {
        this.cards.handleLinked(entry.home_id)
        this.execs.handleLinked(entry.home_id)
        this.approvals.handleLinked(entry.home_id)
      },
      onUnlinked: () => {
        this.cards.handleUnlinked(entry.home_id)
        this.execs.handleUnlinked(entry.home_id)
        this.approvals.handleUnlinked(entry.home_id)
      },
      onChanged: () => this._notifyChanged(entry.name),
    })
  }

  // remote.list 의 값이 바뀌었다고 monitor.subscribe 로 알린다
  _notifyChanged(name) {
    if (!this.isStopping) this.broker._emitMonitorEvent('remote.updated', { remote: name })
  }

  _identity() {
    return {
      version: PACKAGE_VERSION,
      home_id: this.registry.selfHomeId(),
      host_id: hostId(),
      platform: process.platform,
      boot_id: this.bootId,
    }
  }

  // 등록한 컴퓨터의 이름. 등록하지 않은 컴퓨터면 null
  nameOf(homeId) {
    return this.registry.byHome(homeId)?.name ?? null
  }

  // 등록한 컴퓨터에 보내는 요청에 붙일 caller
  outgoingCaller(caller) {
    return caller && toOutgoingCaller(caller, this.registry.selfHomeId())
  }

  computerNamed(name) {
    const entry = this.registry.byName(name)
    if (entry) return this.computers.get(entry.home_id)
    const names = this.registry.list().map((item) => item.name)
    throw new RpcError(
      'REMOTE_NOT_REGISTERED',
      `No computer is registered as "${name}". ${names.length ? `Registered: ${names.join(', ')}` : 'Register one with "pbridge remote add <name> <ssh-destination>"'}.`,
    )
  }

  // home_id 로 찾는다. name 은 등록을 푼 컴퓨터를 오류에 적을 이름이다
  computerOf(homeId, name = homeId) {
    const computer = this.computers.get(homeId)
    if (computer) return computer
    throw new RpcError('REMOTE_NOT_REGISTERED', `The computer this card session belongs to (${name}) is no longer registered. Register it again with "pbridge remote add".`)
  }

  // 항목을 저장하고 그 컴퓨터의 연결 상태를 새로 만든다. 앞의 연결은 옛 키로 맺은 것이라 닫는다
  _register(entry) {
    const previous = this.computers.get(entry.home_id)
    // 보관한 답장은 @<이름> 주소로 찾으므로 이름이 바뀌면 보낼 수 없다
    if (previous && previous.entry.name != entry.name) previous.dropReplies()
    previous?.stop({ announce: false })
    const saved = this.registry.upsert(entry)
    const computer = this._createComputer(saved)
    this.computers.set(saved.home_id, computer)
    return computer
  }

  _unregister(homeId) {
    const computer = this.computers.get(homeId)
    this.registry.remove(homeId)
    this.computers.delete(homeId)
    computer?.dropReplies()
    computer?.stop({ announce: false })
    if (computer) this._notifyChanged(computer.entry.name)
  }

  // 로컬 소켓 또는 등록한 컴퓨터에서 온 remote.* 요청
  handle(method, params, ctx) {
    if (isLocalCardMethod(method)) return this.cards.handle(method, params, ctx)
    if (isLocalExecMethod(method)) return this.execs.handle(method, params, ctx)
    switch (method) {
      case 'remote.add':
        return this.add(params)
      case 'remote.list':
        return { self: { home_id: this.registry.homeId }, remotes: [...this.computers.values()].map((computer) => computer.describe()) }
      case 'remote.remove':
        return this.remove(params)
      case 'remote.connect':
        return this.connect(params)
      case 'remote.disconnect':
        return this.disconnect(params)
      case 'remote.map':
        return this.map(params)
      case 'remote.call':
        return this.call(params, ctx)
      default:
        throw new RpcError('METHOD_NOT_FOUND', `Unknown RPC method "${method}"`)
    }
  }

  async add({ name, self_name: selfName = defaultSelfName(), destination, command }) {
    assertRemoteName(name, 'The computer name')
    assertRemoteName(selfName, 'The --as name')
    const key = createKey()
    const dialed = await this._pair(connectCandidates({ destination, command }), { name, selfName, key })
    const { home_id: homeId, host_id: remoteHostId, platform, boot_id: bootId } = dialed.hello
    const computer = this._register({
      name,
      self_name: selfName,
      home_id: homeId,
      host_id: remoteHostId,
      platform,
      key,
      connect: { argv: dialed.argv },
    })
    computer.attach(dialed.link, bootId)
    return { remote: computer.describe() }
  }

  async _pair(candidates, { name, selfName, key }) {
    const { home_id: homeId, host_id: ownHostId, platform } = this._identity()
    const failures = []
    for (const argv of candidates) {
      try {
        const dialed = await dialLink({
          argv,
          identity: this._identity(),
          timeoutMs: PAIR_TIMEOUT_MS,
          opening: (hello) => {
            if (hello.home_id == homeId) throw new RpcError('INVALID_PARAMS', 'That destination is this same PBRIDGE_HOME.')
            this.registry.assertNameFree(name, hello.home_id)
            return { op: 'pair', home_id: homeId, host_id: ownHostId, platform, name: selfName, peer_name: name, key_sha256: hashKey(key), boot_id: this.bootId }
          },
        })
        return { ...dialed, argv }
      } catch (err) {
        if (err.code != 'REMOTE_UNREACHABLE') throw err
        const exitCode = err.data?.exit_code
        failures.push({ message: err.message, exitCode })
        if (exitCode == null || FINAL_EXIT_CODES.includes(exitCode)) break
      }
    }
    // 두 번째는 Windows 용 명령이다(remoteCommands). 127 이면 상대에 cmd 가 없는 것이므로 macOS · Linux 이고 첫 번째 실패가 이유다
    const reason = failures.at(-1).exitCode == 127 ? failures[0] : failures.at(-1)
    throw new RpcError('REMOTE_UNREACHABLE', `Cannot connect to ${name}: ${reason.message}`)
  }

  async remove({ name }) {
    const computer = this.computerNamed(name)
    const isRemovedThere = computer.isConnected && (await computer.requestUnpair(UNPAIR_TIMEOUT_MS))
    this._unregister(computer.entry.home_id)
    return { removed: name, removed_there: isRemovedThere }
  }

  // 끊은 연결을 다시 잇는다. 연결을 거는 쪽이면 지금 시도하고 그 결과를 낸다. 실패해도 끊은 상태는 풀려 자동 재시도가 이어진다
  async connect({ name }) {
    const computer = this.computerNamed(name)
    if (computer.isPaused) computer.entry = this.registry.change(computer.entry.home_id, { is_paused: false })
    computer.resume()
    if (computer.entry.connect) await computer.ensureConnected()
    return { remote: computer.describe() }
  }

  // 등록은 두고 연결만 끊는다. remotes.json 에 적으므로 pbridged 를 다시 시작해도 유지된다
  disconnect({ name }) {
    const computer = this.computerNamed(name)
    computer.entry = this.registry.change(computer.entry.home_id, { is_paused: true })
    computer.pause()
    return { remote: computer.describe() }
  }

  map({ name, local, remote, clear }) {
    const computer = this.computerNamed(name)
    const { home_id: homeId, paths } = computer.entry
    if (clear) return { remote: name, paths: this._setPaths(computer, homeId, []) }
    if (!local && !remote) return { remote: name, paths }
    if (!path.isAbsolute(String(local)) || !path.win32.isAbsolute(String(remote))) {
      throw new RpcError('INVALID_PARAMS', 'Both folders must be absolute paths')
    }
    return { remote: name, paths: this._setPaths(computer, homeId, withPath(paths, normalizeProjectPath(local), remote)) }
  }

  _setPaths(computer, homeId, paths) {
    computer.entry = this.registry.change(homeId, { paths })
    return computer.entry.paths
  }

  // 그 컴퓨터의 pbridged 에서 로컬 RPC 메서드 하나를 실행한다. 요청한 세션이 할 수 있는 일은 그 컴퓨터가 확인한다
  async call({ remote, method, params: given = {}, timeout_ms: timeoutMs = CALL_DEFAULT_TIMEOUT_MS }, ctx) {
    if (typeof method != 'string' || !method) throw new RpcError('INVALID_PARAMS', 'Missing "method"')
    if (isRelayMethod(method)) throw new RpcError('REMOTE_RELAY_UNSUPPORTED', `"${method}" cannot run through another computer.`)
    if (DAEMON_METHODS.includes(method)) throw daemonOnly(method)
    // 카드는 cards.mjs 의 launch 만 띄운다. 승인하는 쪽에 보여 줄 between-turns 명령이 실제로 실행할 것과 같아야 한다
    if (method == 'card.launch' && ctx.caller?.allow != null) throw new RpcError('SESSION_NOT_ALLOWED', 'A limited session starts card sessions there with "pbridge card launch --on". Nothing ran.')
    const computer = this.computerNamed(remote)
    const params = this.broker.withLimitedSender(ctx.caller, method, given)
    if (params.from) this.assertNotRelayed(this.broker._resolveSender(params.from, params.cwd || null), { handle: remote })
    const sent = toRemoteParams(params, { broker: this.broker, mapCwd: (cwd) => mapPath(computer.entry.paths, cwd) })
    const result = await computer.call(method, sent, { timeoutMs: Number(timeoutMs), ctx, caller: this.outgoingCaller(ctx.caller) })
    if (method == 'monitor.snapshot') return this._openableHere(computer.entry, result)
    if (method == 'monitor.subscribe') return { ...result, snapshot: this._openableHere(computer.entry, result.snapshot) }
    return result
  }

  // 상대가 낸 open_command 는 상대의 터미널에서 실행할 명령이다. 이 컴퓨터의 터미널에서 실행할 명령으로 바꾼다. 배열의 이름을 적지 않고
  // open_command 가 있는 행을 모두 바꾼다. 빠진 행의 명령은 클라이언트가 이 컴퓨터에서 실행한다.
  // is_open_command_registered 는 상대가 낸 대로 둔다. 바꾼 명령은 상대에서 실행되고, 바꾸지 못하면 null 이라 실행할 명령이 없다
  _openableHere({ connect, platform }, snapshot) {
    const openable = (row) => (row?.open_command == null ? row : { ...row, open_command: openThroughSsh({ argv: connect?.argv, platform, command: row.open_command }) })
    return Object.fromEntries(Object.entries(snapshot).map(([key, value]) => [key, Array.isArray(value) ? value.map(openable) : value]))
  }

  // pbridge remote serve 가 이은 소켓을 받는다
  async accept(socket) {
    this.openings.add(socket)
    const accepted = await acceptLink({
      socket,
      identity: this._identity(),
      authorize: (opening) => (opening.op == 'pair' ? this._acceptPair(opening) : this._acceptAttach(opening)),
    })
    this.openings.delete(socket)
    if (!accepted) return
    // 확인하는 동안 등록이 풀리거나 사용자가 연결을 끊었을 수 있다
    const computer = this.computers.get(accepted.entry.home_id)
    if (!computer || computer.isPaused || this.isStopping) return accepted.link.close()
    computer.attach(accepted.link, accepted.opening.boot_id)
  }

  // SSH 로그인이 되는 쪽만 remote serve 를 실행할 수 있으므로 승인을 따로 묻지 않는다
  _acceptPair({ home_id: homeId, host_id: remoteHostId, platform, name, peer_name: peerName, key_sha256: keySha256 }) {
    assertRemoteName(name, 'The --as name')
    assertRemoteName(peerName, 'The computer name')
    if (typeof homeId != 'string' || !homeId || !/^[0-9a-f]{64}$/.test(keySha256)) throw new RpcError('INVALID_PARAMS', 'The pair request is incomplete')
    const taken = this.registry.byName(name)
    if (taken && taken.home_id != homeId) {
      throw new RpcError('REMOTE_NAME_TAKEN', `That computer already knows another computer as "${name}". Choose another name for this one with --as.`)
    }
    if (this.computers.get(homeId)?.isPaused) throw new RpcError('REMOTE_PAUSED', `${PAUSED_THERE}.`)
    const computer = this._register({
      name,
      self_name: peerName,
      home_id: homeId,
      host_id: remoteHostId,
      platform,
      key_sha256: keySha256,
      connect: null,
    })
    return computer.entry
  }

  async _acceptAttach({ op, home_id: homeId, key }) {
    const entry = this.registry.byHome(homeId)
    if (op != 'attach' || !isKeyOf(entry, key)) {
      throw new RpcError('REMOTE_NOT_REGISTERED', 'This computer is not registered there. Register it again with "pbridge remote add".')
    }
    const computer = this.computers.get(homeId)
    if (computer.isConnected && !(await computer.closeIfDead())) {
      throw new RpcError('REMOTE_ALREADY_CONNECTED', 'Another connection from this computer is already open there.')
    }
    // 앞의 확인을 기다리는 동안 사용자가 끊었을 수 있어 마지막에 본다
    if (computer.isPaused) throw new RpcError('REMOTE_PAUSED', `${PAUSED_THERE}.`)
    return entry
  }

  // 등록한 컴퓨터가 보낸 요청을 요청한 세션(received)의 제한으로 확인하고, 로컬 요청과 같은 _dispatch 로 실행한다. 승인이 필요하면 승인될
  // 때까지 기다린다. card.launch 는 20초 안에 답해야 하므로 여기서 기다리지 않고, 띄운 감독 프로세스가 기다린다(waitsFor)
  async _answer(homeId, method, given, { caller: received, ...link }) {
    const caller = toIncomingCaller(received, this.registry.selfHomeId())
    if (method == 'remote.unpair') {
      assertSessionAllowed(caller, method, given)
      // 응답을 보낸 뒤에 연결을 닫는다
      setImmediate(() => this._unregister(homeId))
      return { ok: true }
    }
    if (isRelayMethod(method)) throw new RpcError('REMOTE_RELAY_UNSUPPORTED', `"${method}" cannot run through another computer.`)
    if (caller && DAEMON_METHODS.includes(method)) throw daemonOnly(method)
    const entry = this.registry.byHome(homeId)
    if (!entry) throw new RpcError('REMOTE_NOT_REGISTERED', 'This computer is not registered there.')
    const ctx = { ...link, caller }
    // 확인 · 승인 · 실행이 같은 폴더를 쓰도록 먼저 바꾼다. 폴더가 없다는 오류는 제한을 확인한 뒤에 낸다
    const params = withFolders(method, given)
    const labeled = applyOrigin(method, params, entry)
    const capability = assertSessionAllowed(caller, method, labeled.params, () => this.broker.readTargets(caller, method, labeled.params))
    assertFolders(method, params, entry.self_name)
    if (['approval.notify', 'approval.closed'].includes(method)) return this.approvals.receive(homeId, method, params)
    if (method == 'card.launch') return this.cards.answer(homeId, method, params, { ...ctx, waitsFor: capability })
    // exec.start 는 --cwd 가 상대 경로이거나 카드의 폴더일 수 있다. 승인하는 쪽에 보여 준 폴더에서 실행한다
    const request = method == 'exec.start' ? { ...params, cwd: this.execs.folderFor(entry, params) } : params
    if (capability) {
      // 메시지의 hop_count · skip_guards 는 applyOrigin 이 inbound 로 옮겼다
      const shown = method == 'exec.start' ? request : { ...labeled.params, ...labeled.inbound }
      // 다시 등록하면 연결 상태가 새로 만들어진다. 이 요청을 받은 등록의 연결만 본다
      const computer = this.computers.get(homeId)
      const isCallerConnected = () => computer?.isConnected == true
      await this.broker.waitForApproval({ caller, capability, method, params: labeled.params, shown }, { signal: ctx.signal, onWaiting: ctx.onWaiting, isCallerConnected })
    }
    if (method.startsWith('card.')) return this.cards.answer(homeId, method, params, ctx)
    if (method.startsWith('exec.')) return this.execs.answer(entry, method, request, ctx)
    return this.dispatch(method, labeled.params, { ...ctx, inbound: labeled.inbound })
  }

  // runtime:name@<등록한 컴퓨터> 를 나눈다. 그 형식이 아니면 null
  _splitAddress(raw) {
    const { runtime, query } = parseAddress(raw)
    const at = query.lastIndexOf('@')
    if (at <= 0) return null
    const entry = this.registry.byName(query.slice(at + 1))
    return entry ? { runtime, name: query.slice(0, at), entry } : null
  }

  // broker 가 주소를 해석할 때 로컬에서 찾은 결과(local)를 받아, 등록한 컴퓨터의 주소면 그 대상으로 바꾼다. 네트워크는 쓰지 않는다
  resolveTarget(raw, local) {
    const address = this._splitAddress(raw)
    if (!address) return local
    const { runtime, name, entry } = address
    if (!runtime) {
      if (local.ok || local.code != 'NOT_FOUND') return local
      return { ...local, message: `${local.message} An address on another computer needs its runtime, for example "agy:${name}@${entry.name}".` }
    }
    const handle = `${runtime}:${name}@${entry.name}`
    if (local.ok || local.code != 'NOT_FOUND') {
      const candidates = [...(local.candidates || [local.ok ? `${makeHandle(local.peer)} (on this computer)` : `${raw} (on this computer)`]), `${handle} (on ${entry.name})`]
      return { ok: false, code: 'AMBIGUOUS_TARGET', candidates, message: `Ambiguous target "${raw}". Candidates: ${candidates.join(', ')}` }
    }
    return {
      ok: true,
      match_type: 'remote',
      peer: { peer_id: handle, handle, runtime, name: `${name}@${entry.name}`, state: 'remote', remote: entry.name },
    }
  }

  // 다른 컴퓨터에서 받은 보낸 쪽 이름으로 또 다른 컴퓨터에 보내면 답장 주소가 틀리게 된다
  assertNotRelayed(sender, target) {
    if (!this._splitAddress(`${sender.runtime}:${sender.name}`)) return
    throw new RpcError(
      'REMOTE_RELAY_UNSUPPORTED',
      `${sender.runtime}:${sender.name} is on another computer and cannot send to ${target.handle} through this one. Register the two computers with each other.`,
    )
  }

  // broker.sendMessage 의 전달 단계. row 는 messages 에 적은 행이다
  deliver({ target, caller, ...delivery }) {
    const { entry } = this._splitAddress(target.handle)
    return this.computers.get(entry.home_id).deliver({ ...delivery, caller: this.outgoingCaller(caller) })
  }
}
