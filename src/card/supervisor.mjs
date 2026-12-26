import { callRpc } from '../client/rpc.mjs'
import { createHeadlessWorker } from '../runtime/workers.mjs'
import { SESSION_ENV_KEYS } from '../runtime/session-env.mjs'
import { levelOf } from '../session/permission.mjs'
import { readSession } from '../session/store.mjs'
import { betweenTurnsFailure, runBetweenTurns } from './between-turns.mjs'
import { CARD_EXECUTOR, SERVICE_BIN_KEYS, appendTranscript, cardsDir, readState, writeState } from './store.mjs'

// `pbridge card supervise <sessionId>`: `pbridge card launch` 가 카드마다 detached 로 띄우는 감독 프로세스.
// 서비스(agy · codex)의 턴을 돌리고, 턴이 끝날 때마다 --between-turns 명령으로 다음 턴을 정한다(계약 6절).
// 다른 컴퓨터가 띄운 세션이면 그 명령은 그 컴퓨터가 실행하고, 이 프로세스는 pbridged 를 거쳐 결과를 받는다(상태 파일의 hasRemoteBetweenTurns).
// launch 가 상태 파일에 적은 값(service · bin · model · effort · provider · profile · betweenTurns …)을 읽고,
// 프롬프트와 env 값은 stdin 으로 받는다. 둘 다 ps 출력과 상태 파일에 남기지 않기 위해서다.

// 이 세션을 띄운 컴퓨터와 연결되지 않아 between-turns 명령의 결과를 받지 못했을 때 다시 묻는 간격
const ASK_RETRY_MS = 5000
// 연결이 없거나 끊겨서 답을 받지 못한 오류. 이 밖의 오류는 다시 물어도 같다
const isUnansweredError = ({ code }) => code == 'DAEMON_UNREACHABLE' || code == 'ABORTED' || String(code).startsWith('REMOTE_')
// 승인을 받지 못한 카드의 detail
const APPROVAL_DETAILS = { SESSION_APPROVAL_DENIED: 'approval_denied', SESSION_APPROVAL_TIMEOUT: 'approval_timeout' }
// 답하기 전에 pbridged 가 멈춘 오류
const RETRIED_APPROVAL_CODES = ['DAEMON_UNREACHABLE', 'SESSION_APPROVAL_CANCELLED', 'ABORTED']
// 턴 한 번의 시간 제한은 두지 않는다. setTimeout 이 받는 최대값(2^31-1 ms)을 넘기지 않으려고 이 값을 쓴다.
const NO_TURN_LIMIT_MS = 2_147_483_647
// 계약 3절 failed 의 rate_limited. 서비스 CLI 가 오류 메시지에 쓰는 낱말로 가른다.
const RATE_LIMITED = /\b429\b|rate[ _-]?limit|quota|resource_exhausted|usage limit|hit your [a-z0-9 -]*limit/i

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const readStdin = async () => {
  const chunks = []
  for await (const chunk of process.stdin) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

const log = (text) => {
  for (const line of String(text).split('\n')) process.stdout.write(`${new Date().toISOString()} ${line}\n`)
}

// 서비스 CLI 는 알림 줄을 먼저 쓰고 실패 이유를 마지막에 쓸 수 있다(2026-12-11 gemini 0.46.0 에서 YOLO 알림 · 승인 모드 알림 다음 줄이
// 인증 오류였다. Gemini CLI 지원은 2026-12-14 에 뺐고 agy · codex 도 같은 규칙으로 읽는다). 그래서 턴 실패의 detail 은 마지막 줄이다. between-turns 명령의 detail(stderr 첫 줄)은 계약 6절대로 따로 정한다.
const lastLine = (text) => String(text || '').trim().split('\n').map((line) => line.trim()).filter(Boolean).at(-1) || ''

const failedOf = (message) => ({
  state: 'failed',
  exitReason: RATE_LIMITED.test(message) ? 'rate_limited' : 'error',
  detail: lastLine(message).slice(0, 500) || null,
})

// launch 가 --env-json 에서 읽은 값: 문자열은 넣고 null 은 지운다
const applyEnv = (values) => {
  for (const [key, value] of Object.entries(values || {})) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }
}

// 반환값은 이 프로세스의 종료 코드다. stop 신호는 상태를 stopped 로 적고 종료 코드 143 으로 끝낸다.
export const runCardSupervisor = async ({ config, sessionId }) => {
  const dir = cardsDir(config)
  const state = readState(dir, sessionId)
  state.pid = process.pid
  writeState(dir, state)

  const finish = (patch) => {
    Object.assign(state, { pid: null, status: null, endedAt: Date.now() }, patch)
    writeState(dir, state)
    log(`[pbridge card] ${state.shortId} state=${state.state} exitReason=${state.exitReason}${state.detail ? ` detail=${state.detail}` : ''}`)
    return state.state == 'done' ? 0 : 1
  }
  const setStatus = (runState, status) => {
    if (state.state == runState && state.status == status) return
    Object.assign(state, { state: runState, status })
    writeState(dir, state)
  }

  const payload = JSON.parse(await readStdin())
  applyEnv(payload.env)
  // 계약 7절: 카드 세션 프로세스의 env 에 UK_SESSION_ID · UK_EXECUTOR 를 넣고 CLAUDE_CODE_SESSION_ID 를 지운다
  delete process.env.CLAUDE_CODE_SESSION_ID
  // 나머지 세션 식별 변수는 --env-json 으로 명시한 값만 남긴다. 서비스와 between-turns 명령이 같은 env 를 받는다
  for (const key of SESSION_ENV_KEYS) if (payload.env?.[key] == null) delete process.env[key]
  process.env.UK_SESSION_ID = sessionId
  process.env.UK_EXECUTOR = CARD_EXECUTOR
  // 이 세션 안의 pbridge 가 자기 세션을 알리는 값(session/caller.mjs)
  process.env.PBRIDGE_SESSION = sessionId
  const limits = readSession(config, sessionId) ?? { allow: null }

  const worker = createHeadlessWorker({
    runtime: state.service,
    config: { ...config, [SERVICE_BIN_KEYS[state.service]]: state.bin },
    peerId: `card-${state.shortId}`,
    sessionId: state.serviceSessionId,
    model: state.model,
    effort: state.effort,
    modelProvider: state.provider,
    profile: state.profile ?? null,
    // 다른 컴퓨터가 띄운 codex 세션은 pbridged 의 소켓에 연결해야 pbridge remote exec --home 을 쓴다(2026-12-26 결정). exec 가 없는
    // 제한된 세션은 그 명령을 쓸 수 없으므로 켜지 않는다
    hasNetworkAccess: Boolean(state.launchedBy) && levelOf(limits, 'exec') != 'deny',
    cwd: state.cwd,
    // worker 생성자는 물려받은 세션 식별 변수를 빼므로, 위에서 남긴 명시 값을 env 로 넘긴다
    env: process.env,
  })
  worker.on('progress', (text) => log(text))
  worker.on('stderr', (line) => log(`[stderr] ${line}`))
  worker.on('error', (err) => log(`[error] ${err.message}`))
  worker.on('session_id', (id) => {
    if (state.serviceSessionId == id) return
    state.serviceSessionId = id
    writeState(dir, state)
  })

  const control = { stopping: false, stopBetweenTurns: null }
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    process.on(signal, async () => {
      if (control.stopping) return
      control.stopping = true
      await control.stopBetweenTurns?.(signal)
      await worker.stop()
      finish({ state: 'stopped', exitReason: 'stopped', detail: null })
      process.exit(143)
    })
  }
  // stop 신호 처리가 상태를 정하고 프로세스를 끝내므로, 그동안 턴 결과로 상태를 쓰지 않는다
  const unlessStopping = async (value) => (control.stopping ? new Promise(() => {}) : value)

  // --ask 로 띄운 세션이 띄운 카드. 승인되기 전에는 서비스를 시작하지 않는다. 거절 · 시간 초과면 실행하지 않고 failed 로 끝낸다.
  // pbridged 가 멈춰 답을 받지 못했으면 다시 떴을 때 새로 요청한다. 다시 띄우지는 않는다: 사용자가 멈춘 것일 수 있다
  const waitForApproval = async () => {
    const deadline = Date.now() + config.approvalTimeoutMs
    while (Date.now() < deadline) {
      try {
        const params = { sessionId, prompt: payload.prompt, env_names: Object.keys(payload.env ?? {}), timeout_ms: deadline - Date.now() }
        await callRpc('card.approval', params, { config, timeoutMs: 0, onWaiting: ({ id }) => log(`[pbridge card] waiting for approval ${id}`) })
        return null
      } catch (err) {
        log(`[pbridge card] ${err.message}`)
        if (APPROVAL_DETAILS[err.code]) return { state: 'failed', exitReason: 'error', detail: APPROVAL_DETAILS[err.code] }
        if (!RETRIED_APPROVAL_CODES.includes(err.code)) return { state: 'failed', exitReason: 'error', detail: lastLine(err.message) }
      }
      await sleep(Math.min(ASK_RETRY_MS, Math.max(0, deadline - Date.now())))
    }
    return { state: 'failed', exitReason: 'error', detail: APPROVAL_DETAILS.SESSION_APPROVAL_TIMEOUT }
  }
  if (state.waitsFor) {
    const refused = await unlessStopping(await waitForApproval())
    if (refused) return finish(refused)
    Object.assign(state, { state: 'working', status: 'busy', detail: null })
    writeState(dir, state)
  }

  worker.start()
  const runHere = async () => {
    const next = await runBetweenTurns({
      argv: state.betweenTurns,
      cwd: state.cwd,
      env: process.env,
      timeoutSec: state.betweenTurnsTimeoutSec,
      onStart: (stop) => {
        control.stopBetweenTurns = stop
      },
    })
    control.stopBetweenTurns = null
    return next
  }

  // 이 세션을 띄운 컴퓨터가 between-turns 명령을 실행하고 결과를 보낸다. 답을 받을 때까지 같은 seq 로 다시 묻는다: 그 컴퓨터는 같은 seq 의
  // 명령을 다시 실행하지 않는다. 답을 받지 못한 시간은 --idle-timeout 에 넣지 않는다(clock.lostMs). 넣으면 연결이 끊긴 세션이 done 으로 끝난다.
  // 이 프로세스가 끝나면 pbridged 와의 연결도 닫혀, 실행 중인 명령을 그 컴퓨터가 멈춘다
  const clock = { lostMs: 0, seq: 0, reason: null }
  const askHome = async () => {
    clock.seq += 1
    for (;;) {
      const askedAt = Date.now()
      try {
        return await callRpc('remote.card_between_turns', { sessionId, seq: clock.seq }, { config, timeoutMs: 0 })
      } catch (err) {
        if (!isUnansweredError(err)) return betweenTurnsFailure('remote', lastLine(err.message))
        if (clock.reason != err.message) log(`[pbridge card] waiting for the computer that started this session: ${err.message}`)
        clock.reason = err.message
      }
      setStatus('idle', 'idle')
      await sleep(ASK_RETRY_MS)
      clock.lostMs += Date.now() - askedAt
    }
  }
  const hasBetweenTurns = Boolean(state.betweenTurns || state.hasRemoteBetweenTurns)
  const betweenTurns = async () => unlessStopping(await (state.hasRemoteBetweenTurns ? askHome() : runHere()))

  const turn = async (prompt) => {
    setStatus('working', 'busy')
    appendTranscript(state, 'user', prompt)
    try {
      return await unlessStopping(await worker.sendTurn(prompt, { timeoutMs: NO_TURN_LIMIT_MS }))
    } catch (err) {
      return unlessStopping({ is_error: true, error: err.message })
    }
  }

  // 빈 stdout 이 이어지는 동안 idle 로 idlePollSec 마다 다시 실행하고, idle 이 된 지 idleTimeoutSec 이 지나면 idle_timeout
  const nextTurn = async () => {
    const idleSince = Date.now()
    clock.lostMs = 0
    let next = await betweenTurns()
    while (next.idle) {
      setStatus('idle', 'idle')
      if (Date.now() - idleSince - clock.lostMs >= state.idleTimeoutSec * 1000) return { state: 'done', exitReason: 'idle_timeout' }
      await sleep(state.idlePollSec * 1000)
      next = await betweenTurns()
    }
    return next
  }

  // 끝 상태(계약 3절)를 반환한다. between-turns 명령이 없으면 첫 턴 뒤 done · finished 다.
  const run = async () => {
    let prompt = payload.prompt
    for (;;) {
      const result = await turn(prompt)
      if (result.is_error) return failedOf(result.error || 'turn failed')
      appendTranscript(state, 'assistant', result.response, 'end_turn')
      if (!hasBetweenTurns) return { state: 'done', exitReason: 'finished' }
      const next = await nextTurn()
      if (next.prompt == undefined) return next
      prompt = next.prompt
    }
  }

  const ended = await run()
  await worker.stop()
  return finish(ended)
}
