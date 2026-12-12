// 바닥 · 데칼 · 벽 그리기(render.md 1절 차례 4).
// 화면 칸 하나가 타일 하나다(camera.mjs 의 tileOrigin). 어둠 · 광원은 k4 의 applyLighting 이 한다.

import { decalAt } from '../fx/decals.mjs'
import { mix, scale } from '../term/color.mjs'
import { TILE } from '../world/map.mjs'
import { tileOrigin } from '../world/camera.mjs'
import { glyph } from './glyphs.mjs'

// 바닥 계열은 variant(0 ~ 255)마다 밝기를 조금씩 달리한다. 한 번 만들어 두고 읽기만 한다.
const VARIANTS = 256
const shadeOf = (variant) => 0.82 + ((variant >> 3) & 7) * 0.05
const variantTable = (base) => Array.from({ length: VARIANTS }, (_, v) => scale(base, shadeOf(v)))

const FLOOR_BG = variantTable(0x1d1f25)
const FLOOR_FG = variantTable(0x4b505c)
const GRASS_BG = variantTable(0x10230f)
const GRASS_FG = variantTable(0x3f8f3a)
const RUBBLE_BG = variantTable(0x25221e)
const RUBBLE_FG = variantTable(0x7d766a)

// 물은 네 단계 파동 색을 돌려 쓴다.
const WATER_BG = [0x0e2a52, 0x11315e, 0x143868, 0x11315e]
const WATER_FG = [0x4a95e0, 0x5aa5ee, 0x6ab4f8, 0x5aa5ee]
const WATER_PERIOD = 3
const WATER_GLYPH_RATE = 2

// 벽 계열. face 는 아래에 바닥이 있는 면(밝게), top 은 아래가 또 막힌 면(어둡게)이다.
const TOP_DIM = 0.55
const WALL_FACE = { fg: 0xaab0ba, bg: 0x7b818b }
const WALL_TOP = { fg: 0x575d68, bg: 0x2f333b }
const BRICK_FACE = { fg: 0xc9663c, bg: 0x8d4529 }
const BRICK_TOP = { fg: scale(BRICK_FACE.fg, TOP_DIM), bg: scale(BRICK_FACE.bg, TOP_DIM) }
const CRATE_FACE = { fg: 0xdcab5e, bg: 0x91692f }
const CRATE_TOP = { fg: scale(CRATE_FACE.fg, TOP_DIM), bg: scale(CRATE_FACE.bg, TOP_DIM) }
const BARREL = { fg: 0xffa23a, bg: 0x4a1d12 }
// 도움말(ui/screens.mjs)의 모래주머니 견본도 이 색을 읽는다
export const SANDBAG = { fg: 0xd8c08a, bg: 0x6a5a3a }

const SOLID = { [TILE.WALL]: true, [TILE.BRICK]: true, [TILE.CRATE]: true, [TILE.BARREL]: true }

export const drawWorld = (game, screen) => {
  const { map, camera, view, fx, time } = game
  const origin = tileOrigin(camera)
  const gWall = glyph(game, 'wall')
  const gWallShade = glyph(game, 'wallShade')
  const gBrick = glyph(game, 'brick')
  const gCrate = glyph(game, 'crate')
  const gBarrel = glyph(game, 'barrel')
  const gSandbag = glyph(game, 'sandbag')
  const gFloor = glyph(game, 'floor')
  const gGrass = glyph(game, 'grass')
  const gWater = glyph(game, 'water')
  const gRubble = glyph(game, 'rubble')
  const waterShift = Math.floor(time * WATER_GLYPH_RATE)
  const wavePhase = time * WATER_PERIOD

  for (let cy = 0; cy < view.rows; cy++) {
    const ty = cy - camera.shakeY + origin.ty
    if (ty < 0 || ty >= map.h) continue
    const sy = view.top + cy
    const rowStart = ty * map.w
    for (let cx = 0; cx < view.cols; cx++) {
      const tx = cx - camera.shakeX + origin.tx
      if (tx < 0 || tx >= map.w) continue
      const i = rowStart + tx
      const tile = map.tiles[i]
      const v = map.variant[i]
      const sx = view.left + cx
      let ch
      let fg
      let bg

      if (tile == TILE.FLOOR) {
        ch = gFloor[(v & 7) == 0 ? 0 : gFloor.length - 1]
        fg = FLOOR_FG[v]
        bg = FLOOR_BG[v]
      } else if (tile == TILE.GRASS) {
        ch = gGrass[v % gGrass.length]
        fg = GRASS_FG[v]
        bg = GRASS_BG[v]
      } else if (tile == TILE.RUBBLE) {
        ch = gRubble[v % gRubble.length]
        fg = RUBBLE_FG[v]
        bg = RUBBLE_BG[v]
      } else if (tile == TILE.WATER) {
        const phase = Math.floor(wavePhase + tx * 0.7 + ty * 1.3) & 3
        ch = gWater[(waterShift + tx + ty) % gWater.length]
        fg = WATER_FG[phase]
        bg = WATER_BG[phase]
      } else if (tile == TILE.SANDBAG) {
        // 낮은 사물이라 윗면 · 앞면을 나누지 않고 SOLID 에도 넣지 않는다. 데칼도 그리지 않는다
        screen.put(sx, sy, gSandbag, SANDBAG.fg, SANDBAG.bg)
        continue
      } else {
        const below = ty + 1 < map.h ? map.tiles[i + map.w] : TILE.WALL
        const face = !SOLID[below]
        if (tile == TILE.WALL) {
          ch = face ? gWall : gWallShade
          const c = face ? WALL_FACE : WALL_TOP
          fg = c.fg
          bg = c.bg
        } else if (tile == TILE.BRICK) {
          ch = gBrick
          const c = face ? BRICK_FACE : BRICK_TOP
          fg = c.fg
          bg = c.bg
        } else if (tile == TILE.CRATE) {
          ch = gCrate
          const c = face ? CRATE_FACE : CRATE_TOP
          fg = c.fg
          bg = c.bg
        } else {
          ch = gBarrel
          fg = BARREL.fg
          bg = BARREL.bg
        }
        screen.put(sx, sy, ch, fg, bg)
        continue
      }

      // 데칼은 바닥 계열 타일에만 있다. 배경에 섞고, 글자가 있으면 글자를 바꾼다.
      const decal = decalAt(fx.decals, tx, ty)
      if (decal) {
        bg = mix(bg, decal.color, decal.strength)
        if (decal.glyph) ch = decal.glyph
      }
      screen.put(sx, sy, ch, fg, bg)
    }
  }
}
