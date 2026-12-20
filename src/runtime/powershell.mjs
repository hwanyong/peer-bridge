import { spawnSync } from 'node:child_process'

// Windows PowerShell(powershell.exe, Windows 10 · 11 에 들어 있는 5.1)로 스크립트를 실행하고 stdout 을 반환한다.
// 스크립트는 -EncodedCommand(UTF-16LE 의 base64)로 넘겨 명령줄 따옴표 규칙을 거치지 않게 하고, stdout 은 UTF-8 로 받는다.
// 경로 같은 값은 스크립트 글자에 넣지 않고 env 로 넘긴다. 실행하지 못했거나 종료 코드가 0 이 아니면 빈 문자열이다
export const runPowerShell = (script, { env = {}, timeoutMs = 15_000 } = {}) => {
  const encoded = Buffer.from(`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`, 'utf16le').toString('base64')
  const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'ignore'],
    timeout: timeoutMs,
    windowsHide: true,
  })
  return res.error || res.status != 0 ? '' : res.stdout
}

// ConvertTo-Json 의 출력. 배열이 아니거나 JSON 이 아니면 빈 배열이다
export const parseJsonArray = (text) => {
  try {
    const value = JSON.parse(text)
    return Array.isArray(value) ? value : []
  } catch {
    return []
  }
}
