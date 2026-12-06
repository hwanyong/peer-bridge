// Menu and overlay screens. Every render* function returns a string of lines joined with '\n'.
import { paint, hslToRgb, lerpRgb, padCenterVisual, visualWidth, BOLD, DIM, RESET } from './ansi.mjs'

export const MENU_ITEMS = Object.freeze([
  { id: 'play', label: 'Play' },
  { id: 'stages', label: 'Stage Select' },
  { id: 'scores', label: 'High Scores' },
  { id: 'controls', label: 'Controls' },
  { id: 'options', label: 'Options' },
  { id: 'quit', label: 'Quit' },
])

export const OPTION_ITEMS = Object.freeze([
  { id: 'speed', label: 'Speed', values: [0.75, 1, 1.25, 1.5] },
  { id: 'colorWave', label: 'Color waves', values: [true, false] },
  { id: 'particles', label: 'Particles', values: [true, false] },
  { id: 'autoPilot', label: 'Autopilot', values: [false, true] },
])

const WIDTH = 64
const LOGO = [
  '███  █   █  ███  █  █ ████   █   █ ███',
  '█    ██  █ █   █ █ █  █      █   █    █',
  '███  █ █ █ █████ ██   ███    █   █  ██ ',
  '  █  █  ██ █   █ █ █  █       █ █  █   ',
  '███  █   █ █   █ █  █ ████     █   ████',
]

const center = (line) => padCenterVisual(line, WIDTH)
const neon = (text, frame, mode, offset = 0) =>
  [...text].map((ch, i) => (ch == ' ' ? ch : paint(ch, hslToRgb(frame * 6 + (i + offset) * 7, 1, 0.6), mode))).join('')
const title = (text, mode) => center(`${BOLD}${paint(`━━  ${text}  ━━`, '#00e5ff', mode)}`)
const footer = (text) => center(`${DIM}${text}${RESET}`)
const menuLine = (label, selected, frame, mode) =>
  center(selected ? `${BOLD}${paint(`▶ ${label} ◀`, hslToRgb(frame * 10, 1, 0.65), mode)}` : paint(`  ${label}  `, '#8899aa', mode))

export const renderMainMenu = ({ selected = 0, frame = 0, colorMode = 'truecolor' } = {}) => [
  '',
  ...LOGO.map((row, y) => center(neon(row, frame, colorMode, y * 3))),
  center(paint('v2 · truecolor edition', '#ff4fd8', colorMode)),
  '',
  ...MENU_ITEMS.map((item, i) => menuLine(item.label, i == selected, frame, colorMode)),
  '',
  footer('↑/↓ choose · Enter select · Q quit'),
].join('\n')

export const renderStageSelect = ({ stages, unlocked = 1, selected = 0, colorMode = 'truecolor' }) => [
  '', title('STAGE SELECT', colorMode), '',
  ...stages.flatMap((stage, i) => {
    const open = stage.id <= unlocked
    const label = open ? `${stage.id}. ${stage.name}` : `${stage.id}. ??? (locked)`
    const sub = open ? `${stage.subtitle}  target ${stage.targetScore}` : 'clear the previous stage to unlock'
    return [
      i == selected ? center(`${BOLD}${paint(`▶ ${label} ◀`, open ? stage.palette.border : '#555555', colorMode)}`) : center(paint(label, open ? stage.palette.snakeBody : '#444444', colorMode)),
      center(`${DIM}${sub}${RESET}`),
    ]
  }),
  '', footer('↑/↓ choose · Enter play · Esc back'),
].join('\n')

export const renderHighScores = ({ scores = [], colorMode = 'truecolor' } = {}) => [
  '', title('HIGH SCORES', colorMode), '',
  ...(scores.length ? scores : [null]).map((entry, i) => entry == null
    ? center(paint('no scores yet', '#667788', colorMode))
    : center(paint(`${String(i + 1).padStart(2)}. ${entry.name.padEnd(12)} ${String(entry.score).padStart(6)}  stage ${entry.stageId}`,
      lerpRgb('#ffd700', '#5f7a8a', i / 9), colorMode))),
  '', footer('Esc back'),
].join('\n')

export const renderControls = ({ colorMode = 'truecolor' } = {}) => [
  '', title('CONTROLS', colorMode), '',
  ...[['↑ ↓ ← → / W A S D', 'steer'], ['P / Space', 'pause'], ['T', 'toggle autopilot'], ['Esc', 'back to menu'], ['Q', 'quit']]
    .map(([keys, action]) => center(`${paint(keys.padEnd(20), '#00e5ff', colorMode)}${paint(action.padEnd(18), '#ccddee', colorMode)}`)),
  '', center(paint('Items: ● apple  ★ golden star  ♨ turbo  ❄ frost  ◆ shield', '#ffd700', colorMode)),
  '', footer('Esc back'),
].join('\n')

export const renderOptions = ({ options = {}, selected = 0, frame = 0, colorMode = 'truecolor' } = {}) => [
  '', title('OPTIONS', colorMode), '',
  ...OPTION_ITEMS.map((item, i) => {
    const value = options[item.id]
    const text = `${item.label.padEnd(14)} ‹ ${typeof value == 'boolean' ? (value ? 'ON ' : 'OFF') : `${value}x`} ›`
    return i == selected ? center(`${BOLD}${paint(text, hslToRgb(frame * 10, 1, 0.65), colorMode)}`) : center(paint(text, '#8899aa', colorMode))
  }),
  '', footer('↑/↓ choose · ←/→ change · Esc save & back'),
].join('\n')

// Replaces the middle rows of an already rendered frame with a centred box.
const overlay = (baseFrame, boxLines) => {
  const lines = String(baseFrame).split('\n')
  const width = Math.max(...lines.map(visualWidth), WIDTH)
  const top = Math.max(0, Math.floor((lines.length - boxLines.length) / 2))
  boxLines.forEach((line, i) => { lines[top + i] = padCenterVisual(line, width) })
  return lines.join('\n')
}

const box = (rows, color, mode) => {
  const inner = Math.max(...rows.map(visualWidth)) + 4
  const edge = (l, r) => paint(l + '═'.repeat(inner) + r, color, mode)
  return [edge('╔', '╗'), ...rows.map((row) => `${paint('║', color, mode)}${padCenterVisual(row, inner)}${paint('║', color, mode)}`), edge('╚', '╝')]
}

export const renderPauseOverlay = ({ baseFrame = '', colorMode = 'truecolor' } = {}) =>
  overlay(baseFrame, box(['', `${BOLD}${paint('PAUSED', '#00e5ff', colorMode)}`, '', paint('P resume · Esc menu · Q quit', '#ccddee', colorMode), ''], '#00e5ff', colorMode))

export const renderStageClear = ({ snapshot, nextStageId = null, frame = 0, colorMode = 'truecolor' }) => [
  '', '', center(`${BOLD}${neon('★  STAGE CLEAR  ★', frame, colorMode)}`), '',
  center(paint(`${snapshot.stage.name}`, snapshot.stage.palette.border, colorMode)),
  center(paint(`score ${snapshot.score}  ·  length ${snapshot.snake.length}  ·  ${snapshot.tick} ticks`, '#ffffff', colorMode)), '',
  center(paint(nextStageId ? `Stage ${nextStageId} unlocked! Enter to continue` : 'All stages cleared! You beat the Cyber Core.', '#ffd700', colorMode)),
  '', footer('Enter continue · Esc menu'),
].join('\n')

export const renderGameOver = ({ snapshot, rank = 0, cause = 'wall', frame = 0, colorMode = 'truecolor' }) => [
  '', '', center(`${BOLD}${paint('G A M E   O V E R', lerpRgb('#ff1744', '#ff8a80', (Math.sin(frame / 3) + 1) / 2), colorMode)}`), '',
  center(paint(`hit: ${cause}`, '#ff8a80', colorMode)),
  center(paint(`score ${snapshot.score}  ·  stage ${snapshot.stage.id} ${snapshot.stage.name}`, '#ffffff', colorMode)),
  center(rank ? paint(`NEW HIGH SCORE  #${rank}`, '#ffd700', colorMode) : ''), '',
  footer('R retry · Esc menu · Q quit'),
].join('\n')
