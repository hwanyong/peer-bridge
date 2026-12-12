// 떠오르는 글자(effects.md 4절). x · y 는 월드 좌표이고 글자는 x 가 가운데가 되게 그린다.

import { inView } from '../render/view.mjs'
import { scale } from '../term/color.mjs'
import { charWidth, textWidth } from '../term/width.mjs'
import { worldToScreen } from '../world/camera.mjs'

const MAX_FLOATERS = 64
// 수명의 마지막 이 비율에서 색이 어두워진다
const FADE_RATIO = 0.3

export const createFloaters = () => ({ list: [] })

export const addFloater = (floaters, { x, y, text, color, life = 0.8, vy = -6 }) => {
  if (floaters.list.length >= MAX_FLOATERS) floaters.list.shift()
  floaters.list.push({ x, y, text, color, life, maxLife: life, vy })
}

export const updateFloaters = (floaters, dt) => {
  const { list } = floaters
  for (let i = list.length - 1; i >= 0; i--) {
    const floater = list[i]
    floater.life -= dt
    if (floater.life <= 0) list.splice(i, 1)
    else floater.y += floater.vy * dt
  }
}

export const drawFloaters = (game, screen) => {
  for (const floater of game.fx.floaters.list) {
    const { sx, sy } = worldToScreen(game, floater.x, floater.y)
    const ratio = floater.life / floater.maxLife
    const color = ratio < FADE_RATIO ? scale(floater.color, ratio / FADE_RATIO) : floater.color
    let x = sx - Math.floor(textWidth(floater.text) / 2)
    for (const glyph of floater.text) {
      const w = charWidth(glyph)
      if (inView(game, x, sy) && inView(game, x + w - 1, sy)) screen.text(x, sy, glyph, color)
      x += w
    }
  }
}
