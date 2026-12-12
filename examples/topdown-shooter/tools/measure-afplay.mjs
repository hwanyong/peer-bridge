// afplay 로 효과음을 띄우는 비용을 잰다(docs/design/audio.md 1절 표). 0.12초 무음 WAV 를 $TMPDIR 에 쓰고 afplay -v 0 으로 30번 차례로, 22번 한꺼번에 띄운다.
// 실행: node tools/measure-afplay.mjs (macOS)
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const rate = 22050, n = Math.round(rate * 0.12)
const buf = Buffer.alloc(44 + n * 2)
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12)
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24)
buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
const path = `${process.env.TMPDIR ?? '/tmp/'}measure-afplay.wav`
writeFileSync(path, buf)
const spawnMs = [], lifeMs = []
for (let i = 0; i < 30; i++) {
  const t0 = performance.now()
  const child = spawn('/usr/bin/afplay', ['-v', '0', path], { stdio: 'ignore' })
  spawnMs.push(performance.now() - t0)
  await new Promise((r) => child.on('exit', () => { lifeMs.push(performance.now() - t0); r() }))
}
const st = (a) => { const s = [...a].sort((x, y) => x - y); return { min: s[0].toFixed(2), med: s[s.length >> 1].toFixed(2), max: s.at(-1).toFixed(2) } }
console.log('spawn() ms', st(spawnMs)); console.log('process life ms (0.12s clip)', st(lifeMs))
// 동시 22개
const t0 = performance.now(); const kids = []
for (let i = 0; i < 22; i++) kids.push(spawn('/usr/bin/afplay', ['-v', '0', path], { stdio: 'ignore' }))
const burst = performance.now() - t0
await Promise.all(kids.map((c) => new Promise((r) => c.on('exit', r))))
console.log('22 spawns in a row ms', burst.toFixed(2), 'all exited ms', (performance.now() - t0).toFixed(1))
