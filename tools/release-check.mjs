#!/usr/bin/env node
// 릴리스 전 검사(npm run release:check). 종료 코드가 0 이 아니면 릴리스하지 않는다.
//
// 이 저장소를 npm pack 한 tarball 을 임시 prefix 에 설치하고, 그 pbridge 를 다른 도구가 실행하는 방식 그대로 실행한다.
// macOS · Linux · Windows 에서 실행한다(CI 가 세 OS 에서 실행한다). npm 은 npm run 이 넘기는 npm_execpath 로 부르므로
// Windows 에서는 npm run release:check 로 실행한다. pane 모드는 macOS · Linux 에서 tmux 로, Windows 에서는 wt.exe 대역으로
// 본다. GitHub 의 Windows 러너에는 Windows Terminal 이 없으므로, 대역이 받은 인자대로 pane-host.mjs 를 실행한다.
// 실제 Windows Terminal 의 탭은 이 검사가 보지 않는다.
// PBRIDGE_HOME · HOME · Claude · Codex · Gemini 폴더는 임시 폴더로 두고, agy · claude · codex 는 받은 인자를 기록하기만 하는
// 대역 실행 파일로 바꾼다. 사용자의 ~/.peer-bridge 와 기본 tmux 서버는 쓰지 않는다.
//
// 확인하는 것 열네 가지. 셋째와 넷째는 2026-12-16 에 릴리스한 뒤에야 찾은 결함을 릴리스 전에 잡으려고 넣었다.
// 다섯째부터 여덟째까지는 macOS · Linux 의 ps · lsof · 프로세스 그룹 신호에 기대던 기능이 Windows 에서도 같은 결과를 내는지 본다.
// 1. npm test 가 통과한다
// 2. tarball 의 pbridge --version 이 package.json 의 version 이다
// 3. spawn 이 runtime(cc · agy · codex) × mode(headless · pane) 마다 model 과 effort 를 서비스 인자로 넘긴다.
//    0.11.3 까지 pane 의 agy · cc 가 --model 을 넘기지 않았다. 그때 바꾼 플래그만 확인해서 보지 못했다.
//    close 가 pane 모드 peer 의 CLI 를 끝내는지도 본다
// 4. uk · claude-peer 가 읽는 --json 출력이 spawnSync 파이프로 끝까지 오고 JSON 으로 읽힌다. 명령마다 다섯 번 받는다.
//    v0.6.0 부터 bin/pbridge.mjs 의 process.exit 가 파이프로 받은 stdout 을 65,536 B 에서 버렸다. 출력을 파일로 받아
//    확인해서 보지 못했다. 그래서 카드 기록을 파이프 버퍼(64 KiB)의 두 배보다 크게 만든 뒤 받는다
// 5. card stop 이 서비스 프로세스와 그 자손을 끝내고 state 를 stopped 로 적는다. 서비스 대역은 셸(Windows 는 cmd.exe)을
//    거쳐 손자 프로세스를 띄운다. Windows 의 process.kill 은 SIGTERM 처리기를 거치지 않고 그 프로세스만 끝내고, libuv 의
//    job object 는 Node 가 아닌 프로세스가 띄운 손자를 끝내지 않으므로 손자가 남는지 본다
// 6. 상태 파일의 pid 가 감독 프로세스가 아닌 프로세스이면(pid 재사용) cards --json 이 그 카드를 failed 로 낸다
// 7. card launch 가 다른 사용자가 읽을 수 있는 --env-json 을 거절하고, 실행 중인 사용자만 읽을 수 있는 것은 받는다
// 8. pbridge tui 의 Claude Code 행이 실행 중인 claude 프로세스의 --settings 에서 provider 를 읽는다
// 9. 세션 권한(docs/04-session-permissions.md 9.2절의 1 ~ 3). --allow 없이 띄운 세션과 세션을 밝히지 않은 요청은 모두 되고 조상 목록이
//    기록된다. --allow none 세션의 요청 여섯 가지는 SESSION_NOT_ALLOWED 이고 아무것도 바뀌지 않는다
// 10. pid 파일(pbridged.pid)의 pid 를 다른 프로세스가 쓰고 있어도 daemon start 가 되고, daemon stop 이 그 프로세스를 끝내지 않는다.
//    0.11.11 까지 pid 가 살아 있는지만 보아, 컴퓨터를 다시 시작한 뒤 관계없는 프로그램을 끝냈다. 다른 PBRIDGE_HOME 의 pbridged 도 같다.
//    macOS · Linux 에서는 SIGSTOP 으로 멈춘 실제 pbridged 를 daemon stop 이 끝내는지도 본다
// 11. 승인 요청(docs/03-interface-spec.md 8.7절). --ask 세션의 spawn 과 card launch 는 승인되기 전에 실행되지 않고, 자기 요청을 승인할 수
//    없고, 거절되면 실행되지 않고, 승인되면 한 번 실행된다
// 12. tarball 에 메뉴 막대 앱(apps/)의 파일이 없다. 앱은 따로 배포한다
// 13. pbridge 를 올린 뒤에도 0.11.11 까지의 pbridged 가 실행 중이면 --allow · --ask 를 거절하고 요청을 보내지 않는다. 그 pbridged 는 두 값을
//    오류 없이 무시해 제한 없는 세션을 띄운다. pbridged 는 daemon.status 에 version 을 내지 않는 대역이다
// 14. 여는 명령 · ssh 명령 · tmux 창의 명령에 넣는 값을 sh · bash · zsh · fish 가 같은 글자로 읽는다. 0.12.0 을 준비하던 코드는 fish 에서
//    값의 나머지를 명령으로 실행했다. 설치된 셸만 보고 Windows 에서는 보지 않는다
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { defaultSockPath } from '../src/config.mjs'
import { newSessionId, readState, shortIdOf, writeState } from '../src/card/store.mjs'
import { resolveAgyModels } from '../src/protocol.mjs'
import { readOtherReaders } from '../src/runtime/file-access.mjs'
import { resolveSpawnTarget } from '../src/runtime/spawn-target.mjs'
import { quotePosix } from '../src/runtime/shell-quote.mjs'
import { systemExe } from '../src/runtime/windows-tools.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PIPE_BUFFER = 65_536
const RUNS = 5
// 카드 기록 한 건이 약 800 B 이므로 250 건이면 cards --json --all 이 파이프 버퍼의 두 배를 넘는다
const CARD_COPIES = 250
// 대역 실행 파일이 인자를 기록할 때까지 기다리는 시간. pane 은 tmux 가 창을 띄운 뒤에 실행한다
const ARGV_WAIT_MS = 20_000
const CARD_END_WAIT_MS = 30_000
// card stop 이 끝난 뒤 서비스 프로세스가 사라질 때까지 기다리는 시간
const STOP_GONE_WAIT_MS = 10_000

// 서비스마다 model · effort 를 넘기는 인자(docs/03-interface-spec.md §5.1 · §5.4)
const SERVICE_ARGS = {
  cc: { bin: 'claude', pairs: (model, effort) => [['--model', model], ['--effort', effort]] },
  agy: { bin: 'agy', pairs: (model, effort) => [['--model', resolveAgyModels(model).cliModel], ['--effort', effort]] },
  codex: { bin: 'codex', pairs: (model, effort) => [['-m', model], ['-c', `model_reasoning_effort=${effort}`]] },
}
// mode 마다 다른 값을 넘긴다. 앞 mode 의 대역이 늦게 기록한 줄로 뒤 mode 가 통과하지 않게 하려는 것이다
const MODES = ['headless', 'pane']
// 이 이름으로 띄운 pane 의 CLI 대역은 끝나지 않고 pid 를 파일에 적는다(close 확인)
const HOLD_NAME = 'rc-hold'
const MODE_VALUES = {
  headless: { model: { cc: 'sonnet', agy: 'flash', codex: 'gpt-rc-headless' }, effort: 'low' },
  pane: { model: { cc: 'opus', agy: 'pro', codex: 'gpt-rc-pane' }, effort: 'high' },
}
// uk(skill-kanban) · claude-peer 가 spawnSync 로 실행해 stdout 을 JSON 으로 읽는 명령. exits 는 그 명령의 정상 종료 코드다.
// doctor 는 blocked · missing · error 가 하나라도 있으면 1 이고(docs/03-interface-spec.md §6) uk 도 0 · 1 을 받는다.
// 대역 실행 파일은 판정 명령에 응답하지 않으므로 여기서는 1 이 나온다
const PIPE_CASES = [
  { args: ['cards', '--json', '--all'], reader: 'uk board · run · recover · merge', large: true },
  { args: ['cards', '--json'], reader: 'uk' },
  { args: ['tui', '--once', '--json', '--history', '--all'], reader: 'pbridge tui --json', large: true },
  { args: ['peers', '--all', '--json'], reader: 'uk main --set --peer-bridge' },
  { args: ['daemon', 'status', '--json'], reader: 'claude-peer' },
  { args: ['preferences', '--json'], reader: 'peer-bridge 스킬(SKILL.md)' },
  ...Object.keys(SERVICE_ARGS).map((runtime) => ({ args: ['doctor', '--json', '--runtime', runtime], reader: 'uk 의 route', exits: [0, 1] })),
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const firstLine = (text) => (text ?? '').trim().split('\n')[0]
const lastLine = (text) => (text ?? '').trim().split('\n').at(-1)
const parsedJson = (text) => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// 실패한 pbridge 명령의 이유. --json 명령은 오류를 stdout 의 JSON 한 개({"ok": false, "error": {…}})로 내고 stderr 에는 적지 않는다
// (src/cli/main.mjs). stderr 의 마지막 줄은 --json 이 아닌 명령의 오류이거나 예외로 죽은 이유다
const failureDetail = ({ status, signal, stdout, stderr }) => {
  if (status == 0) return ''
  const error = parsedJson(stdout)?.error
  const parts = [signal ? `신호 ${signal}` : '', error ? `오류 ${error.code}: ${error.message}` : '', lastLine(stderr) ? `stderr 마지막 줄: ${lastLine(stderr)}` : '']
  return parts.filter(Boolean).map((part) => ` · ${part}`).join('')
}

const failures = []
const report = (name, ok, detail = '') => {
  if (!ok) failures.push(name)
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
}

// 소켓 경로가 macOS 의 104 바이트 제한을 넘지 않도록 이름을 짧게 둔다
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbrc-'))
const dir = (name) => {
  const p = path.join(root, name)
  fs.mkdirSync(p, { recursive: true })
  return p
}
const home = dir('h')
const proj = dir('p')
const prefix = dir('n')
const binDir = dir('b')
const argvLog = path.join(root, 'argv.jsonl')
const tmuxSocket = `pbrc-${process.pid}`
// npm 이 global prefix 에 두는 실행 파일: Windows 는 prefix 바로 아래의 cmd-shim, 그 밖은 prefix/bin 의 symlink
const pbridgeBin = process.platform == 'win32' ? path.join(prefix, 'pbridge.cmd') : path.join(prefix, 'bin', 'pbridge')

const holdPidFile = path.join(root, `${HOLD_NAME}.pid`)

// 받은 인자를 argv.jsonl 에 한 줄로 적는 대역 실행 파일. macOS · Linux 는 shebang 으로, Windows 는 resolveSpawnTarget 이
// .mjs 를 node 로 실행한다. 인자에 HOLD_NAME 이 있으면 pid 를 적고 끝나지 않는다
// pbridge 는 codex 의 턴마다 먼저 codex mcp list --json 을 실행한다(src/adapters/codex/session-args.mjs). 대역은 등록된 서버가 없다고
// 답하고, 받은 인자의 기록에는 남기지 않는다
const ANSWER_MCP_LIST = ["if (process.argv.includes('mcp')) {", "  console.log('[]')", '  process.exit(0)', '}']

const standIn = (name) => {
  const file = path.join(binDir, `${name}.mjs`)
  const body = [
    `#!${process.execPath}`,
    "import fs from 'node:fs'",
    ...ANSWER_MCP_LIST,
    `fs.appendFileSync(${JSON.stringify(argvLog)}, \`\${JSON.stringify([${JSON.stringify(name)}, ...process.argv.slice(2)])}\\n\`)`,
    `if (process.argv.includes(${JSON.stringify(HOLD_NAME)})) {`,
    `  fs.writeFileSync(${JSON.stringify(holdPidFile)}, String(process.pid))`,
    '  setInterval(() => {}, 1000)',
    '}',
    '',
  ]
  fs.writeFileSync(file, body.join('\n'), { mode: 0o755 })
  return file
}

// wt.exe 대역: 인자를 argv.jsonl 에 적고, -d 다음의 폴더에서 그 뒤의 명령줄(node pane-host.mjs <spec>)을 실행하고 바로 끝난다.
// wt.exe 처럼 \; 를 ; 로 읽는다
const wtStandIn = () => {
  const file = path.join(binDir, 'wt.mjs')
  const body = [
    `#!${process.execPath}`,
    "import { spawn } from 'node:child_process'",
    "import fs from 'node:fs'",
    "const args = process.argv.slice(2).map((arg) => arg.replace(/\\\\;/g, ';'))",
    `fs.appendFileSync(${JSON.stringify(argvLog)}, \`\${JSON.stringify(['wt', ...args])}\\n\`)`,
    "const at = args.indexOf('-d')",
    "const [command, ...rest] = args.slice(at + 2)",
    "spawn(command, rest, { cwd: args[at + 1], detached: true, stdio: 'ignore' }).unref()",
    '',
  ]
  fs.writeFileSync(file, body.join('\n'), { mode: 0o755 })
  return file
}

// Windows 의 os.homedir() 는 HOME 이 아니라 USERPROFILE 을 읽는다
const userHome = dir('u')
const env = {
  ...process.env,
  HOME: userHome,
  USERPROFILE: userHome,
  PBRIDGE_HOME: home,
  PBRIDGE_CLAUDE_DIR: dir('c'),
  PBRIDGE_CODEX_DIR: dir('x'),
  PBRIDGE_GEMINI_DIR: dir('g'),
  PBRIDGE_AGY_BIN: standIn('agy'),
  PBRIDGE_CLAUDE_BIN: standIn('claude'),
  PBRIDGE_CODEX_BIN: standIn('codex'),
  PBRIDGE_WT_BIN: wtStandIn(),
  // 승인 요청의 OS 알림을 이 컴퓨터의 화면에 내지 않는다
  PBRIDGE_NOTICES: '0',
}
// Claude Code 세션 안에서 돌려도 그 세션의 peer 로 등록되지 않게 한다
delete env.CLAUDE_CODE_SESSION_ID
delete env.PBRIDGE_PEER_NAME
delete env.PBRIDGE_SESSION

const npm = (args) => {
  const cli = process.env.npm_execpath
  if (cli?.endsWith('.js')) return spawnSync(process.execPath, [cli, ...args], { cwd: REPO, encoding: 'utf8' })
  return spawnSync('npm', args, { cwd: REPO, encoding: 'utf8' })
}
const run = (args, options) => {
  const target = resolveSpawnTarget(pbridgeBin, args)
  return spawnSync(target.command, target.args, options)
}
const pbridge = (args) => run(args, { env, cwd: proj, encoding: 'utf8', timeout: 120_000 })

const readArgv = () =>
  fs.existsSync(argvLog)
    ? fs.readFileSync(argvLog, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
    : []
const hasPair = (argv, [flag, value]) => argv.some((arg, i) => arg == flag && argv[i + 1] == value)
const waitArgv = async (bin, from) => {
  const deadline = Date.now() + ARGV_WAIT_MS
  while (Date.now() < deadline) {
    const lines = readArgv().slice(from).filter(([name]) => name == bin)
    if (lines.length > 0) return lines
    await sleep(250)
  }
  return []
}

const checkSpawnArgs = async () => {
  if (process.platform == 'win32') console.log('note spawn --mode pane: wt.exe 대역으로 본다(러너에 Windows Terminal 이 없다)')
  for (const mode of MODES) {
    for (const [runtime, service] of Object.entries(SERVICE_ARGS)) {
      const model = MODE_VALUES[mode].model[runtime]
      const effort = MODE_VALUES[mode].effort
      const expected = service.pairs(model, effort)
      const from = readArgv().length
      const spawned = pbridge([
        'spawn', runtime, '--name', `rc-${runtime}-${mode}`, '--cwd', proj, '--model', model, '--effort', effort,
        '--mode', mode, ...(mode == 'pane' ? ['--tmux-socket', tmuxSocket] : []), '-p', 'release check', '--no-wait', '--json',
      ])
      const lines = await waitArgv(service.bin, from)
      const ok = lines.some((argv) => expected.every((pair) => hasPair(argv, pair)))
      const detail = ok ? '' : `spawn 종료 코드 ${spawned.status} · ${firstLine(spawned.stderr) || '-'} · 대역이 받은 인자 ${JSON.stringify(lines)}`
      report(`spawn ${runtime} --mode ${mode} 가 ${expected.flat().join(' ')} 를 넘긴다`, ok, detail)
    }
  }
}

// 카드 하나를 실제로 띄워 그 상태 파일을 CARD_COPIES 벌 복사한다. 복사는 카드 저장소 모듈(writeState)로 쓴다
const fillCardStore = async () => {
  const promptFile = path.join(root, 'prompt.md')
  fs.writeFileSync(promptFile, 'release check\n')
  const launched = pbridge(['card', 'launch', '--service', 'codex', '--name', 'rc-card', '--prompt-file', promptFile, '--cwd', proj, '--json'])
  const card = parsedJson(launched.stdout)
  report('card launch --json 이 파이프로 받은 stdout 에 JSON 한 줄을 낸다', launched.status == 0 && Boolean(card?.sessionId), `종료 코드 ${launched.status}`)
  if (!card?.sessionId) return false
  const deadline = Date.now() + CARD_END_WAIT_MS
  while (Date.now() < deadline && parsedJson(pbridge(['cards', '--json']).stdout)?.length != 0) await sleep(500)
  const cards = path.join(home, 'cards')
  const state = readState(cards, card.sessionId)
  for (let i = 0; i < CARD_COPIES; i++) {
    const sessionId = newSessionId(cards)
    writeState(cards, { ...state, sessionId, shortId: shortIdOf(sessionId), name: `rc-copy-${i}`, startedAt: state.startedAt - (i + 1) * 1000 })
  }
  return true
}

const checkPipeOutput = ({ args, reader, large, exits = [0] }) => {
  const runs = Array.from({ length: RUNS }, () => {
    const result = pbridge(args)
    return { status: result.status, bytes: Buffer.byteLength(result.stdout ?? ''), parsed: parsedJson(result.stdout) != null }
  })
  const sizes = [...new Set(runs.map((r) => r.bytes))].join(' · ')
  const statuses = [...new Set(runs.map((r) => r.status))].join(' · ')
  const unparsed = runs.filter((r) => !r.parsed).length
  const complete = unparsed == 0 && runs.every((r) => exits.includes(r.status))
  // 출력이 파이프 버퍼보다 작으면 잘림을 확인할 수 없으므로 큰 출력 쪽은 크기도 본다
  const bigEnough = !large || runs.every((r) => r.bytes > 2 * PIPE_BUFFER)
  const problems = [
    ...(unparsed > 0 ? [`${unparsed}번은 JSON 으로 읽히지 않음`] : []),
    ...(unparsed == 0 && !bigEnough ? ['출력이 파이프 버퍼의 두 배보다 작아 잘림을 확인할 수 없음'] : []),
  ]
  const detail = [`${reader}`, `${RUNS}번`, `${sizes} B`, `종료 코드 ${statuses}`, ...problems].join(' · ')
  report(`pbridge ${args.join(' ')} 이 파이프로 끝까지 오고 JSON 으로 읽힌다`, complete && bigEnough, detail)
}

const isGone = (pid) => {
  try {
    process.kill(pid, 0)
    return false
  } catch (err) {
    return err.code == 'ESRCH'
  }
}

// node 로 실행하는 스크립트를 binDir 에 쓴다. macOS · Linux 는 shebang 으로, Windows 는 resolveSpawnTarget 이 node 로 실행한다
const nodeScript = (name, lines) => {
  const file = path.join(binDir, name)
  fs.writeFileSync(file, [`#!${process.execPath}`, ...lines, ''].join('\n'), { mode: 0o755 })
  return file
}

// JSON 값 안에서 조건에 맞는 첫 객체
const findObject = (value, matches) => {
  if (value == null || typeof value != 'object') return null
  if (!Array.isArray(value) && matches(value)) return value
  for (const child of Object.values(value)) {
    const found = findObject(child, matches)
    if (found) return found
  }
  return null
}

const waitFile = async (file) => {
  const deadline = Date.now() + ARGV_WAIT_MS
  while (!fs.existsSync(file) && Date.now() < deadline) await sleep(250)
  return fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : null
}

const waitGone = async (pids) => {
  const deadline = Date.now() + STOP_GONE_WAIT_MS
  while (pids.some((pid) => !isGone(pid)) && Date.now() < deadline) await sleep(250)
  return pids.filter((pid) => !isGone(pid))
}

// card stop 이 감독 프로세스와 함께 서비스 프로세스와 그 자손을 끝내고 state 를 stopped 로 적는다.
// 서비스 대역은 셸을 거쳐 손자를 띄우고 끝나지 않는다(턴이 끝나지 않는 서비스). 셸은 Node 가 아니므로 libuv 의 job object 가
// 손자를 맡지 않는다. macOS · Linux 의 셸은 마지막 명령을 exec 하므로 "; :" 를 붙여 셸이 부모로 남게 한다.
// 대역은 SIGTERM 을 받으면 손자를 끝내고 나간다. 실제 CLI 가 자기 자손을 정리하는 것과 같다
const checkCardStop = async () => {
  const name = 'card stop 이 서비스 프로세스와 그 자손을 끝내고 stopped 를 적는다'
  const servicePidFile = path.join(root, 'slow-codex.pid')
  const grandchildPidFile = path.join(root, 'grandchild.pid')
  const grandchild = nodeScript('grandchild.mjs', [
    "import fs from 'node:fs'",
    `fs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(process.pid))`,
    'setInterval(() => {}, 1000)',
  ])
  const shellCommand = `"${process.execPath}" "${grandchild}"${process.platform == 'win32' ? '' : '; :'}`
  const slow = nodeScript('slow-codex.mjs', [
    "import { spawn } from 'node:child_process'",
    "import fs from 'node:fs'",
    ...ANSWER_MCP_LIST,
    `fs.writeFileSync(${JSON.stringify(servicePidFile)}, String(process.pid))`,
    `const shell = spawn(${JSON.stringify(shellCommand)}, { shell: true, stdio: 'ignore' })`,
    "process.on('SIGTERM', () => {",
    '  try {',
    `    process.kill(Number(fs.readFileSync(${JSON.stringify(grandchildPidFile)}, 'utf8')))`,
    '  } catch {}',
    '  shell.kill()',
    '  process.exit(0)',
    '})',
    'setInterval(() => {}, 1000)',
  ])
  const promptFile = path.join(root, 'prompt.md')
  const launched = run(
    ['card', 'launch', '--service', 'codex', '--name', 'rc-stop', '--prompt-file', promptFile, '--cwd', proj, '--json'],
    { env: { ...env, PBRIDGE_CODEX_BIN: slow }, cwd: proj, encoding: 'utf8', timeout: 120_000 },
  )
  const card = parsedJson(launched.stdout)
  const servicePid = await waitFile(servicePidFile)
  const grandchildPid = await waitFile(grandchildPidFile)
  if (!card?.sessionId || servicePid == null || grandchildPid == null) {
    report(name, false, `대역이 시작되지 않음 · launch 종료 코드 ${launched.status} · 서비스 pid ${servicePid} · 손자 pid ${grandchildPid}`)
    return
  }
  const stopped = parsedJson(pbridge(['card', 'stop', card.sessionId, '--json']).stdout)
  const left = await waitGone([servicePid, grandchildPid])
  const detail = `state ${stopped?.state} · 서비스 pid ${servicePid} ${left.includes(servicePid) ? '남음' : '끝남'} · 손자 pid ${grandchildPid} ${left.includes(grandchildPid) ? '남음' : '끝남'}`
  report(name, stopped?.state == 'stopped' && left.length == 0, detail)
  for (const pid of left) process.kill(pid, 'SIGKILL')
}

// 감독 프로세스가 끝난 뒤 그 pid 를 다른 프로세스가 받은 경우. 이 검사 프로세스의 pid 를 적은 working 카드를 만든다
const checkReusedPid = () => {
  const cards = path.join(home, 'cards')
  const base = readState(cards, fs.readdirSync(cards).find((f) => f.endsWith('.json')).slice(0, -5))
  const sessionId = newSessionId(cards)
  writeState(cards, { ...base, sessionId, shortId: shortIdOf(sessionId), name: 'rc-reused-pid', state: 'working', status: 'busy', pid: process.pid, startedAt: Date.now() })
  const entry = parsedJson(pbridge(['cards', '--json', '--all']).stdout)?.find((c) => c.sessionId == sessionId)
  report('감독 프로세스가 아닌 pid 가 적힌 카드를 cards --json 이 failed 로 낸다', entry?.state == 'failed', `state ${entry?.state} · detail ${entry?.detail}`)
}

// 다른 사용자가 읽을 수 있게 하는 방법: macOS · Linux 는 mode 644, Windows 는 Users(S-1-5-32-545)에 읽기 권한
// 파일 · 폴더를 다른 사용자도 읽게 한다. Windows 는 Users(S-1-5-32-545)에 읽기를 주고, 폴더면 그 아래가 물려받게 한다((OI)(CI))
const openToOthers = (target) => {
  const isDir = fs.statSync(target).isDirectory()
  if (process.platform != 'win32') return fs.chmodSync(target, isDir ? 0o755 : 0o644)
  const grant = isDir ? '*S-1-5-32-545:(OI)(CI)(R)' : '*S-1-5-32-545:(R)'
  const res = spawnSync(systemExe('icacls.exe'), [target, '/grant', grant], { encoding: 'utf8' })
  if (res.status != 0) throw new Error(`icacls ${target} /grant 가 종료 코드 ${res.status} 로 끝났다: ${res.stdout}${res.stderr}`)
}

// pbridge 가 처음 만든 PBRIDGE_HOME 과 그 아래 cards 폴더 · preferences.md 를 다른 사용자가 읽지 못한다. 상위 폴더를 다른 사용자가 읽을 수 있어도 같다.
// macOS · Linux 는 mode 0700(preferences.md 는 0600)이다. Windows 의 mkdir 은 상위 폴더의 ACL 을 물려받으므로 pbridge 가 상속을 끊어야 한다.
// daemon start · card launch · preferences save 가 각각 home 을 처음 만드는 경우를 본다
const checkHomeAccess = async () => {
  const shared = dir('shared')
  openToOthers(shared)
  const promptFile = path.join(root, 'prompt.md')
  fs.writeFileSync(promptFile, 'release check\n')
  const preferencesFile = path.join(root, 'preferences.md')
  fs.writeFileSync(preferencesFile, '# peer-bridge preferences\n\nrelease check\n')
  const cases = [
    ['daemon-start', ['daemon', 'start', '--json']],
    ['card-launch', ['card', 'launch', '--service', 'codex', '--name', 'rc-home', '--prompt-file', promptFile, '--cwd', proj, '--json']],
    ['preferences-save', ['preferences', 'save', '--file', preferencesFile, '--json']],
  ]
  for (const [label, args] of cases) {
    const home = path.join(shared, label)
    const caseEnv = { ...env, PBRIDGE_HOME: home }
    const caseRun = (caseArgs) => run(caseArgs, { env: caseEnv, cwd: proj, encoding: 'utf8', timeout: 120_000 })
    const res = caseRun(args)
    const deadline = Date.now() + CARD_END_WAIT_MS
    while (label == 'card-launch' && Date.now() < deadline && parsedJson(caseRun(['cards', '--json']).stdout)?.length != 0) await sleep(500)
    const targets = [home, path.join(home, 'cards'), path.join(home, 'preferences.md')].filter((target) => fs.existsSync(target))
    const readers = targets.map((target) => [path.basename(target), readOtherReaders(target)])
    report(
      `${label.replace('-', ' ')} 가 처음 만든 PBRIDGE_HOME 을 다른 사용자가 읽지 못한다`,
      res.status == 0 && readers.every(([, list]) => list.length == 0),
      `종료 코드 ${res.status} · ${readers.map(([name, list]) => `${name}: ${list.join(', ') || '없음'}`).join(' · ') || firstLine(res.stderr)}`,
    )
    if (label == 'daemon-start') caseRun(['daemon', 'stop'])
  }
}

// 임시 PBRIDGE_HOME 두 개(stale · other)를 쓴다. 확인마다 stale 의 pid 파일을 직접 적는다
const checkDaemonPid = async () => {
  const daemonOf = (name) => {
    const pidFile = path.join(dir(name), 'pbridged.pid')
    const caseEnv = { ...env, PBRIDGE_HOME: path.dirname(pidFile) }
    return { pidFile, daemon: (sub) => run(['daemon', sub], { env: caseEnv, cwd: proj, encoding: 'utf8', timeout: 120_000 }) }
  }
  const stale = daemonOf('stale')
  const other = daemonOf('other')
  const foreign = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  const writePid = (pid) => fs.writeFileSync(stale.pidFile, `${pid}\n`)

  writePid(foreign.pid)
  const started = stale.daemon('start')
  report('pid 파일의 pid 를 다른 프로세스가 써도 daemon start 가 된다', started.status == 0, `종료 코드 ${started.status} · ${firstLine(started.stderr) || '-'}`)
  stale.daemon('stop')

  other.daemon('start')
  const otherPid = Number(fs.readFileSync(other.pidFile, 'utf8'))
  for (const [label, pid] of [['관계없는 프로세스', foreign.pid], ['다른 PBRIDGE_HOME 의 pbridged', otherPid]]) {
    writePid(pid)
    const stopped = stale.daemon('stop')
    await sleep(500)
    report(`daemon stop 이 pid 파일에 적힌 ${label} 를 끝내지 않는다`, stopped.status == 0 && !isGone(pid), `종료 코드 ${stopped.status} · pid ${pid} ${isGone(pid) ? '끝남' : '실행 중'}`)
  }
  foreign.kill()

  if (process.platform != 'win32' && !isGone(otherPid)) {
    process.kill(otherPid, 'SIGSTOP')
    const stopped = other.daemon('stop')
    const left = await waitGone([otherPid])
    report('daemon stop 이 응답하지 않는 pbridged 를 끝낸다', stopped.status == 0 && left.length == 0, `종료 코드 ${stopped.status} · pid ${otherPid} ${left.length ? '남음' : '끝남'}`)
    for (const pid of left) process.kill(pid, 'SIGKILL')
    return
  }
  other.daemon('stop')
}

const checkEnvJson = () => {
  const promptFile = path.join(root, 'prompt.md')
  const launch = (file) =>
    pbridge(['card', 'launch', '--service', 'codex', '--name', 'rc-env', '--prompt-file', promptFile, '--cwd', proj, '--env-json', file, '--json'])
  const own = path.join(root, 'env-own.json')
  fs.writeFileSync(own, '{"RC_ENV":"1"}\n', { mode: 0o600 })
  const accepted = launch(own)
  report('card launch 가 실행 중인 사용자만 읽을 수 있는 --env-json 을 받는다', accepted.status == 0, `종료 코드 ${accepted.status} · ${firstLine(accepted.stderr) || '-'}`)
  const open = path.join(root, 'env-open.json')
  fs.writeFileSync(open, '{"RC_ENV":"1"}\n', { mode: 0o600 })
  openToOthers(open)
  const refused = launch(open)
  report('card launch 가 다른 사용자가 읽을 수 있는 --env-json 을 거절한다', refused.status != 0 && refused.stderr.includes('env-open.json'), `종료 코드 ${refused.status} · ${firstLine(refused.stderr) || '-'}`)
}

// 띄운 세션의 셸에서 실행한 pbridge 는 PBRIDGE_SESSION 만 다르므로, 그 값을 넣어 실행한다
const checkSessionPermissions = () => {
  const promptFile = path.join(root, 'prompt.md')
  const as = (session, args) => run(args, { env: { ...env, PBRIDGE_SESSION: session }, cwd: proj, encoding: 'utf8', timeout: 120_000 })
  const spawnAs = (session, name, ...flags) => {
    const args = ['spawn', 'codex', '--name', name, '--cwd', proj, ...flags, '--json']
    return parsedJson((session ? as(session, args) : pbridge(args)).stdout)?.peer
  }
  const cardArgs = (name) => ['card', 'launch', '--service', 'codex', '--name', name, '--prompt-file', promptFile, '--cwd', proj, '--json']
  const parentsOf = (id) => parsedJson(fs.readFileSync(path.join(home, 'sessions', `${id}.json`), 'utf8')).parents.map((parent) => parent.id)
  const statuses = (results) => results.map(({ status }) => status).join(' ')

  const other = spawnAs(null, 'rc-other')
  const free = spawnAs(null, 'rc-free')
  const child = spawnAs(free.peer_id, 'rc-child')
  const card = as(free.peer_id, cardArgs('rc-child-card'))
  const allowed = [as(free.peer_id, ['send', 'codex:rc-other', 'hi', '--no-reply']), card, as(free.peer_id, ['close', 'codex:rc-child'])]
  const recorded = [child?.peer_id, parsedJson(card.stdout)?.sessionId].every((id) => id && parentsOf(id)[0] == free.peer_id)
  report('--allow 없이 띄운 세션은 모두 할 수 있고 조상 목록이 기록된다', allowed.every(({ status }) => status == 0) && recorded, `종료 코드 ${statuses(allowed)} · 조상 ${recorded ? '기록됨' : '없음'}`)

  const unknown = spawnAs('rc-unknown-session', 'rc-of-unknown')
  report('기록이 없는 세션의 요청이 되고 그 id 가 조상으로 남는다', Boolean(unknown) && parentsOf(unknown.peer_id)[0] == 'rc-unknown-session', unknown ? `조상 ${parentsOf(unknown.peer_id)}` : 'spawn 실패')

  const limited = spawnAs(null, 'rc-limited', '--allow', 'none')
  const snapshot = () => JSON.stringify([parsedJson(pbridge(['peers', '--json']).stdout)?.peers?.map((peer) => [peer.name, peer.state]), fs.readdirSync(path.join(home, 'cards')).length])
  const before = snapshot()
  const refused = [
    ['spawn', 'codex', '--name', 'rc-no', '--cwd', proj],
    ['close', 'codex:rc-other'],
    ['send', 'codex:rc-other', 'hi', '--no-reply'],
    cardArgs('rc-no-card'),
    ['card', 'stop', parsedJson(card.stdout)?.sessionId ?? ''],
    ['daemon', 'stop'],
  ].map((args) => as(limited.peer_id, args))
  const unrefused = refused.filter(({ status, stderr }) => status == 0 || !stderr.includes('SESSION_NOT_ALLOWED'))
  report('--allow none 세션의 요청 여섯 가지가 거절되고 아무것도 바뀌지 않는다', unrefused.length == 0 && before == snapshot(), `종료 코드 ${statuses(refused)} · ${firstLine(unrefused[0]?.stderr ?? '') || '-'}`)
  for (const peer of [other, free, unknown, limited]) pbridge(['close', peer.peer_id])
}

const checkApprovals = async () => {
  const asker = parsedJson(pbridge(['spawn', 'codex', '--name', 'rc-asker', '--cwd', proj, '--ask', 'run', '--json']).stdout)?.peer
  const askerEnv = { ...env, PBRIDGE_SESSION: asker.peer_id }
  const waitRequest = async () => {
    const deadline = Date.now() + ARGV_WAIT_MS
    while (Date.now() < deadline) {
      const [approval] = parsedJson(pbridge(['approvals', '--json']).stdout)?.approvals ?? []
      if (approval) return approval.id
      await sleep(100)
    }
    return null
  }
  const answer = (verb, id, options = env) => run(['approvals', verb, id], { env: options, cwd: proj, encoding: 'utf8', timeout: 120_000 })
  const countOf = (name) => parsedJson(pbridge(['peers', '--all', '--offline', '--json']).stdout).peers.filter((peer) => peer.name == name).length

  // 승인을 기다리는 동안 이 검사가 답해야 하므로 spawnSync 로 실행하지 않는다
  const spawnWaiting = async (name, verb) => {
    const target = resolveSpawnTarget(pbridgeBin, ['spawn', 'codex', '--name', name, '--cwd', proj])
    const child = spawn(target.command, target.args, { env: askerEnv, cwd: proj, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => (stderr += chunk))
    const exited = new Promise((resolve) => child.on('close', resolve))
    const id = await waitRequest()
    const before = countOf(name)
    const own = answer('approve', id, askerEnv)
    const first = answer(verb, id)
    const status = await exited
    const second = answer('approve', id)
    return { status, stderr, before, own, first, second, after: countOf(name) }
  }
  const isGuarded = ({ before, own, first, second }) =>
    before == 0 && own.stderr.includes('SESSION_NOT_ALLOWED') && first.status == 0 && second.stderr.includes('APPROVAL_ENDED')
  const detailOf = ({ status, before, after, stderr }) => `종료 코드 ${status} · 답하기 전 ${before}개 · 뒤 ${after}개 · ${stderr.trim().split('\n').at(-1)}`
  const denied = await spawnWaiting('rc-denied', 'deny')
  report('--ask run 세션의 spawn 이 거절되면 실행되지 않는다', isGuarded(denied) && denied.status == 1 && denied.after == 0 && denied.stderr.includes('SESSION_APPROVAL_DENIED'), detailOf(denied))
  const approved = await spawnWaiting('rc-approved', 'approve')
  report('--ask run 세션의 spawn 이 승인되면 한 번 실행된다', isGuarded(approved) && approved.status == 0 && approved.after == 1, detailOf(approved))

  const launchCard = async (name, verb) => {
    const args = ['card', 'launch', '--service', 'codex', '--name', name, '--prompt-file', path.join(root, 'prompt.md'), '--cwd', proj, '--json']
    const from = readArgv().length
    const launched = parsedJson(run(args, { env: askerEnv, cwd: proj, encoding: 'utf8', timeout: 120_000 }).stdout)
    const id = await waitRequest()
    const waiting = parsedJson(pbridge(['cards', '--json']).stdout).find((card) => card.sessionId == launched?.sessionId)
    const ranEarly = readArgv().length - from
    answer(verb, id)
    const ended = parsedJson(pbridge(['card', 'wait', launched.sessionId, '--timeout', '30', '--json']).stdout)
    return { confirmed: launched.confirmed, waiting: waiting?.detail, ranEarly, ended, runs: readArgv().length - from }
  }
  for (const [verb, runs] of [['deny', 0], ['approve', 1]]) {
    const { confirmed, waiting, ranEarly, ended, runs: ran } = await launchCard(`rc-card-${verb}`, verb)
    const ok = confirmed == false && waiting == 'waiting_for_approval' && ranEarly == 0 && ran == runs && (verb == 'approve' || ended.detail == 'approval_denied')
    report(`--ask run 세션의 card launch 를 ${verb} 하면 서비스를 ${runs}번 실행한다`, ok, `기다릴 때 ${waiting} · 끝 ${ended.state} ${ended.detail ?? '-'} · 실행 ${ran}번`)
  }
  pbridge(['close', asker.peer_id])
}

const checkOutdatedDaemon = async () => {
  const oldHome = dir('old')
  const ready = path.join(root, 'old.ready')
  const requests = path.join(root, 'old.requests')
  const script = nodeScript('old-daemon.mjs', [
    "import fs from 'node:fs'",
    "import net from 'node:net'",
    "import readline from 'node:readline'",
    'const server = net.createServer((socket) => {',
    "  socket.on('error', () => {})",
    "  readline.createInterface({ input: socket }).on('line', (line) => {",
    '    const { id, method } = JSON.parse(line)',
    `    fs.appendFileSync(${JSON.stringify(requests)}, method + '\\n')`,
    "    socket.write(JSON.stringify({ jsonrpc: '2.0', id, result: { pong: true, protocol_version: 1, pid: process.pid } }) + '\\n')",
    '  })',
    '})',
    `server.listen(${JSON.stringify(defaultSockPath(oldHome))}, () => fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid)))`,
  ])
  const target = resolveSpawnTarget(script, [])
  const daemon = spawn(target.command, target.args, { stdio: 'ignore' })
  await waitFile(ready)
  const promptFile = path.join(root, 'old-prompt.md')
  fs.writeFileSync(promptFile, 'release check\n')
  const cases = [
    ['spawn', 'codex', '--name', 'rc-old', '--allow', 'none'],
    ['spawn', 'codex', '--name', 'rc-old', '--ask', 'run'],
    ['card', 'launch', '--service', 'codex', '--name', 'rc-old', '--prompt-file', promptFile, '--allow', 'none'],
    ['workflow', 'fanout', '--spec', JSON.stringify({ tasks: [{ spawn: { runtime: 'codex', name: 'rc-old', allow: [] }, prompt: 'release check' }] })],
  ]
  const results = cases.map((args) => run(args, { env: { ...env, PBRIDGE_HOME: oldHome }, cwd: proj, encoding: 'utf8', timeout: 30_000 }))
  daemon.kill()
  const sent = fs.existsSync(requests) ? fs.readFileSync(requests, 'utf8').split('\n').filter(Boolean) : []
  const isRefused = results.every(({ status, stderr }) => status == 1 && stderr.includes('is older than this pbridge'))
  const hasNothingStarted = !sent.includes('peer.spawn') && !sent.includes('workflow.run') && !fs.existsSync(path.join(oldHome, 'cards'))
  report('0.11.11 까지의 pbridged 가 실행 중이면 --allow · --ask 를 거절한다', isRefused && hasNothingStarted, `종료 코드 ${results.map(({ status }) => status).join(' ')} · 보낸 요청 ${[...new Set(sent)].join(', ')}`)
}

// claude 대역 프로세스를 --settings 와 함께 띄우고 그 pid 의 세션 파일을 Claude 폴더에 쓴다. provider 는 프로필 파일 이름이다
const checkClaudeProvider = async () => {
  const pidFile = path.join(root, 'fake-claude.pid')
  const fake = nodeScript('fake-claude.mjs', [
    "import fs from 'node:fs'",
    `fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))`,
    'setInterval(() => {}, 1000)',
  ])
  const profile = path.join(userHome, '.claude', 'profiles', 'rc-provider.json')
  const target = resolveSpawnTarget(fake, ['--settings', profile])
  const child = spawn(target.command, target.args, { stdio: 'ignore' })
  const pid = await waitFile(pidFile)
  const sessionId = randomUUID()
  const sessions = path.join(env.PBRIDGE_CLAUDE_DIR, 'sessions')
  fs.mkdirSync(sessions, { recursive: true })
  fs.writeFileSync(path.join(sessions, `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: proj, startedAt: Date.now(), kind: 'interactive', name: 'rc-provider' }))
  const snapshot = pbridge(['tui', '--once', '--json', '--all'])
  const row = findObject(parsedJson(snapshot.stdout), (o) => o.session_id == sessionId)
  report('pbridge tui 의 Claude Code 행이 claude 프로세스의 --settings 에서 provider 를 읽는다', row?.provider == 'rc-provider', `provider ${row?.provider} · 행 ${row ? '있음' : '없음'} · 종료 코드 ${snapshot.status}${failureDetail(snapshot)}`)
  child.kill()
}

// agy 의 presence/<대화 id>.lock 에 잠금을 거는 프로세스. macOS · Linux 는 perl 의 flock, Windows 는 PowerShell 의
// FileStream.Lock(LockFile, 0번 바이트 1개)이다. 잠금을 건 뒤 ready 파일에 자기 pid 를 쓰고 끝나지 않는다.
// Windows 의 PowerShell 5.1 은 러너의 pwsh 7 이 넘긴 PSModulePath 로 모듈을 읽지 못하므로 그 변수를 빼고 .NET 만 쓴다
const holdLock = (file, ready) => {
  if (process.platform != 'win32') {
    const script = 'open(my $fh, "<", $ARGV[0]) or die; flock($fh, LOCK_EX) or die; open(my $o, ">", $ARGV[1]) or die; print $o $$; close($o); sleep 300'
    return spawn('perl', ['-MFcntl=:flock', '-e', script, file, ready], { stdio: 'ignore' })
  }
  const script = [
    "$s = [System.IO.File]::Open($env:RC_LOCK_FILE, 'Open', 'Read', 'ReadWrite, Delete')",
    '$s.Lock(0, 1)',
    '[System.IO.File]::WriteAllText($env:RC_LOCK_READY, [string]$PID)',
    '[System.Threading.Thread]::Sleep(300000)',
  ].join('\n')
  const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() != 'PSMODULEPATH'))
  return spawn(systemExe('WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...childEnv, RC_LOCK_FILE: file, RC_LOCK_READY: ready },
    stdio: 'ignore',
  })
}

// pbridge tui 가 presence lock 에 잠금이 걸린 agy 대화만 열린 대화(done)로 보고, 잠금이 없는 대화는 stopped 로 본다
// (runtime/file-access.mjs 의 readLockedFiles). 0.11.8 까지 Windows 는 잠금을 읽지 않아 모든 대화가 stopped 였다
const checkAgyPresenceLock = async () => {
  const name = 'pbridge tui 가 presence lock 에 잠금이 걸린 agy 대화를 열린 대화로 본다'
  const agyDir = path.join(env.PBRIDGE_GEMINI_DIR, 'antigravity-cli')
  const presence = path.join(agyDir, 'presence')
  fs.mkdirSync(presence, { recursive: true })
  const held = randomUUID()
  const free = randomUUID()
  const db = new DatabaseSync(path.join(agyDir, 'conversation_summaries.db'))
  db.exec(`CREATE TABLE conversation_summaries (conversation_id TEXT, title TEXT, preview TEXT, status TEXT, not_fully_idle INTEGER,
    killed INTEGER, workspace_uris TEXT, last_modified_time INTEGER, last_user_input_time INTEGER, agent_name TEXT, parent_conversation_id TEXT)`)
  const insert = db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, '', 'IDLE', 0, 0, ?, ?, ?, ?, NULL)")
  for (const id of [held, free]) {
    fs.writeFileSync(path.join(presence, `${id}.lock`), '')
    insert.run(id, `rc ${id}`, JSON.stringify([pathToFileURL(proj).href]), Date.now(), Date.now(), `rc-${id.slice(0, 8)}`)
  }
  db.close()
  const ready = path.join(root, 'agy-lock.ready')
  const holder = holdLock(path.join(presence, `${held}.lock`), ready)
  if ((await waitFile(ready)) == null) {
    report(name, false, '잠금을 거는 프로세스가 ready 파일을 쓰지 않음')
    holder.kill()
    return
  }
  // tui --once 는 Windows 에서 띄워 둔 PowerShell 프로세스(runtime/windows-tools.mjs)에 묻는다. 그 프로세스의 파이프가
  // 이벤트 루프를 붙잡으면 tui 가 끝나지 않고 spawnSync 의 timeout 으로 죽으므로 종료 코드도 본다
  const started = Date.now()
  const tui = pbridge(['tui', '--once', '--json', '--all', '--history'])
  const elapsedMs = Date.now() - started
  const snapshot = parsedJson(tui.stdout)
  const stateOf = (id) => findObject(snapshot, (o) => o.session_id == id)?.display_state ?? '행 없음'
  report(
    name,
    tui.status == 0 && stateOf(held) == 'done' && stateOf(free) == 'stopped',
    `잠금 건 대화 ${stateOf(held)} · 잠금 없는 대화 ${stateOf(free)} · tui 종료 코드 ${tui.status} · ${elapsedMs} ms${failureDetail(tui)}`,
  )
  holder.kill()
}

// close 가 pane 모드 peer 의 CLI 를 끝낸다. macOS · Linux 는 tmux kill-pane, Windows 는 runtime/panes.mjs 의 closePane 이다
const checkPaneClose = async () => {
  const name = 'close 가 pane 모드 peer 의 CLI 를 끝낸다'
  const spawned = parsedJson(
    pbridge(['spawn', 'cc', '--name', HOLD_NAME, '--cwd', proj, '--mode', 'pane', '--tmux-socket', tmuxSocket, '-p', 'release check', '--no-wait', '--json']).stdout,
  )
  const pid = await waitFile(holdPidFile)
  if (!spawned?.peer?.handle || pid == null) {
    report(name, false, `pane 이 시작되지 않음 · peer ${spawned?.peer?.handle} · CLI pid ${pid}`)
    return
  }
  const closed = pbridge(['close', spawned.peer.handle, '--json'])
  const left = await waitGone([pid])
  report(name, closed.status == 0 && left.length == 0, `pane ${spawned.peer.pane_id} · close 종료 코드 ${closed.status} · CLI pid ${pid} ${left.length ? '남음' : '끝남'}`)
  for (const leftPid of left) process.kill(leftPid, 'SIGKILL')
}

const checkShellQuote = () => {
  if (process.platform == 'win32') return
  const value = "\\'; echo INJECTED; echo \\' \"$HOME\" `id` $(id) \\\\' \\n !x \\"
  const results = ['sh', 'bash', 'zsh', 'fish'].map((shell) => {
    if (spawnSync(shell, ['-c', ':']).status != 0) return [shell, null]
    const command = `printf %s ${quotePosix(value)}`
    // ssh 로 여는 명령은 두 번 감싼다
    return [shell, [command, `${shell} -c ${quotePosix(command)}`].every((line) => spawnSync(shell, ['-c', line], { encoding: 'utf8' }).stdout == value)]
  })
  report('셸 명령에 넣는 값을 sh · bash · zsh · fish 가 같은 글자로 읽는다', results.every(([, isSame]) => isSame != false), results.map(([shell, isSame]) => `${shell} ${isSame == null ? '없음' : isSame ? '같음' : '다름'}`).join(' · '))
}

const cleanup = () => {
  run(['daemon', 'stop'], { env, stdio: 'ignore', timeout: 30_000 })
  spawnSync('tmux', ['-L', tmuxSocket, 'kill-server'], { stdio: 'ignore' })
  if (failures.length == 0) fs.rmSync(root, { recursive: true, force: true })
  else console.log(`임시 폴더를 남겼다: ${root}`)
}

const main = async () => {
  const tested = npm(['test'])
  report('npm test', tested.status == 0, tested.status == 0 ? '' : `종료 코드 ${tested.status}`)

  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
  const packed = npm(['pack', '--pack-destination', root, '--json'])
  const packInfo = packed.status == 0 ? Object.values(parsedJson(packed.stdout) ?? {})[0] : null
  report('npm pack', Boolean(packInfo?.filename), packInfo ? `tarball ${packInfo.size} B · 파일 ${packInfo.entryCount}개` : firstLine(packed.stderr))
  const appFiles = packInfo?.files.filter((file) => file.path.startsWith('apps/')) ?? []
  report('tarball 에 메뉴 막대 앱의 파일이 없다', appFiles.length == 0, `apps/ 의 파일 ${appFiles.length}개`)
  if (!packInfo?.filename) return
  const installed = npm(['install', '--global', '--prefix', prefix, path.join(root, packInfo.filename), '--ignore-scripts', '--no-audit', '--no-fund'])
  const version = installed.status == 0 ? pbridge(['--version']).stdout?.trim() : null
  report(`tarball 의 pbridge --version 이 ${pkg.version} 이다`, version == pkg.version, version ?? firstLine(installed.stderr))
  if (version == null) return

  const started = pbridge(['daemon', 'start', '--json'])
  report('임시 PBRIDGE_HOME 에서 pbridged 를 띄운다', started.status == 0, started.status == 0 ? '' : firstLine(started.stderr))
  if (started.status != 0) return

  await checkSpawnArgs()
  await checkPaneClose()
  await checkAgyPresenceLock()
  await checkHomeAccess()
  if (!(await fillCardStore())) return
  for (const pipeCase of PIPE_CASES) checkPipeOutput(pipeCase)
  await checkCardStop()
  checkReusedPid()
  await checkDaemonPid()
  checkEnvJson()
  checkShellQuote()
  checkSessionPermissions()
  await checkApprovals()
  await checkOutdatedDaemon()
  await checkClaudeProvider()
}

process.once('exit', cleanup)
await main()
console.log(failures.length == 0 ? '릴리스 전 검사 통과' : `릴리스 전 검사 실패 ${failures.length}건`)
process.exitCode = failures.length == 0 ? 0 : 1
