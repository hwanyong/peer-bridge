import { execFile, spawnSync } from 'node:child_process'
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
const powerShellCall = (script, env, timeoutMs) => {
  const prelude = "$ErrorActionPreference = 'Stop'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n"
  const encoded = Buffer.from(`${prelude}${script}`, 'utf16le').toString('base64')
  return {
    file: systemExe('WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    options: { encoding: 'utf8', env: { ...withoutModulePath(process.env), ...env }, timeout: timeoutMs, windowsHide: true },
  }
}

export const runPowerShell = (script, { env = {}, timeoutMs = 15_000 } = {}) => {
  const call = powerShellCall(script, env, timeoutMs)
  const res = spawnSync(call.file, call.args, { ...call.options, stdio: ['ignore', 'pipe', 'ignore'] })
  return res.error || res.status != 0 ? null : res.stdout
}

// runPowerShell 과 같고, 기다리는 동안 이벤트 루프를 막지 않는다(pbridge tui 의 갱신)
export const runPowerShellAsync = (script, { env = {}, timeoutMs = 15_000 } = {}) => {
  const call = powerShellCall(script, env, timeoutMs)
  return new Promise((resolve) => {
    execFile(call.file, call.args, call.options, (err, stdout) => resolve(err ? null : stdout))
  })
}

// ConvertTo-Json 의 출력. 배열이 아니거나 JSON 이 아니면 null 이다
export const parseJsonArray = (text) => {
  try {
    const value = JSON.parse(text)
    return Array.isArray(value) ? value : null
  } catch {
    return null
  }
}
