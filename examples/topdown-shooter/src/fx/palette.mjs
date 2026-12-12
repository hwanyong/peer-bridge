// 색 경사 · 글자 경사 표(effects.md 5절의 레시피가 쓰는 글자와 그 --ascii 판, render.md 2절 끝).
// 색 경사는 *_COLORS 배열이고, 글자는 fxGlyph(game, 이름)로 읽는다.
// 파티클은 수명 비율로 배열의 앞에서 뒤로 한 칸을 고르므로, 경사는 RAMP_STEPS 칸으로 미리 풀어 둔다.
// 모호 폭 글자(`─` `·` `█▓▒`)의 --ascii 짝은 폭 1 글자다(render.md 2절 예외 ①).

import { ramp } from '../term/color.mjs'

const RAMP_STEPS = 12
const steps = (stops) => Array.from({ length: RAMP_STEPS }, (_, i) => ramp(stops, i / (RAMP_STEPS - 1)))

// 섬광(총구 불꽃 · 폭발 섬광)
export const FLASH_COLORS = steps([0xffffff, 0xfff2b0, 0xffd040])
// 불꽃(벽 맞음 · 시험장). 노랑 → 주황 → 빨강
export const SPARK_COLORS = steps([0xffe860, 0xffa030, 0xd04010])
// 피. 빨강 → 검붉음
export const BLOOD_COLORS = steps([0xe01818, 0x8a0e10, 0x3c0608])
// 불(ignite). 노랑 · 주황 · 빨강
export const FIRE_COLORS = steps([0xffe040, 0xff8a20, 0xd82818])
// 불덩이(폭발). 흰색 → 노랑 → 주황 → 빨강 → 어두운 회색
export const FIREBALL_COLORS = steps([0xffffff, 0xffe060, 0xff9030, 0xd02818, 0x383838])
// 화염 입자(bg)
export const FLAME_COLORS = steps([0xffd040, 0xff8020, 0xc03010])
// 불씨
export const EMBER_COLORS = steps([0xff9a30, 0xc05818, 0x501c0c])
// 연기 · 먼지
export const SMOKE_COLORS = steps([0x9a9a9a, 0x6a6a6a, 0x3a3a3a])
// 파편(갈색 · 회색). 재질 색 파편은 k7 이 재질 색 배열을 따로 만든다
export const DEBRIS_COLORS = steps([0xa07848, 0x76604a, 0x484848])
// 살점
export const FLESH_COLORS = steps([0xf08aa0, 0xd03040, 0x7a1018])
// 탄피. 한 가지 색이다
export const BRASS_COLORS = [0xd4a840]
export const SHELL_RED_COLORS = [0xc82820]
// 충격파 고리
export const SHOCKWAVE_COLORS = steps([0xe0e0e0, 0x909090])
// 저격소총 광선. 밝은 청백색
export const RAIL_COLORS = steps([0xe8f8ff, 0x80c8ff])
// 구르기 잔상. 청록 → 어두움
export const DASH_COLORS = steps([0x40e0d0, 0x103838])

// 데칼 색(effects.md 2절)
export const BLOOD_DECAL_COLOR = 0x8a0e10
export const DRIED_BLOOD_COLOR = 0x3e1410
export const SOOT_COLOR = 0x1a1a1a

// 이름 → [기본, --ascii]. 여러 글자를 가진 이름은 문자열 하나에 이어 두고, 쓰는 쪽이 앞에서 뒤로 고른다.
// 모두 BMP 글자라 str[i] 로 고른다.
const GLYPHS = {
  flash: ['*+', '*+'],
  spark: ['\'`.*', '\'`.*'],
  blood: ['.,\'', '.,\''],
  fire: ['^*\'', '^*\''],
  fireball: ['█▓▒░', '#%+-'],
  flame: ['▓▒░', '%+-'],
  ember: ['.', '.'],
  smoke: ['░▒', '-+'],
  smokeThin: ['░', '-'],
  dust: ['░', '-'],
  debris: ['#%:', '#%:'],
  flesh: ['~"%', '~"%'],
  shell: [',', ','],
  shockwave: ['·', '.'],
  // 0 · 180도, 45 · 225도, 90 · 270도, 135 · 315도 차례(아래가 +y). glyphs.mjs 의 gunDir 과 같은 규칙이다
  railBeam: ['─╲│╱', '-\\|/'],
  dashGhost: ['@', '@'],
  sparkle: ['*+', '*+'],
  rocketSpark: ['*', '*'],
}

// 표에 없는 이름은 예외로 막는다(glyphs.mjs 의 glyph 와 같은 이유다).
export const fxGlyph = (game, name) => {
  const pair = GLYPHS[name]
  if (!pair) throw new Error(`효과 글자표에 없는 이름: ${name}`)
  return pair[game.caps.ascii ? 1 : 0]
}
