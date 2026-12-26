import { spawn } from 'node:child_process'
import { isProcessGroupAlive, signalProcessGroup } from '../runtime/processes.mjs'
import { createHeadlessWorker } from '../runtime/workers.mjs'
import { resolveSpawnTarget } from '../runtime/spawn-target.mjs'
import { SESSION_ENV_KEYS } from '../runtime/session-env.mjs'
import { CARD_EXECUTOR, SERVICE_BIN_KEYS, appendTranscript, cardsDir, readState, writeState } from './store.mjs'

// `pbridge card supervise <sessionId>`: `pbridge card launch` 가 카드마다 detached 로 띄우는 감독 프로세스.
// 서비스(agy · codex)의 턴을 돌리고, 턴이 끝날 때마다 --between-turns 명령으로 다음 턴을 정한다(계약 6절).
// launch 가 상태 파일에 적은 값(service · bin · model · effort · provider · profile · betweenTurns …)을 읽고,
// 프롬프트와 env 값은 stdin 으로 받는다. 둘 다 ps 출력과 상태 파일에 남기지 않기 위해서다.

// between-turns 명령 종료 코드 4 = done · finished (계약 6절)
const BETWEEN_TURNS_FINISHED = 4
const KILL_GRACE_MS = 5000
// 그룹을 떠난 프로세스가 파이프를 잡고 있으면 'close' 가 오지 않으므로, 신호 뒤 이 시간이 지나면 파이프를 닫는다
const DRAIN_MS = 1000
const POLL_MS = 100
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

const firstLine = (text) => String(text || '').trim().split('\n')[0].trim()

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

// between-turns 명령은 자기 프로세스 그룹을 이끈다(macOS · Linux 에서 detached). Windows 는 그 명령과 자손을 taskkill /T /F 로 끝낸다
const signalGroup = (pid, signal) => {
  try {
    signalProcessGroup(pid, signal)
  } catch {
    // 이미 끝났거나 끝낼 권한이 없다. terminateGroup 이 isProcessGroupAlive 로 다시 본다
  }
}

const terminateGroup = async (pid, signal) => {
  signalGroup(pid, signal)
  const deadline = Date.now() + KILL_GRACE_MS
  while (isProcessGroupAlive(pid) && Date.now() < deadline) await sleep(POLL_MS)
  if (isProcessGroupAlive(pid)) signalGroup(pid, 'SIGKILL')
}

// between-turns 명령을 한 번 실행한다(셸 없이, cwd 에서, 이 프로세스의 env 로).
// 결과: { prompt } (0 · stdout 있음) · { idle: true } (0 · 빈 stdout) · 끝 상태(4 는 done · finished, 그 밖은 failed · error)
// onStart 는 그 명령을 멈추는 함수를 받는다(stop 신호 처리).
const runBetweenTurns = (argv, cwd, timeoutSec, onStart) =>
  new Promise((resolve) => {
    const target = resolveSpawnTarget(argv[0], argv.slice(1))
    const child = spawn(target.command, target.args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform != 'win32',
      windowsHide: true,
    })
    const stdout = []
    const stderr = []
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
    const failed = (kind, errLine) => ({
      state: 'failed',
      exitReason: 'error',
      detail: `between_turns_${kind}${errLine ? `: ${errLine}` : ''}`,
    })
    const run = { termination: null, drainTimer: null }
    const timer = setTimeout(() => {
      run.termination = terminateGroup(child.pid, 'SIGTERM').then(() => {
        run.drainTimer = setTimeout(() => {
          child.stdout.destroy()
          child.stderr.destroy()
        }, DRAIN_MS)
      })
    }, timeoutSec * 1000)
    if (child.pid) {
      onStart(async (signal) => {
        if (run.termination) return signalGroup(child.pid, 'SIGKILL')
        clearTimeout(timer)
        await terminateGroup(child.pid, signal)
      })
    }
    // 실행 파일이 없으면 'close' 없이 'error' 만 온다
    child.on('error', (err) => {
      clearTimeout(timer)
      resolve(failed(`exit_${err.code || 'spawn'}`, err.message))
    })
    child.on('close', async (code, signal) => {
      clearTimeout(timer)
      await run.termination
      clearTimeout(run.drainTimer)
      const out = Buffer.concat(stdout).toString('utf8')
      const errLine = firstLine(Buffer.concat(stderr).toString('utf8'))
      if (run.termination) return resolve(failed(`timeout_${timeoutSec}s`, errLine))
      if (signal) return resolve(failed(`exit_${signal}`, errLine))
      if (code == BETWEEN_TURNS_FINISHED) return resolve({ state: 'done', exitReason: 'finished' })
      if (code != 0) return resolve(failed(`exit_${code}`, errLine))
      resolve(out.trim() ? { prompt: out } : { idle: true })
    })
  })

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
  process.env.UK_SESSION_ID = sessionId
  process.env.UK_EXECUTOR = CARD_EXECUTOR

  const worker = createHeadlessWorker({
    runtime: state.service,
    config: { ...config, [SERVICE_BIN_KEYS[state.service]]: state.bin },
    peerId: `card-${state.shortId}`,
    sessionId: state.serviceSessionId,
    model: state.model,
    effort: state.effort,
    modelProvider: state.provider,
    profile: state.profile ?? null,
    cwd: state.cwd,
    // worker 는 물려받은 세션 식별 변수를 받지 않는다. --env-json 으로 명시한 값은 다시 넣는다. CLAUDE_CODE_SESSION_ID 는 위 계약대로 뺀다
    env: Object.fromEntries(
      Object.entries(payload.env || {}).filter(([key, value]) => value != null && key != 'CLAUDE_CODE_SESSION_ID' && SESSION_ENV_KEYS.includes(key)),
    ),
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

  worker.start()
  const betweenTurns = async () => {
    const next = await runBetweenTurns(state.betweenTurns, state.cwd, state.betweenTurnsTimeoutSec, (stop) => {
      control.stopBetweenTurns = stop
    })
    control.stopBetweenTurns = null
    return unlessStopping(next)
  }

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
    let next = await betweenTurns()
    while (next.idle) {
      setStatus('idle', 'idle')
      if (Date.now() - idleSince >= state.idleTimeoutSec * 1000) return { state: 'done', exitReason: 'idle_timeout' }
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
      if (!state.betweenTurns) return { state: 'done', exitReason: 'finished' }
      const next = await nextTurn()
      if (next.prompt == undefined) return next
      prompt = next.prompt
    }
  }

  const ended = await run()
  await worker.stop()
  return finish(ended)
}
