import { getProjectLabel } from '../project.mjs'
import { makeHandle } from '../protocol.mjs'
import { resolveTarget } from '../daemon/resolver.mjs'

// 이쪽의 요청 인자를 등록한 컴퓨터에 보낼 모양으로 바꾼다. 상대는 이쪽의 peer id · 폴더를 모른다

// 상대가 답장 주소로 쓸 보낸 쪽. 이 컴퓨터에 같은 이름의 peer 가 둘 이상이면 프로젝트를 붙인 이름(proj/auth)으로 보낸다.
// can_reply 가 거짓이면 등록하지 않은 보낸 쪽(cli:user)이라 답장을 받을 곳이 없다
export const localSender = (broker, { id, runtime, name, cwd }) => {
  const isShared = Boolean(cwd) && broker.db.getActivePeersByName(runtime, name).length > 1
  return { runtime, name: isShared ? `${getProjectLabel(cwd)}/${name}` : name, can_reply: Boolean(id) }
}

// messages 의 행을 상대 broker 의 message.send 인자로 바꾼다. msg_id 로 상대가 중복을 가리고, hop_count 로 두 broker 가 같은 수를 센다
export const toRemoteMessage = (broker, row, skipGuards) => ({
  to: row.to_peer_id.slice(0, row.to_peer_id.lastIndexOf('@')),
  from: localSender(broker, {
    id: row.from_peer_id,
    runtime: row.from_runtime,
    name: row.from_name,
    cwd: row.from_peer_id ? broker.db.getPeer(row.from_peer_id)?.cwd : null,
  }),
  body: row.body,
  kind: row.kind,
  msg_id: row.msg_id,
  thread_id: row.thread_id,
  reply_expected: row.reply_expected,
  hop_count: row.hop_count,
  max_hops: row.max_hops,
  delivery_mode: row.delivery_mode,
  skip_guards: skipGuards,
})

// workflow.run 의 참가자 · 작업처럼 cwd 를 안에 갖는 자리까지 폴더를 바꾼 인자를 낸다
const NESTED_FIELDS = ['spawn', 'author', 'reviewer', 'tasks', 'workers', 'join_to', 'join_spawn']

export const visitFolders = (params, change) => {
  if (Array.isArray(params)) return params.map((item) => visitFolders(item, change))
  if (!params || typeof params != 'object') return params
  const changed = { ...params }
  if (typeof params.cwd == 'string' && params.cwd) changed.cwd = change(params.cwd)
  for (const field of NESTED_FIELDS) {
    if (params[field]) changed[field] = visitFolders(params[field], change)
  }
  return changed
}

// peer id · 세션 id · 이름을 handle 로 바꾼다. 다른 컴퓨터의 주소와 찾지 못한 값은 그대로 둔다
const toHandle = (broker, value, cwd) => {
  const found = resolveTarget(broker.db, value, { includeOffline: true, checkNativeClaude: false, cwd })
  return found.ok ? makeHandle(found.peer) : value
}

// remote.call 에서 보내지 않는 인자. 앞의 세 개는 broker 만 정하고, 뒤의 세 개는 이 컴퓨터의 Antigravity 에 접속하는 값이다
const LOCAL_ONLY_FIELDS = ['msg_id', 'hop_count', 'skip_guards', 'ls_address', 'csrf_token', 'project_id']

export const toRemoteParams = (given, { broker, mapCwd }) => {
  const params = Object.fromEntries(Object.entries(given).filter(([field]) => !LOCAL_ONLY_FIELDS.includes(field)))
  const cwd = params.cwd || null
  const sent = visitFolders(params, mapCwd)
  if (params.from) sent.from = localSender(broker, broker._resolveSender(params.from, cwd))
  for (const field of ['callback_to', 'coordinator', 'spawned_by']) {
    if (typeof params[field] == 'string' && params[field]) sent[field] = toHandle(broker, params[field], cwd)
  }
  return sent
}
