#!/usr/bin/env node
// tools/readme-figure.mjs 가 쓴 SVG 의 글자가 상자 안에 들어가는지 headless Chrome 에서 잰다(npm run docs:figure:fit).
// 사용법
//   node tools/readme-figure-fit.mjs                               SVG 에 적힌 글꼴로 잰다
//   node tools/readme-figure-fit.mjs --sans Arial --mono "Courier New"  다른 글꼴로 바꿔 잰다
// <text> 마다 그 글자의 기준점을 담는 가장 작은 <rect> 를 찾아, 글자의 getBBox() 가 그 rect 의 안쪽 여백 8 안에
// 있는지 본다. 넘치는 글자가 있으면 그 글자와 넘친 너비를 쓰고 종료 코드 1 로 끝난다.
// 글자 너비는 글꼴이 정한다. README 를 보는 사람의 OS 에 따라 SVG 의 font-family 목록에서 고르는 글꼴이 다르므로
// 이 Mac 의 측정은 그 가운데 한 가지다. 다른 OS 의 글꼴 너비는 --sans · --mono 로 바꿔 잰다.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ASSETS = path.join(REPO, 'docs', 'assets')
const FIGURES = fs.readdirSync(ASSETS).filter((name) => name.startsWith('06-official-tools-architecture.') && name.endsWith('.svg'))
const CHROME = {
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  linux: 'google-chrome',
  win32: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
}[process.platform]

const option = (name) => {
  const at = process.argv.indexOf(name)
  return at < 0 ? '' : process.argv[at + 1]
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readme-figure-fit-'))
const page = path.join(dir, 'page.html')
fs.copyFileSync(path.join(REPO, 'tools', 'readme-figure-measure.mjs'), path.join(dir, 'measure.mjs'))
fs.writeFileSync(page, [
  '<!DOCTYPE html>',
  '<html><head><meta charset="utf-8"><script type="module" src="measure.mjs"></script></head><body>',
  ...FIGURES.map((name) => `<section data-name="${name}">${fs.readFileSync(path.join(ASSETS, name), 'utf8')}</section>`),
  '<pre id="result"></pre>',
  '</body></html>',
].join('\n'))

const query = new URLSearchParams({ sans: option('--sans'), mono: option('--mono') })
const dom = execFileSync(CHROME, [
  '--headless=new',
  '--disable-gpu',
  '--allow-file-access-from-files',
  '--virtual-time-budget=5000',
  '--dump-dom',
  `file://${page}?${query}`,
], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
fs.rmSync(dir, { recursive: true })

const json = dom.match(/<pre id="result">([\s\S]*?)<\/pre>/)?.[1] ?? ''
if (json == '') {
  process.stderr.write('measure.mjs wrote no result into <pre id="result">\n')
  process.exit(2)
}
const results = JSON.parse(json.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'))
const font = `sans ${option('--sans') || '(SVG font-family)'}, mono ${option('--mono') || '(SVG font-family)'}`
let overflows = 0
for (const { name, texts } of results) {
  const tight = texts.filter((entry) => entry.overflow > 0)
  overflows += tight.length
  const least = Math.min(...texts.map((entry) => entry.right))
  process.stdout.write(`${name}: ${texts.length} texts, ${tight.length} overflow, least right room ${least.toFixed(1)} px (${font})\n`)
  for (const entry of tight) process.stdout.write(`  overflow ${entry.overflow.toFixed(1)} px: ${entry.text}\n`)
}
if (overflows > 0) process.exit(1)
