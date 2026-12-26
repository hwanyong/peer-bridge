import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'

// Windows 의 환경 변수 이름은 대소문자를 가리지 않으므로 이름을 대문자로 비교한다
const withoutModulePath = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() != 'PSMODULEPATH'))

// %SystemRoot%\System32 아래 실행 파일의 절대 경로. Windows 의 libuv 는 경로 없는 이름을 PATH 보다 현재 디렉터리에서
// 먼저 찾으므로, 이름만 넘기면 pbridge 를 실행한 프로젝트 폴더의 taskkill.exe 같은 파일이 실행된다
export const systemExe = (...parts) => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', ...parts)

// Windows PowerShell(powershell.exe, Windows 10 · 11 에 들어 있는 5.1)로 스크립트를 실행하고 stdout 을 반환한다.
// 스크립트는 -EncodedCommand(UTF-16LE 의 base64)로 넘겨 명령줄 따옴표 규칙을 거치지 않게 하고, stdout 은 UTF-8 로 받는다.
// 경로 같은 값은 스크립트 글자에 넣지 않고 env 로 넘긴다.
// PowerShell 은 기본으로 오류가 난 줄 다음을 계속 실행하고 마지막 줄이 성공하면 종료 코드 0 으로 끝나므로, 중간 실패가
// 빈 결과로 보인다. 그래서 $ErrorActionPreference 를 Stop 으로 두어 첫 오류에서 끝낸다. 실패하면 null 이다.
// PSModulePath 는 넘기지 않는다. PowerShell 7(pwsh)이 띄운 프로세스는 그 값에 PowerShell 7 의 모듈 경로를 갖고 있고,
// Windows PowerShell 5.1 이 그 경로의 모듈(Get-Acl 의 Microsoft.PowerShell.Security)을 로드하다 실패한다.
// 값이 없으면 5.1 은 자기 기본 모듈 경로를 쓴다
const POWERSHELL_ARGS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']
const PRELUDE = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n"
const encodeScript = (script) => Buffer.from(`${PRELUDE}${script}`, 'utf16le').toString('base64')
const powerShellExe = () => systemExe('WindowsPowerShell', 'v1.0', 'powershell.exe')

export const runPowerShell = (script, { env = {}, timeoutMs = 15_000 } = {}) => {
  const res = spawnSync(powerShellExe(), [...POWERSHELL_ARGS, encodeScript(script)], {
    encoding: 'utf8',
    env: { ...withoutModulePath(process.env), ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: timeoutMs,
    windowsHide: true,
  })
  return res.error || res.status != 0 ? null : res.stdout
}

// WMI 가 새 프로세스를 만들므로 부른 프로세스의 Job Object 에 들어가지 않는다. 사용자와 권한은 부른 프로세스와 같다.
// 환경 변수는 물려받지 않아 이 PowerShell 프로세스의 것을 넘긴다. CreateFlags 8 은 DETACHED_PROCESS 다
const OUTSIDE_SCRIPT = `$command = $env:PBRIDGE_OUTSIDE_COMMAND
$folder = $env:PBRIDGE_OUTSIDE_CWD
$skip = 'PSModulePath', 'PBRIDGE_OUTSIDE_COMMAND', 'PBRIDGE_OUTSIDE_CWD'
$names = [Environment]::GetEnvironmentVariables()
$variables = @($names.Keys | Where-Object { $skip -notcontains $_ } | ForEach-Object { "$_=$($names[$_])" })
$startup = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ CreateFlags = [uint32]8; EnvironmentVariables = [string[]]$variables }
$result = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $command; CurrentDirectory = $folder; ProcessStartupInformation = $startup }
if ($result.ReturnValue -ne 0) { throw "Win32_Process.Create returned $($result.ReturnValue)" }`

// argv 를 부른 프로세스의 Job Object 밖에서 실행한다. 시작했으면 참이다. env 에 없는 변수는 넘기지 않는다.
// argv 는 파일 경로 · 하위 명령 · 세션 id 뿐이라 따옴표와 끝의 역슬래시가 없다. 사용자가 쓴 글은 넣지 않는다
export const startOutsideJob = (argv, { env, cwd = process.cwd() }) => {
  const removed = Object.fromEntries(Object.keys(process.env).filter((name) => !(name in env)).map((name) => [name, undefined]))
  const command = argv.map((arg) => `"${arg}"`).join(' ')
  return runPowerShell(OUTSIDE_SCRIPT, { env: { ...removed, ...env, PBRIDGE_OUTSIDE_COMMAND: command, PBRIDGE_OUTSIDE_CWD: cwd } }) != null
}

// runPowerShellAsync 가 띄워 두는 PowerShell 프로세스의 스크립트. 표준 입력의 한 줄이 요청 하나다:
// {"script": "<스크립트>", "env": {"<이름>": "<값>"}}. 그 스크립트의 출력을 줄바꿈으로 이어 {"ok": true, "out": "<출력>"} 한 줄로,
// 예외가 나면 {"ok": false, "out": "<메시지>"} 한 줄로 답한다. env 는 그 요청 동안만 둔다.
// 표준 입력은 UTF-8 로 읽는다. [Console]::In 은 콘솔 코드 페이지(한국어 Windows 는 949)로 읽어 경로의 한글이 깨진다
const HOST_SCRIPT = `$reader = [System.IO.StreamReader]::new([Console]::OpenStandardInput(), [System.Text.UTF8Encoding]::new($false))
while ($null -ne ($line = $reader.ReadLine())) {
  $names = @()
  try {
    $request = ConvertFrom-Json -InputObject $line
    foreach ($property in $request.env.PSObject.Properties) {
      [Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value)
      $names += $property.Name
    }
    $reply = @{ ok = $true; out = (@(& ([scriptblock]::Create($request.script))) -join "\`n") }
  } catch {
    $reply = @{ ok = $false; out = [string]$_.Exception.Message }
  } finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $null) }
  }
  [Console]::Out.WriteLine((ConvertTo-Json -Compress -InputObject $reply))
  [Console]::Out.Flush()
}`

// 띄워 둔 PowerShell 프로세스. powershell.exe 를 요청마다 새로 띄우면 GitHub 러너에서 한 번에 350~515 ms 가 든다.
// 요청은 보낸 차례대로 처리되고 응답도 그 차례로 오므로 pending 의 맨 앞이 다음 응답 줄의 주인이다
const host = { child: null, pending: [], buffer: '' }

const settle = (entry, value) => {
  clearTimeout(entry.timer)
  entry.resolve(value)
}

const parseReply = (line) => {
  try {
    return JSON.parse(line.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

// 기다리는 요청이 있는 동안만 이벤트 루프가 이 프로세스의 파이프를 기다리게 한다. 요청이 없으면 pbridge 가 끝날 수 있다
const setWaiting = (child, waiting) => {
  for (const stream of [child.stdin, child.stdout]) {
    if (waiting) stream.ref()
    else stream.unref()
  }
}

const stopHost = (child) => {
  if (host.child !== child) return
  host.child = null
  host.buffer = ''
  for (const entry of host.pending.splice(0)) settle(entry, null)
}

const readReplies = (child, chunk) => {
  if (host.child !== child) return
  const lines = `${host.buffer}${chunk}`.split('\n')
  host.buffer = lines.pop()
  for (const line of lines) {
    const entry = host.pending.shift()
    const reply = parseReply(line.trim())
    if (entry) settle(entry, reply?.ok ? reply.out : null)
  }
  if (host.pending.length == 0) setWaiting(child, false)
}

const startHost = () => {
  const child = spawn(powerShellExe(), [...POWERSHELL_ARGS, encodeScript(HOST_SCRIPT)], {
    env: withoutModulePath(process.env),
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => readReplies(child, chunk))
  child.stdin.on('error', () => stopHost(child))
  child.on('error', () => stopHost(child))
  child.on('exit', () => stopHost(child))
  child.unref()
  host.child = child
  return child
}

// runPowerShell 과 같은 스크립트를 띄워 둔 PowerShell 프로세스에서 실행한다. 기다리는 동안 이벤트 루프를 막지 않는다.
// timeoutMs 안에 답이 없으면 그 프로세스를 끝내고(기다리던 요청은 모두 null) 다음 요청에서 새로 띄운다
export const runPowerShellAsync = (script, { env = {}, timeoutMs = 15_000 } = {}) =>
  new Promise((resolve) => {
    const child = host.child ?? startHost()
    host.pending.push({ resolve, timer: setTimeout(() => child.kill(), timeoutMs) })
    setWaiting(child, true)
    child.stdin.write(`${JSON.stringify({ script, env })}\n`)
  })

// ConvertTo-Json 의 출력. 배열이 아니거나 JSON 이 아니면 null 이다
export const parseJsonArray = (text) => {
  try {
    const value = JSON.parse(text)
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}
