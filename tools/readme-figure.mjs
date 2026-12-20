#!/usr/bin/env node
// README 의 「Approach: Compose the Official Tools」 절에 넣는 구성도를 만든다.
// 로케일(en · ko) × 테마(light · dark) 네 장을 쓰고, 두 README 의 <picture> 블록을 고친다.
//   docs/assets/06-official-tools-architecture.<locale>.<theme>.svg
// GitHub 는 <picture> 를 <themed-picture> 로 감싸 GitHub 테마에 맞는 <source> 를 고른다. <picture> 를 렌더링하지 않는
// 곳(npm 페이지)에서는 <img> 의 light 판이 보인다.
// 사용법
//   node tools/readme-figure.mjs          SVG 네 장을 쓰고 두 README 의 그림 블록을 바꾼다(npm run docs:figure)
//   node tools/readme-figure.mjs --check  SVG 네 장과 두 README 의 그림 블록이 이 스크립트의 출력과 같은지 본다.
//                                         다르면 종료 코드 1(CI 가 실행한다)
// 글자는 LABELS 에 로케일별로, 색은 THEMES 에 테마별로 두고 배치는 figure 하나가 갖는다. README 의 alt 도 LABELS 에서 나온다.
// 글자가 상자 안에 들어가는지는 tools/readme-figure-fit.mjs 가 headless Chrome 에서 잰다. LABELS 나 배치 값을 바꾸면
// npm run docs:figure 뒤에 npm run docs:figure:fit 을 실행한다.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ASSET_URL = 'https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets'
const PREFIX = '06-official-tools-architecture'
const README = { en: 'README.md', ko: 'README.ko.md' }
const assetName = (locale, theme) => `${PREFIX}.${locale}.${theme}.svg`

const SANS = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
const MONO = "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
// GitHub Primer 의 light · dark 색
const THEMES = {
  light: {
    canvas: '#ffffff', canvasLine: '#d1d9e0', zone: '#f6f8fa', zoneLabel: '#59636e', box: '#ffffff', boxLine: '#c8d1da',
    title: '#1f2328', text: '#59636e', link: '#818b98', accent: '#0969da', accentBox: '#ddf4ff', accentText: '#0a3069',
  },
  dark: {
    canvas: '#0d1117', canvasLine: '#30363d', zone: '#161b22', zoneLabel: '#9198a1', box: '#21262d', boxLine: '#3d444d',
    title: '#f0f6fc', text: '#b7bfc8', link: '#9198a1', accent: '#58a6ff', accentBox: '#12305a', accentText: '#cfe1f7',
  },
}

const WIDTH = 1000
const HEIGHT = 784
// 세 열. 열 하나가 한 회사의 도구다. 오른쪽 열(SIDE)에는 회사와 무관한 상자를 둔다
const COLUMN = { x: [36, 268, 500], width: 216 }
const centerOf = (index) => COLUMN.x[index] + COLUMN.width / 2
const VENDOR = { x: 36, width: 680 }
const SIDE = { x: 756, width: 208 }
const ZONE = { x: 20, vendorWidth: 712, fullWidth: 960 }
const LEGEND = { x: 748, y: 20, width: 232, height: 124 }
const ROW = {
  cloudZone: { y: 20, height: 108 },
  cloud: { y: 56, height: 56 },
  phoneZone: { y: 172, height: 108 },
  clients: { y: 208, height: 56 },
  remote: { y: 304, height: 46, width: 214 },
  localZone: { y: 372, height: 392 },
  agents: { y: 408, height: 72 },
  calls: { y: 492, height: 44, width: 300 },
  hub: { y: 548, height: 56 },
  runs: { y: 616, height: 44, width: 248 },
  workers: { y: 672, height: 56 },
  cua: { y: 408, height: 92 },
  tui: { y: 548, height: 72 },
  sessions: { y: 660, height: 88 },
}
// 강조하는 예: 첫째 열(Claude Code)이 부르고, 둘째 열(Codex)의 worker 가 실행된다
const EXAMPLE = { caller: 0, worker: 1 }

const code = (text) => ({ text, mono: true })
const LABELS = {
  en: {
    title: 'Official tools and peer-bridge',
    alt: "Architecture diagram: where peer-bridge sits among the official tools, in three zones. Vendor cloud, where a task keeps running while the laptop is closed: Claude Code cloud sessions, Codex cloud tasks and Antigravity Remote Agents; the Claude app or claude.ai/code, the ChatGPT app and antigravity.google.com drive their vendor's cloud run. Phone or browser: the same three clients drive the agents on your computer through Remote Control (claude remote-control), Codex in the ChatGPT app (with the ChatGPT desktop app) and Antigravity Remote Control (agy --remote-control). Your computer: Claude Code (claude, a git worktree with --worktree), Codex (codex) and Antigravity (agy). Any of them calls pbridge spawn, send or workflow through the peer-bridge skill; the peer-bridge daemon pbridged runs a headless worker of another vendor (claude -p, codex exec, or agy with stream-json input and output) and returns the reply to the caller. The highlighted path is one example: Claude Code hands a review to a Codex worker. pbridge tui --all reads pbridged and the session files in ~/.claude/sessions, ~/.codex/sessions and ~/.gemini/antigravity*, and lists every agent session with 0 LLM tokens. Any agent calls Cua Driver (cua-driver mcp or its CLI), which operates desktop GUI apps. The blue boxes and arrows are what peer-bridge adds: pbridged with its calls, runs and reads, and pbridge tui --all. Every gray box, the headless workers included, is an official tool used as it is.",
    cloudZone: 'Vendor cloud: a task keeps running while the laptop is closed',
    cloud: [['Claude Code', 'cloud sessions'], ['Codex', 'cloud tasks'], ['Antigravity', 'Remote Agents']],
    phoneZone: 'Phone or browser',
    clients: [['Claude app', 'or claude.ai/code'], ['ChatGPT app', 'iOS, Android'], ['antigravity.google.com', 'a phone or any browser']],
    remote: [
      ['Remote Control', code('claude remote-control')],
      ['Codex in the ChatGPT app', 'with the ChatGPT desktop app'],
      ['Antigravity Remote Control', code('agy --remote-control')],
    ],
    localZone: 'Your computer',
    agents: [
      ['Claude Code', code('claude'), ['git worktree: ', code('--worktree')]],
      ['Codex', code('codex')],
      ['Antigravity', code('agy')],
    ],
    calls: [['calls ', code('pbridge spawn'), ' · ', code('send'), ' · ', code('workflow')], 'through the peer-bridge skill'],
    hub: [['peer-bridge ', code('pbridged')], "Hands work from one agent to another vendor's agent: cross-review, fan-out"],
    runs: ['runs headless', 'and returns the reply to the caller'],
    workers: [[code('claude -p'), 'Claude Code, headless'], [code('codex exec'), 'Codex, headless'], [code('agy'), 'Antigravity, stream-json']],
    cua: ['Cua Driver', 'operates desktop GUI apps', [code('cua-driver mcp'), ' or CLI'], 'called by any agent'],
    tui: [code('pbridge tui --all'), 'lists every agent session', 'with 0 LLM tokens'],
    sessions: ['Session files', code('~/.claude/sessions'), code('~/.codex/sessions'), code('~/.gemini/antigravity*')],
    drives: 'drives',
    calledBy: 'calls',
    reads: 'reads',
    legend: {
      official: 'Official tool',
      added: 'Added by peer-bridge',
      example: ['Example: Claude Code', 'hands a review to Codex'],
    },
  },
  ko: {
    title: '공식 도구와 peer-bridge',
    alt: '공식 도구 사이에서 peer-bridge 가 차지하는 자리를 영역 세 곳으로 나눠 그린 구성도. 각 회사의 클라우드(노트북을 닫아도 계속 도는 작업): Claude Code cloud sessions, Codex cloud tasks, Antigravity Remote Agents. Claude 앱이나 claude.ai/code, ChatGPT 앱, antigravity.google.com 이 각 회사의 클라우드 작업을 조작한다. 폰 · 브라우저: 같은 클라이언트 세 개가 Remote Control(claude remote-control), ChatGPT 앱의 Codex(ChatGPT 데스크톱 앱과 연결), Antigravity Remote Control(agy --remote-control)로 내 컴퓨터의 에이전트를 조작한다. 내 컴퓨터: Claude Code(claude, --worktree 로 git worktree), Codex(codex), Antigravity(agy). 이 가운데 어느 것이든 peer-bridge 스킬로 pbridge spawn · send · workflow 를 호출하고, peer-bridge 데몬 pbridged 는 다른 회사의 헤드리스 worker(claude -p, codex exec, stream-json 입출력의 agy)를 실행해 응답을 호출한 쪽에 돌려준다. 강조한 경로는 한 가지 예로, Claude Code 가 Codex worker 에게 리뷰를 넘긴다. pbridge tui --all 은 pbridged 와 ~/.claude/sessions · ~/.codex/sessions · ~/.gemini/antigravity* 의 세션 파일을 읽어 모든 에이전트 세션을 LLM 토큰 0 으로 보여 준다. 어느 에이전트든 Cua Driver(cua-driver mcp 또는 CLI)를 호출하고, Cua Driver 는 데스크톱 GUI 앱을 조작한다. 파란 상자와 화살표가 peer-bridge 가 더하는 것이다: pbridged 와 그 호출 · 실행 · 읽음, pbridge tui --all. 회색 상자는 헤드리스 worker 를 포함해 모두 그대로 쓰는 공식 도구다.',
    cloudZone: '각 회사의 클라우드: 노트북을 닫아도 계속 도는 작업',
    cloud: [['Claude Code', 'cloud sessions'], ['Codex', 'cloud tasks'], ['Antigravity', 'Remote Agents']],
    phoneZone: '폰 · 브라우저',
    clients: [['Claude 앱', '또는 claude.ai/code'], ['ChatGPT 앱', 'iOS · Android'], ['antigravity.google.com', '폰이나 브라우저']],
    remote: [
      ['Remote Control', code('claude remote-control')],
      ['ChatGPT 앱의 Codex', 'ChatGPT 데스크톱 앱과 연결'],
      ['Antigravity Remote Control', code('agy --remote-control')],
    ],
    localZone: '내 컴퓨터',
    agents: [
      ['Claude Code', code('claude'), ['git worktree: ', code('--worktree')]],
      ['Codex', code('codex')],
      ['Antigravity', code('agy')],
    ],
    calls: [[code('pbridge spawn'), ' · ', code('send'), ' · ', code('workflow'), ' 호출'], 'peer-bridge 스킬로'],
    hub: [['peer-bridge ', code('pbridged')], ['한 에이전트의 작업을 다른 회사의 에이전트에게 넘김: 교차 리뷰, ', code('fanout')]],
    runs: ['헤드리스로 실행', '응답을 호출한 쪽에 돌려줌'],
    workers: [[code('claude -p'), 'Claude Code, 헤드리스'], [code('codex exec'), 'Codex, 헤드리스'], [code('agy'), 'Antigravity, stream-json']],
    cua: ['Cua Driver', '데스크톱 GUI 앱 조작', [code('cua-driver mcp'), ' 또는 CLI'], '어느 에이전트에서나 호출'],
    tui: [code('pbridge tui --all'), '모든 에이전트 세션 목록', 'LLM 토큰 0'],
    sessions: ['세션 파일', code('~/.claude/sessions'), code('~/.codex/sessions'), code('~/.gemini/antigravity*')],
    drives: '조작',
    calledBy: '호출',
    reads: '읽음',
    legend: {
      official: '그대로 쓰는 공식 도구',
      added: 'peer-bridge 가 더하는 것',
      example: ['예: Claude Code 가', 'Codex 에게 리뷰를 넘김'],
    },
  },
}

const escaped = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const spanOf = (part) => {
  if (typeof part == 'string') return escaped(part)
  return `<tspan font-family="${MONO}">${escaped(part.text)}</tspan>`
}
// line 은 문자열, code() 가 만든 조각, 또는 둘을 섞은 배열이다
const text = (x, y, line, { size, fill, weight = 400, anchor = 'start' }) => {
  const body = [].concat(line).map(spanOf).join('')
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${body}</text>`
}
const rect = (x, y, width, height, { fill, stroke, radius }) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`

// (x1, y1) 에서 (x2, y2) 로 가는 가로 또는 세로 화살표. 끝점에 화살촉을 그린다
const HEAD = { down: 'l-5 -8 h10 z', up: 'l-5 8 h10 z', right: 'l-8 -5 v10 z', left: 'l8 -5 v10 z' }
const arrow = (x1, y1, x2, y2, { stroke, width = 1.5, opacity = 1 }) => {
  const direction = x1 == x2 ? (y2 > y1 ? 'down' : 'up') : (x2 > x1 ? 'right' : 'left')
  const end = {
    down: [x2, y2 - 7], up: [x2, y2 + 7], right: [x2 - 7, y2], left: [x2 + 7, y2],
  }[direction]
  return [
    `<path d="M${x1} ${y1} L${end[0]} ${end[1]}" stroke="${stroke}" stroke-width="${width}" stroke-opacity="${opacity}" fill="none"/>`,
    `<path d="M${x2} ${y2} ${HEAD[direction]}" fill="${stroke}" fill-opacity="${opacity}"/>`,
  ].join('\n')
}

const figure = (labels, color) => {
  const title = { size: 15, weight: 600, fill: color.title }
  const body = { size: 13, fill: color.text }
  const boxStyle = { fill: color.box, stroke: color.boxLine, radius: 8 }
  const accentStyle = { fill: color.accentBox, stroke: color.accent, radius: 8 }
  const zoneLabel = { size: 12.5, weight: 600, fill: color.zoneLabel }
  const relation = { size: 11.5, fill: color.text }
  const accentArrow = (bright) => ({ stroke: color.accent, width: bright ? 2.5 : 1.5, opacity: bright ? 1 : 0.45 })

  // 상자 하나와 그 안의 줄들. 첫 줄이 이름이고 나머지는 설명이다
  const box = (x, y, width, height, lines, style = boxStyle, bodyStyle = body) => [
    rect(x, y, width, height, style),
    ...lines.map((entry, index) => text(x + 16, y + 24 + 19 * index, entry, index == 0 ? title : bodyStyle)),
  ]
  const zone = (row, width, label) => [
    rect(ZONE.x, row.y, width, row.height, { fill: color.zone, stroke: color.canvasLine, radius: 10 }),
    text(VENDOR.x, row.y + 24, label, zoneLabel),
  ]
  // 화살표 위에 얹는 관계 이름표. 첫 줄은 굵게 적는다
  const pill = (centerX, row, [first, second], fill) => [
    rect(centerX - row.width / 2, row.y, row.width, row.height, { fill, stroke: color.canvasLine, radius: row.height / 2 }),
    text(centerX, row.y + 19, first, { size: 13, weight: 600, fill: color.title, anchor: 'middle' }),
    text(centerX, row.y + 36, second, { size: 12, fill: color.text, anchor: 'middle' }),
  ]
  const legendItem = (index, sample, lines) => {
    const y = LEGEND.y + 30 + 28 * index
    const x = LEGEND.x + 16
    return [sample(x, y), ...[].concat(lines).map((entry, at) => text(x + 34, y + 17 * at, entry, { size: 12, fill: color.text }))]
  }
  const swatch = (style) => (x, y) => rect(x, y - 11, 24, 14, { ...style, radius: 3 })
  const lineSample = (style) => (x, y) => arrow(x, y - 4, x + 24, y - 4, style)

  const sideCenter = SIDE.x + SIDE.width / 2
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}" role="img" aria-labelledby="title desc" font-family="${SANS}">`,
    `<title id="title">${escaped(labels.title)}</title>`,
    `<desc id="desc">${escaped(labels.alt)}</desc>`,
    rect(0.5, 0.5, WIDTH - 1, HEIGHT - 1, { fill: color.canvas, stroke: color.canvasLine, radius: 12 }),
    ...zone(ROW.cloudZone, ZONE.vendorWidth, labels.cloudZone),
    ...zone(ROW.phoneZone, ZONE.vendorWidth, labels.phoneZone),
    ...zone(ROW.localZone, ZONE.fullWidth, labels.localZone),

    // 폰 · 브라우저의 클라이언트가 클라우드 작업과 내 컴퓨터의 에이전트를 조작한다
    ...COLUMN.x.map((x) => arrow(x + COLUMN.width - 36, ROW.clients.y, x + COLUMN.width - 36, ROW.cloud.y + ROW.cloud.height, { stroke: color.link })),
    ...COLUMN.x.map((x, index) => arrow(centerOf(index), ROW.clients.y + ROW.clients.height, centerOf(index), ROW.agents.y, { stroke: color.link })),
    ...COLUMN.x.map((x) => text(x + COLUMN.width - 28, ROW.phoneZone.y - 18, labels.drives, relation)),
    ...COLUMN.x.map((x, index) => text(centerOf(index) + 8, ROW.remote.y - 14, labels.drives, relation)),
    ...COLUMN.x.flatMap((x, index) => pill(centerOf(index), ROW.remote, labels.remote[index], color.canvas)),
    ...COLUMN.x.flatMap((x, index) => box(x, ROW.cloud.y, COLUMN.width, ROW.cloud.height, labels.cloud[index])),
    ...COLUMN.x.flatMap((x, index) => box(x, ROW.clients.y, COLUMN.width, ROW.clients.height, labels.clients[index])),

    // 에이전트가 pbridged 를 호출하고, pbridged 가 다른 회사의 worker 를 실행한다
    ...COLUMN.x.map((x, index) => arrow(centerOf(index), ROW.agents.y + ROW.agents.height, centerOf(index), ROW.hub.y, accentArrow(index == EXAMPLE.caller))),
    ...COLUMN.x.map((x, index) => arrow(centerOf(index), ROW.hub.y + ROW.hub.height, centerOf(index), ROW.workers.y, accentArrow(index == EXAMPLE.worker))),
    ...pill(centerOf(1), ROW.calls, labels.calls, color.zone),
    ...pill(centerOf(2), ROW.runs, labels.runs, color.zone),
    ...COLUMN.x.flatMap((x, index) => box(x, ROW.agents.y, COLUMN.width, ROW.agents.height, labels.agents[index])),
    ...box(VENDOR.x, ROW.hub.y, VENDOR.width, ROW.hub.height, labels.hub, accentStyle, { size: 13, fill: color.accentText }),
    ...COLUMN.x.flatMap((x, index) => box(x, ROW.workers.y, COLUMN.width, ROW.workers.height, labels.workers[index])),

    // 오른쪽 열: Cua Driver, pbridge tui --all, 세션 파일
    arrow(VENDOR.x + VENDOR.width, ROW.agents.y + 36, SIDE.x, ROW.agents.y + 36, { stroke: color.link }),
    text((VENDOR.x + VENDOR.width + SIDE.x) / 2, ROW.agents.y + 28, labels.calledBy, { ...relation, anchor: 'middle' }),
    ...box(SIDE.x, ROW.cua.y, SIDE.width, ROW.cua.height, labels.cua),
    arrow(SIDE.x, ROW.hub.y + 28, VENDOR.x + VENDOR.width, ROW.hub.y + 28, accentArrow(false)),
    text((VENDOR.x + VENDOR.width + SIDE.x) / 2, ROW.hub.y + 20, labels.reads, { ...relation, anchor: 'middle' }),
    arrow(sideCenter, ROW.tui.y + ROW.tui.height, sideCenter, ROW.sessions.y, accentArrow(false)),
    text(sideCenter + 8, ROW.tui.y + ROW.tui.height + 24, labels.reads, relation),
    ...box(SIDE.x, ROW.tui.y, SIDE.width, ROW.tui.height, labels.tui, accentStyle, { size: 13, fill: color.accentText }),
    ...box(SIDE.x, ROW.sessions.y, SIDE.width, ROW.sessions.height, labels.sessions),

    // 범례
    rect(LEGEND.x, LEGEND.y, LEGEND.width, LEGEND.height, { fill: color.canvas, stroke: color.canvasLine, radius: 10 }),
    ...legendItem(0, swatch(boxStyle), labels.legend.official),
    ...legendItem(1, swatch(accentStyle), labels.legend.added),
    ...legendItem(2, lineSample(accentArrow(true)), labels.legend.example),
    '</svg>',
  ]
  return `${parts.join('\n')}\n`
}

const pictureBlock = (locale) => [
  '<picture>',
  `  <source media="(prefers-color-scheme: dark)" srcset="${ASSET_URL}/${assetName(locale, 'dark')}">`,
  `  <img alt="${escaped(LABELS[locale].alt)}" src="${ASSET_URL}/${assetName(locale, 'light')}">`,
  '</picture>',
].join('\n')
// README 에서 이 그림을 넣은 자리: <picture> 블록이나 마크다운 이미지 줄 가운데 PREFIX 를 담은 것
const figureBlocksIn = (text) =>
  [...text.matchAll(/<picture>\n(?:.*\n)*?<\/picture>|!\[.*\]\(.*\)/g)].map((match) => match[0]).filter((block) => block.includes(PREFIX))
// Windows 의 git 은 checkout 할 때 줄 끝을 CRLF 로 바꿀 수 있다
const fileText = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
const outputs = Object.keys(LABELS).flatMap((locale) => Object.keys(THEMES).map((theme) => ({
  file: path.join('docs', 'assets', assetName(locale, theme)),
  svg: figure(LABELS[locale], THEMES[theme]),
})))

if (!process.argv.includes('--check')) {
  for (const { file, svg } of outputs) {
    fs.writeFileSync(path.join(REPO, file), svg)
    process.stdout.write(`wrote ${file} (${Buffer.byteLength(svg)} B)\n`)
  }
  for (const [locale, name] of Object.entries(README)) {
    const file = path.join(REPO, name)
    const current = fileText(file)
    const blocks = figureBlocksIn(current)
    if (blocks.length != 1) {
      process.stderr.write(`${name}: found ${blocks.length} figure blocks that name ${PREFIX}; expected 1. Put one line ![](${PREFIX}) where the figure goes and run again\n`)
      process.exit(1)
    }
    fs.writeFileSync(file, current.replace(blocks[0], () => pictureBlock(locale)))
    process.stdout.write(`updated the figure block in ${name}\n`)
  }
  process.exit(0)
}

const failures = [
  ...outputs
    .filter(({ file, svg }) => !fs.existsSync(path.join(REPO, file)) || fileText(path.join(REPO, file)) != svg)
    .map(({ file }) => `${file} differs from the output of tools/readme-figure.mjs. Run: npm run docs:figure`),
  ...Object.entries(README)
    .filter(([locale, name]) => !fileText(path.join(REPO, name)).includes(pictureBlock(locale)))
    .map(([, name]) => `${name} does not contain the <picture> block that tools/readme-figure.mjs writes. Run: npm run docs:figure`),
]
for (const failure of failures) process.stderr.write(`${failure}\n`)
if (failures.length > 0) process.exit(1)
process.stdout.write(`readme figure: ${outputs.length} SVG files and ${Object.keys(README).length} README blocks match\n`)
