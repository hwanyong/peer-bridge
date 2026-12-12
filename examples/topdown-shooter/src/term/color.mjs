// 색 계산과 SGR 문자열(terminal.md 4절). 색은 0xRRGGBB 정수다.

import { clamp } from '../core/vec.mjs'

const TRUECOLOR_PROGRAMS = ['iTerm.app', 'WezTerm', 'ghostty', 'vscode']
const COLOR_MODES = ['truecolor', '256']
// xterm 256색 큐브의 한 채널 단계 값
const CUBE_LEVELS = [0, 95, 135, 175, 215, 255]

const rgb = (r, g, b) => ((clamp(Math.round(r), 0, 255) << 16) | (clamp(Math.round(g), 0, 255) << 8) | clamp(Math.round(b), 0, 255)) >>> 0

const channels = (c) => [(c >>> 16) & 255, (c >>> 8) & 255, c & 255]

export const mix = (a, b, t) => {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  return rgb(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}

export const scale = (c, k) => {
  const [r, g, b] = channels(c)
  return rgb(r * k, g * k, b * k)
}

export const add = (a, b) => {
  const [ar, ag, ab] = channels(a)
  const [br, bg, bb] = channels(b)
  return rgb(ar + br, ag + bg, ab + bb)
}

// colors 를 같은 간격으로 놓고 t(0~1) 자리의 색을 섞어 낸다.
export const ramp = (colors, t) => {
  if (colors.length == 1) return colors[0]
  const p = clamp(t, 0, 1) * (colors.length - 1)
  const i = Math.min(Math.floor(p), colors.length - 2)
  return mix(colors[i], colors[i + 1], p - i)
}

const nearestCubeLevel = (v) => {
  if (v < 48) return 0
  if (v < 115) return 1
  return Math.min(5, Math.floor((v - 35) / 40))
}

// 6×6×6 큐브(16~231)와 회색 단계(232~255) 중 거리가 가까운 번호.
const ansi256 = (c) => {
  const [r, g, b] = channels(c)
  const ri = nearestCubeLevel(r)
  const gi = nearestCubeLevel(g)
  const bi = nearestCubeLevel(b)
  const cr = CUBE_LEVELS[ri]
  const cg = CUBE_LEVELS[gi]
  const cb = CUBE_LEVELS[bi]
  const cubeDist = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
  const grayIndex = clamp(Math.round(((r + g + b) / 3 - 8) / 10), 0, 23)
  const gv = 8 + grayIndex * 10
  const grayDist = (r - gv) ** 2 + (g - gv) ** 2 + (b - gv) ** 2
  if (grayDist < cubeDist) return 232 + grayIndex
  return 16 + 36 * ri + 6 * gi + bi
}

const sgr = (base, c, mode) => {
  if (mode == '256') return `\x1b[${base};5;${ansi256(c)}m`
  const [r, g, b] = channels(c)
  return `\x1b[${base};2;${r};${g};${b}m`
}

export const sgrFg = (c, mode) => sgr(38, c, mode)

export const sgrBg = (c, mode) => sgr(48, c, mode)

// argv 는 명령행 인자 배열(process.argv.slice(2))이다. --color 의 값이 맞지 않으면 null 을 돌려주고
// 그 판정(사용법 출력 · 종료 코드 2)은 인자 해석(main.mjs)이 한다.
export const detectColorMode = (env, argv) => {
  const i = argv.indexOf('--color')
  if (i >= 0) {
    const value = argv[i + 1]
    return COLOR_MODES.includes(value) ? value : null
  }
  if (env.COLORTERM == 'truecolor' || env.COLORTERM == '24bit') return 'truecolor'
  if (TRUECOLOR_PROGRAMS.includes(env.TERM_PROGRAM)) return 'truecolor'
  const term = env.TERM ?? ''
  if (term.includes('kitty') || term.includes('direct')) return 'truecolor'
  return '256'
}
