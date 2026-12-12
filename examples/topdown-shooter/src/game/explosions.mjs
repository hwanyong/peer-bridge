// 폭발 피해 · 연쇄 · 타일 파괴 · 화재 타일(gameplay.md 9절).
// map.mjs 가 이 모듈의 queueExplosion 을 import 하고 이 모듈도 map.mjs 를 import 한다(순환).
// 두 모듈 모두 최상위 코드에서 상대의 export 를 읽지 않고 함수 안에서만 부르므로 동작한다.

import { cellOf, tileCenter, ASPECT } from '../core/units.mjs'
import { blocksShot, damageTile, lineOfSight, tileAt, TILE } from '../world/map.mjs'
import { applyDamage } from './damage.mjs'
import { emit } from './events.mjs'
import { combatants } from './teams.mjs'

const FALLOFF = 0.75
const SELF_DAMAGE_SCALE = 0.5
const KNOCKBACK_SPEED = 30
const TILE_DAMAGE_RANGE = 0.6
const FIRE_RANGE = 0.5
const FIRE_CHANCE = 0.3
const FIRE_SECONDS = 3
const FIRE_DPS = 12
// 불 피해는 매 틱이 아니라 15틱(0.25초)마다 3 씩 준다. 매 틱 0.2 씩 주면 damage 이벤트가 초당 60번 나와
// 효과(떠오르는 글자)가 이벤트마다 생긴다. 주기는 game.tick 으로 정하므로 따로 상태를 두지 않는다.
const FIRE_DAMAGE_EVERY_TICKS = 15
const TICKS_PER_SECOND = 60
// 남은 지연을 빼고 더하며 생기는 부동소수 오차로 한 틱 늦게 터지지 않게 이만큼 남은 지연은 다한 것으로 본다
const DELAY_EPSILON = 1e-9

export const queueExplosion = (game, { x, y, radius, damage, power, sourceId, ordnanceId = 0, delay = 0 }) => {
  game.pendingExplosions.push({ x, y, radius, damage, power, sourceId, ordnanceId, delay })
}

// 벽 · 물 타일이 아니면 불을 붙인다(바닥 · 풀 · 잔해).
export const igniteTile = (game, tx, ty, duration) => {
  const { map } = game
  if (blocksShot(map, tx, ty) || tileAt(map, tx, ty) == TILE.WATER) return
  const until = game.time + duration
  const fire = game.fires.find((f) => f.tx == tx && f.ty == ty)
  if (fire) fire.until = Math.max(fire.until, until)
  else game.fires.push({ tx, ty, until })
  emit(game, 'ignite', { tx, ty, until: fire ? fire.until : until })
}

const hurtEntities = (game, e) => {
  // 폭발은 편과 상관없이 반경 안의 모두를 맞힌다(gameplay.md 9절 · 10절)
  for (const target of combatants(game)) {
    if (!target.alive) continue
    const d = Math.hypot(target.x - e.x, target.y - e.y)
    if (d >= e.radius) continue
    if (!lineOfSight(game.map, e.x, e.y, target.x, target.y)) continue
    // 자기 폭발은 플레이어만이 아니라 모든 개체에 50%(D-65). 드럼통은 sourceId 0 이라 누구의 것도 아니다
    const own = e.sourceId == target.id
    const amount = e.damage * (1 - (FALLOFF * d) / e.radius) * (own ? SELF_DAMAGE_SCALE : 1)
    const angle = d == 0 ? 0 : Math.atan2(target.y - e.y, target.x - e.x)
    const knockback = KNOCKBACK_SPEED * e.power * (1 - d / e.radius)
    applyDamage(game, target, amount, { x: target.x, y: target.y, angle, cause: 'explosion', sourceId: e.sourceId, knockback })
  }
}

// 타일 중심이 range 안인 타일마다 visit(tx, ty)
const forTilesWithin = (e, range, visit) => {
  const tx0 = Math.floor(e.x - range)
  const tx1 = Math.floor(e.x + range)
  const ty0 = Math.floor((e.y - range) / ASPECT)
  const ty1 = Math.floor((e.y + range) / ASPECT)
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const c = tileCenter(tx, ty)
      if (Math.hypot(c.x - e.x, c.y - e.y) <= range) visit(tx, ty)
    }
  }
}

const detonate = (game, e) => {
  emit(game, 'explosion', { x: e.x, y: e.y, radius: e.radius, power: e.power, sourceId: e.sourceId, ordnanceId: e.ordnanceId })
  hurtEntities(game, e)
  // 드럼통이 부서지면 damageTile 이 queueExplosion(delay 0.12)을 불러 다음 틱부터 지연을 센다
  forTilesWithin(e, e.radius * TILE_DAMAGE_RANGE, (tx, ty) => damageTile(game, tx, ty, e.damage))
  forTilesWithin(e, e.radius * FIRE_RANGE, (tx, ty) => {
    if (game.rng() < FIRE_CHANCE) igniteTile(game, tx, ty, FIRE_SECONDS)
  })
}

const burnEntities = (game) => {
  if (game.fires.length == 0 || game.tick % FIRE_DAMAGE_EVERY_TICKS != 0) return
  const burning = new Set(game.fires.map((f) => f.ty * game.map.w + f.tx))
  const amount = (FIRE_DPS * FIRE_DAMAGE_EVERY_TICKS) / TICKS_PER_SECOND
  for (const target of combatants(game)) {
    if (!target.alive) continue
    const { tx, ty } = cellOf(target.x, target.y)
    if (!burning.has(ty * game.map.w + tx)) continue
    applyDamage(game, target, amount, { x: target.x, y: target.y, angle: 0, cause: 'fire', sourceId: 0 })
  }
}

export const updateExplosions = (game, dt) => {
  const pending = game.pendingExplosions
  const ready = []
  let kept = 0
  for (const e of pending) {
    e.delay -= dt
    if (e.delay <= DELAY_EPSILON) ready.push(e)
    else pending[kept++] = e
  }
  pending.length = kept
  // 터지는 동안 생긴 연쇄 폭발은 pendingExplosions 뒤에 붙고 다음 틱부터 센다
  for (const e of ready) detonate(game, e)

  let alive = 0
  for (const f of game.fires) if (f.until > game.time) game.fires[alive++] = f
  game.fires.length = alive
  burnEntities(game)
}
