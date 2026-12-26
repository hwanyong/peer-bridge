import { RpcError } from '../protocol.mjs'
import { CAPABILITIES, LEVELS, levelOf, readAllow, readAsk } from './permission.mjs'
import { assertSessionKey, isSessionKey, readSession } from './store.mjs'

// 요청한 세션(caller)과 새 세션의 기록을 만든다(docs/04-session-permissions.md 2절 · 4절).
// caller: { id, previousIds, name, home, parents, allow, ask }. 뜻은 store.mjs 의 기록과 같다. 세션을 모르는 요청은 caller 가 null 이고
// 사용자의 요청으로 본다

// 이 프로세스를 실행한 세션의 id. pbridge 가 띄운 세션은 PBRIDGE_SESSION 이다. 사용자가 직접 연 Claude Code · Codex 는 셸에 자기
// 세션 id 를 넣는다. 두 값이 함께 있으면 어느 쪽이 실행했는지 알 수 없으므로 null 이다
export const sessionFromEnv = (env = process.env) => {
  if (env.PBRIDGE_SESSION) return env.PBRIDGE_SESSION
  if (env.CLAUDE_CODE_SESSION_ID && env.CODEX_THREAD_ID) return null
  const opened = env.CLAUDE_CODE_SESSION_ID || env.CODEX_THREAD_ID
  return isSessionKey(opened) ? opened : null
}

// ask 가 없는 기록은 --ask 를 더하기 전의 것이다
const toCaller = ({ id, previousIds, name, home, parents, allow, ask = [] }) => ({ id, previousIds, name, home, parents, allow, ask })

// 기록이 없는 세션은 제한이 없다. nameOf 는 그 id 로 이름을 찾는 함수이고, 찾지 못하면 id 가 이름이다
export const readCaller = (config, id, nameOf = () => null) => {
  if (id == null) return null
  const record = readSession(config, id)
  if (record) return toCaller(record)
  return { id, previousIds: [], name: nameOf(id) ?? id, home: null, parents: [], allow: null, ask: [] }
}

// card launch --resume 의 이전 세션. 기록을 적기 전에 띄운 세션이면 제한이 없다
export const readPreviousSession = (config, id) => readSession(config, id) ?? { id, previousIds: [], allow: null, ask: [] }

// 판정의 대상(permission.mjs). ids 는 그 세션을 가리키는 id 이고, 기록은 그중 첫 번째의 것이다
export const readTarget = (config, [id, ...otherIds]) => {
  const record = isSessionKey(id) ? readSession(config, id) : null
  return { ids: [id, ...otherIds.filter(Boolean), ...(record?.previousIds ?? [])], parents: record?.parents ?? [] }
}

const UNLIMITED = { allow: null, ask: [] }

// 새 세션에 적은 제한. allow 를 적지 않았으면(null) 이어 가는 세션(previous)의 제한이고, ask 에 적은 기능은 allow 에도 적었어도 ask 다
const requestedLimits = (allow, ask, previous) => {
  const { allow: allowed, ask: asked = [] } = allow == null ? previous ?? UNLIMITED : { allow: allow == 'all' ? null : allow }
  return { allow: allowed, ask: [...asked, ...ask] }
}

const isLimited = ({ allow, ask = [] }) => allow != null || ask.length > 0

// 기능마다 두 제한 가운데 좁은 쪽. 제한이 하나라도 있으면 allow 는 배열이다. ask 의 기능은 allow 에 넣지 않으므로, ask 를 모르는 판은 그
// 기능을 거절한다
const narrower = (one, other) => {
  if (![one, other].some(isLimited)) return UNLIMITED
  const levels = CAPABILITIES.map((name) => [name, LEVELS[Math.max(LEVELS.indexOf(levelOf(one, name)), LEVELS.indexOf(levelOf(other, name)))]])
  const namesOf = (level) => levels.filter((item) => item[1] == level).map(([name]) => name)
  return { allow: namesOf('allow'), ask: namesOf('ask') }
}

// caller 가 띄우는 세션의 기록과, 적은 것보다 좁아진 기능. allow · ask 는 readAllow · readAsk 가 받는 값이고, 적지 않았으면 caller 의
// 제한을, 이어 가는 세션이면 previous 의 제한도 물려받는다. 새 세션은 caller 보다 많은 기능을 갖지 못한다.
//   dropped  allow 나 ask 에 적었지만 caller 에게 없어 빠진 기능
//   raised   allow 에 적었지만 caller 가 승인을 받아야 하는 기능이라 새 세션도 승인을 받아야 하는 기능
// home 은 다른 컴퓨터에 띄울 때 그 컴퓨터의 home_id 다
export const createChild = ({ id, kind, name, caller, allow = null, ask = null, previous = null, home = null }) => {
  const wanted = requestedLimits(readAllow(allow), readAsk(ask), previous)
  const limits = narrower(wanted, caller ?? UNLIMITED)
  const asked = readAsk(ask)
  const isWritten = (capability) => asked.includes(capability) || (allow != null && levelOf(wanted, capability) != 'deny')
  const writtenAt = (level) => CAPABILITIES.filter((capability) => isWritten(capability) && levelOf(limits, capability) == level)
  return {
    record: {
      id,
      previousIds: previous ? [previous.id, ...previous.previousIds] : [],
      kind,
      name,
      home,
      parents: caller ? [{ id: caller.id, name: caller.name, home: caller.home }, ...caller.parents] : [],
      ...limits,
      createdAt: new Date().toISOString(),
      endedAt: null,
    },
    dropped: writtenAt('deny'),
    raised: writtenAt('ask').filter((capability) => !asked.includes(capability)),
  }
}

// 적은 것보다 좁아진 기능을 사용자에게 알리는 문장. 없으면 null
export const describeNarrowed = ({ record: { name }, dropped, raised }, callerName) => {
  const missing = dropped.length == 0 ? null : `${name} started without ${dropped.join(', ')}: ${callerName} does not have ${dropped.length == 1 ? 'it' : 'them'}.`
  const asking = raised.length == 0 ? null : `${name} needs approval for ${raised.join(', ')}, as ${callerName} does.`
  return [missing, asking].filter(Boolean).join(' ') || null
}

const withHomes = (caller, change) =>
  caller && { ...caller, home: change(caller.home), parents: caller.parents.map((parent) => ({ ...parent, home: change(parent.home) })) }

// 다른 컴퓨터에 보낼 caller. 이 컴퓨터(null)를 자기 home_id 로 적는다
export const toOutgoingCaller = (caller, selfHomeId) => withHomes(caller, (home) => home ?? selfHomeId)

const isText = (value) => typeof value == 'string'

// 다른 컴퓨터에서 받은 caller. 자기 home_id 를 null 로 바꾼다. id 는 파일 이름이 되므로 형식을 확인한다
export const toIncomingCaller = (received, selfHomeId) => {
  if (received == null) return null
  // --ask 를 모르는 판이 보낸 caller 에는 ask 가 없다
  const { id, previousIds, name, home, parents, allow, ask = [] } = received
  const isComplete = isText(name) && isText(home) && [previousIds, parents, ask].every(Array.isArray) && (allow === null || Array.isArray(allow))
  if (!isComplete) throw new RpcError('INVALID_PARAMS', 'The caller of this request is incomplete')
  for (const key of [id, ...previousIds, ...parents.map((parent) => parent?.id)]) assertSessionKey(key)
  return withHomes({ id, previousIds, name, home, parents: parents.map((parent) => ({ id: parent.id, name: String(parent.name), home: parent.home })), allow, ask }, (value) => (value == selfHomeId ? null : value))
}
