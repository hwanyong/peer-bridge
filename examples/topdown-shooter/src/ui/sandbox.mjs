// --sandbox 효과 시험장(effects.md 7절).
// 숫자 키로 이벤트를 고르고 왼쪽 클릭한 자리에서 낸다. 0 번은 이벤트 없이 엔진을 직접 시험한다.

import { cellOf } from '../core/units.mjs'
import { angleTo } from '../core/vec.mjs'
import { addDecal } from '../fx/decals.mjs'
import { addFloater } from '../fx/floaters.mjs'
import { addLight } from '../fx/lights.mjs'
import { SOOT_COLOR, SPARK_COLORS, fxGlyph } from '../fx/palette.mjs'
import { countParticles, spawnParticle } from '../fx/particles.mjs'
import { emit } from '../game/events.mjs'
import { localPlayer } from '../game/teams.mjs'
import { TILE } from '../world/map.mjs'

const BAR_FG = 0xe0e0e0
const BAR_LABEL_FG = 0xffd080
const BAR_BG = 0x303848

const ENGINE_PARTICLES = 100
const ENGINE_SPEED_MIN = 4
const ENGINE_SPEED_MAX = 12
const ENGINE_LIFE_MIN = 0.5
const ENGINE_LIFE_MAX = 1.0
const ENGINE_LIGHT = { radius: 6, color: 0xffd080, intensity: 1, life: 1.0 }
const ENGINE_FLOATER = { text: 'TEST', color: 0xffffff, life: 0.8 }
const IGNITE_SECONDS = 3
const SHOT_WEAPON = 'rifle'
const SANDBOX_DAMAGE = 19

// 키 → 이름 · 이벤트 type · 필드(architecture.md 5절 표). 0 번은 이벤트 없이 아래 spawnEngineTest 가 한다.
const death = (cause) => (game, at) => ({ id: 0, kind: 'enemy', entityType: 'rusher', x: at.x, y: at.y, angle: at.angle, cause, killerId: localPlayer(game).id })
const shotFrom = (game, at) => {
  const player = localPlayer(game)
  return { x: player.x, y: player.y, angle: at.angle, weapon: SHOT_WEAPON, ownerId: player.id }
}
const SLOTS = [
  { name: 'engine' },
  { name: 'shot', type: 'shot', fields: shotFrom },
  { name: 'bulletHitWall', type: 'bulletHitWall', fields: (game, at) => ({ x: at.x, y: at.y, angle: at.angle, tx: at.tx, ty: at.ty, tile: TILE.WALL }) },
  { name: 'damage', type: 'damage', fields: (game, at) => ({ targetId: 0, amount: SANDBOX_DAMAGE, x: at.x, y: at.y, angle: at.angle, cause: 'bullet' }) },
  { name: 'death(bullet)', type: 'death', fields: death('bullet') },
  { name: 'death(explosion)', type: 'death', fields: death('explosion') },
  { name: 'explosion(R 7)', type: 'explosion', fields: (game, at) => ({ x: at.x, y: at.y, radius: 7, power: 0.8, sourceId: 0, ordnanceId: 0 }) },
  { name: 'ignite', type: 'ignite', fields: (game, at) => ({ tx: at.tx, ty: at.ty, until: game.time + IGNITE_SECONDS }) },
  { name: 'pickup', type: 'pickup', fields: (game, at) => ({ item: 'weapon', label: SHOT_WEAPON, x: at.x, y: at.y }) },
  { name: 'tileDestroyed', type: 'tileDestroyed', fields: (game, at) => ({ tx: at.tx, ty: at.ty, tile: TILE.CRATE }) },
]

const spawnEngineTest = (game, x, y) => {
  const { fx } = game
  const glyphs = fxGlyph(game, 'spark')
  for (let i = 0; i < ENGINE_PARTICLES; i++) {
    const angle = fx.rng() * Math.PI * 2
    const speed = ENGINE_SPEED_MIN + fx.rng() * (ENGINE_SPEED_MAX - ENGINE_SPEED_MIN)
    spawnParticle(fx.particles, {
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: ENGINE_LIFE_MIN + fx.rng() * (ENGINE_LIFE_MAX - ENGINE_LIFE_MIN),
      glyphs,
      colors: SPARK_COLORS,
      collide: 'bounce',
      layer: 'high',
    })
  }
  const { tx, ty } = cellOf(x, y)
  addDecal(fx.decals, tx, ty, { color: SOOT_COLOR, strength: 1, mode: 'max' })
  addLight(fx.lights, { x, y, ...ENGINE_LIGHT })
  addFloater(fx.floaters, { x, y, ...ENGINE_FLOATER })
}

export const updateSandbox = (game) => {
  const { controls, sandbox } = game
  const player = localPlayer(game)
  if (controls.sandboxDigit != null) sandbox.digit = Number(controls.sandboxDigit)
  if (!controls.sandboxClick) return
  const x = controls.aimX
  const y = controls.aimY
  if (sandbox.digit == 0) {
    spawnEngineTest(game, x, y)
    return
  }
  const { tx, ty } = cellOf(x, y)
  const at = { x, y, tx, ty, angle: angleTo(player.x, player.y, x, y) }
  const slot = SLOTS[sandbox.digit]
  emit(game, slot.type, slot.fields(game, at))
}

// 맨 위 줄(HUD 위 줄을 덮는다): 고른 키 · 이벤트 이름 · 파티클 수
export const drawSandbox = (game, screen) => {
  const { view, sandbox, fx } = game
  const y = view.top - 1
  screen.fill(view.left, y, view.cols, 1, ' ', BAR_FG, BAR_BG)
  let x = view.left + 1
  x += screen.text(x, y, 'sandbox', BAR_LABEL_FG, BAR_BG) + 1
  x += screen.text(x, y, `key ${sandbox.digit}`, BAR_FG, BAR_BG) + 2
  x += screen.text(x, y, SLOTS[sandbox.digit].name, BAR_FG, BAR_BG) + 2
  screen.text(x, y, `particles ${countParticles(fx.particles)}`, BAR_FG, BAR_BG)
}
