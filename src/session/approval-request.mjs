import { stripControlChars } from '../protocol.mjs'

// 승인 요청이 무엇을 하려는지 적은 값(request)과, 그것을 화면과 메시지에 내는 줄.
// request: { action, target, folder, command, prompt, details }. action 은 메서드, command 는 argv, prompt 는 AI 가 받을 글이고,
// details 는 나머지 인자 전부다([이름, 글] 의 배열). 승인하는 쪽이 보지 못한 인자가 실행되지 않게 모르는 인자도 details 에 적는다

// 메서드마다 대상과 프롬프트가 든 인자
const SHAPES = {
  'peer.spawn': { target: ({ runtime, name }) => `${runtime}:${name}`, used: ['runtime', 'name'], prompts: ['initial_prompt'] },
  'card.launch': { target: ({ service, name }) => `${service ?? 'card'}:${name}`, used: ['service', 'name'], prompts: ['prompt'] },
  'message.send': { target: ({ to }) => to, used: ['to'], prompts: ['body', 'message'] },
  'task.create': { target: ({ to }) => to, used: ['to'], prompts: ['prompt', 'body', 'message'] },
  'task.complete': { target: ({ request_id: id }) => id, used: ['request_id'], prompts: [] },
  'workflow.run': { target: ({ template }) => template, used: ['template'], prompts: ['goal', 'prompt'] },
  'workflow.cancel': { target: ({ workflow_id: id }) => id, used: ['workflow_id'], prompts: [] },
  'peer.close': { target: ({ target, peer_id: id }) => target ?? id, used: ['target', 'peer_id'], prompts: [] },
  'card.stop': { target: ({ sessionId }) => sessionId, used: ['sessionId'], prompts: [] },
}
const NO_SHAPE = { target: () => null, used: [], prompts: [] }

// 요청한 쪽이 고르지 않은 값과, 이 컴퓨터의 Antigravity 에 접속하는 값
const HIDDEN = ['from', 'spawned_by', 'sessionId', 'execId', 'cardSessionId', 'ls_address', 'csrf_token', 'project_id', 'msg_id', 'hop_count', 'skip_guards']
// 비밀 값을 담을 수 있어 이름만 적는다
const ENV_FIELDS = ['env']
// 이보다 긴 글은 앞부분만 기록하고 남은 글자 수를 적는다
const MAX_TEXT = 100_000

// 글의 방향을 바꾸는 문자. 화면에 보이는 차례가 실제 글과 달라진다
const BIDI_CONTROLS = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
const clean = (text) => stripControlChars(text).replace(BIDI_CONTROLS, '')

const clip = (text, max) => (text.length > max ? `${text.slice(0, max)}\n(${text.length - max} more characters)` : text)

const detailOf = ([name, value]) => {
  if (ENV_FIELDS.includes(name)) return [`${name} names`, Object.keys(value).join(', ')]
  return [name, clip(typeof value == 'string' ? value : JSON.stringify(value), MAX_TEXT)]
}

const isEmpty = (value) => value == null || value === '' || value === false || (typeof value == 'object' && Object.keys(value).length == 0)

export const describeRequest = (method, params) => {
  const { target, used, prompts } = SHAPES[method] ?? NO_SHAPE
  const promptField = prompts.find((name) => !isEmpty(params[name]))
  const written = [...used, promptField, 'cwd', 'argv', ...HIDDEN]
  return {
    action: method,
    target: target(params) ?? null,
    folder: params.cwd ?? null,
    command: params.argv ?? null,
    prompt: promptField ? clip(String(params[promptField]), MAX_TEXT) : null,
    details: Object.entries(params).filter(([name, value]) => !written.includes(name) && !isEmpty(value)).map(detailOf),
  }
}

// 셸에 붙여 넣을 명령이 아니라 인자의 경계를 보여 주는 글이다
const commandText = (argv) => argv.map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(' ')

// 여러 줄의 글은 줄마다 앞에 | 를 붙인다. 글 안의 줄이 아래 항목(Approve: …)처럼 보이지 않게 한다
const blockLines = (text, max) => clip(text, max).split('\n').map((line) => `  | ${clean(line)}`)

const fieldLines = (label, text, max) => {
  if (text == null) return []
  return text.includes('\n') || text.length > max ? [`${label}:`, ...blockLines(text, max)] : [`${label}: ${clean(text)}`]
}

const clockText = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false })

// 승인 요청 하나(daemon/approvals.mjs 의 viewOf)를 여러 줄로. maxChars 는 프롬프트와 인자마다 보여 줄 글자 수다
export const approvalLines = ({ caller, started_by: startedBy, capability, computer, request, expires_at: expiresAt }, { maxChars = Infinity } = {}) => [
  `${clean(caller)}${startedBy ? ` (started by ${clean(startedBy)})` : ''} asks for "${capability}": ${request.action}${request.target ? ` ${clean(request.target)}` : ''}`,
  ...fieldLines('Computer', computer ?? 'this computer', maxChars),
  ...fieldLines('Folder', request.folder, maxChars),
  ...fieldLines('Command', request.command && commandText(request.command), maxChars),
  ...fieldLines('Prompt', request.prompt, maxChars),
  ...request.details.flatMap(([name, text]) => fieldLines(clean(name), text, maxChars)),
  `Refused automatically at ${clockText(expiresAt)}`,
]

// 한 줄 요약. 목록과 OS 알림에 쓴다
export const approvalSummary = ({ caller, request, computer }) => {
  const what = request.command ? commandText(request.command) : [request.target, request.prompt].filter(Boolean).join(': ')
  return clean(`${caller} asks for ${request.action}${computer ? ` on ${computer}` : ''}${what ? `: ${what}` : ''}`)
}
