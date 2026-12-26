import { spawn } from 'node:child_process'
import { isProcessGroupAlive, signalProcessGroup } from '../runtime/processes.mjs'
import { resolveSpawnTarget } from '../runtime/spawn-target.mjs'

// --between-turns 명령 한 번의 실행(실행기 계약 6절). 감독 프로세스(supervisor.mjs)가 부르고, 다른 컴퓨터에 띄운 카드 세션이면
// 그 세션을 띄운 컴퓨터의 pbridged(remote/cards.mjs)가 부른다

// between-turns 명령 종료 코드 4 = done · finished (계약 6절)
const BETWEEN_TURNS_FINISHED = 4
const KILL_GRACE_MS = 5000
// 그룹을 떠난 프로세스가 파이프를 잡고 있으면 'close' 가 오지 않으므로, 신호 뒤 이 시간이 지나면 파이프를 닫는다
const DRAIN_MS = 1000
const POLL_MS = 100
// 시간 제한을 넘긴 명령의 결과가 나오기까지 그 제한 시간 뒤에 더 걸리는 최대 시간
export const BETWEEN_TURNS_GRACE_MS = KILL_GRACE_MS + DRAIN_MS

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const firstLine = (text) => String(text || '').trim().split('\n')[0].trim()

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

export const betweenTurnsFailure = (kind, errLine) => ({
  state: 'failed',
  exitReason: 'error',
  detail: `between_turns_${kind}${errLine ? `: ${errLine}` : ''}`,
})

// 셸 없이 cwd 에서 env 로 한 번 실행한다.
// 결과: { prompt } (0 · stdout 있음) · { idle: true } (0 · 빈 stdout) · 끝 상태(4 는 done · finished, 그 밖은 failed · error)
// onStart 는 그 명령을 멈추는 함수를 받는다(stop 신호 처리).
export const runBetweenTurns = ({ argv, cwd, env, timeoutSec, onStart }) =>
  new Promise((resolve) => {
    const target = resolveSpawnTarget(argv[0], argv.slice(1))
    const child = spawn(target.command, target.args, {
      cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform != 'win32',
      windowsHide: true,
    })
    const stdout = []
    const stderr = []
    child.stdout.on('data', (chunk) => stdout.push(chunk))
    child.stderr.on('data', (chunk) => stderr.push(chunk))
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
      resolve(betweenTurnsFailure(`exit_${err.code || 'spawn'}`, err.message))
    })
    child.on('close', async (code, signal) => {
      clearTimeout(timer)
      await run.termination
      clearTimeout(run.drainTimer)
      const out = Buffer.concat(stdout).toString('utf8')
      const errLine = firstLine(Buffer.concat(stderr).toString('utf8'))
      if (run.termination) return resolve(betweenTurnsFailure(`timeout_${timeoutSec}s`, errLine))
      if (signal) return resolve(betweenTurnsFailure(`exit_${signal}`, errLine))
      if (code == BETWEEN_TURNS_FINISHED) return resolve({ state: 'done', exitReason: 'finished' })
      if (code != 0) return resolve(betweenTurnsFailure(`exit_${code}`, errLine))
      resolve(out.trim() ? { prompt: out } : { idle: true })
    })
  })
