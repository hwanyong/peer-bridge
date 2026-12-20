// 임시 스크립트. windows-parity 브랜치에서만 쓰고 main 에 합치기 전에 지운다.
// processes.mjs · file-access.mjs 의 함수를 실제 프로세스와 파일로 실행해 결과와 걸린 시간을 stdout 에 낸다.
// pbridge tui 의 [x] 확인 창에만 나오는 값(프로세스 이름 · 잠금 파일을 연 프로세스)은 release-check 로 볼 수 없어 여기서 본다
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { readOtherReaders } from '../src/runtime/file-access.mjs'
import { readCommandLines, readFileHolders, readProcessName, terminateChild } from '../src/runtime/processes.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
const timed = (label, fn) => {
  const start = performance.now()
  const value = fn()
  const shown = value instanceof Map ? [...value] : value
  console.log(`${label}: ${JSON.stringify(shown)} (${Math.round(performance.now() - start)} ms)`)
  return value
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-'))
const held = path.join(dir, 'held.lock')
const unheld = path.join(dir, 'unheld.lock')
fs.writeFileSync(held, '')
fs.writeFileSync(unheld, '')

const holder = spawn(process.execPath, ['-e', `require('fs').openSync(${JSON.stringify(held)}, 'r+'); setInterval(() => {}, 1000)`], { stdio: 'ignore' })
await sleep(1500)
console.log(`holder pid ${holder.pid} · self pid ${process.pid}`)
timed('readProcessName(holder)', () => readProcessName(holder.pid))
timed('readProcessName(ended pid 4194300)', () => readProcessName(4194300))
timed('readCommandLines([holder, self]) 1st', () => readCommandLines([holder.pid, process.pid]))
timed('readCommandLines([holder]) 2nd', () => readCommandLines([holder.pid]))
timed('readFileHolders(held)', () => readFileHolders(held))
timed('readFileHolders(unheld)', () => readFileHolders(unheld))
timed('readOtherReaders(held)', () => readOtherReaders(held))
if (process.platform == 'win32') {
  const grant = spawnSync('icacls', [held, '/grant', '*S-1-5-32-545:(R)'], { encoding: 'utf8' })
  console.log(`icacls /grant 종료 코드 ${grant.status}`)
} else {
  fs.chmodSync(held, 0o644)
}
timed('readOtherReaders(held) after grant', () => readOtherReaders(held))
holder.kill()

if (process.platform == 'win32') {
  const res = spawnSync('taskkill', ['/PID', '4194300', '/T', '/F'], { encoding: 'utf8' })
  console.log(`taskkill on ended pid: 종료 코드 ${res.status} · ${(res.stdout + res.stderr).trim()}`)
}

// node 자식 → 셸(cmd.exe) → node 손자. terminateChild(자식) 뒤에 손자가 남는지 본다
const grandchildPidFile = path.join(dir, 'grandchild.pid')
const grandchild = path.join(dir, 'grandchild.mjs')
fs.writeFileSync(grandchild, `import fs from 'node:fs'\nfs.writeFileSync(${JSON.stringify(grandchildPidFile)}, String(process.pid))\nsetInterval(() => {}, 1000)\n`)
const shellCommand = `"${process.execPath}" "${grandchild}"${process.platform == 'win32' ? '' : '; :'}`
const parent = spawn(process.execPath, ['-e', `require('child_process').spawn(${JSON.stringify(shellCommand)}, { shell: true, stdio: 'ignore' }); setInterval(() => {}, 1000)`], { stdio: 'ignore' })
const deadline = Date.now() + 15_000
while (!fs.existsSync(grandchildPidFile) && Date.now() < deadline) await sleep(200)
const grandchildPid = Number(fs.readFileSync(grandchildPidFile, 'utf8'))
timed('terminateChild(parent)', () => terminateChild(parent, 'SIGTERM'))
await sleep(2000)
console.log(`after terminateChild: parent ${isAlive(parent.pid) ? 'alive' : 'gone'} · grandchild ${isAlive(grandchildPid) ? 'alive' : 'gone'}`)
if (isAlive(grandchildPid)) process.kill(grandchildPid)
fs.rmSync(dir, { recursive: true, force: true })
