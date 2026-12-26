import { RpcError } from '../protocol.mjs'

// 등록한 컴퓨터가 이쪽에 할 수 있는 일(모드). hub.mjs 의 _answer 가 연결로 받은 요청마다 확인한다.
//   full        모두 할 수 있다. 기본값이고, 모드가 적히지 않은 컴퓨터도 이것이다
//   allowlist   allow 에 적은 기능만 할 수 있다
// 모르는 모드는 allowlist 로 읽는다

// 기능의 이름. 이 차례로 저장하고 출력한다
export const CAPABILITIES = ['message', 'list', 'run', 'exec', 'stop', 'logs']

export const FULL_ACCESS = { mode: 'full', allow: null }

// 메서드마다 필요한 기능. 여기에 없는 메서드는 allowlist 에서 거절한다. 일부러 뺀 것:
//   message.poll · message.wait · channel.subscribe   이 컴퓨터의 다른 세션이 받은 메시지를 읽는다
//   peer.register · peer.heartbeat   이 컴퓨터의 세션을 등록하고 고친다
//   monitor.*   등록하지 않은 세션까지 찾아 요약을 낸다
//   remote.*   이 컴퓨터가 등록한 컴퓨터들을 다룬다
const CAPABILITY_OF = new Map([
  ['message.send', 'message'],
  ['peer.list', 'list'],
  ['peer.resolve', 'list'],
  ['daemon.status', 'list'],
  ['peer.spawn', 'run'],
  ['task.create', 'run'],
  ['task.complete', 'run'],
  ['task.get', 'run'],
  ['task.list', 'run'],
  ['task.wait', 'run'],
  ['workflow.run', 'run'],
  ['workflow.get', 'run'],
  ['workflow.list', 'run'],
  ['workflow.wait', 'run'],
  ['card.launch', 'run'],
  ['exec.start', 'exec'],
  ['peer.close', 'stop'],
  ['workflow.cancel', 'stop'],
  ['daemon.shutdown', 'stop'],
  ['card.stop', 'stop'],
  ['logs.tail', 'logs'],
  ['card.log', 'logs'],
])

// 모드와 무관한 메서드. daemon.ping 은 연결을 확인하고, card.* 세 개는 이미 띄운 카드 세션을, exec.* 네 개는
// 이미 시작한 명령을 이어 가는 데 쓴다. exec.* 는 그 명령을 시작한 컴퓨터의 요청만 받는다(execs.mjs).
// remote.unpair 는 hub.mjs 가 이 확인 전에 처리한다
const UNRESTRICTED_METHODS = ['daemon.ping', 'card.update', 'card.between_turns', 'card.settle', 'exec.read', 'exec.write', 'exec.keep', 'exec.stop']

// message.send 의 contract 는 task 를 끝낼 수 있고, raw_body 는 보낸 쪽 표시 없이 워커의 프롬프트가 된다
const capabilityOf = (method, params) => (method == 'message.send' && (params.contract || params.raw_body) ? 'run' : CAPABILITY_OF.get(method))

export const toAccess = ({ mode, allow }) => {
  if (mode == 'full' && allow == undefined) return FULL_ACCESS
  if (mode == 'full') throw new RpcError('INVALID_PARAMS', 'Mode "full" takes no list; it allows everything')
  if (mode != 'allowlist') throw new RpcError('INVALID_PARAMS', `The mode must be full or allowlist, got ${JSON.stringify(mode)}`)
  const names = Array.isArray(allow) ? allow : []
  const unknown = names.filter((name) => !CAPABILITIES.includes(name))
  if (names.length == 0 || unknown.length > 0) {
    const got = unknown.length > 0 ? `, got ${unknown.map((name) => JSON.stringify(name)).join(', ')}` : ''
    throw new RpcError('INVALID_PARAMS', `Mode "allowlist" needs one or more of ${CAPABILITIES.join(',')}${got}`)
  }
  return { mode, allow: CAPABILITIES.filter((name) => names.includes(name)) }
}

const isAllowed = ({ mode, allow }, method, params) =>
  mode == 'full' || UNRESTRICTED_METHODS.includes(method) || allow.includes(capabilityOf(method, params))

// 오류는 요청한 컴퓨터에 보인다. self_name 은 그 컴퓨터가 이쪽을 부르는 이름이고, name 은 이쪽에서 모드를 바꿀 때 쓰는 이름이다
export const notAllowed = ({ name, self_name: selfName }, refusal, fix = '') =>
  new RpcError('REMOTE_NOT_ALLOWED', `${selfName} ${refusal}. On ${selfName}, run ${fix}"pbridge remote mode ${name} full" to allow everything.`)

export const assertAllowed = (entry, access, method, params) => {
  const { name, self_name: selfName } = entry
  if (method == 'remote.mode') {
    throw new RpcError('REMOTE_NOT_ALLOWED', `What this computer may do on ${selfName} is read and changed only on ${selfName}: run "pbridge remote mode ${name}" there.`)
  }
  if (isAllowed(access, method, params)) return
  const capability = capabilityOf(method, params)
  if (!capability) throw notAllowed(entry, `does not allow "${method}" from this computer, and no allowlist entry covers it`)
  const { allow } = toAccess({ mode: 'allowlist', allow: [...access.allow, capability] })
  throw notAllowed(entry, `does not allow "${capability}" from this computer (${method})`, `"pbridge remote mode ${name} allowlist ${allow.join(',')}" to allow it, or `)
}
