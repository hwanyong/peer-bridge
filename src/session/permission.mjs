import { RpcError } from '../protocol.mjs'

// 세션이 할 수 있는 일(docs/04-session-permissions.md 5절 ~ 7절). 판정은 assertSessionAllowed 하나가 한다. 부르는 곳은 세 군데다:
//   daemon/server.mjs   로컬 소켓으로 온 요청
//   remote/hub.mjs      다른 컴퓨터에서 온 요청
//   card/cli.mjs        pbridged 를 거치지 않는 card launch · card stop

// 기능의 이름. 이 차례로 저장하고 출력한다
export const CAPABILITIES = ['message', 'run', 'exec', 'stop']

// 메서드마다 필요한 기능
const CAPABILITY_OF = new Map([
  ['message.send', 'message'],
  ['peer.spawn', 'run'],
  ['card.launch', 'run'],
  ['task.create', 'run'],
  ['task.complete', 'run'],
  ['workflow.run', 'run'],
  ['exec.start', 'exec'],
  ['peer.close', 'stop'],
  ['card.stop', 'stop'],
  ['workflow.cancel', 'stop'],
  ['daemon.shutdown', 'stop'],
])

// 제한된 세션에도 항상 허용하는 메서드. 조회, 자기 등록과 메시지 받기, 이미 띄운 것을 이어 가는 요청이다. remote.call · remote.card_* ·
// remote.exec_* 는 대상이 있는 컴퓨터가 확인한다. 이 목록과 위의 표에 없는 메서드(remote.add 등)는 제한된 세션에서 거절한다
const ALWAYS_ALLOWED = [
  'daemon.ping',
  'daemon.status',
  'peer.register',
  'peer.heartbeat',
  'peer.list',
  'peer.resolve',
  'message.poll',
  'message.wait',
  'channel.subscribe',
  'monitor.snapshot',
  'monitor.subscribe',
  'task.get',
  'task.list',
  'task.wait',
  'workflow.get',
  'workflow.list',
  'workflow.wait',
  'logs.tail',
  'approval.list',
  // 답할 수 있는 세션인지는 그 요청의 기능으로 확인한다(daemon/approvals.mjs)
  'approval.answer',
  'card.log',
  'card.update',
  'card.between_turns',
  'card.settle',
  'card.approval',
  'exec.read',
  'exec.write',
  'exec.keep',
  'exec.stop',
  'remote.list',
  'remote.call',
]
const ALWAYS_ALLOWED_PREFIXES = ['remote.card_', 'remote.exec_']
// 조상이 자손에게 항상 할 수 있는 기능
const OVER_DESCENDANTS = ['message', 'run', 'stop']
// 자기가 맡은 작업과 자기가 시작한 workflow 에 항상 할 수 있는 메서드
const OVER_OWN = ['task.complete', 'workflow.cancel']

const isAlwaysAllowed = (method) => ALWAYS_ALLOWED.includes(method) || ALWAYS_ALLOWED_PREFIXES.some((prefix) => String(method).startsWith(prefix))

// message.send 의 contract 는 task 를 끝낼 수 있고, raw_body 는 보낸 쪽 표시 없이 워커의 프롬프트가 된다
const capabilityOf = (method, params) => (method == 'message.send' && (params.contract || params.raw_body) ? 'run' : CAPABILITY_OF.get(method))

// 기능 이름의 배열을 CAPABILITIES 의 차례로 낸다. field 와 takes 는 오류에 적는다
const readNames = (value, field, takes) => {
  const unknown = Array.isArray(value) ? value.filter((name) => !CAPABILITIES.includes(name)) : [value]
  if (unknown.length > 0) throw new RpcError('INVALID_PARAMS', `"${field}" takes ${takes}, got ${unknown.map((name) => JSON.stringify(name)).join(', ')}`)
  return CAPABILITIES.filter((name) => value.includes(name))
}

// --allow 와 allow 인자의 값. 'all'(제한 없음) 또는 기능 이름의 배열. 적지 않았으면 null
export const readAllow = (value) => {
  if (value == null) return null
  return value == 'all' ? 'all' : readNames(value, 'allow', `${CAPABILITIES.join(', ')}, none or all`)
}

// --ask 와 ask 인자의 값. 승인을 받아야 하는 기능 이름의 배열. 적지 않았으면 빈 배열
export const readAsk = (value) => (value == null ? [] : readNames(value, 'ask', CAPABILITIES.join(', ')))

// 명령의 --allow <기능,…|none|all>
export const parseAllowFlag = (text) => {
  if (text == undefined) return null
  if (text == 'none') return []
  if (typeof text != 'string') throw new RpcError('INVALID_PARAMS', `--allow needs a value: ${CAPABILITIES.join(', ')}, none or all`)
  return readAllow(text == 'all' ? 'all' : text.split(',').map((name) => name.trim()))
}

// 명령의 --ask <기능,…>
export const parseAskFlag = (text) => {
  if (text == undefined) return []
  if (typeof text != 'string') throw new RpcError('INVALID_PARAMS', `--ask needs a value: ${CAPABILITIES.join(', ')}`)
  return readAsk(text.split(',').map((name) => name.trim()))
}

// 기능 하나에 대한 세션의 값. 넓은 것부터 allow(허용) · ask(승인을 받아야 함) · deny(거절)
export const LEVELS = ['allow', 'ask', 'deny']
export const levelOf = ({ allow, ask = [] }, capability) => {
  if (ask.includes(capability)) return 'ask'
  return allow == null || allow.includes(capability) ? 'allow' : 'deny'
}

const keysOf = ({ id, previousIds = [] }) => [id, ...previousIds]
const hasAny = (ids, keys) => ids.some((id) => keys.includes(id))
const isDescendant = (caller, target) => hasAny(target.parents.map(({ id }) => id), keysOf(caller))
const isAncestor = (caller, target) => hasAny(target.ids, caller.parents.map(({ id }) => id))
const isSelf = (caller, target) => hasAny(target.ids, keysOf(caller))

const refusal = (caller, method, capability) => {
  const [parent] = caller.parents
  const what = capability ? `"${capability}" (${method})` : `use ${method}`
  const setBy = parent ? `when ${parent.name} started it` : 'when it was started'
  const askWhom = parent?.name ?? 'the user'
  return new RpcError(
    'SESSION_NOT_ALLOWED',
    `${caller.name} may not ${what}. This was set ${setBy}. Nothing ran. Report to ${askWhom} and ask ${parent ? 'it' : 'them'} to do this.`,
  )
}

// caller 는 요청한 세션(caller.mjs), readTargets 는 요청의 대상 세션 목록을 내는 함수다. 판정에 대상이 필요할 때만 부른다.
// 대상: ids(그 세션을 가리키는 id 전부) · parents(조상 목록) · hasMessagedCaller(caller 에게 메시지를 보낸 적이 있음) ·
//   isElsewhere(다른 컴퓨터의 세션. 그 컴퓨터가 확인한다). 새 세션을 띄우는 요청의 대상은 빈 배열이다
// 거절하면 오류이고, 바로 실행해도 되면 null, 승인을 받은 뒤에 실행해야 하면 그 기능의 이름이다. 승인을 기다리는 것은 부른 쪽이 한다
// (daemon/approvals.mjs)
export const assertSessionAllowed = (caller, method, params, readTargets = () => []) => {
  if (!caller || caller.allow == null) return null
  if (isAlwaysAllowed(method)) return null
  const capability = capabilityOf(method, params)
  if (!capability) throw refusal(caller, method, null)
  const level = levelOf(caller, capability)
  if (level == 'allow') return null
  const targets = readTargets()
  const isEvery = (matches) => targets.length > 0 && targets.every(matches)
  if (isEvery(({ isElsewhere }) => isElsewhere)) return null
  if (OVER_DESCENDANTS.includes(capability) && isEvery((target) => isDescendant(caller, target))) return null
  if (capability == 'message' && isEvery((target) => isAncestor(caller, target) || target.hasMessagedCaller)) return null
  if (OVER_OWN.includes(method) && isEvery((target) => isSelf(caller, target))) return null
  if (level == 'ask') return capability
  throw refusal(caller, method, capability)
}
