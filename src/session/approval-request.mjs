import { RpcError, showControlChars } from '../protocol.mjs'

// 승인 요청이 무엇을 하려는지 적은 값(request)과, 그것을 화면과 메시지에 내는 줄.
// request: { action, target, folder, command, prompt, details }. action 은 메서드, command 는 argv, prompt 는 AI 가 받을 글이고,
// details 는 나머지 인자 전부다([이름, 글] 의 배열). 승인하는 쪽이 보지 못한 인자가 실행되지 않게 모르는 인자도 details 에 적는다

// 실행하는 쪽이 읽는 차례와 같게 프롬프트가 든 인자의 이름을 고른다. firstGiven 은 a ?? b, firstFilled 는 a || b 로 읽는 메서드의 것이다
const firstGiven = (...names) => (params) => names.find((name) => params[name] != null)
const firstFilled = (...names) => (params) => names.find((name) => params[name])
const isCrossReview = ({ template }) => String(template).toLowerCase() == 'cross-review'
const folderOrDefault = ({ cwd }) => cwd || process.cwd()

// 메서드마다 대상 · 폴더 · 프롬프트를 broker.mjs 의 그 메서드와 같은 규칙으로 읽는 함수. used 는 대상에 이미 나오는 인자와, pbridged 가
// 요청한 세션의 이름으로 바꾼 인자다(broker.mjs 의 withLimitedSender). hasPeer 면 대상이 이미 있는 세션이라, 주소에서 찾은 세션의 이름을 함께 적는다
const SHAPES = {
  'peer.spawn': { target: ({ runtime, name }) => `${runtime}:${name}`, used: ['runtime', 'name', 'spawned_by'], promptField: firstFilled('initial_prompt'), folder: folderOrDefault },
  'card.launch': { target: ({ service, name }) => `${service ?? 'card'}:${name}`, used: ['service', 'name'], promptField: firstGiven('prompt') },
  'message.send': { target: ({ to }) => to, used: ['to', 'from'], promptField: firstGiven('body', 'message'), hasPeer: true },
  'task.create': { target: ({ to }) => to, used: ['to', 'from'], promptField: firstGiven('prompt', 'body', 'message'), hasPeer: true },
  'task.complete': { target: ({ request_id: id }) => id, used: ['request_id'] },
  'workflow.run': { target: ({ template }) => template, used: ['template'], promptField: (params) => (isCrossReview(params) ? firstFilled('prompt', 'task')(params) : null), folder: folderOrDefault },
  'workflow.cancel': { target: ({ workflow_id: id }) => id, used: ['workflow_id'] },
  'peer.close': { target: ({ target, peer_id: id }) => target || id, used: ['target', 'peer_id'], hasPeer: true },
  'card.stop': { target: ({ sessionId }) => sessionId, used: ['sessionId'], hasPeer: true },
}
const NO_SHAPE = { target: () => null, used: [] }

// 이 요청을 가리키는 id. 무엇을 하는지와 상관없다
const REQUEST_IDS = ['sessionId', 'execId', 'msg_id']
// 이보다 긴 글은 앞부분만 기록하고 남은 글자 수를 적는다
const MAX_TEXT = 100_000

const clean = (text) => showControlChars(text).replaceAll('\n', ' ')

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}\n(${text.length - max} more characters)` : text)

const HIDDEN = '(not shown)'
const isObject = (value) => typeof value == 'object' && value != null
// 비밀 값을 담는 인자. 배열이나 객체 안에 있어도(예: workflow 의 spawn.env) env 는 이름만 남기고 csrf_token 은 있다는 것만 남긴다
const hideSecret = (name, value) => {
  if (value == null || !['env', 'csrf_token'].includes(name)) return value
  return name == 'env' && isObject(value) && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).map((key) => [key, HIDDEN])) : HIDDEN
}

// 인자의 형은 아직 확인하지 않았다. 글자가 아니면 JSON 으로 적는다
const textOf = (value) => (value == null ? null : clip(typeof value == 'string' ? value : JSON.stringify(value, hideSecret), MAX_TEXT))

const detailOf = ([name, value]) => (name == 'env' && isObject(value) && !Array.isArray(value) ? ['env names', Object.keys(value).join(', ')] : [name, textOf(hideSecret(name, value))])

// 뜻이 없는 값만 뺀다. false 와 빈 배열은 기본값과 다른 동작일 수 있어 적는다
const isEmpty = (value) => value == null || value === '' || (isObject(value) && !Array.isArray(value) && Object.keys(value).length == 0)

// peerName 은 이 요청의 주소에서 찾은 세션의 이름이다(broker.mjs 의 readTargets)
export const describeRequest = (method, params, peerName = null) => {
  const { target, used, promptField: readPromptField, folder = ({ cwd }) => cwd, hasPeer } = SHAPES[method] ?? NO_SHAPE
  const promptField = readPromptField?.(params)
  const address = textOf(target(params))
  const hasCommand = Array.isArray(params.argv)
  const written = [...used, promptField, 'cwd', ...(hasCommand ? ['argv'] : []), ...REQUEST_IDS]
  return {
    action: method,
    target: hasPeer && peerName && peerName != address ? `${peerName} (${address})` : address,
    folder: textOf(folder(params)),
    command: hasCommand ? params.argv.map(textOf) : null,
    prompt: promptField ? textOf(params[promptField]) : null,
    details: Object.entries(params).filter(([name, value]) => !written.includes(name) && !isEmpty(value)).map(detailOf),
  }
}

const isText = (value) => typeof value == 'string'
const isTextOrNull = (value) => value == null || isText(value)

// 다른 컴퓨터가 보낸 승인 요청의 모양이 그쪽 pbridged 가 만드는 것과 같은지 확인한다. 다르면 목록 전체를 글로 적지 못한다
export const assertApproval = ({ id, capability, caller, parents, request, created_at: createdAt }) => {
  const { action, target, folder, command, prompt, details } = request ?? {}
  const isValid = [id, capability, createdAt, action].every(isText)
    && Array.isArray(parents) && [caller, ...parents].every((session) => isText(session?.id) && isText(session.name))
    && [target, folder, prompt].every(isTextOrNull)
    && (command == null || (Array.isArray(command) && command.every(isTextOrNull)))
    && Array.isArray(details) && details.every((item) => Array.isArray(item) && item.length == 2 && isText(item[0]) && isTextOrNull(item[1]))
  if (!isValid) throw new RpcError('INVALID_PARAMS', 'The approval request is not in a form this pbridged can show')
}

// 셸에 붙여 넣을 명령이 아니라 인자의 경계를 보여 주는 글이다
const commandText = (argv) => argv.map((arg) => (arg != null && /^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(' ')

// 여러 줄의 글은 줄마다 앞에 | 를 붙인다. 글 안의 줄이 아래 항목(Approve: …)처럼 보이지 않게 한다
const blockLines = (text, max) => clip(text, max).split('\n').map((line) => `  | ${clean(line)}`)

const fieldLines = (label, text, max) => {
  if (text == null) return []
  return text.includes('\n') || text.length > max ? [`${label}:`, ...blockLines(text, max)] : [`${label}: ${clean(text)}`]
}

const clockText = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false })

// 실행할 것의 전부. 대상과 메서드는 뺀다
const requestLines = ({ folder, command, prompt, details }, maxChars) => [
  ...fieldLines('Folder', folder, maxChars),
  ...fieldLines('Command', command && commandText(command), maxChars),
  ...fieldLines('Prompt', prompt, maxChars),
  ...details.flatMap(([name, text]) => fieldLines(clean(name), text, maxChars)),
]

// 앱처럼 화면을 따로 그리는 클라이언트에 내는 글. 인자를 읽는 규칙을 클라이언트가 다시 만들지 않게 한다
export const requestText = (request) => requestLines(request, Infinity).join('\n')

// 승인 요청 하나(daemon/approvals.mjs 의 viewOf)를 여러 줄로. maxChars 는 프롬프트와 인자마다 보여 줄 글자 수다
export const approvalLines = ({ caller, started_by: startedBy, capability, computer, request, expires_at: expiresAt }, { maxChars = Infinity } = {}) => [
  `${clean(caller)}${startedBy ? ` (started by ${clean(startedBy)})` : ''} asks for "${clean(capability)}": ${clean(request.action)}${request.target ? ` ${clean(request.target)}` : ''}`,
  ...fieldLines('Computer', computer ?? 'this computer', maxChars),
  ...requestLines(request, maxChars),
  `Refused automatically at ${clockText(expiresAt)}`,
]

// 한 줄 요약. 목록과 OS 알림에 쓴다
export const approvalSummary = ({ caller, request, computer }) => {
  const what = request.command ? commandText(request.command) : [request.target, request.prompt].filter(Boolean).join(': ')
  return clean(`${caller} asks for ${request.action}${computer ? ` on ${computer}` : ''}${what ? `: ${what}` : ''}`)
}
