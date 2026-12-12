// tmux capture-pane -e 의 출력(SGR 색이 든 글자)을 칸 격자 SVG 로 바꾼다. 사용: node ansi.mjs <입력.ansi> <출력.svg>
// 칸마다 고정 폭 자리를 두어, 한글처럼 2칸을 차지하는 글자도 터미널과 같은 자리에 그린다.
// 출력 SVG 는 width · height 속성을 가지므로 render.mjs 로 PNG 를 찍는다.
import { readFileSync, writeFileSync } from 'node:fs'

const CELL_WIDTH = 8
const CELL_HEIGHT = 16
const BASELINE = 12
const FONT_SIZE = 13
const FONT = "Menlo, 'Apple SD Gothic Neo', monospace"
const DEFAULT = { fg: '#d4d4d4', bg: '#101114' }
const XTERM_16 = ['#000000', '#cd0000', '#00cd00', '#cdcd00', '#0000ee', '#cd00cd', '#00cdcd', '#e5e5e5',
  '#7f7f7f', '#ff0000', '#00ff00', '#ffff00', '#5c5cff', '#ff00ff', '#00ffff', '#ffffff']

// East Asian Wide · Fullwidth 범위. 게임이 1칸으로 그리는 모호 폭 글자(· ● ○ 상자 그림 문자)는 넣지 않는다.
const WIDE = [[0x1100, 0x115f], [0x2e80, 0x303e], [0x3041, 0x33ff], [0x3400, 0x4dbf], [0x4e00, 0x9fff],
  [0xa000, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff], [0xfe30, 0xfe4f], [0xff00, 0xff60], [0xffe0, 0xffe6]]
const widthOf = (char) => {
  const code = char.codePointAt(0)
  return WIDE.some(([low, high]) => code >= low && code <= high) ? 2 : 1
}

const hex = (r, g, b) => `#${[r, g, b].map((value) => Number(value).toString(16).padStart(2, '0')).join('')}`
const color256 = (n) => {
  if (n < 16) return XTERM_16[n]
  if (n >= 232) {
    const level = 8 + (n - 232) * 10
    return hex(level, level, level)
  }
  const index = n - 16
  const step = (value) => (value == 0 ? 0 : 55 + value * 40)
  return hex(step(Math.floor(index / 36)), step(Math.floor(index / 6) % 6), step(index % 6))
}

// SGR 매개변수 목록을 읽어 현재 모양(state)을 바꾼다.
const applySgr = (state, params) => {
  const list = params == '' ? [0] : params.split(';').map(Number)
  for (let i = 0; i < list.length; i++) {
    const code = list[i]
    if (code == 0) Object.assign(state, { fg: null, bg: null, bold: false, dim: false, reverse: false })
    else if (code == 1) state.bold = true
    else if (code == 2) state.dim = true
    else if (code == 22) Object.assign(state, { bold: false, dim: false })
    else if (code == 7) state.reverse = true
    else if (code == 27) state.reverse = false
    else if (code == 39) state.fg = null
    else if (code == 49) state.bg = null
    else if (code >= 30 && code <= 37) state.fg = XTERM_16[code - 30]
    else if (code >= 90 && code <= 97) state.fg = XTERM_16[code - 90 + 8]
    else if (code >= 40 && code <= 47) state.bg = XTERM_16[code - 40]
    else if (code >= 100 && code <= 107) state.bg = XTERM_16[code - 100 + 8]
    else if (code == 38 || code == 48) {
      const key = code == 38 ? 'fg' : 'bg'
      if (list[i + 1] == 2) {
        state[key] = hex(list[i + 2], list[i + 3], list[i + 4])
        i += 4
      } else if (list[i + 1] == 5) {
        state[key] = color256(list[i + 2])
        i += 2
      }
    }
  }
}

const escapeXml = (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char] ?? char

// 한 줄을 칸 목록으로 읽는다. 칸마다 시작 열 · 폭 · 글자 · 앞 색 · 뒤 색 · 굵기 · 흐림을 가진다.
const readCells = (line, state) => {
  const cells = []
  let column = 0
  for (const token of line.matchAll(/\x1b\[([0-9;]*)m|\x1b\[[0-9;?]*[A-Za-z]|([\s\S])/gu)) {
    if (token[1] != undefined) {
      applySgr(state, token[1])
      continue
    }
    if (token[2] == undefined) continue
    const width = widthOf(token[2])
    const fg = state.fg ?? DEFAULT.fg
    const bg = state.bg ?? DEFAULT.bg
    const [front, back] = state.reverse ? [bg, fg] : [fg, bg]
    cells.push({ column, width, char: token[2], front, back, bold: state.bold, dim: state.dim })
    column += width
  }
  return cells
}

// 뒤 색이 같은 칸을 이어 rect 하나로 그린다. 바탕과 같은 색은 그리지 않는다.
const backgroundRects = (cells, y) => {
  const rects = []
  let run = null
  for (const cell of cells) {
    if (run && run.color == cell.back && run.end == cell.column) {
      run.end += cell.width
      continue
    }
    if (run) rects.push(run)
    run = { color: cell.back, start: cell.column, end: cell.column + cell.width }
  }
  if (run) rects.push(run)
  return rects
    .filter((rect) => rect.color != DEFAULT.bg)
    .map((rect) => `<rect x="${rect.start * CELL_WIDTH}" y="${y}" width="${(rect.end - rect.start) * CELL_WIDTH}" height="${CELL_HEIGHT}" fill="${rect.color}"/>`)
}

const glyphs = (cells, y) => cells
  .filter((cell) => cell.char.trim() != '')
  .map((cell) => {
    const x = cell.column * CELL_WIDTH + (cell.width * CELL_WIDTH) / 2
    const weight = cell.bold ? ' font-weight="700"' : ''
    const opacity = cell.dim ? ' fill-opacity="0.6"' : ''
    return `<text x="${x}" y="${y + BASELINE}" fill="${cell.front}"${weight}${opacity}>${escapeXml(cell.char)}</text>`
  })

const toSvg = (source) => {
  const state = { fg: null, bg: null, bold: false, dim: false, reverse: false }
  const rows = source.replace(/\n$/, '').split('\n').map((line) => readCells(line, state))
  const columns = Math.max(...rows.map((cells) => cells.reduce((sum, cell) => sum + cell.width, 0)))
  const width = columns * CELL_WIDTH
  const height = rows.length * CELL_HEIGHT
  const backs = rows.flatMap((cells, index) => backgroundRects(cells, index * CELL_HEIGHT))
  const fronts = rows.flatMap((cells, index) => glyphs(cells, index * CELL_HEIGHT))
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="${DEFAULT.bg}"/>`,
    ...backs,
    `<g font-family="${FONT}" font-size="${FONT_SIZE}" text-anchor="middle" xml:space="preserve">`,
    ...fronts,
    '</g>',
    '</svg>',
    '',
  ].join('\n')
}

const [input, output] = process.argv.slice(2)
if (!input || !output) {
  console.error('사용법: node ansi.mjs <입력.ansi> <출력.svg>')
  process.exit(2)
}
writeFileSync(output, toSvg(readFileSync(input, 'utf8')))
console.log(output)
