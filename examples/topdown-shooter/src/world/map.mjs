// 맵 읽기 · 타일 질의 · 원 충돌 · 광선 검사 · 타일 피해(world.md 3절).
// 타일 (tx, ty) 의 범위는 x ∈ [tx, tx+1), y ∈ [2ty, 2ty+2) 다(world.md 1절). 칸 하나가 타일 하나다.

import { ASPECT, cellOf, tileCenter } from '../core/units.mjs'
import { emit } from '../game/events.mjs'
import { queueExplosion } from '../game/explosions.mjs'

export const TILE = { WALL: 1, BRICK: 2, CRATE: 3, BARREL: 4, FLOOR: 5, GRASS: 6, WATER: 7, RUBBLE: 8, SANDBAG: 9 }

// 타일 번호 → { move: 이동을 막는가, shot: 총알 · 폭발 · 시야를 막는가, hp, becomes: 부서진 뒤 타일 }(world.md 2절 표, D-60).
// blocksMove · blocksShot · damageTile 이 모두 이 표 하나에서 만든 배열을 읽는다.
const TILE_SPECS = {
  [TILE.WALL]: { move: true, shot: true, hp: 0 },
  [TILE.BRICK]: { move: true, shot: true, hp: 60, becomes: TILE.RUBBLE },
  [TILE.CRATE]: { move: true, shot: true, hp: 30, becomes: TILE.RUBBLE },
  [TILE.BARREL]: { move: true, shot: true, hp: 20, becomes: TILE.FLOOR },
  [TILE.FLOOR]: { move: false, shot: false, hp: 0 },
  [TILE.GRASS]: { move: false, shot: false, hp: 0 },
  [TILE.WATER]: { move: false, shot: false, hp: 0 },
  [TILE.RUBBLE]: { move: false, shot: false, hp: 0 },
  [TILE.SANDBAG]: { move: false, shot: true, hp: 150, becomes: TILE.RUBBLE },
}

// world.md 2절 글자표. 체력 · 부서진 뒤 타일은 TILE_SPECS 가 갖는다.
const CHARS = {
  '#': { tile: TILE.WALL },
  '=': { tile: TILE.BRICK },
  x: { tile: TILE.CRATE },
  o: { tile: TILE.BARREL },
  n: { tile: TILE.SANDBAG },
  '.': { tile: TILE.FLOOR },
  ',': { tile: TILE.GRASS },
  '~': { tile: TILE.WATER },
  ':': { tile: TILE.RUBBLE },
  '+': { tile: TILE.FLOOR, mark: 'start' },
  S: { tile: TILE.FLOOR, mark: 'enemy' },
  W: { tile: TILE.FLOOR, mark: 'weapon' },
}

// 타일 번호로 찾는 배열(0 번은 쓰지 않는다)
const TILE_COUNT = Math.max(...Object.keys(TILE_SPECS).map(Number)) + 1
const MOVE_BLOCKED = new Uint8Array(TILE_COUNT)
const SHOT_BLOCKED = new Uint8Array(TILE_COUNT)
const BECOMES = new Uint8Array(TILE_COUNT)
for (const [tile, spec] of Object.entries(TILE_SPECS)) {
  MOVE_BLOCKED[tile] = spec.move ? 1 : 0
  SHOT_BLOCKED[tile] = spec.shot ? 1 : 0
  BECOMES[tile] = spec.becomes ?? 0
}

const BARREL_BLAST = { radius: 6, damage: 80, power: 0.8, sourceId: 0, delay: 0.12 }
const WATER_SPEED = 0.6
// 한 번에 움직이는 거리의 상한(world.md 3절). 얇은 벽을 건너뛰지 않게 한다.
const MAX_STEP = 0.4
const SEARCH_ITERATIONS = 12
// 닿은 타일을 찾을 때 반경에 더하는 여유. slide 의 이분 탐색이 멈춘 자리는 반경보다 조금 떨어져 있다
const CONTACT_MARGIN = 0.01

// 바닥 무늬 값: 좌표 해시(시드를 쓰지 않으므로 같은 맵은 늘 같은 무늬다)
const variantOf = (tx, ty) => {
  let h = Math.imul(tx, 0x9e3779b1) ^ Math.imul(ty, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  return (h ^ (h >>> 12)) & 255
}

export const loadMap = (text) => {
  const lines = text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))
  if (lines.length > 0 && lines[lines.length - 1] == '') lines.pop()
  if (lines.length == 0) throw new Error('맵이 비어 있다')
  const w = lines[0].length
  const h = lines.length
  const tiles = new Uint8Array(w * h)
  const hp = new Int16Array(w * h)
  const variant = new Uint8Array(w * h)
  const enemySpawns = []
  const weaponSpawns = []
  let start = null
  for (let ty = 0; ty < h; ty++) {
    const line = lines[ty]
    if (line.length != w) throw new Error(`맵 ${ty + 1}행의 길이가 ${line.length} 이다(첫 행은 ${w})`)
    for (let tx = 0; tx < w; tx++) {
      const spec = CHARS[line[tx]]
      if (!spec) throw new Error(`맵 ${ty + 1}행 ${tx + 1}열: 글자표에 없는 글자 '${line[tx]}'`)
      const i = ty * w + tx
      tiles[i] = spec.tile
      hp[i] = TILE_SPECS[spec.tile].hp
      variant[i] = variantOf(tx, ty)
      if (spec.mark == 'start') {
        if (start) throw new Error(`맵 ${ty + 1}행 ${tx + 1}열: 시작 '+' 가 둘 이상이다`)
        start = tileCenter(tx, ty)
      }
      if (spec.mark == 'enemy') enemySpawns.push(tileCenter(tx, ty))
      if (spec.mark == 'weapon') weaponSpawns.push(tileCenter(tx, ty))
    }
  }
  if (!start) throw new Error("맵에 시작 '+' 가 없다")
  return { w, h, tiles, hp, variant, start, enemySpawns, weaponSpawns }
}

export const tileAt = (map, tx, ty) => {
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return TILE.WALL
  return map.tiles[ty * map.w + tx]
}

export const blocksMove = (map, tx, ty) => MOVE_BLOCKED[tileAt(map, tx, ty)] == 1

export const blocksShot = (map, tx, ty) => SHOT_BLOCKED[tileAt(map, tx, ty)] == 1

// 엄폐 타일: 총알은 막고 이동은 막지 않는다(world.md 2절 「엄폐 타일」).
const isCover = (map, tx, ty) => blocksShot(map, tx, ty) && !blocksMove(map, tx, ty)

// 원이 막는 타일 하나라도 파고드는가. 닿기만 한 것(거리 == r)은 겹침이 아니다.
const overlaps = (map, x, y, r) => {
  const tx0 = Math.floor(x - r)
  const tx1 = Math.floor(x + r)
  const ty0 = Math.floor((y - r) / ASPECT)
  const ty1 = Math.floor((y + r) / ASPECT)
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      if (!blocksMove(map, tx, ty)) continue
      const nx = Math.min(Math.max(x, tx), tx + 1)
      const ny = Math.min(Math.max(y, ty * ASPECT), ty * ASPECT + ASPECT)
      const ex = x - nx
      const ey = y - ny
      if (ex * ex + ey * ey < r * r) return true
    }
  }
  return false
}

// 한 축으로 d 만큼 가려 한다. 막히면 겹치지 않는 가장 먼 곳까지만 간다(이분 탐색).
const slide = (map, x, y, r, d, axis) => {
  if (d == 0) return { value: axis == 0 ? x : y, hit: false }
  const at = (t) => (axis == 0 ? overlaps(map, x + d * t, y, r) : overlaps(map, x, y + d * t, r))
  const base = axis == 0 ? x : y
  if (!at(1)) return { value: base + d, hit: false }
  let lo = 0
  let hi = 1
  for (let i = 0; i < SEARCH_ITERATIONS; i++) {
    const mid = (lo + hi) / 2
    if (at(mid)) hi = mid
    else lo = mid
  }
  return { value: base + d * lo, hit: true }
}

// 시작부터 막는 타일을 파고든 원(맵을 읽은 뒤 놓인 자리 등)을 가장 가까운 점 반대쪽으로 밀어낸다.
const pushOut = (map, x, y, r) => {
  let px = x
  let py = y
  for (let n = 0; n < 8 && overlaps(map, px, py, r); n++) {
    const tx0 = Math.floor(px - r)
    const tx1 = Math.floor(px + r)
    const ty0 = Math.floor((py - r) / ASPECT)
    const ty1 = Math.floor((py + r) / ASPECT)
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        if (!blocksMove(map, tx, ty)) continue
        const nx = Math.min(Math.max(px, tx), tx + 1)
        const ny = Math.min(Math.max(py, ty * ASPECT), ty * ASPECT + ASPECT)
        const ex = px - nx
        const ey = py - ny
        const d2 = ex * ex + ey * ey
        if (d2 >= r * r) continue
        if (d2 == 0) {
          // 중심이 타일 안이다. 가장 가까운 면 밖으로 내보낸다.
          const left = px - tx
          const right = tx + 1 - px
          const up = py - ty * ASPECT
          const down = ty * ASPECT + ASPECT - py
          const m = Math.min(left, right, up, down)
          if (m == left) px = tx - r
          else if (m == right) px = tx + 1 + r
          else if (m == up) py = ty * ASPECT - r
          else py = ty * ASPECT + ASPECT + r
          continue
        }
        const d = Math.sqrt(d2)
        px = nx + (ex / d) * r
        py = ny + (ey / d) * r
      }
    }
  }
  return { x: px, y: py }
}

// 원이 닿아 있는 막는 타일 가운데 가장 가까운 점에서 원 중심으로 향하는 단위 벡터. 닿은 타일이 없으면 null.
// 면에 닿았으면 축 방향이고, 모서리에 닿았으면 비스듬하다.
const contactNormal = (map, x, y, r) => {
  const reach = r + CONTACT_MARGIN
  let best = null
  let bestD2 = reach * reach
  for (let ty = Math.floor((y - reach) / ASPECT); ty <= Math.floor((y + reach) / ASPECT); ty++) {
    for (let tx = Math.floor(x - reach); tx <= Math.floor(x + reach); tx++) {
      if (!blocksMove(map, tx, ty)) continue
      const ex = x - Math.min(Math.max(x, tx), tx + 1)
      const ey = y - Math.min(Math.max(y, ty * ASPECT), ty * ASPECT + ASPECT)
      const d2 = ex * ex + ey * ey
      if (d2 == 0 || d2 >= bestD2) continue
      bestD2 = d2
      const d = Math.sqrt(d2)
      best = { x: ex / d, y: ey / d }
    }
  }
  return best
}

// 축마다 따로 움직여 벽을 따라 미끄러지게 하고, 막혀서 못 간 나머지는 닿은 점의 접선 방향으로 한 번 더 움직인다.
// 면에 닿으면 접선 성분이 다른 축의 이동과 같아 축 이동만 한 것과 같다. 타일 모서리에 닿으면 접선이 비스듬해
// 모서리를 돌아 나간다. 반경이 반 칸(0.5)보다 큰 원이 막힌 칸 옆 칸의 가운데를 따라가면 모서리에 걸리는데,
// 이 접선 이동이 없으면 그 자리에 멈춘다(흐름장을 따라가는 적이 드럼통 모서리에 걸려 웨이브가 끝나지 않았다).
export const moveCircle = (map, x, y, r, dx, dy) => {
  const start = overlaps(map, x, y, r) ? pushOut(map, x, y, r) : { x, y }
  let cx = start.x
  let cy = start.y
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / MAX_STEP))
  const sx = dx / steps
  const sy = dy / steps
  let hitX = false
  let hitY = false
  for (let i = 0; i < steps; i++) {
    const px = cx
    const py = cy
    const mx = slide(map, cx, cy, r, sx, 0)
    cx = mx.value
    if (mx.hit) hitX = true
    const my = slide(map, cx, cy, r, sy, 1)
    cy = my.value
    if (my.hit) hitY = true
    if (!mx.hit && !my.hit) continue
    const n = contactNormal(map, cx, cy, r)
    if (!n) continue
    const lx = sx - (cx - px)
    const ly = sy - (cy - py)
    const into = lx * n.x + ly * n.y
    if (into >= 0) continue
    cx = slide(map, cx, cy, r, lx - into * n.x, 0).value
    cy = slide(map, cx, cy, r, ly - into * n.y, 1).value
  }
  return { x: cx, y: cy, hitX, hitY }
}

// 시작점이 이동도 막는 타일 안이면 dist 0 으로 hit 다. 시작 칸이 엄폐 타일이면 그 칸은 건너뛴다(world.md 3절 「엄폐 타일 규칙」).
// 법선은 광선이 오는 쪽을 향한 축 방향 단위 벡터다. cover 는 멈춘 타일이 엄폐 타일인가다.
export const raycast = (map, x0, y0, x1, y1) => {
  const dx = x1 - x0
  const dy = y1 - y0
  const length = Math.hypot(dx, dy)
  const startCell = cellOf(x0, y0)
  if (blocksShot(map, startCell.tx, startCell.ty) && !isCover(map, startCell.tx, startCell.ty)) {
    const alongX = Math.abs(dx) >= Math.abs(dy)
    const nx = alongX && dx != 0 ? -Math.sign(dx) : 0
    const ny = alongX && dx != 0 ? 0 : dy != 0 ? -Math.sign(dy) : -1
    return { hit: true, x: x0, y: y0, tx: startCell.tx, ty: startCell.ty, dist: 0, nx, ny, cover: false }
  }
  const endCell = cellOf(x1, y1)
  // 타일 단위 좌표(u = x, v = y / 2)에서 DDA 를 돈다. 매개변수 t 는 0 ~ 1 이다.
  const du = dx
  const dv = dy / ASPECT
  const stepU = du > 0 ? 1 : -1
  const stepV = dv > 0 ? 1 : -1
  const tDeltaU = du == 0 ? Infinity : Math.abs(1 / du)
  const tDeltaV = dv == 0 ? Infinity : Math.abs(1 / dv)
  const u0 = x0
  const v0 = y0 / ASPECT
  let tx = startCell.tx
  let ty = startCell.ty
  let tMaxU = du == 0 ? Infinity : ((du > 0 ? tx + 1 - u0 : u0 - tx) * tDeltaU)
  let tMaxV = dv == 0 ? Infinity : ((dv > 0 ? ty + 1 - v0 : v0 - ty) * tDeltaV)
  for (;;) {
    let t
    let nx = 0
    let ny = 0
    if (tMaxU < tMaxV) {
      t = tMaxU
      tMaxU += tDeltaU
      tx += stepU
      nx = -stepU
    } else {
      t = tMaxV
      tMaxV += tDeltaV
      ty += stepV
      ny = -stepV
    }
    // 선분이 이 타일 경계에 닿기 전에 끝났다(길이 0 이면 tMax 가 둘 다 Infinity 라 여기서 끝난다)
    if (t > 1) break
    if (blocksShot(map, tx, ty)) {
      return { hit: true, x: x0 + dx * t, y: y0 + dy * t, tx, ty, dist: length * t, nx, ny, cover: isCover(map, tx, ty) }
    }
  }
  return { hit: false, x: x1, y: y1, tx: endCell.tx, ty: endCell.ty, dist: length, nx: 0, ny: 0, cover: false }
}

// 끝점의 칸이 엄폐 타일이면 그 칸에서 멈춘 것은 막힌 것이 아니다(그 칸 안의 개체를 본다).
export const lineOfSight = (map, x0, y0, x1, y1) => {
  const wall = raycast(map, x0, y0, x1, y1)
  return !wall.hit || coverHolds(wall, x1, y1)
}

// wall 은 raycast 결과. 그 엄폐 타일 안의 점 (x, y) 는 그 사격에 맞는다.
export const coverHolds = (wall, x, y) => {
  if (!wall.cover) return false
  const { tx, ty } = cellOf(x, y)
  return tx == wall.tx && ty == wall.ty
}

// 체력이 있는 타일(벽돌 · 상자 · 드럼통 · 모래주머니)만 깎인다. 체력 0 이하가 되는 한 번만 부서진다.
export const damageTile = (game, tx, ty, amount) => {
  const { map } = game
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return
  const i = ty * map.w + tx
  const tile = map.tiles[i]
  const becomes = BECOMES[tile]
  if (becomes == 0) return
  map.hp[i] -= amount
  if (map.hp[i] > 0) return
  map.hp[i] = 0
  map.tiles[i] = becomes
  emit(game, 'tileDestroyed', { tx, ty, tile })
  if (tile == TILE.BARREL) {
    const c = tileCenter(tx, ty)
    queueExplosion(game, { x: c.x, y: c.y, ...BARREL_BLAST })
  }
}

export const speedFactor = (map, x, y) => {
  const { tx, ty } = cellOf(x, y)
  return tileAt(map, tx, ty) == TILE.WATER ? WATER_SPEED : 1
}
