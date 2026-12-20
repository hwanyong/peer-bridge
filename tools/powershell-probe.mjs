// 임시: windows-powershell-host 브랜치에서만 쓴다. main 에 합치기 전에 지운다.
// GitHub Windows 러너에서 잰다: powershell.exe 를 요청마다 띄우는 readLockedFiles 와, 띄워 둔 PowerShell 프로세스에 보내는
// readLockedFilesAsync 의 시간 · CPU. 그리고 한글 경로의 잠금을 띄워 둔 프로세스가 읽는지, 동시에 보낸 요청의 답이 섞이지 않는지
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readLockedFiles, readLockedFilesAsync } from '../src/runtime/file-access.mjs'
import { parseJsonArray, runPowerShell, systemExe } from '../src/runtime/windows-tools.mjs'

if (process.platform != 'win32') process.exit(0)

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-probe-한글-'))
const files = Array.from({ length: 76 }, (_, i) => path.join(dir, `${i}.lock`))
for (const file of files) fs.writeFileSync(file, '')

const elapsed = async (fn) => {
  const start = performance.now()
  const value = await fn()
  return { ms: Math.round(performance.now() - start), value }
}
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)]

// 이 프로세스가 띄운 powershell.exe 의 CPU 시간(ms). 조회하는 PowerShell 자신은 뺀다
const childCpu = () =>
  parseJsonArray(
    runPowerShell(`$rows = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { @{ pid = [int]$_.ProcessId; ms = [math]::Round(($_.UserModeTime + $_.KernelModeTime) / 10000) } })
ConvertTo-Json -Compress -InputObject $rows`),
  )

const oneShotWall = []
for (const _ of Array(5)) oneShotWall.push((await elapsed(() => readLockedFiles(files))).ms)
const oneShotCpu = []
for (const _ of Array(5)) oneShotCpu.push(Number(runPowerShell('[int](Get-Process -Id $PID).TotalProcessorTime.TotalMilliseconds')))
console.log(`one-shot readLockedFiles (76 files): wall ms ${oneShotWall.join(' ')} · median ${median(oneShotWall)}`)
console.log(`one-shot powershell.exe own CPU ms: ${oneShotCpu.join(' ')} · median ${median(oneShotCpu)}`)

const first = await elapsed(() => readLockedFilesAsync(files))
const before = childCpu()
const hostWall = []
for (const _ of Array(20)) hostWall.push((await elapsed(() => readLockedFilesAsync(files))).ms)
const after = childCpu()
console.log(`host first request (includes start): wall ms ${first.ms} · locked ${first.value?.size}`)
console.log(`host 20 requests: wall ms ${hostWall.join(' ')} · median ${median(hostWall)}`)
console.log(`host CPU ms before ${JSON.stringify(before)} after ${JSON.stringify(after)}`)

// 한글 폴더의 파일 하나에 잠금을 건다(release-check 의 holdLock 과 같은 방법)
const target = files[7]
const ready = path.join(os.tmpdir(), `ps-probe-ready-${process.pid}`)
const holder = spawn(
  systemExe('WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ['-NoProfile', '-NonInteractive', '-Command', "$s = [System.IO.File]::Open($env:RC_LOCK_FILE, 'Open', 'Read', 'ReadWrite, Delete'); $s.Lock(0, 1); [System.IO.File]::WriteAllText($env:RC_LOCK_READY, 'x'); [System.Threading.Thread]::Sleep(60000)"],
  { env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() != 'PSMODULEPATH')), RC_LOCK_FILE: target, RC_LOCK_READY: ready }, stdio: 'ignore' },
)
const deadline = Date.now() + 30_000
while (!fs.existsSync(ready) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))
const answers = await Promise.all([readLockedFilesAsync(files), readLockedFilesAsync(files.slice(0, 5)), readLockedFilesAsync(files.slice(5, 10))])
console.log(`held lock on ${path.basename(dir)}\\7.lock · ready ${fs.existsSync(ready)}`)
console.log(`concurrent answers: ${answers.map((set) => JSON.stringify([...(set ?? ['null'])].map((file) => path.basename(file)))).join(' ')}`)
console.log(`korean path matches: ${answers[0]?.has(target) && answers[2]?.has(target) && answers[1]?.size == 0}`)
holder.kill()
