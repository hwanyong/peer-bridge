// 이벤트 → 효과 레시피, 화면 흔들림 · 피격 표시 값(effects.md 5절 · 6절).
// game.events 를 읽기만 하고 지우지 않는다. 난수는 game.fx.rng 만 쓴다(effects.md 머리말).
// 쓰는 곳: game.fx 의 칸 · game.corpses. 게임 규칙 상태(game.rng · 개체 · 타일)는 읽기만 한다.

import { ASPECT, cellOf, tileCenter } from '../core/units.mjs'
import { clamp } from '../core/vec.mjs'
import { PICKUP_EFFECTS } from '../data/pickups.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { localPlayer } from '../game/teams.mjs'
import { glyph } from '../render/glyphs.mjs'
import { mix, ramp, scale } from '../term/color.mjs'
import { blocksShot, TILE } from '../world/map.mjs'
import { screenToWorld } from '../world/camera.mjs'
import { addDecal, updateDecals } from './decals.mjs'
import { addFloater, updateFloaters } from './floaters.mjs'
import { addLight, updateLights } from './lights.mjs'
import {
  BLOOD_COLORS, BLOOD_DECAL_COLOR, BRASS_COLORS, DASH_COLORS, DEBRIS_COLORS, EMBER_COLORS, FIRE_COLORS,
  FIREBALL_COLORS, FLAME_COLORS, FLASH_COLORS, FLESH_COLORS, RAIL_COLORS, SHELL_RED_COLORS, SHOCKWAVE_COLORS,
  SMOKE_COLORS, SOOT_COLOR, SPARK_COLORS, fxGlyph,
} from './palette.mjs'
import { spawnParticle, updateParticles } from './particles.mjs'

// 6절: 초당 감소량
const TRAUMA_DECAY = 1.5
const HURT_DECAY = 1.0
const MAX_CORPSES = 200
const GRAVITY = 45

const PLAYER_HIT_TRAUMA = 0.25
const PLAYER_HURT = 0.4
// 폭발 흔들림: 플레이어와 가까울수록 1, 이 거리에서 0
const EXPLOSION_TRAUMA_RANGE = 60

const BLOOD_DECAL = { color: BLOOD_DECAL_COLOR, strength: 0.4, glyph: null, dries: true }
const CORPSE_COLOR = 0x7a1014
const FIRE_INTERVAL = 0.1
const RING_SECONDS = 0.25
const LIGHT_MUZZLE = 0xffc060
const LIGHT_EXPLOSION = 0xff9040
const WHITE = 0xffffff
const YELLOW = 0xffe040
const BIG_DAMAGE = 50

// 재질 색 경사. palette.mjs 에 없는 재질 색은 여기서 만든다(palette.mjs 머리 주석)
const steps = (stops) => Array.from({ length: 12 }, (_, i) => ramp(stops, i / 11))
const MATERIAL_COLORS = {
  [TILE.BRICK]: steps([0xb05a38, 0x80402a, 0x4c2a1e]),
  [TILE.CRATE]: steps([0xc09058, 0x8e6838, 0x54391e]),
  [TILE.SANDBAG]: steps([0xc8b07a, 0x9a8458, 0x5e5034]),
  [TILE.BARREL]: steps([0x9a9aa0, 0x66666c, 0x3a3a40]),
}
// 획득물 색. 무기는 무기 표의 color, 그 밖은 픽업 효과 표의 알림 색
const DEFAULT_ITEM_COLOR = 0xe0e0e0

const range = (rng, lo, hi) => lo + rng() * (hi - lo)
const count = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1))
const around = (rng, angle, half) => angle + (rng() * 2 - 1) * half
const disc = (rng, radius) => {
  const a = rng() * Math.PI * 2
  const r = Math.sqrt(rng()) * radius
  return { x: Math.cos(a) * r, y: Math.sin(a) * r }
}

// 월드 단위 거리가 radius 이하인 타일을 돌며 fn(tx, ty, 거리)를 부른다. 세로 한 칸은 ASPECT 단위다.
const forTilesWithin = (x, y, radius, fn) => {
  const from = cellOf(x - radius, y - radius)
  const to = cellOf(x + radius, y + radius)
  for (let ty = from.ty; ty <= to.ty; ty++) {
    for (let tx = from.tx; tx <= to.tx; tx++) {
      const c = tileCenter(tx, ty)
      const d = Math.hypot(c.x - x, c.y - y)
      if (d <= radius) fn(tx, ty, d, c)
    }
  }
}

const trauma = (game, amount) => {
  const shake = game.fx.shake
  shake.trauma = clamp(shake.trauma + amount, 0, 1)
}

const dust = (game, x, y, n) => {
  const { rng, particles } = game.fx
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2
    const s = range(rng, 1, 4)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: range(rng, 0.4, 0.8),
      glyphs: fxGlyph(game, 'dust'), colors: SMOKE_COLORS,
    })
  }
}

// 재질 색 파편. 재질이 표에 없으면 기본 파편 색
const debris = (game, x, y, n, tile, speedMax) => {
  const { rng, particles } = game.fx
  const colors = MATERIAL_COLORS[tile] ?? DEBRIS_COLORS
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2
    const s = range(rng, 2, speedMax)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 0.5, vz: range(rng, 6, 14), gravity: GRAVITY,
      collide: 'bounce', life: range(rng, 0.8, 1.6), glyphs: fxGlyph(game, 'debris'), colors,
    })
  }
}

const bloodSpray = (game, x, y, angle, half, n, speedMax) => {
  const { rng, particles } = game.fx
  for (let i = 0; i < n; i++) {
    const a = around(rng, angle, half)
    const s = range(rng, 5, speedMax)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 1, vz: range(rng, 3, 9), gravity: GRAVITY,
      life: 1.0, glyphs: fxGlyph(game, 'blood'), colors: BLOOD_COLORS, decal: BLOOD_DECAL,
    })
  }
}

// 무기 픽업이면 그 무기의 color, 아니면 픽업 효과 표의 알림 색(D-94)
const weaponColor = (item, weapon) => WEAPONS.byId.get(weapon)?.color ?? PICKUP_EFFECTS[item]?.color ?? DEFAULT_ITEM_COLOR

const sparkles = (game, x, y, n, color) => {
  const { rng, particles } = game.fx
  const colors = [color, mix(color, WHITE, 0.5), scale(color, 0.4)]
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2
    const s = range(rng, 2, 6)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 1, vz: range(rng, 2, 6), gravity: 10, drag: 1.5,
      life: range(rng, 0.4, 0.8), glyphs: fxGlyph(game, 'sparkle'), colors,
    })
  }
}

// 저격소총 광선: 시작점에서 끝점까지 칸마다 청백색 글자와 배경 빛
const railBeam = (game, x0, y0, x1, y1) => {
  const { particles } = game.fx
  const dx = x1 - x0
  const dy = y1 - y0
  const cells = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy) / ASPECT)))
  const octant = (Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 4 + 4) % 4
  const beam = fxGlyph(game, 'railBeam')[octant]
  for (let i = 0; i <= cells; i++) {
    const t = i / cells
    spawnParticle(particles, {
      x: x0 + dx * t, y: y0 + dy * t, life: 0.15, glyphs: beam, colors: RAIL_COLORS, light: 0.5,
    })
  }
}

const onShot = (game, e) => {
  const { rng, particles } = game.fx
  const spec = WEAPONS.byId.get(e.weapon)
  const cos = Math.cos(e.angle)
  const sin = Math.sin(e.angle)
  const isRail = spec?.kind == 'rail'
  const isFlame = spec?.kind == 'flame'

  if (isRail) railBeam(game, e.x, e.y, e.endX ?? e.x, e.endY ?? e.y)
  else {
    // 총구 앞 1 ~ 2칸
    for (let d = 1; d <= 2; d++) {
      spawnParticle(particles, {
        x: e.x + cos * d, y: e.y + sin * d, life: 0.05, glyphs: fxGlyph(game, 'flash'), colors: FLASH_COLORS,
      })
    }
  }
  addLight(game.fx.lights, { x: e.x + cos * 2, y: e.y + sin * 2, radius: 6, color: LIGHT_MUZZLE, intensity: 0.8, life: 0.06 })

  // 탄피: 총구 옆 수직 방향으로 튀고 바닥에 닿으면 사라진다
  if (spec && spec.kind == 'bullet') {
    const side = e.angle + Math.PI / 2 + (rng() - 0.5) * 0.6
    const s = range(rng, 3, 6)
    spawnParticle(particles, {
      x: e.x + cos, y: e.y + sin, vx: Math.cos(side) * s, vy: Math.sin(side) * s, z: 1.5, vz: range(rng, 6, 9),
      gravity: GRAVITY, life: 1.0, glyphs: fxGlyph(game, 'shell'),
      colors: spec.id == 'shotgun' ? SHELL_RED_COLORS : BRASS_COLORS,
    })
  }
  if (spec && (spec.id == 'shotgun' || spec.kind == 'rocket')) {
    for (let i = 0; i < 2; i++) {
      const a = around(rng, e.angle, 0.3)
      const s = range(rng, 2, 5)
      spawnParticle(particles, {
        x: e.x + cos * 1.5, y: e.y + sin * 1.5, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: 0.6,
        glyphs: fxGlyph(game, 'smokeThin'), colors: SMOKE_COLORS,
      })
    }
  }
  if (!isFlame && spec && e.ownerId == localPlayer(game).id) trauma(game, spec.shake)
}

const onBulletHitWall = (game, e) => {
  const { rng, particles } = game.fx
  const back = e.angle + Math.PI
  const sparks = count(rng, 4, 6)
  for (let i = 0; i < sparks; i++) {
    const a = around(rng, back, 0.7)
    const s = range(rng, 10, 25)
    spawnParticle(particles, {
      x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 3, life: range(rng, 0.15, 0.3),
      glyphs: fxGlyph(game, 'spark'), colors: SPARK_COLORS,
    })
  }
  dust(game, e.x, e.y, count(rng, 1, 2))
  if (MATERIAL_COLORS[e.tile] && e.tile != TILE.BARREL) debris(game, e.x, e.y, count(rng, 2, 3), e.tile, 10)
}

// 플레이어 피격은 피만 조금 튀기고 수치를 띄우지 않는다. 화면 흔들림 · 피격 표시는 이 터미널의 플레이어 것만(network.md 3절)
const onDamage = (game, e) => {
  const { rng } = game.fx
  if (game.players.some((p) => p.id == e.targetId)) {
    bloodSpray(game, e.x, e.y, e.angle, 0.61, count(rng, 3, 5), 12)
    if (e.targetId != localPlayer(game).id) return
    trauma(game, PLAYER_HIT_TRAUMA)
    game.fx.hurt = PLAYER_HURT
    return
  }
  bloodSpray(game, e.x, e.y, e.angle, 0.61, count(rng, 8, 14), 20)
  // 화염 · 불은 틱마다 피해가 들어와 글자가 쌓이므로 수치를 띄우지 않는다
  if (e.cause == 'flame' || e.cause == 'fire') return
  addFloater(game.fx.floaters, {
    x: e.x, y: e.y - 2, text: `${Math.round(e.amount)}`, color: e.amount >= BIG_DAMAGE ? YELLOW : WHITE,
  })
}

// 바닥 피 웅덩이: 중심에서 가까운 타일부터 1초 동안 퍼지며 데칼이 된다
const puddle = (game, x, y) => {
  const { rng, particles } = game.fx
  const radius = range(rng, 1.2, 2.5)
  forTilesWithin(x, y, radius, (tx, ty, d, c) => {
    if (blocksShot(game.map, tx, ty)) return
    const ratio = d / radius
    spawnParticle(particles, {
      x: c.x, y: c.y, life: 0.05 + ratio * 0.95, bg: true, layer: 'low', glyphs: '', colors: [BLOOD_DECAL_COLOR],
      decal: { color: BLOOD_DECAL_COLOR, strength: 0.6 - 0.25 * ratio, glyph: null, dries: true },
    })
  })
}

const onDeath = (game, e) => {
  const { rng, particles } = game.fx
  if (e.cause == 'explosion') {
    const chunks = count(rng, 6, 10)
    for (let i = 0; i < chunks; i++) {
      const a = rng() * Math.PI * 2
      const s = range(rng, 8, 20)
      const vx = Math.cos(a) * s
      const vy = Math.sin(a) * s
      const vz = range(rng, 10, 18)
      spawnParticle(particles, {
        x: e.x, y: e.y, vx, vy, z: 1, vz, gravity: GRAVITY, life: 1.5,
        glyphs: fxGlyph(game, 'flesh'), colors: FLESH_COLORS, decal: BLOOD_DECAL,
      })
      // 날아가는 동안 피 자국을 남기는 방울
      for (let k = 0; k < 2; k++) {
        const f = range(rng, 0.5, 0.9)
        spawnParticle(particles, {
          x: e.x, y: e.y, vx: vx * f, vy: vy * f, z: 1, vz: vz * f, gravity: GRAVITY, life: 1.0,
          glyphs: fxGlyph(game, 'blood'), colors: BLOOD_COLORS, decal: BLOOD_DECAL,
        })
      }
    }
    return
  }
  bloodSpray(game, e.x, e.y, e.angle, Math.PI, count(rng, 20, 30), 18)
  puddle(game, e.x, e.y)
  const { corpses } = game
  corpses.push({ x: e.x, y: e.y, glyph: glyph(game, 'corpse'), color: CORPSE_COLOR, time: game.time })
  if (corpses.length > MAX_CORPSES) corpses.splice(0, corpses.length - MAX_CORPSES)
}

const onExplosion = (game, e) => {
  const { rng, particles } = game.fx
  const { x, y, radius: R } = e

  // ① 섬광: 반경 0.5R 칸 배경 흰색 0.05초
  forTilesWithin(x, y, R * 0.5, (tx, ty, d, c) => {
    spawnParticle(particles, { x: c.x, y: c.y, life: 0.05, bg: true, glyphs: '', colors: [WHITE] })
  })

  // ② 불덩이: 중심에서 바깥으로 30 ~ 50개
  const balls = count(rng, 30, 50)
  for (let i = 0; i < balls; i++) {
    const o = disc(rng, R * 0.25)
    const a = Math.atan2(o.y, o.x) + (rng() - 0.5) * 0.8
    const s = range(rng, 1, R * 1.6)
    spawnParticle(particles, {
      x: x + o.x, y: y + o.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2.5, life: range(rng, 0.4, 0.8),
      glyphs: fxGlyph(game, 'fireball'), colors: FIREBALL_COLORS, light: 0.15,
    })
  }

  // ③ 충격파: 0.25초 동안 반경 0 → R 로 커지는 고리
  const ring = clamp(Math.round(R * 4), 16, 32)
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * Math.PI * 2
    const s = R / RING_SECONDS
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: RING_SECONDS,
      glyphs: fxGlyph(game, 'shockwave'), colors: SHOCKWAVE_COLORS, light: 0.3,
    })
  }

  // ④ 파편 12 ~ 20개
  const pieces = count(rng, 12, 20)
  for (let i = 0; i < pieces; i++) {
    const a = rng() * Math.PI * 2
    const s = range(rng, 4, R * 2.5)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 1, vz: range(rng, 8, 18), gravity: GRAVITY,
      collide: 'bounce', life: range(rng, 1, 2), glyphs: fxGlyph(game, 'debris'), colors: DEBRIS_COLORS,
    })
  }

  // ⑤ 연기 10 ~ 15개
  const smokes = count(rng, 10, 15)
  for (let i = 0; i < smokes; i++) {
    const o = disc(rng, R * 0.3)
    const a = rng() * Math.PI * 2
    const s = range(rng, 0.5, 3)
    spawnParticle(particles, {
      x: x + o.x, y: y + o.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 1, vz: range(rng, 1, 3), drag: 1.5,
      life: range(rng, 2, 3), glyphs: fxGlyph(game, 'smoke'), colors: SMOKE_COLORS,
    })
  }

  // 불씨
  const embers = count(rng, 4, 6)
  for (let i = 0; i < embers; i++) {
    const a = rng() * Math.PI * 2
    const s = range(rng, 2, R * 1.2)
    spawnParticle(particles, {
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, z: 1, vz: range(rng, 3, 8), gravity: 12, drag: 1,
      life: range(rng, 1, 2), glyphs: fxGlyph(game, 'ember'), colors: EMBER_COLORS,
    })
  }

  // 그을음 데칼: 반경 0.7R, 바깥으로 갈수록 옅다
  forTilesWithin(x, y, R * 0.7, (tx, ty, d) => {
    if (blocksShot(game.map, tx, ty)) return
    addDecal(game.fx.decals, tx, ty, { color: SOOT_COLOR, strength: 0.9 - 0.4 * (d / (R * 0.7)), mode: 'max' })
  })

  addLight(game.fx.lights, { x, y, radius: R * 2, color: LIGHT_EXPLOSION, intensity: 1, life: 0.3 })

  const local = localPlayer(game)
  const away = Math.hypot(local.x - x, local.y - y)
  trauma(game, e.power * clamp(1 - away / EXPLOSION_TRAUMA_RANGE, 0, 1))
}

const onBounce = (game, e) => dust(game, e.x, e.y, 2)

const onRocketLaunch = (game, e) => {
  const { rng, particles } = game.fx
  const back = e.angle + Math.PI
  for (let i = 0; i < 8; i++) {
    const a = around(rng, back, 0.5)
    const s = range(rng, 3, 9)
    spawnParticle(particles, {
      x: e.x, y: e.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, drag: 2, life: range(rng, 0.4, 0.8),
      glyphs: fxGlyph(game, 'smoke'), colors: SMOKE_COLORS,
    })
  }
  addLight(game.fx.lights, { x: e.x, y: e.y, radius: 5, color: LIGHT_MUZZLE, intensity: 0.8, life: 0.1 })
}

const onPickup = (game, e) => {
  const color = weaponColor(e.item, e.weapon)
  sparkles(game, e.x, e.y, 8, color)
  addFloater(game.fx.floaters, { x: e.x, y: e.y - 2, text: e.label, color, life: 1.0 })
}

const onItemSpawn = (game, e) => {
  const color = weaponColor(e.item, e.weapon)
  addLight(game.fx.lights, { x: e.x, y: e.y, radius: 4, color, intensity: 0.8, life: 0.5 })
  sparkles(game, e.x, e.y, 6, color)
}

const onEnemySpawn = (game, e) => dust(game, e.x, e.y, 4)

const ghost = (game, x, y) => {
  spawnParticle(game.fx.particles, {
    x, y, life: 0.2, layer: 'low', glyphs: fxGlyph(game, 'dashGhost'), colors: DASH_COLORS,
  })
}

const onDash = (game, e) => ghost(game, e.x, e.y)

const onTileDestroyed = (game, e) => {
  const c = tileCenter(e.tx, e.ty)
  debris(game, c.x, c.y, 10, e.tile, 12)
  dust(game, c.x, c.y, 3)
}

// 불 타일 목록은 game.fx.burns 에 둔다(없으면 처음에 만든다). 같은 타일의 ignite 는 끝 시각만 늘린다
const onIgnite = (game, e) => {
  const fx = game.fx
  fx.burns ??= []
  const found = fx.burns.find((b) => b.tx == e.tx && b.ty == e.ty)
  if (found) {
    found.until = Math.max(found.until, e.until)
    return
  }
  fx.burns.push({ tx: e.tx, ty: e.ty, until: e.until, wait: 0 })
}

const onWaveStart = (game, e) => {
  const { view } = game
  const c = screenToWorld(game, view.left + Math.floor(view.cols / 2), view.top + Math.floor(view.rows / 3))
  addFloater(game.fx.floaters, { x: c.x, y: c.y, text: `웨이브 ${e.number}`, color: WHITE, life: 2.0, vy: 0 })
}

const HANDLERS = {
  shot: onShot,
  bulletHitWall: onBulletHitWall,
  damage: onDamage,
  death: onDeath,
  explosion: onExplosion,
  bounce: onBounce,
  rocketLaunch: onRocketLaunch,
  pickup: onPickup,
  itemSpawn: onItemSpawn,
  enemySpawn: onEnemySpawn,
  dash: onDash,
  tileDestroyed: onTileDestroyed,
  ignite: onIgnite,
  waveStart: onWaveStart,
}

// 불 타일마다 0.1초 간격으로 불 파티클을 낸다. 끝난 타일은 목록에서 뺀다
const updateBurns = (game, dt) => {
  const { burns, rng, particles } = game.fx
  if (!burns) return
  for (let i = burns.length - 1; i >= 0; i--) {
    const b = burns[i]
    if (game.time >= b.until) {
      burns.splice(i, 1)
      continue
    }
    b.wait -= dt
    while (b.wait <= 0) {
      b.wait += FIRE_INTERVAL
      const c = tileCenter(b.tx, b.ty)
      spawnParticle(particles, {
        x: c.x + (rng() - 0.5), y: c.y + (rng() - 0.5) * ASPECT * 0.5, z: 0.5, vz: range(rng, 3, 6), life: range(rng, 0.35, 0.7),
        glyphs: fxGlyph(game, 'fire'), colors: FIRE_COLORS, light: 0.35,
      })
    }
  }
}

// 매 틱 비행 중인 것의 꼬리: 로켓(연기 · 불꽃), 화염 탄환(bg 파티클 + 빛), 구르는 플레이어(잔상)
const trails = (game) => {
  const { rng, particles } = game.fx
  for (const o of game.ordnance) {
    if (o.kind != 'rocket') continue
    spawnParticle(particles, {
      x: o.x, y: o.y, vx: (rng() - 0.5) * 2, vy: (rng() - 0.5) * 2, life: 0.6,
      glyphs: fxGlyph(game, 'smokeThin'), colors: SMOKE_COLORS,
    })
    spawnParticle(particles, {
      x: o.x, y: o.y, life: 0.15, glyphs: fxGlyph(game, 'rocketSpark'), colors: FIRE_COLORS,
    })
  }
  for (const p of game.projectiles) {
    if (p.kind != 'flame') continue
    spawnParticle(particles, { x: p.x, y: p.y, life: 0.12, bg: true, glyphs: '', colors: FLAME_COLORS, light: 0.4 })
  }
  for (const player of game.players) if (player.alive && player.dashTime > 0) ghost(game, player.x, player.y)
}

export const applyEffects = (game, dt) => {
  for (const e of game.events) HANDLERS[e.type]?.(game, e)
  // 일시 정지 · 제목 · 게임 오버에서는 효과가 흘러가기만 하고 새로 나오지 않는다
  if (game.status == 'playing') {
    trails(game)
    updateBurns(game, dt)
  }
  const fx = game.fx
  updateParticles(game, dt)
  updateDecals(fx.decals, dt)
  updateLights(fx.lights, dt)
  updateFloaters(fx.floaters, dt)
  fx.shake.trauma = Math.max(0, fx.shake.trauma - TRAUMA_DECAY * dt)
  fx.hurt = Math.max(0, fx.hurt - HURT_DECAY * dt)
}
