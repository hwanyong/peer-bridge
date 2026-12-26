import { callRpc, startDaemonDetached } from '../client/rpc.mjs'
import { getConfig } from '../config.mjs'
import { RpcError } from '../protocol.mjs'
import { approvalLines, approvalSummary } from '../session/approval-request.mjs'

// pbridge approvals [list] | show <id> | approve <id> | deny <id>. 이 컴퓨터가 기다리는 요청과, 다른 컴퓨터가 이 컴퓨터에 알린 요청
const USAGE = 'Usage: pbridge approvals [list] | show <id> | approve <id> | deny <id> [--json]'
// 다른 컴퓨터의 답(remote/approvals.mjs 의 ANSWER_TIMEOUT_MS)보다 길다
const ANSWER_TIMEOUT_MS = 40_000

const describeItem = (approval) => `${approval.id}  ${String(Math.ceil(approval.remaining_ms / 1000)).padStart(5)}s left  ${approvalSummary(approval).slice(0, 160)}`

const answerWith = (approve) => async ({ id, call }) => {
  const result = await call('approval.answer', { id, approve }, ANSWER_TIMEOUT_MS)
  return { result, text: approve ? `Approved ${id}. It runs now, once.` : `Denied ${id}. It does not run.` }
}

const COMMANDS = {
  list: async ({ call }) => {
    const result = await call('approval.list')
    return { result, text: result.approvals.length ? result.approvals.map(describeItem).join('\n') : 'Nothing is waiting for approval.' }
  },
  show: async ({ id, call }) => {
    const { approvals } = await call('approval.list')
    const result = approvals.find((approval) => approval.id == id)
    if (!result) throw new RpcError('APPROVAL_NOT_FOUND', `No request "${id}" is waiting for approval.`)
    return { result, text: approvalLines(result).join('\n') }
  },
  approve: answerWith(true),
  deny: answerWith(false),
}

export const runApprovalsCommand = async ({ positionals, flags }) => {
  const [, sub = 'list', id] = positionals
  const command = Object.hasOwn(COMMANDS, sub) ? COMMANDS[sub] : null
  if (!command || (sub != 'list' && !id)) throw new Error(USAGE)
  const config = getConfig()
  await startDaemonDetached({ config })
  const { result, text } = await command({ id, call: (method, params = {}, timeoutMs = 10_000) => callRpc(method, params, { config, timeoutMs }) })
  process.stdout.write(flags.json ? `${JSON.stringify(result, null, 2)}\n` : `${text}\n`)
  return 0
}
