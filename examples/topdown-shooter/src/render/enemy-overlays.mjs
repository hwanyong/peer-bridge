// 적의 조준 예고선 · 체력 막대(render.md 1절 차례 7).
// 예고선: telegraph 중인 적(ai.telegraph > 0)에서 가장 가까운 상대 편 개체(enemies.mjs 가 겨누는 쪽) 쪽으로 빨간 점선. 남은 시간이 줄수록 밝다.
// 체력 막대: 체력이 깎인 적의 위 칸에 3칸.

import { nearestHostile } from '../game/teams.mjs'
import { ramp, scale } from '../term/color.mjs'
import { worldToScreen } from '../world/camera.mjs'
import { glyph } from './glyphs.mjs'
import { inView, lineCells } from './view.mjs'

const TELEGRAPH_COLOR = 0xff2020
const TELEGRAPH_MIN_BRIGHTNESS = 0.35
const BAR_CELLS = 3
const BAR_RAMP = [0xe03030, 0xe0c030, 0x40d060]
const BAR_EMPTY_SCALE = 0.3

const drawTelegraph = (game, screen, enemy) => {
  const { ai } = enemy
  if (ai.telegraph <= 0) return
  const target = nearestHostile(game, enemy)
  if (!target) return
  const from = worldToScreen(game, enemy.x, enemy.y)
  const to = worldToScreen(game, target.x, target.y)
  const progress = 1 - ai.telegraph / ai.telegraphTotal
  const color = scale(TELEGRAPH_COLOR, TELEGRAPH_MIN_BRIGHTNESS + (1 - TELEGRAPH_MIN_BRIGHTNESS) * progress)
  const cells = lineCells(from.sx, from.sy, to.sx, to.sy)
  // 처음 칸은 적, 마지막 칸은 플레이어다
  for (let i = 1; i < cells.length - 1; i++) {
    const { x, y } = cells[i]
    if (inView(game, x, y)) screen.put(x, y, glyph(game, 'laser'), color)
  }
}

const drawHealthBar = (game, screen, enemy) => {
  if (enemy.hp >= enemy.maxHp) return
  const { sx, sy } = worldToScreen(game, enemy.x, enemy.y)
  const ratio = enemy.hp / enemy.maxHp
  const filled = Math.ceil(ratio * BAR_CELLS)
  const color = ramp(BAR_RAMP, ratio)
  const y = sy - 1
  for (let i = 0; i < BAR_CELLS; i++) {
    const x = sx - Math.floor(BAR_CELLS / 2) + i
    if (!inView(game, x, y)) continue
    if (i < filled) screen.put(x, y, glyph(game, 'hpFull'), color)
    else screen.put(x, y, glyph(game, 'hpEmpty'), scale(color, BAR_EMPTY_SCALE))
  }
}

export const drawEnemyOverlays = (game, screen) => {
  for (const enemy of game.enemies) {
    if (!enemy.alive) continue
    drawTelegraph(game, screen, enemy)
    drawHealthBar(game, screen, enemy)
  }
}
