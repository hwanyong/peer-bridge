// 파티클 풀(effects.md 1절). Float32Array · Uint8Array 묶음이라 갱신에서 할당을 만들지 않는다.
// 살아 있는 파티클은 0 ~ count - 1 칸에 빈틈 없이 있고, 지울 때는 마지막 칸을 그 자리로 옮긴다.

import { ASPECT } from '../core/units.mjs'
import { inView } from '../render/view.mjs'
import { worldToScreen } from '../world/camera.mjs'
import { blocksShot } from '../world/map.mjs'
import { addDecal } from './decals.mjs'

const COLLIDE = { none: 0, stop: 1, bounce: 2 }
const LOW = 0
const HIGH = 1
// 높이 z 가 화면 위쪽 이동으로 보이는 비율(effects.md 1절)
const HEIGHT_TO_Y = 0.5
// 바닥에 떨어져 튀는 파티클(collide 'bounce')의 속도 유지율과 튕김을 멈추는 세로 속도
const LAND_VZ_KEEP = 0.4
const LAND_SIDE_KEEP = 0.6
const LAND_MIN_VZ = 1.5

export const createParticles = (capacity = 4000) => ({
  capacity,
  count: 0,
  x: new Float32Array(capacity),
  y: new Float32Array(capacity),
  vx: new Float32Array(capacity),
  vy: new Float32Array(capacity),
  z: new Float32Array(capacity),
  vz: new Float32Array(capacity),
  gravity: new Float32Array(capacity),
  drag: new Float32Array(capacity),
  life: new Float32Array(capacity),
  maxLife: new Float32Array(capacity),
  light: new Float32Array(capacity),
  collide: new Uint8Array(capacity),
  layer: new Uint8Array(capacity),
  bg: new Uint8Array(capacity),
  air: new Uint8Array(capacity),
  glyphs: new Array(capacity).fill(''),
  colors: new Array(capacity).fill(null),
  decal: new Array(capacity).fill(null),
})

// layer 를 정하지 않으면 개체 위('high')에 그린다.
export const spawnParticle = (particles, spec) => {
  const { life } = spec
  if (!(life > 0)) return
  const p = particles
  let i = p.count
  if (i < p.capacity) p.count++
  else {
    // 가득 차면 남은 수명이 가장 짧은 칸을 덮어쓴다
    i = 0
    for (let j = 1; j < p.capacity; j++) if (p.life[j] < p.life[i]) i = j
  }
  const { vx = 0, vy = 0, z = 0, vz = 0, gravity = 0 } = spec
  p.x[i] = spec.x
  p.y[i] = spec.y
  p.vx[i] = vx
  p.vy[i] = vy
  p.z[i] = z
  p.vz[i] = vz
  p.gravity[i] = gravity
  p.drag[i] = spec.drag ?? 0
  p.life[i] = life
  p.maxLife[i] = life
  p.light[i] = spec.light ?? 0
  p.collide[i] = COLLIDE[spec.collide ?? 'none']
  p.layer[i] = spec.layer == 'low' ? LOW : HIGH
  p.bg[i] = spec.bg ? 1 : 0
  p.air[i] = z > 0 || vz != 0 || gravity != 0 ? 1 : 0
  p.glyphs[i] = spec.glyphs ?? ''
  p.colors[i] = spec.colors
  p.decal[i] = spec.decal ?? null
}

const removeAt = (p, i) => {
  const last = p.count - 1
  p.count = last
  if (i == last) return
  p.x[i] = p.x[last]
  p.y[i] = p.y[last]
  p.vx[i] = p.vx[last]
  p.vy[i] = p.vy[last]
  p.z[i] = p.z[last]
  p.vz[i] = p.vz[last]
  p.gravity[i] = p.gravity[last]
  p.drag[i] = p.drag[last]
  p.life[i] = p.life[last]
  p.maxLife[i] = p.maxLife[last]
  p.light[i] = p.light[last]
  p.collide[i] = p.collide[last]
  p.layer[i] = p.layer[last]
  p.bg[i] = p.bg[last]
  p.air[i] = p.air[last]
  p.glyphs[i] = p.glyphs[last]
  p.colors[i] = p.colors[last]
  p.decal[i] = p.decal[last]
}

const leaveDecal = (p, decals, i) => {
  const spec = p.decal[i]
  if (spec) addDecal(decals, Math.floor(p.x[i]), Math.floor(p.y[i] / ASPECT), spec)
}

export const updateParticles = (game, dt) => {
  const p = game.fx.particles
  const { map } = game
  const decals = game.fx.decals
  for (let i = p.count - 1; i >= 0; i--) {
    const life = p.life[i] - dt
    if (life <= 0) {
      leaveDecal(p, decals, i)
      removeAt(p, i)
      continue
    }
    p.life[i] = life

    if (p.drag[i] > 0) {
      const keep = Math.exp(-p.drag[i] * dt)
      p.vx[i] *= keep
      p.vy[i] *= keep
    }

    const mode = p.collide[i]
    const nx = p.x[i] + p.vx[i] * dt
    const ny = p.y[i] + p.vy[i] * dt
    if (mode == COLLIDE.none) {
      p.x[i] = nx
      p.y[i] = ny
    } else {
      const blockedX = blocksShot(map, Math.floor(nx), Math.floor(p.y[i] / ASPECT))
      if (!blockedX) p.x[i] = nx
      else if (mode == COLLIDE.bounce) p.vx[i] = -p.vx[i]
      else p.vx[i] = p.vy[i] = 0
      const blockedY = blocksShot(map, Math.floor(p.x[i]), Math.floor(ny / ASPECT))
      if (!blockedY) p.y[i] = ny
      else if (mode == COLLIDE.bounce) p.vy[i] = -p.vy[i]
      else p.vx[i] = p.vy[i] = 0
    }

    if (p.air[i] == 0) continue
    p.vz[i] -= p.gravity[i] * dt
    p.z[i] += p.vz[i] * dt
    if (p.z[i] > 0 || p.vz[i] >= 0) continue
    // 바닥에 닿았다. 데칼이 있으면 남기고 사라진다. 튀는 파티클은 한 번 더 뜬다
    p.z[i] = 0
    if (p.decal[i] || mode != COLLIDE.bounce || -p.vz[i] * LAND_VZ_KEEP < LAND_MIN_VZ) {
      leaveDecal(p, decals, i)
      removeAt(p, i)
      continue
    }
    p.vz[i] = -p.vz[i] * LAND_VZ_KEEP
    p.vx[i] *= LAND_SIDE_KEEP
    p.vy[i] *= LAND_SIDE_KEEP
  }
}

// 수명 비율에 따라 앞에서 뒤로 한 칸을 고른다
const pick = (t, length) => Math.min(length - 1, Math.floor(t * length))

export const drawParticles = (game, screen, layer) => {
  const p = game.fx.particles
  const want = layer == 'low' ? LOW : HIGH
  for (let i = 0; i < p.count; i++) {
    if (p.layer[i] != want) continue
    const { sx, sy } = worldToScreen(game, p.x[i], p.y[i] - p.z[i] * HEIGHT_TO_Y)
    if (!inView(game, sx, sy)) continue
    const t = 1 - p.life[i] / p.maxLife[i]
    const colors = p.colors[i]
    const color = colors[pick(t, colors.length)]
    if (p.bg[i] == 1) {
      const cell = screen.get(sx, sy)
      // 폭 2 글자의 뒤 칸(ch 가 '')은 앞 칸이 쥐고 있으므로 건드리지 않는다
      if (cell.ch != '') screen.put(sx, sy, cell.ch, undefined, color)
    } else {
      const glyphs = p.glyphs[i]
      screen.put(sx, sy, glyphs[pick(t, glyphs.length)], color)
    }
    if (p.light[i] > 0) screen.light(sx, sy, color, p.light[i])
  }
}

export const countParticles = (particles) => particles.count
