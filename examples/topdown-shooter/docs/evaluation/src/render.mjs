// SVG 를 Chrome headless 로 PNG 로 찍는다. 사용: node render.mjs <파일.svg> [<파일.svg> …]
// 크기는 SVG 의 width · height 속성에서 읽고, 2배 해상도로 찍는다.
// Chrome 프로필은 한 번 쓰고 버리는 $TMPDIR 아래 폴더를 쓴다(사용자 프로필을 건드리지 않는다).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

const sizeOf = (file) => {
  const source = readFileSync(file, 'utf8')
  const match = source.match(/<svg[^>]*?width="(\d+)"[^>]*?height="(\d+)"/)
  if (!match) throw new Error(`${file}: width · height 를 찾지 못했다`)
  return { width: Number(match[1]), height: Number(match[2]) }
}

const files = process.argv.slice(2)
const others = files.filter((file) => !file.endsWith('.svg'))
if (files.length == 0 || others.length > 0) {
  console.error(`사용법: node render.mjs <파일.svg> [<파일.svg> …]${others.length > 0 ? `. SVG 가 아닌 파일: ${others.join(' ')}` : ''}`)
  process.exit(2)
}

const profile = mkdtempSync(join(tmpdir(), 'report-chrome-'))
for (const file of files) {
  const path = resolve(file)
  const { width, height } = sizeOf(path)
  const out = path.replace(/\.svg$/, '.png')
  execFileSync(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', `--user-data-dir=${profile}`,
    '--force-device-scale-factor=2', `--window-size=${width},${height}`, `--screenshot=${out}`, `file://${path}`,
  ], { stdio: ['ignore', 'ignore', 'pipe'] })
  console.log(`${out} ${width}x${height}@2x`)
}
rmSync(profile, { recursive: true, force: true })
