// Memory of one app's processes on macOS, for comparing the idle memory of desktop agent apps with pbridged.
// Usage: node proc-memory.mjs <label> <match>...
// Selects every process whose command line contains one of the <match> strings, then adds their
// descendants. This process and its ancestors are left out, because their command lines carry the
// <match> strings as arguments. Two sums per selection:
//   rssMiB        RSS from `ps`, which counts a page shared by several processes once per process
//   footprintMiB  physical footprint from `top -stats pid,mem` (its MEM column)
// Prints one JSON line.
import { execFileSync } from 'node:child_process'

const [label, ...matches] = process.argv.slice(2)
if (!label || matches.length == 0) {
  console.error('usage: node proc-memory.mjs <label> <match>...')
  process.exit(2)
}

const UNIT_KIB = { B: 1 / 1024, K: 1, M: 1024, G: 1024 * 1024 }

const readPs = () => execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8' })
  .split('\n')
  .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
  .filter(Boolean)
  .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rssKiB: Number(m[3]), command: m[4] }))

// top -l 1 prints a header, then one "PID MEM" row per process; MEM looks like 123M, 4096K or 1.2G
const readFootprints = () => {
  const out = execFileSync('top', ['-l', '1', '-s', '0', '-stats', 'pid,mem'], { encoding: 'utf8' })
  const footprints = new Map()
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+([\d.]+)([BKMG])[+-]?$/)
    if (!m) continue
    footprints.set(Number(m[1]), Number(m[2]) * UNIT_KIB[m[3]])
  }
  return footprints
}

const rows = readPs()
const byPid = new Map(rows.map((row) => [row.pid, row]))
const excluded = new Set()
for (let pid = process.pid; pid > 1 && !excluded.has(pid); pid = byPid.get(pid)?.ppid ?? 0) excluded.add(pid)

const selected = new Set(rows
  .filter((row) => !excluded.has(row.pid) && matches.some((match) => row.command.includes(match)))
  .map((row) => row.pid))
let grown = true
while (grown) {
  grown = false
  for (const row of rows) {
    if (selected.has(row.pid) || excluded.has(row.pid) || !selected.has(row.ppid)) continue
    selected.add(row.pid)
    grown = true
  }
}

const footprints = readFootprints()
const processes = rows
  .filter((row) => selected.has(row.pid))
  .map((row) => ({
    pid: row.pid,
    ppid: row.ppid,
    rssKiB: row.rssKiB,
    footprintKiB: Math.round(footprints.get(row.pid) ?? 0),
    command: row.command.slice(0, 140),
  }))
const sumMiB = (key) => Math.round(processes.reduce((sum, p) => sum + p[key], 0) / 1024 * 10) / 10

console.log(JSON.stringify({
  label,
  at: new Date().toISOString(),
  count: processes.length,
  rssMiB: sumMiB('rssKiB'),
  footprintMiB: sumMiB('footprintKiB'),
  processes,
}))
