// 플레이어까지의 흐름장(world.md 5절). 살아 있는 플레이어 타일 모두를 시작점으로 너비 우선 탐색해
// 타일마다 가장 가까운 플레이어까지의 걸음 수를 센다(network.md 3절).
// dist 는 플레이어 타일이 0, 닿을 수 없는(이동을 막는 타일 · 막힌 곳에 갇힌 타일) 타일이 -1 이다.
// queue 는 탐색 대기열이다. 갱신마다 새로 만들지 않도록 필드가 들고 있는다(모듈 최상위에 가변 상태를 두지 않는다).

import { cellOf, tileCenter } from '../core/units.mjs'
import { blocksMove } from './map.mjs'

const NEIGHBORS = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
]
const UNREACHED = -1

export const createFlowField = (map) => ({
  dist: new Int32Array(map.w * map.h),
  queue: new Int32Array(map.w * map.h),
  updatedAt: 0,
})

// (tx, ty) 에서 (tx + dx, ty + dy) 로 한 걸음 갈 수 있는가. 대각선은 두 옆 칸이 모두 비었을 때만 간다.
const canStep = (map, tx, ty, dx, dy) => {
  if (blocksMove(map, tx + dx, ty + dy)) return false
  if (dx == 0 || dy == 0) return true
  return !blocksMove(map, tx + dx, ty) && !blocksMove(map, tx, ty + dy)
}

export const updateFlowField = (game, field) => {
  const { map } = game
  const { dist, queue } = field
  dist.fill(UNREACHED)
  field.updatedAt = game.time
  let head = 0
  let tail = 0
  // 빠진(left) 플레이어는 alive 가 false 다(game/player.mjs removePlayer)
  for (const player of game.players) {
    if (!player.alive) continue
    const start = cellOf(player.x, player.y)
    if (blocksMove(map, start.tx, start.ty)) continue
    const startIndex = start.ty * map.w + start.tx
    if (dist[startIndex] != UNREACHED) continue
    dist[startIndex] = 0
    queue[tail++] = startIndex
  }
  while (head < tail) {
    const index = queue[head++]
    const tx = index % map.w
    const ty = (index - tx) / map.w
    const next = dist[index] + 1
    for (const [dx, dy] of NEIGHBORS) {
      const nx = tx + dx
      const ny = ty + dy
      if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue
      const nIndex = ny * map.w + nx
      if (dist[nIndex] != UNREACHED || !canStep(map, tx, ty, dx, dy)) continue
      dist[nIndex] = next
      queue[tail++] = nIndex
    }
  }
}

// 이웃 중 dist 가 가장 작은 타일 가운데를 향한 월드 단위 벡터. 제자리이거나 닿을 수 없으면 { 0, 0 } 이다.
export const flowDirection = (field, map, x, y) => {
  const { tx, ty } = cellOf(x, y)
  if (tx < 0 || ty < 0 || tx >= map.w || ty >= map.h) return { dx: 0, dy: 0 }
  const here = field.dist[ty * map.w + tx]
  if (here <= 0) return { dx: 0, dy: 0 }
  let best = here
  let bestX = 0
  let bestY = 0
  for (const [dx, dy] of NEIGHBORS) {
    const nx = tx + dx
    const ny = ty + dy
    if (nx < 0 || ny < 0 || nx >= map.w || ny >= map.h) continue
    const d = field.dist[ny * map.w + nx]
    if (d == UNREACHED || d >= best || !canStep(map, tx, ty, dx, dy)) continue
    best = d
    bestX = nx
    bestY = ny
  }
  if (best == here) return { dx: 0, dy: 0 }
  const c = tileCenter(bestX, bestY)
  const vx = c.x - x
  const vy = c.y - y
  const length = Math.hypot(vx, vy)
  return length == 0 ? { dx: 0, dy: 0 } : { dx: vx / length, dy: vy / length }
}
