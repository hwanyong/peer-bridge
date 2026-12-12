// 탄도 계산(aim.md 1절). 실제 비행(ordnance.mjs)과 미리보기(render/aim.mjs)가 함께 쓴다.
// 한 틱을 진행하는 함수(stepGrenade · stepRocket)는 이 파일에 하나씩만 둔다. 미리보기가 따로 계산하면 둘이 어긋난다.

import { clamp } from '../core/vec.mjs'
import { coverHolds, raycast } from '../world/map.mjs'
import { hostilesOf } from './teams.mjs'

export const GRENADE = {
  gravity: 60,
  fuse: 2.0,
  maxRange: 40,
  groundBounce: 0.35,
  groundFriction: 0.5,
  rollDecel: 25,
  wallBounce: 0.5,
  restSpeed: 0.5,
}

const ROCKET = { speed: 45, range: 80, radius: 0.4 }

// 수류탄 폭발(gameplay.md 9절 「폭발 원인」 표). 실제 폭발(ordnance.mjs)과 반경 미리보기(render/aim.mjs)가 함께 읽는다.
export const GRENADE_BLAST = { radius: 7, damage: 100, power: 0.9 }

const TICK = 1 / 60
const FUSE_TICKS = Math.round(GRENADE.fuse * 60)
const START_Z = 0.5
// 이 세로 속력보다 약하게 튕기면 굴러가기 시작한다(aim.md 1절)
const ROLL_VZ = 2
const MIN_FLIGHT = 0.35
const MAX_FLIGHT = 1.1
const FLIGHT_SPEED = 32
const SOLVE_ITERATIONS = 12
// 수평 속력 배율의 탐색 상한. 배율 2 면 공중 비행만으로 목표 거리의 2배를 가므로 답이 늘 이 안에 있다
const SOLVE_MAX_SCALE = 2
const PREDICT_POINT_EVERY = 3
// 폭발 · 명중 지점을 벽 면에서 이만큼 비행 방향 반대로 물린다. 벽 면 위의 점은 cellOf 가 벽 타일을 내서
// 그 점에서 시작한 lineOfSight 가 늘 거짓이 되기 때문이다.
const SURFACE_BACKOFF = 0.05

const grenadeAt = (x, y, { vx, vy, vz }) => ({ x, y, z: START_Z, vx, vy, vz, rolling: false, ticksLeft: FUSE_TICKS })

// 높이 · 세로 속도 · 굴러가기 감속. 바닥에 튕기면 true.
const stepVertical = (g, dt) => {
  if (g.rolling) {
    const speed = Math.hypot(g.vx, g.vy)
    const next = speed - GRENADE.rollDecel * dt
    if (next < GRENADE.restSpeed) {
      g.vx = 0
      g.vy = 0
      return false
    }
    g.vx *= next / speed
    g.vy *= next / speed
    return false
  }
  g.vz -= GRENADE.gravity * dt
  g.z += g.vz * dt
  if (g.z > 0) return false
  g.z = 0
  g.vz = -g.vz * GRENADE.groundBounce
  g.vx *= GRENADE.groundFriction
  g.vy *= GRENADE.groundFriction
  if (Math.abs(g.vz) < ROLL_VZ) {
    g.rolling = true
    g.vz = 0
  }
  return true
}

// map 이 null 이면 벽이 없는 것으로 본다(solveThrow 의 탐색).
// 다음 위치만 보지 않고 지금 위치에서 다음 위치까지 raycast 한다. 대각선으로 벽 모서리를 건너뛰지 않게 한다.
// 벽에 맞은 틱은 제자리에 머물고 반사한 속도로 다음 틱에 움직인다.
export const stepGrenade = (map, g, dt) => {
  const ground = stepVertical(g, dt)
  const nx = g.x + g.vx * dt
  const ny = g.y + g.vy * dt
  if (nx == g.x && ny == g.y) return ground ? 'ground' : null
  const wall = map ? raycast(map, g.x, g.y, nx, ny) : null
  if (!wall || !wall.hit) {
    g.x = nx
    g.y = ny
    return ground ? 'ground' : null
  }
  const reflectBoth = wall.nx == 0 && wall.ny == 0
  if (reflectBoth || wall.nx != 0) g.vx = -g.vx
  if (reflectBoth || wall.ny != 0) g.vy = -g.vy
  g.vx *= GRENADE.wallBounce
  g.vy *= GRENADE.wallBounce
  return 'wall'
}

// 한 틱의 차례(aim.md 1절): step → ticksLeft 1 줄임. 실제 비행(ordnance.mjs)도 같은 차례를 따른다.
const runFuse = (map, g, onTick) => {
  for (let n = 1; g.ticksLeft > 0; n++) {
    const bounced = stepGrenade(map, g, TICK)
    g.ticksLeft -= 1
    if (onTick) onTick(n, bounced)
  }
}

const solveThrow = (map, x, y, tx, ty) => {
  const dx = tx - x
  const dy = ty - y
  const full = Math.hypot(dx, dy)
  const d = Math.min(full, GRENADE.maxRange)
  const flight = clamp(d / FLIGHT_SPEED, MIN_FLIGHT, MAX_FLIGHT)
  const vz = (GRENADE.gravity * flight) / 2
  if (d == 0) return { vx: 0, vy: 0, vz }
  const ux = dx / full
  const uy = dy / full
  const base = d / flight
  // 터지는 점까지의 거리는 수평 속력에 대해 단조 증가한다(세로 운동 · 튕김 시각이 수평 속력과 무관하다)
  const reachAt = (k) => {
    const g = grenadeAt(0, 0, { vx: base * k, vy: 0, vz })
    runFuse(null, g, null)
    return g.x
  }
  let lo = 0
  let hi = SOLVE_MAX_SCALE
  for (let i = 0; i < SOLVE_ITERATIONS; i++) {
    const mid = (lo + hi) / 2
    if (reachAt(mid) < d) lo = mid
    else hi = mid
  }
  const speed = (base * (lo + hi)) / 2
  return { vx: ux * speed, vy: uy * speed, vz }
}

export const newGrenade = (map, x, y, tx, ty) => grenadeAt(x, y, solveThrow(map, x, y, tx, ty))

export const predictGrenade = (map, x, y, tx, ty) => {
  const g = newGrenade(map, x, y, tx, ty)
  const points = []
  const bounces = []
  runFuse(map, g, (n, bounced) => {
    if (bounced) bounces.push({ x: g.x, y: g.y })
    if (n % PREDICT_POINT_EVERY == 0) points.push({ x: g.x, y: g.y, z: g.z, t: n * TICK })
  })
  return { points, bounces, endX: g.x, endY: g.y, fuse: GRENADE.fuse }
}

// 사격이 엄폐 타일 wall 에서 멈췄을 때 그 타일 안에 중심이 있는 살아 있는 개체(targets 중 skipIds 가 아닌 것)를
// 멈춘 점에서 가까운 차례로 낸다. 같으면 id 가 작은 차례다(world.md 3절 「엄폐 타일 규칙」). 총알 · 화염 · 관통탄 · 로켓이 함께 쓴다.
export const coverTargets = (targets, wall, skipIds) => {
  const inside = []
  for (const target of targets) {
    if (!target.alive || skipIds.has(target.id) || !coverHolds(wall, target.x, target.y)) continue
    inside.push({ target, d: Math.hypot(target.x - wall.x, target.y - wall.y) })
  }
  return inside.sort((a, b) => a.d - b.d || a.target.id - b.target.id).map((e) => e.target)
}

// 선분 위에서 원(중심 cx, cy, 반지름 rr)에 가장 가까운 점의 매개변수 t(0~1). 그 점이 원 밖이면 -1.
const closestHitT = (x0, y0, dx, dy, cx, cy, rr) => {
  const len2 = dx * dx + dy * dy
  const t = len2 == 0 ? 0 : clamp(((cx - x0) * dx + (cy - y0) * dy) / len2, 0, 1)
  const ex = x0 + dx * t - cx
  const ey = y0 + dy * t - cy
  return ex * ex + ey * ey <= rr * rr ? t : -1
}

// r = { x, y, vx, vy, traveled, team, ownerId }. 한 틱 움직이고 맞은 것을 돌려준다. 맞으면 r 을 그 자리로 옮긴다.
export const stepRocket = (game, r, dt) => {
  const speed = Math.hypot(r.vx, r.vy)
  const step = Math.min(speed * dt, ROCKET.range - r.traveled)
  const ux = speed == 0 ? 0 : r.vx / speed
  const uy = speed == 0 ? 0 : r.vy / speed
  const dx = ux * step
  const dy = uy * step
  const wall = raycast(game.map, r.x, r.y, r.x + dx, r.y + dy)
  const wallT = !wall.hit ? Infinity : step == 0 ? 0 : wall.dist / step
  let best = null
  // 로켓 직격도 상대 편만 맞힌다(projectiles.mjs 와 같은 규칙, gameplay.md 10절)
  for (const target of hostilesOf(game, r.team)) {
    const t = closestHitT(r.x, r.y, dx, dy, target.x, target.y, target.radius + ROCKET.radius)
    if (t < 0 || t > wallT) continue
    if (!best || t < best.t) best = { t, kind: target.kind }
  }
  if (best) {
    r.x += dx * best.t
    r.y += dy * best.t
    r.traveled += step * best.t
    return { kind: best.kind, x: r.x, y: r.y }
  }
  if (wall.hit) {
    // 엄폐 타일 안의 상대 편 개체는 벽 면에서 물린 점에서 터지며 맞는다(맞은 개체가 없으면 타일이 맞는다)
    const inside = coverTargets(hostilesOf(game, r.team), wall, new Set())
    const back = Math.min(SURFACE_BACKOFF, wall.dist)
    r.x = wall.x - ux * back
    r.y = wall.y - uy * back
    r.traveled += wall.dist - back
    return { kind: inside.length > 0 ? inside[0].kind : 'wall', x: r.x, y: r.y }
  }
  r.x += dx
  r.y += dy
  r.traveled += step
  if (r.traveled >= ROCKET.range) return { kind: 'range', x: r.x, y: r.y }
  return null
}

// owner(플레이어)가 지금 쏠 로켓. 개체는 지금 위치로 본다(aim.md 1절).
export const predictRocket = (game, owner, angle) => {
  const { x, y } = owner
  const r = {
    x,
    y,
    vx: Math.cos(angle) * ROCKET.speed,
    vy: Math.sin(angle) * ROCKET.speed,
    traveled: 0,
    team: owner.team,
    ownerId: owner.id,
  }
  const points = [{ x, y }]
  for (;;) {
    const hit = stepRocket(game, r, TICK)
    points.push({ x: r.x, y: r.y })
    if (hit) return { points, endX: r.x, endY: r.y, hitKind: hit.kind }
  }
}
