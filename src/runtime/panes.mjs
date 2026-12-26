import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { readCommandLines, requestTermination } from './processes.mjs'
import { SESSION_ENV_KEYS } from './session-env.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs'

// pane 모드: CLI 를 터미널의 창 · 탭에서 대화형으로 실행하고, 그 id 를 peer 의 pane_id 에 적어 close 에서 닫는다.
//   macOS · Linux: tmux. tmux 세션 pbridge 에 peer 마다 창 하나. pane_id 는 tmux 의 pane id(%12)
//   Windows: Windows Terminal(wt.exe). 이름이 pbridge 인 창에 peer 마다 탭 하나. pane_id 는 wt:<CLI 의 pid>
// Windows Terminal 의 명령줄에는 탭을 닫거나 탭의 id 를 알려 주는 명령이 없다. 그래서 탭 안에서 pane-host.mjs 가 CLI 를
// 실행해 pid 를 파일에 적고, 닫을 때는 CLI 와 그 자손을 끝내 pane-host.mjs 가 종료 코드 0 으로 나가게 한다(탭이 닫힌다)

const execFileAsync = promisify(execFile)
const PANE_HOST = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pane-host.mjs')
const TMUX_SESSION = 'pbridge'
const WT_WINDOW = 'pbridge'
// wt.exe 가 돌아온 뒤 pane-host.mjs 가 pid 파일을 쓸 때까지 기다리는 시간. Windows Terminal 이 꺼져 있으면 창부터 띄운다
const WT_START_WAIT_MS = 20_000
const POLL_MS = 100

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const shellQuote = (arg) => `'${String(arg).replace(/'/g, `'\\''`)}'`

// tmux 세션 pbridge 가 없으면 만들고, 있으면 창을 하나 더한다. tmuxSocket 이 있으면 그 이름의 tmux 서버(-L)를 쓴다
export const spawnTmuxPane = async ({ tmuxBin, runtime, bin, args, cwd, name, tmuxSocket, env = {} }) => {
  const socketArgs = tmuxSocket ? ['-L', tmuxSocket] : []
  // 창의 env 는 tmux 서버의 것이고 서버는 다른 세션이 이미 시작했을 수 있다. 그래서 데몬이 아니라 창의 명령에서 지우고, 이 창에 줄 env 를 적는다
  const unset = SESSION_ENV_KEYS.flatMap((key) => ['-u', key])
  const cmdStr = ['env', ...unset, ...Object.entries(env).map(([key, value]) => `${key}=${value}`), bin, ...args].map(shellQuote).join(' ')
  const hasSession = await execFileAsync(tmuxBin, [...socketArgs, 'has-session', '-t', TMUX_SESSION])
    .then(() => true)
    .catch(() => false)
  const placement = hasSession ? ['new-window', '-t', TMUX_SESSION] : ['new-session', '-d', '-s', TMUX_SESSION]
  const { stdout } = await execFileAsync(tmuxBin, [...socketArgs, ...placement, '-n', `${runtime}-${name}`, '-c', cwd, '-P', '-F', '#{pane_id}', cmdStr])
  return { paneId: stdout.trim(), tmuxSession: TMUX_SESSION, tmuxSocket: tmuxSocket || null }
}

export const killTmuxPane = async ({ tmuxBin, paneId, tmuxSocket }) => {
  if (!paneId) return
  const socketArgs = tmuxSocket ? ['-L', tmuxSocket] : []
  await execFileAsync(tmuxBin, [...socketArgs, 'kill-pane', '-t', paneId]).catch(() => {})
}

// wt.exe 는 ; 를 하위 명령 구분자로 읽는다. 인자 안의 ; 는 \; 로 적어야 그 글자로 남는다
const escapeWtArg = (arg) => String(arg).replace(/;/g, '\\;')

const readPidFile = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    // 아직 없거나 쓰는 중이다
    return null
  }
}

// Windows Terminal 에 탭(placement 가 new-tab) 또는 분할 pane(split-pane)을 열고 그 안에서 pane-host.mjs 로 bin 을 실행한다.
// waitForPid 이면 pane-host.mjs 가 적은 { hostPid, panePid } 를 기다려 반환한다
export const startInWindowsTerminal = async ({ config, window, placement, bin, args, cwd, env = {}, waitForPid = false }) => {
  const dir = path.join(config.homeDir, 'panes')
  fs.mkdirSync(dir, { recursive: true })
  const id = randomUUID()
  const specFile = path.join(dir, `${id}.json`)
  const pidFile = waitForPid ? path.join(dir, `${id}.pid`) : null
  fs.writeFileSync(specFile, JSON.stringify({ bin, args, cwd, env, pidFile }))
  const wtArgs = ['-w', window, ...placement, '-d', cwd, config.nodeBin, PANE_HOST, specFile].map(escapeWtArg)
  const target = resolveSpawnTarget(config.wtBin, wtArgs)
  try {
    await execFileAsync(target.command, target.args, { timeout: WT_START_WAIT_MS, windowsHide: true })
  } catch (err) {
    fs.rmSync(specFile, { force: true })
    throw new Error(`Windows Terminal (${config.wtBin}) could not open a ${placement[0]}: ${err.code || err.message}`)
  }
  if (!pidFile) return { specFile }
  const deadline = Date.now() + WT_START_WAIT_MS
  while (Date.now() < deadline) {
    const started = readPidFile(pidFile)
    if (started) fs.rmSync(pidFile, { force: true })
    if (started?.error) throw new Error(`pane could not start ${started.error}`)
    if (started?.panePid) return { specFile, ...started }
    await sleep(POLL_MS)
  }
  fs.rmSync(pidFile, { force: true })
  throw new Error(`Windows Terminal did not start the pane within ${WT_START_WAIT_MS} ms (${config.wtBin})`)
}

// pane_id 가 wt: 로 시작하면 Windows Terminal 의 탭이다
export const isWindowsTerminalPane = (paneId) => String(paneId || '').startsWith('wt:')

// pane 을 연다. env 는 그 pane 의 CLI 에 더할 값이다. pane 은 RPC 응답에 내는 값이고 metadata 는 peer 의 metadata 에 합칠 값이다
export const openPane = async ({ config, runtime, bin, args, cwd, name, tmuxSocket, env }) => {
  if (process.platform != 'win32') {
    const pane = await spawnTmuxPane({ tmuxBin: config.tmuxBin, runtime, bin, args, cwd, name, tmuxSocket, env })
    return { pane, metadata: { tmux_session: pane.tmuxSession, tmux_socket: pane.tmuxSocket } }
  }
  const placement = ['new-tab', '--title', `${runtime}-${name}`, '--suppressApplicationTitle']
  const started = await startInWindowsTerminal({ config, window: WT_WINDOW, placement, bin, args, cwd, env, waitForPid: true })
  const paneId = `wt:${started.panePid}`
  return {
    pane: { paneId, window: WT_WINDOW },
    metadata: { wt_window: WT_WINDOW, pane_host_pid: started.hostPid, pane_spec: path.basename(started.specFile) },
  }
}

// pane 을 닫는다. Windows Terminal 의 탭은 pane-host.mjs 가 아직 그 탭의 프로세스일 때만(명령줄에 spec 파일 이름이 있을 때)
// CLI 와 그 자손을 끝낸다. CLI 가 이미 끝났으면 pane-host.mjs 도 끝났고, 그 pid 를 다른 프로세스가 받았을 수 있다
export const closePane = async ({ config, paneId, metadata }) => {
  if (!paneId) return
  if (!isWindowsTerminalPane(paneId)) {
    return killTmuxPane({ tmuxBin: config.tmuxBin, paneId, tmuxSocket: metadata?.tmux_socket || null })
  }
  const hostPid = Number(metadata?.pane_host_pid)
  const hostCommand = readCommandLines([hostPid])?.get(hostPid) ?? ''
  if (!metadata?.pane_spec || !hostCommand.includes(metadata.pane_spec)) return
  requestTermination(Number(paneId.slice(3)))
}
