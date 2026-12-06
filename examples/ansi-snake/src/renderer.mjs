// Draws one game frame from an engine snapshot plus VFX state. Each board cell is 2 terminal columns wide.
// Returns the frame as a string; the caller writes it after HOME (see ansi.mjs).
import { fgRgb, bgRgb, lerpRgb, hslToRgb, toRgb, RESET, BOLD, DIM, paint, padEndVisual } from './ansi.mjs'
import { ITEM_TYPES } from './items.mjs'

const wave = (frame, speed, phase = 0) => (Math.sin(frame * speed + phase) + 1) / 2

const buildGrid = (snapshot, frame) => {
  const { stage } = snapshot
  const bg = toRgb(stage.palette.bgTint)
  const bgAlt = lerpRgb(bg, '#ffffff', 0.035)
  const grid = Array.from({ length: stage.height }, (_, y) =>
    Array.from({ length: stage.width * 2 }, (_, c) => ({ ch: ' ', fg: null, bg: (Math.floor(c / 2) + y) % 2 ? bgAlt : bg })))
  const cell = (x, y, chars, fg, cellBg, solid = false) => {
    const row = grid[y]
    if (!row || x < 0 || x >= stage.width) return
    for (let i = 0; i < 2; i++) Object.assign(row[x * 2 + i], { ch: chars[i] ?? ' ', fg, solid }, cellBg ? { bg: cellBg } : {})
  }
  const wallBg = lerpRgb(stage.palette.wall, '#000000', 0.55)
  for (const o of stage.obstacles) for (let y = o.y; y < o.y + o.h; y++) for (let x = o.x; x < o.x + o.w; x++) cell(x, y, '▓▓', toRgb(stage.palette.wall), wallBg)
  for (const [i, p] of stage.portals.entries()) {
    const glow = lerpRgb(p.color, '#ffffff', wave(frame, 0.4, i) * 0.6)
    for (const end of [p.a, p.b]) cell(end.x, end.y, frame % 8 < 4 ? '()' : '{}', glow)
  }
  for (const h of snapshot.hazards) cell(h.x, h.y, '✹ ', frame % 4 < 2 ? toRgb('#ff3d00') : toRgb('#ffea00'))
  const item = snapshot.item
  if (item) {
    const base = item.type == 'golden_star' ? hslToRgb(45 + wave(frame, 0.5) * 20, 1, 0.55) : toRgb(ITEM_TYPES[item.type].color)
    cell(item.x, item.y, ITEM_TYPES[item.type].glyph + ' ', lerpRgb(base, '#ffffff', wave(frame, 0.6) * 0.45))
  }
  return { grid, cell }
}

const drawSnake = (snapshot, vfx, cell) => {
  const { snake, stage, alive } = snapshot
  for (let i = snake.length - 1; i >= 0; i--) {
    let color = vfx ? vfx.getSegmentColor(i, snake.length, stage.palette) : toRgb(i ? stage.palette.snakeBody : stage.palette.snakeHead)
    if (!alive) color = lerpRgb(color, '#555555', 0.6)
    const chars = i == 0 ? (vfx?.getChompLevel() > 0.5 ? '▄▄' : '██') : i == snake.length - 1 ? '▓▓' : '██'
    cell(snake[i].x, snake[i].y, chars, color, null, true)
  }
}

const drawOverlays = (vfx, grid, bgTint) => {
  const put = (col, row, ch, fg) => {
    const target = grid[row]?.[col]
    if (target && !target.solid) Object.assign(target, { ch, fg })
  }
  for (const p of vfx.particles) put(Math.floor(p.x * 2), Math.floor(p.y), p.glyph, lerpRgb(bgTint, p.color, p.life / p.maxLife))
  for (const p of vfx.popups) {
    const fade = lerpRgb(bgTint, p.color, Math.min(1, (p.life / p.maxLife) * 1.5))
    ;[...p.text].forEach((ch, i) => put(Math.floor(p.x * 2) + i, Math.round(p.y), ch, fade))
  }
}

const serializeRow = (row, colorMode) => {
  let out = ''
  let last = ''
  for (const c of row) {
    const style = fgRgb(c.fg, colorMode) + bgRgb(c.bg, colorMode)
    if (style != last) { out += RESET + style; last = style }
    out += c.ch
  }
  return out + RESET
}

const hud = (snapshot, colorMode, innerWidth) => {
  const { stage, score, combo, effects } = snapshot
  const pal = stage.palette
  const tags = [
    combo > 1 ? paint(`COMBO x${combo}`, '#ffd700', colorMode) : '',
    effects.shield ? paint('◆'.repeat(effects.shield), '#00ffa3', colorMode) : '',
    effects.turbo ? paint(`TURBO ${effects.turbo}`, '#ff6a00', colorMode) : '',
    effects.frost ? paint(`FROST ${effects.frost}`, '#7fdbff', colorMode) : '',
  ].filter(Boolean).join('  ')
  const title = `${BOLD}${paint(`STAGE ${stage.id} · ${stage.name}`, pal.border, colorMode)}`
  const scoreText = paint(`SCORE ${score}/${stage.targetScore}`, '#ffffff', colorMode)
  const filled = Math.round(Math.min(1, score / stage.targetScore) * innerWidth)
  const bar = [...Array(innerWidth)].map((_, i) => paint(i < filled ? '━' : '─', i < filled ? hslToRgb(120 + i * 4, 0.9, 0.55) : '#333333', colorMode)).join('')
  return [`${title}  ${scoreText}  ${tags}  ${DIM}${snapshot.tickMs}ms${RESET}`, ` ${bar}`]
}

export const renderGameFrame = ({ snapshot, vfx = null, colorMode = 'truecolor', hint = 'arrows/WASD move · P pause · T autopilot · Q quit' }) => {
  const frame = vfx?.frame ?? snapshot.tick
  const { stage } = snapshot
  const { grid, cell } = buildGrid(snapshot, frame)
  drawSnake(snapshot, vfx, cell)
  if (vfx) drawOverlays(vfx, grid, toRgb(stage.palette.bgTint))
  const shake = vfx?.getShakeOffset() ?? { x: 0, y: 0 }
  const margin = ' '.repeat(2 + shake.x)
  const border = fgRgb(vfx ? vfx.getBorderColor(stage.palette.border) : stage.palette.border, colorMode)
  const inner = stage.width * 2
  const lines = [
    ...hud(snapshot, colorMode, inner),
    `${border}╔${'═'.repeat(inner)}╗${RESET}`,
    ...grid.map((row) => `${border}║${serializeRow(row, colorMode)}${border}║${RESET}`),
    `${border}╚${'═'.repeat(inner)}╝${RESET}`,
    `${DIM}${hint}${RESET}`,
  ].map((line) => margin + padEndVisual(line, inner + 4))
  return (shake.y > 0 ? ['', ...lines] : [...lines, '']).join('\n')
}
