// 점광원과 주변 어둠(effects.md 3절).
// 칸 하나가 타일 하나이고 세로 한 칸은 2단위다. 거리는 칸 좌표 차이에서 단위로 바꿔 잰다.
// 광원의 중심 칸은 worldToScreen 으로만 구한다(world.md 4절).

import { ASPECT } from '../core/units.mjs'
import { clamp } from '../core/vec.mjs'
import { localPlayer } from '../game/teams.mjs'
import { worldToScreen } from '../world/camera.mjs'

const MAX_LIGHTS = 64
const AMBIENT = 0.55
const PLAYER_RADIUS = 26
// 플레이어 빛의 반경 가운데 안쪽 이 비율까지는 밝기 1 이고 바깥 가장자리에서 0 으로 줄어든다
const PLAYER_FLAT = 0.6

export const createLights = () => ({ list: [] })

export const addLight = (lights, { x, y, radius, color, intensity, life }) => {
  const light = { x, y, radius, color, intensity, life, maxLife: life }
  if (lights.list.length < MAX_LIGHTS) {
    lights.list.push(light)
    return
  }
  // 가득 차면 남은 수명이 가장 짧은 광원을 바꾼다
  let shortest = 0
  for (let i = 1; i < lights.list.length; i++) if (lights.list[i].life < lights.list[shortest].life) shortest = i
  lights.list[shortest] = light
}

export const updateLights = (lights, dt) => {
  const { list } = lights
  for (let i = list.length - 1; i >= 0; i--) {
    list[i].life -= dt
    if (list[i].life <= 0) list.splice(i, 1)
  }
}

const playerBrightness = (distance) => {
  const edge = (PLAYER_RADIUS - distance) / (PLAYER_RADIUS * (1 - PLAYER_FLAT))
  return clamp(edge, 0, 1)
}

export const applyLighting = (game, screen) => {
  const { view, fx } = game
  const player = localPlayer(game)
  const center = worldToScreen(game, player.x, player.y)
  const bottom = view.top + view.rows
  for (let sy = view.top; sy < bottom; sy++) {
    const dy = (sy - center.sy) * ASPECT
    for (let sx = view.left; sx < view.left + view.cols; sx++) {
      const brightness = Math.max(AMBIENT, playerBrightness(Math.hypot(sx - center.sx, dy)))
      if (brightness < 1) screen.dim(sx, sy, brightness)
    }
  }

  for (const light of fx.lights.list) {
    const c = worldToScreen(game, light.x, light.y)
    const reachX = Math.ceil(light.radius)
    const reachY = Math.ceil(light.radius / ASPECT)
    const remaining = light.intensity * (light.life / light.maxLife)
    const fromY = Math.max(c.sy - reachY, view.top)
    const toY = Math.min(c.sy + reachY, bottom - 1)
    const fromX = Math.max(c.sx - reachX, view.left)
    const toX = Math.min(c.sx + reachX, view.left + view.cols - 1)
    for (let sy = fromY; sy <= toY; sy++) {
      const dy = (sy - c.sy) * ASPECT
      for (let sx = fromX; sx <= toX; sx++) {
        const d = Math.hypot(sx - c.sx, dy)
        if (d >= light.radius) continue
        const falloff = 1 - d / light.radius
        screen.light(sx, sy, light.color, remaining * falloff * falloff)
      }
    }
  }
}
