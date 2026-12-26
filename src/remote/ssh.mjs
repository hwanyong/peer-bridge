import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { RpcError } from '../protocol.mjs'
import { hasControlChars, quotePosix, quoteWindows } from '../runtime/shell-quote.mjs'

// 다른 컴퓨터로 가는 ssh 를 만들고 실행한다. pbridged 의 연결(hub.mjs)과 연결 도우미(setup.mjs)가 같은 argv 를 쓴다

const SSH_ARGS = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3', '-o', 'ClearAllForwardings=yes']
// 도우미의 확인용 ssh. 이미 열려 있는 연결(ControlMaster)을 함께 쓰면 로그인이 되지 않아도 된 것으로 나오고, 사용자 설정이
// 모르는 호스트 키를 받아들이게 되어 있을 수 있다. 실패한 이유는 stderr 로 가리므로 LogLevel 을 정한다
const CHECK_ARGS = ['-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'StrictHostKeyChecking=yes', '-o', 'LogLevel=ERROR']

// 비대화형 SSH 의 PATH 에는 Homebrew · ~/.local/bin 이 없을 수 있어 로그인 셸로 실행한다. 로그인 셸에서도 pbridge 를 찾지 못하면
// 대화형 셸의 PATH 를 쓴다. nvm 은 대화형 셸만 읽는 .zshrc · .bashrc 에서 PATH 를 정한다.
// 사용자의 셸이 fish 일 수 있어 조건문은 sh 로 실행한다. 시작 파일은 stdout 에 글을 낼 수 있어 PATH 는 표시를 붙인 줄로 받는다
const userShellCommand = (command) => {
  const script = [
    'unset PBRIDGE_RUN',
    'if ! command -v pbridge >/dev/null 2>&1; then',
    `found=$("$SHELL" -ic 'echo; echo "pbridge-path:$PATH"' </dev/null 2>/dev/null | sed -n "s/^pbridge-path://p" | tail -n 1)`,
    'if [ -n "$found" ]; then PATH=$found; export PATH; fi',
    'fi',
    `exec ${command}`,
  ].join('\n')
  return `exec env PBRIDGE_RUN=${quotePosix(script)} "$SHELL" -lc 'exec sh -c "$PBRIDGE_RUN"'`
}

// 상대가 macOS · Linux 일 때와 Windows 일 때의 명령. Windows 의 셸은 앞의 것을 실행하지 못한다.
// Windows 의 로그인 셸은 cmd.exe 또는 PowerShell 이다. PowerShell 은 pbridge 를 pbridge.ps1 로 찾고, 실행 정책의 기본값(Restricted)이면
// 거절하므로 cmd.exe 로 실행한다. 없는 명령의 종료 코드는 1 이고 오류 문장은 그 Windows 의 언어로 나오므로, 먼저 찾아보고 정해진 문장을 낸다
export const WINDOWS_NOT_FOUND = 'is not on the PATH of that Windows computer'
const windowsCommand = (command) => {
  const [name] = command.split(' ')
  return `cmd /c "where ${name} >nul 2>nul || (echo ${name} ${WINDOWS_NOT_FOUND} 1>&2 & exit 1) & ${command}"`
}
export const remoteCommands = (command) => [userShellCommand(command), windowsCommand(command)]

export const assertDestination = (destination) => {
  if (typeof destination != 'string' || destination == '') throw new RpcError('INVALID_PARAMS', 'Missing the ssh destination')
  // ssh 가 옵션으로 읽는다
  if (destination.startsWith('-')) throw new RpcError('INVALID_PARAMS', `The ssh destination must not start with "-", got ${JSON.stringify(destination)}`)
}

export const sshArgv = (destination, command) => ['ssh', ...SSH_ARGS, destination, command]

// 이 컴퓨터의 셸이 읽을 ssh 의 인자 하나. 안전하게 적을 수 없으면 null 이다. Windows 에서 \ 로 끝나는 값은 ssh.exe 가 닫는 따옴표까지
// 글자(\")로 읽는다
const quoteSshArg = (value) => {
  if (process.platform != 'win32') return quotePosix(value)
  return value.endsWith('\\') ? null : quoteWindows(value)
}

// 상대에서 실행할 셸 명령 한 줄을 이 컴퓨터의 터미널에서 실행할 명령으로 바꾼다. 화면(TTY)이 필요한 명령이라 -t 를 준다. argv 는 그 컴퓨터와의
// 연결에 쓰는 것이다. 연결을 받기만 하거나(argv 없음) ssh 가 아닌 명령으로 연결하면 주소를 알 수 없어 null 이다.
// 줄바꿈이나 제어 문자가 든 명령도 null 이다. 이 컴퓨터가 Windows 이고 상대가 macOS · Linux 이면 줄에 "$SHELL" 이 있어 늘 null 이다.
// ssh 가 실행하는 셸은 대화형이 아니라서 PATH 에 nvm 등의 폴더가 없을 수 있다. userShellCommand 와 달리 사용자가 쓰는 화면이므로 대화형으로 실행한다
export const openThroughSsh = ({ argv, platform, command }) => {
  if (!command || hasControlChars(command) || argv?.[0] != 'ssh') return null
  const line = platform == 'win32' ? command : `exec "$SHELL" -ilc ${quotePosix(command)}`
  const args = [argv.at(-2), line].map(quoteSshArg)
  return args.includes(null) ? null : `ssh -t ${args.join(' ')}`
}

// 명령 하나를 끝까지 실행하고 { code, stdout, stderr } 를 낸다. 실행하지 못했으면 code 는 null 이고 spawnError 가 이유다.
// onStderr 를 주면 stderr 를 받는 대로 넘긴다
export const runCommand = ([command, ...args], { input = '', env = process.env, timeoutMs = 0, onStderr = null } = {}) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { cwd: os.homedir(), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, timeout: timeoutMs || undefined })
    const output = { stdout: '', stderr: '' }
    child.stdout.setEncoding('utf8').on('data', (text) => (output.stdout += text))
    child.stderr.setEncoding('utf8').on('data', (text) => {
      output.stderr += text
      onStderr?.(text)
    })
    // 명령이 stdin 을 읽지 않고 끝나면 EPIPE 가 난다
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.once('error', (err) => resolve({ ...output, code: null, spawnError: err.code || err.message }))
    child.once('close', (code, signal) => resolve({ ...output, code, spawnError: null, isTimedOut: timeoutMs > 0 && signal != null }))
  })

// options 는 앞에 있는 것이 이긴다(ssh 는 같은 옵션의 첫 값을 쓴다)
export const runSsh = (destination, command, { options = [], ...rest } = {}) =>
  runCommand(['ssh', ...options.flatMap((option) => ['-o', option]), ...CHECK_ARGS, ...SSH_ARGS, destination, command], rest)

const FAILURES = [
  ['HOST_KEY_CHANGED', /REMOTE HOST IDENTIFICATION HAS CHANGED/],
  ['HOST_KEY_UNKNOWN', /host key is known for|Host key verification failed/i],
  ['ADDRESS_NOT_FOUND', /Could not resolve hostname/i],
  ['SSH_OFF', /Connection refused/i],
  ['UNREACHABLE', /timed out|No route to host|Network is unreachable|Host is down/i],
  ['LOGIN_REQUIRED', /Permission denied|Too many authentication failures/i],
]

// ssh 자신이 실패한 원인 코드. 상대의 명령까지 갔으면 null 이다
export const sshFailure = ({ code, stderr, spawnError, isTimedOut }) => {
  if (spawnError) return spawnError == 'ENOENT' ? 'SSH_NOT_INSTALLED' : 'SSH_FAILED'
  if (isTimedOut) return 'UNREACHABLE'
  if (code != 255) return null
  return FAILURES.find(([, pattern]) => pattern.test(stderr))?.[0] ?? 'SSH_FAILED'
}

const expandHome = (file) => (file.startsWith('~/') ? path.join(os.homedir(), file.slice(2)) : file)

// 값이 여러 파일이면 공백으로 이어져 온다. 기본값 「X X2」 는 X 에 공백이 있어도 나눌 수 있다
const firstFile = (value) => value.match(/^(.+) \1(?:2)$/)?.[1] ?? value.split(' ')[0]

// 사용자의 ssh 설정에서 이 주소에 쓰이는 값
export const readSshSettings = async (destination) => {
  const { stdout } = await runCommand(['ssh', '-G', destination])
  const lines = stdout.split('\n').map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1).trim()])
  const valueOf = (key) => lines.find(([name]) => name == key)?.[1] ?? null
  const host = valueOf('hostkeyalias') ?? valueOf('hostname')
  const port = valueOf('port')
  return {
    user: valueOf('user'),
    // known_hosts 에 적히는 이름
    hostLabel: port == '22' || valueOf('hostkeyalias') ? host : `[${host}]:${port}`,
    knownHostsFile: expandHome(firstFile(valueOf('userknownhostsfile') ?? '')),
    identityFiles: lines.filter(([name]) => name == 'identityfile').map(([, value]) => expandHome(value)),
    identityAgent: valueOf('identityagent'),
  }
}
