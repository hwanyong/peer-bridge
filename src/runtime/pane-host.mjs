// pane 모드가 Windows 에서 Windows Terminal 탭 안에 실행하는 프로세스(runtime/panes.mjs 의 startInWindowsTerminal).
// node pane-host.mjs <spec 파일>. spec 파일(JSON: bin · args · cwd · env · pidFile)대로 CLI 를 이 콘솔에서 대화형으로 실행한다.
// wt.exe 는 ; 를 하위 명령 구분자로 읽으므로 CLI 인자를 wt 명령줄에 넣지 않고 이 파일로 넘긴다.
// pidFile 에는 { hostPid, panePid } 또는 { error } 를 적는다. 그 파일은 읽는 쪽(panes.mjs)이 지운다. CLI 가 바로 끝나도
// 읽는 쪽이 pid 를 받도록 이 프로세스는 지우지 않는다. CLI 가 끝나면 종료 코드 0 으로 나가 탭이 닫히게 한다
// (closeOnExit 의 기본값 automatic 은 Terminal 이 띄운 프로세스가 정상 종료하면 탭을 닫는다).
// CLI 는 이 프로세스의 직계 자식이므로 libuv 의 job object 에 들어가, 탭을 닫아 이 프로세스가 끝나면 함께 끝난다
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { inheritedEnv } from './session-env.mjs'
import { resolveSpawnTarget } from './spawn-target.mjs'

const specFile = process.argv[2]
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'))
fs.rmSync(specFile, { force: true })

const writePidFile = (value) => {
  if (spec.pidFile) fs.writeFileSync(spec.pidFile, JSON.stringify(value))
}

// Ctrl+C · Ctrl+Break 는 같은 콘솔의 모든 프로세스에 간다. CLI 가 받아 처리하므로 이 프로세스는 끝나지 않는다
for (const signal of ['SIGINT', 'SIGBREAK']) process.on(signal, () => {})

const target = resolveSpawnTarget(spec.bin, spec.args)
const child = spawn(target.command, target.args, { cwd: spec.cwd, env: { ...inheritedEnv(), ...spec.env }, stdio: 'inherit' })
// 실행 파일이 없으면 'exit' 없이 'error' 만 온다. 탭이 닫히지 않도록 종료 코드 1 로 남겨 오류를 보이게 한다
child.on('error', (err) => {
  process.stderr.write(`pbridge pane: ${spec.bin}: ${err.message}\n`)
  writePidFile({ error: `${spec.bin}: ${err.message}` })
  process.exitCode = 1
})
if (child.pid) writePidFile({ hostPid: process.pid, panePid: child.pid })
child.on('exit', () => process.exit(0))
