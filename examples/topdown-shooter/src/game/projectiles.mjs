// 총알 · 관통탄 · 화염 입자의 이동과 명중(gameplay.md 4절).
// projectile = { kind: 'bullet' | 'flame', x, y, vx, vy, damage, ownerId, team, life, cause, hitIds, trail, color }
// 사거리는 life 로 센다(fireWeapon 이 life = 사거리 / 탄속 으로 둔다).

import { WEAPONS } from '../data/weapons.mjs'
import { cellOf } from '../core/units.mjs'
import { damageTile, raycast, tileAt } from '../world/map.mjs'
import { applyDamage } from './damage.mjs'
import { emit } from './events.mjs'
import { coverTargets } from './ballistics.mjs'
import { igniteTile } from './explosions.mjs'
import { hostilesOf, localPlayer } from './teams.mjs'

const KNOCKBACK = 4
const TRAIL_LENGTH = 3
const FLAMER = WEAPONS.byId.get('flamer')

// 선분 (x0, y0) + t (dx, dy), t ∈ [0, 1] 이 원과 처음 만나는 t. 만나지 않으면 -1. 시작점이 원 안이면 0.
const segmentCircleT = (x0, y0, dx, dy, cx, cy, r) => {
  const fx = x0 - cx
  const fy = y0 - cy
  const c = fx * fx + fy * fy - r * r
  if (c <= 0) return 0
  const a = dx * dx + dy * dy
  if (a == 0) return -1
  const b = 2 * (fx * dx + fy * dy)
  const disc = b * b - 4 * a * c
  if (disc < 0) return -1
  const t = (-b - Math.sqrt(disc)) / (2 * a)
  return t >= 0 && t <= 1 ? t : -1
}

// 선분이 tMax 보다 앞에서 만나는 살아 있는 상대 편 개체를 가까운 차례로 낸다. 같은 편끼리는 맞히지 않는다(gameplay.md 10절).
const hitsAlong = (game, team, x0, y0, dx, dy, tMax, skipIds) => {
  const hits = []
  for (const target of hostilesOf(game, team)) {
    if (skipIds.has(target.id)) continue
    const t = segmentCircleT(x0, y0, dx, dy, target.x, target.y, target.radius)
    if (t >= 0 && t < tMax) hits.push({ target, t })
  }
  return hits.sort((a, b) => a.t - b.t)
}

const hitWall = (game, x, y, angle, tx, ty, damage) => {
  emit(game, 'bulletHitWall', { x, y, angle, tx, ty, tile: tileAt(game.map, tx, ty) })
  damageTile(game, tx, ty, damage)
}

// 명중 통계는 이 터미널의 플레이어(localPlayer)가 쏜 탄만, 탄 하나당 한 번 센다(hitIds 가 비어 있을 때가 그 탄의 첫 명중이다).
// 클라이언트마다 값이 다르므로 상태 hash 에 넣지 않는다(network.md 9절).
const strike = (game, p, target, x, y, angle) => {
  if (p.ownerId == localPlayer(game).id && p.hitIds.size == 0) game.stats.shotsHit += 1
  p.hitIds.add(target.id)
  applyDamage(game, target, p.damage, { x, y, angle, cause: p.cause, sourceId: p.ownerId, knockback: KNOCKBACK })
}

// 한 틱 움직인다. 남겨 둘 탄이면 true.
const stepProjectile = (game, p, dt) => {
  const step = Math.min(dt, p.life)
  const dx = p.vx * step
  const dy = p.vy * step
  const length = Math.hypot(dx, dy)
  const wall = raycast(game.map, p.x, p.y, p.x + dx, p.y + dy)
  const wallT = !wall.hit ? Infinity : length == 0 ? 0 : wall.dist / length
  const angle = Math.atan2(p.vy, p.vx)
  const hits = hitsAlong(game, p.team, p.x, p.y, dx, dy, Math.min(wallT, 1 + Number.EPSILON), p.hitIds)
  if (p.kind == 'bullet' && hits.length > 0) {
    const { target, t } = hits[0]
    strike(game, p, target, p.x + dx * t, p.y + dy * t, angle)
    return false
  }
  // 화염은 지나가며 선분 위의 개체를 하나씩 한 번만 맞힌다
  for (const { target, t } of hits) strike(game, p, target, p.x + dx * t, p.y + dy * t, angle)
  if (wall.hit) {
    // 엄폐 타일 안의 상대 편 개체: 총알은 벽 앞에서 맞은 개체가 없을 때 첫 개체만, 화염은 모두 맞는다
    const inside = coverTargets(hostilesOf(game, p.team), wall, p.hitIds)
    if (p.kind == 'flame') for (const target of inside) strike(game, p, target, wall.x, wall.y, angle)
    else if (inside.length > 0) strike(game, p, inside[0], wall.x, wall.y, angle)
    else hitWall(game, wall.x, wall.y, angle, wall.tx, wall.ty, p.damage)
    return false
  }
  p.trail.push({ x: p.x, y: p.y })
  if (p.trail.length > TRAIL_LENGTH) p.trail.shift()
  p.x += dx
  p.y += dy
  p.life -= step
  if (p.life > 0) return true
  // 화염 입자가 수명을 다한 자리의 바닥에 불이 붙을 수 있다. 벽 · 물은 igniteTile 이 거른다
  if (p.kind == 'flame' && game.rng() < FLAMER.igniteChance) {
    const { tx, ty } = cellOf(p.x, p.y)
    igniteTile(game, tx, ty, FLAMER.igniteSeconds)
  }
  return false
}

export const updateProjectiles = (game, dt) => {
  const list = game.projectiles
  let kept = 0
  for (const p of list) if (stepProjectile(game, p, dt)) list[kept++] = p
  list.length = kept
}

// 관통탄(저격소총): 탄을 만들지 않고 그 자리에서 광선으로 맞힌다. 개체를 pierce 명까지 꿰뚫고
// 하나 꿰뚫을 때마다 피해에 falloff 를 곱한다. 마지막으로 꿰뚫은 개체 또는 벽 · 사거리 끝을 끝점으로 돌려준다.
export const traceRail = (game, { x, y, angle, range, damage, pierce, falloff, ownerId, team }) => {
  const dx = Math.cos(angle) * range
  const dy = Math.sin(angle) * range
  const wall = raycast(game.map, x, y, x + dx, y + dy)
  const wallT = wall.hit ? wall.dist / range : 1 + Number.EPSILON
  const hits = hitsAlong(game, team, x, y, dx, dy, wallT, new Set()).slice(0, pierce)
  const struck = hits.map(({ target, t }) => ({ target, x: x + dx * t, y: y + dy * t }))
  // 엄폐 타일에서 멈췄으면 벽 앞의 개체 뒤에 그 칸의 개체를 이어 붙여 남은 관통 수만큼 맞힌다
  if (wall.hit && struck.length < pierce) {
    const inside = coverTargets(hostilesOf(game, team), wall, new Set(hits.map((h) => h.target.id)))
    for (const target of inside) struck.push({ target, x: wall.x, y: wall.y })
  }
  const pierced = struck.slice(0, pierce)
  let amount = damage
  for (const { target, x: hx, y: hy } of pierced) {
    applyDamage(game, target, amount, { x: hx, y: hy, angle, cause: 'rail', sourceId: ownerId, knockback: KNOCKBACK })
    amount *= falloff
  }
  if (ownerId == localPlayer(game).id && pierced.length > 0) game.stats.shotsHit += 1
  if (pierced.length == pierce) {
    const last = pierced[pierced.length - 1]
    return { endX: last.x, endY: last.y }
  }
  if (wall.hit) hitWall(game, wall.x, wall.y, angle, wall.tx, wall.ty, damage)
  return { endX: wall.x, endY: wall.y }
}
