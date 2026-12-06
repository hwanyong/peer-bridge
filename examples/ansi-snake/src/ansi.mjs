// ANSI escape helpers. Colours are '#rrggbb' strings or [r, g, b] arrays.
// colorMode: 'truecolor' (24-bit SGR 38;2), 'ansi256' (6x6x6 cube, SGR 38;5) or 'mono' (no colour).

export const ESC = '\x1b['
export const RESET = `${ESC}0m`
export const BOLD = `${ESC}1m`
export const DIM = `${ESC}2m`
export const CLEAR = `${ESC}2J${ESC}H`
export const HOME = `${ESC}H`
export const HIDE_CURSOR = `${ESC}?25l`
export const SHOW_CURSOR = `${ESC}?25h`

export const toRgb = (color) => {
  if (Array.isArray(color)) return color
  const hex = String(color).replace('#', '')
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0)
}

export const rgbToHex = ([r, g, b]) => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

const cube = (v) => (v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.floor((v - 35) / 40)))
const to256 = ([r, g, b]) => 16 + 36 * cube(r) + 6 * cube(g) + cube(b)

const sgr = (layer, color, mode) => {
  if (mode == 'mono' || color == null) return ''
  const rgb = toRgb(color).map((v) => Math.max(0, Math.min(255, Math.round(v))))
  if (mode == 'ansi256') return `${ESC}${layer};5;${to256(rgb)}m`
  return `${ESC}${layer};2;${rgb[0]};${rgb[1]};${rgb[2]}m`
}

export const fgRgb = (color, mode = 'truecolor') => sgr(38, color, mode)
export const bgRgb = (color, mode = 'truecolor') => sgr(48, color, mode)
export const paint = (text, color, mode = 'truecolor') => (mode == 'mono' ? text : `${fgRgb(color, mode)}${text}${RESET}`)

// t in [0, 1]
export const lerpRgb = (from, to, t) => {
  const a = toRgb(from)
  const b = toRgb(to)
  const k = Math.max(0, Math.min(1, t))
  return a.map((v, i) => Math.round(v + (b[i] - v) * k))
}

// h in degrees, s and l in [0, 1]
export const hslToRgb = (h, s, l) => {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x]
  return [r, g, b].map((v) => Math.round((v + m) * 255))
}

const ANSI_PATTERN = /\x1b\[[0-9;?]*[A-Za-z]/g
export const stripAnsi = (text) => String(text).replace(ANSI_PATTERN, '')

// East Asian wide / fullwidth ranges and pictographic emoji count as 2 columns; combining marks as 0.
const charWidth = (cp) => {
  if (cp == 0 || (cp >= 0x300 && cp <= 0x36f) || cp == 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0
  if ((cp >= 0x1100 && cp <= 0x115f) || (cp >= 0x2e80 && cp <= 0xa4cf) || (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) || (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) || (cp >= 0x20000 && cp <= 0x3fffd)) return 2
  return 1
}

export const visualWidth = (text) => {
  let width = 0
  for (const ch of stripAnsi(text)) width += charWidth(ch.codePointAt(0))
  return width
}

export const padEndVisual = (text, width, fill = ' ') => text + fill.repeat(Math.max(0, width - visualWidth(text)))

export const padCenterVisual = (text, width) => {
  const gap = Math.max(0, width - visualWidth(text))
  return ' '.repeat(Math.floor(gap / 2)) + text + ' '.repeat(Math.ceil(gap / 2))
}

// Cuts to `width` visible columns, keeping escape sequences intact and closing with RESET when cut.
export const truncateVisual = (text, width, ellipsis = '') => {
  if (visualWidth(text) <= width) return text
  const limit = width - visualWidth(ellipsis)
  let out = ''
  let used = 0
  for (const part of String(text).split(/(\x1b\[[0-9;?]*[A-Za-z])/)) {
    if (part.startsWith('\x1b[')) { out += part; continue }
    for (const ch of part) {
      const w = charWidth(ch.codePointAt(0))
      if (used + w > limit) return out + ellipsis + RESET
      out += ch
      used += w
    }
  }
  return out + ellipsis + RESET
}
