// 환경 변수 가운데 그 값을 받은 세션 · 차례 하나를 가리키는 것. 데몬과 tmux 서버는 자기를 시작한 세션의 env 를 계속 갖고 있어,
// 그대로 넘기면 서로 다른 worker 가 같은 id 를 갖는다. worker 에는 물려받은 값을 넘기지 않고, peer.spawn 의 env 로 명시한 값만 넘긴다.
// 데몬의 env 에서는 지우지 않는다(runtime/conv-api.mjs 가 ANTIGRAVITY_CONVERSATION_ID 의 대화를 삭제에서 보호한다)
export const SESSION_ENV_KEYS = [
  'CLAUDE_CODE_SESSION_ID',
  'CODEX_THREAD_ID',
  'CODEX_SESSION_ID',
  'ANTIGRAVITY_CONVERSATION_ID',
  'PBRIDGE_PEER_NAME',
  // 띄우는 코드가 그 세션의 id 를 새로 넣는다(session/caller.mjs)
  'PBRIDGE_SESSION',
  // vmq 의 차례를 가리키는 값. VM_QUEUE_DIR · VM_QUEUE_LEASE 같은 설정 값은 넘긴다
  'VM_QUEUE_OWNER',
  'VM_QUEUE_TICKET',
  'VM_QUEUE_LABEL',
  'VM_QUEUE_GRANTED',
  'VM_QUEUE_RUN',
  'VM_QUEUE_INTERNAL',
]

export const inheritedEnv = (env = process.env) => {
  const copy = { ...env }
  for (const key of SESSION_ENV_KEYS) delete copy[key]
  return copy
}
