// 셀 버퍼와 차이 출력(terminal.md 4절).
// 칸마다 ch(문자열) · fg · bg(0xRRGGBB)를 두고, 폭 2 글자의 뒤 칸은 ch = '' 로 둔다.

import { add, mix, scale, sgrBg, sgrFg } from './color.mjs'
import { charWidth } from './width.mjs'

const SYNC_BEGIN = '\x1b[?2026h'
const SYNC_END = '\x1b[?2026l'
// 바뀐 칸이 이 비율을 넘으면 칸마다 커서를 옮기는 것보다 전체를 다시 쓰는 편이 짧다
const FULL_REDRAW_RATIO = 0.6
const DEFAULT_FG = 0xc0c0c0

const allocate = (cols, rows) => {
  const size = cols * rows
  return {
    ch: new Array(size).fill(' '),
    fg: new Uint32Array(size).fill(DEFAULT_FG),
    bg: new Uint32Array(size),
    prevCh: new Array(size).fill(''),
    prevFg: new Uint32Array(size),
    prevBg: new Uint32Array(size),
  }
}

export const createScreen = ({ cols, rows, colorMode }) => {
  const screen = {
    cols,
    rows,
    colorMode,
    lastBytes: 0,
    cells: allocate(cols, rows),
    // 처음 flush 와 resize 뒤 flush 는 이전 프레임과 비교하지 않고 전체를 쓴다
    fullRedraw: true,
  }

  const inside = (x, y) => x >= 0 && y >= 0 && x < screen.cols && y < screen.rows

  // 폭 2 글자의 한쪽을 덮으면 남은 쪽을 공백으로 바꿔, 뒤 칸만 남거나 앞 칸만 남는 일이 없게 한다.
  const detachWide = (i, x) => {
    const { ch } = screen.cells
    if (ch[i] == '' && x > 0) ch[i - 1] = ' '
    if (ch[i] != '' && x + 1 < screen.cols && ch[i + 1] == '') ch[i + 1] = ' '
  }

  const setCell = (x, y, glyph, fg, bg) => {
    const i = y * screen.cols + x
    detachWide(i, x)
    const { cells } = screen
    cells.ch[i] = glyph
    if (fg != undefined) cells.fg[i] = fg
    if (bg != undefined) cells.bg[i] = bg
  }

  screen.resize = (newCols, newRows) => {
    screen.cols = newCols
    screen.rows = newRows
    screen.cells = allocate(newCols, newRows)
    screen.fullRedraw = true
  }

  screen.clear = (bg = 0x000000) => {
    const { cells } = screen
    cells.ch.fill(' ')
    cells.fg.fill(DEFAULT_FG)
    cells.bg.fill(bg)
  }

  screen.put = (x, y, glyph, fg, bg) => {
    if (!inside(x, y)) return
    setCell(x, y, glyph, fg, bg)
  }

  // 반환값은 글자 폭의 합이다. 화면 밖으로 잘린 칸도 세므로 다음 x 를 정하는 데 그대로 쓴다.
  screen.text = (x, y, str, fg, bg) => {
    let cx = x
    for (const glyph of str) {
      const w = charWidth(glyph)
      if (w == 2) {
        if (inside(cx, y) && inside(cx + 1, y)) {
          setCell(cx, y, glyph, fg, bg)
          setCell(cx + 1, y, '', fg, bg)
        }
        else if (inside(cx, y)) setCell(cx, y, ' ', fg, bg)
      }
      else if (inside(cx, y)) setCell(cx, y, glyph, fg, bg)
      cx += w
    }
    return cx - x
  }

  screen.fill = (x, y, w, h, glyph, fg, bg) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) screen.put(xx, yy, glyph, fg, bg)
    }
  }

  const recolor = (x, y, change) => {
    if (!inside(x, y)) return
    const i = y * screen.cols + x
    const { cells } = screen
    cells.fg[i] = change(cells.fg[i])
    cells.bg[i] = change(cells.bg[i])
  }

  screen.tint = (x, y, color, amount) => recolor(x, y, (c) => mix(c, color, amount))

  screen.light = (x, y, color, amount) => {
    const added = scale(color, amount)
    recolor(x, y, (c) => add(c, added))
  }

  screen.dim = (x, y, k) => recolor(x, y, (c) => scale(c, k))

  screen.get = (x, y) => {
    if (!inside(x, y)) return null
    const i = y * screen.cols + x
    const { cells } = screen
    return { ch: cells.ch[i], fg: cells.fg[i], bg: cells.bg[i] }
  }

  const changedAt = (i) => {
    const { cells } = screen
    return cells.ch[i] != cells.prevCh[i] || cells.fg[i] != cells.prevFg[i] || cells.bg[i] != cells.prevBg[i]
  }

  // 폭 2 글자는 앞 칸에서 한 번에 쓰므로 뒤 칸이 바뀐 것도 앞 칸의 변화로 본다.
  const cellChanged = (i, x) => {
    if (changedAt(i)) return true
    return x + 1 < screen.cols && screen.cells.ch[i + 1] == '' && changedAt(i + 1)
  }

  const countChanged = () => {
    let changed = 0
    const size = screen.cols * screen.rows
    for (let i = 0; i < size; i++) {
      if (changedAt(i)) changed++
    }
    return changed
  }

  screen.flush = () => {
    const { cols, rows, cells, colorMode: mode } = screen
    const full = screen.fullRedraw || countChanged() > cols * rows * FULL_REDRAW_RATIO
    const parts = [SYNC_BEGIN]
    // 커서 위치와 SGR 상태는 flush 마다 모른다고 보고 시작한다(다른 출력이 사이에 끼었을 수 있다)
    let cursorX = -1
    let cursorY = -1
    let fg = -1
    let bg = -1
    if (full) {
      parts.push('\x1b[H')
      cursorX = 0
      cursorY = 0
    }
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x
        const glyph = cells.ch[i]
        if (glyph == '') continue
        if (!full && !cellChanged(i, x)) continue
        if (cursorX != x || cursorY != y) parts.push(`\x1b[${y + 1};${x + 1}H`)
        if (cells.fg[i] != fg) {
          fg = cells.fg[i]
          parts.push(sgrFg(fg, mode))
        }
        if (cells.bg[i] != bg) {
          bg = cells.bg[i]
          parts.push(sgrBg(bg, mode))
        }
        parts.push(glyph)
        const wide = x + 1 < cols && cells.ch[i + 1] == ''
        cursorX = x + (wide ? 2 : 1)
        cursorY = y
      }
    }
    parts.push(SYNC_END)
    cells.prevCh = cells.ch.slice()
    cells.prevFg.set(cells.fg)
    cells.prevBg.set(cells.bg)
    screen.fullRedraw = false
    const out = parts.join('')
    screen.lastBytes = Buffer.byteLength(out)
    return out
  }

  screen.toText = () => {
    const lines = []
    for (let y = 0; y < screen.rows; y++) {
      const start = y * screen.cols
      lines.push(screen.cells.ch.slice(start, start + screen.cols).join(''))
    }
    return lines.join('\n')
  }

  return screen
}
