// 바닥 자국(effects.md 2절). 바닥 타일마다 한 칸이다.
// dries 가 참인 데칼(피)은 DRY_SECONDS 동안 DRIED_BLOOD_COLOR 로 변하고 strength 가 DRY_STRENGTH 까지 옅어진 뒤 남는다.

import { mix } from '../term/color.mjs'
import { DRIED_BLOOD_COLOR } from './palette.mjs'

const DRY_SECONDS = 30
const DRY_STRENGTH = 0.5
// age 가 이 값이면 마르지 않는 데칼이다
const NOT_DRYING = -1

export const createDecals = (map) => {
  const size = map.w * map.h
  return {
    w: map.w,
    h: map.h,
    color: new Uint32Array(size),
    strength: new Float32Array(size),
    glyph: new Array(size).fill(null),
    age: new Float32Array(size).fill(NOT_DRYING),
  }
}

// 'blend' 는 이미 있는 자국 위에 겹쳐 섞고, 'max' 는 더 진한 쪽 하나만 남긴다(같은 자리에 되풀이해도 같은 결과다).
export const addDecal = (decals, tx, ty, { color, strength, glyph = null, mode = 'blend', dries = false }) => {
  if (tx < 0 || ty < 0 || tx >= decals.w || ty >= decals.h) return
  const i = ty * decals.w + tx
  const old = decals.strength[i]
  if (mode == 'max' || old <= 0) {
    if (mode == 'max' && old > strength) return
    decals.color[i] = color
    decals.strength[i] = strength
    decals.glyph[i] = glyph
    decals.age[i] = dries ? 0 : NOT_DRYING
    return
  }
  decals.color[i] = mix(decals.color[i], color, strength / (old + strength))
  decals.strength[i] = old + strength - old * strength
  if (glyph != null) decals.glyph[i] = glyph
  if (dries) decals.age[i] = 0
}

export const updateDecals = (decals, dt) => {
  const { age, color, strength } = decals
  for (let i = 0; i < age.length; i++) {
    const a = age[i]
    if (a < 0 || a >= DRY_SECONDS) continue
    // 남은 시간 중 이번 걸음의 몫만큼 목표에 다가가므로 마지막 걸음에 목표와 같아진다
    const k = Math.min(1, dt / (DRY_SECONDS - a))
    color[i] = mix(color[i], DRIED_BLOOD_COLOR, k)
    const target = Math.min(strength[i], DRY_STRENGTH)
    strength[i] += (target - strength[i]) * k
    age[i] = a + dt
  }
}

export const decalAt = (decals, tx, ty) => {
  if (tx < 0 || ty < 0 || tx >= decals.w || ty >= decals.h) return null
  const i = ty * decals.w + tx
  if (decals.strength[i] <= 0) return null
  return { color: decals.color[i], strength: decals.strength[i], glyph: decals.glyph[i] }
}
