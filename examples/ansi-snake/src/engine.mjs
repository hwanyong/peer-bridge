// Deterministic snake simulation. One step() = one tick; the caller owns timing via getEffectiveTickMs().
import { getStage } from './stages.mjs'
import { ITEM_TYPES, pickItemType } from './items.mjs'

export const DIRS = Object.freeze({ up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } })
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' }
const COMBO_WINDOW = 25
const MAX_SHIELD = 3

// mulberry32: () => [0, 1)
export const createRng = (seed = Date.now()) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class SnakeEngine {
  constructor({ stageId = 1, seed = Date.now(), options = {} } = {}) {
    this.stage = getStage(stageId)
    this.options = { speed: 1, ...options }
    this.rng = createRng(seed)
    const { width, start, obstacles, portals, hazards } = this.stage
    this.walls = new Set()
    for (const o of obstacles) for (let y = o.y; y < o.y + o.h; y++) for (let x = o.x; x < o.x + o.w; x++) this.walls.add(y * width + x)
    this.portalMap = new Map()
    for (const p of portals) { this.portalMap.set(this.key(p.a), { ...p.b, id: p.id }); this.portalMap.set(this.key(p.b), { ...p.a, id: p.id }) }
    const back = DIRS[OPPOSITE[start.dir]]
    this.snake = [0, 1, 2].map((i) => ({ x: start.x + back.x * i, y: start.y + back.y * i }))
    this.dir = start.dir
    this.dirQueue = []
    this.hazards = hazards.map((h) => ({ ...h }))
    Object.assign(this, { tick: 0, score: 0, combo: 0, lastEatTick: -Infinity, grow: 0, shield: 0, turbo: 0, frost: 0, alive: true, cleared: false, item: null })
    this.spawnItem()
  }

  key({ x, y }) { return y * this.stage.width + x }
  inBounds({ x, y }) { return x >= 0 && y >= 0 && x < this.stage.width && y < this.stage.height }
  isWall(p) { return !this.inBounds(p) || this.walls.has(this.key(p)) }
  isHazard(p) { return this.hazards.some((h) => h.x == p.x && h.y == p.y) }

  queueDir(dir) {
    if (!DIRS[dir]) return false
    const last = this.dirQueue.at(-1) ?? this.dir
    if (dir == last || dir == OPPOSITE[last] || this.dirQueue.length >= 3) return false
    this.dirQueue.push(dir)
    return true
  }

  // Next head cell for a move, with portal teleport applied.
  resolve(from, dir) {
    const raw = { x: from.x + DIRS[dir].x, y: from.y + DIRS[dir].y }
    const exit = this.portalMap.get(this.inBounds(raw) ? this.key(raw) : -1)
    return exit ? { x: exit.x, y: exit.y, portal: exit.id } : raw
  }

  spawnItem() {
    const { width, height } = this.stage
    const busy = new Set(this.snake.map((p) => this.key(p)))
    const free = []
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = y * width + x
      if (!this.walls.has(k) && !busy.has(k) && !this.portalMap.has(k) && !this.isHazard({ x, y })) free.push({ x, y })
    }
    const cell = free[Math.floor(this.rng() * free.length)]
    const type = pickItemType(this.rng, this.stage.id)
    this.item = cell ? { ...cell, type: type.id, expiresAt: type.ttlTicks ? this.tick + type.ttlTicks : Infinity } : null
  }

  moveHazards() {
    for (const h of this.hazards) {
      if (this.tick % h.everyTicks) continue
      if (this.isWall({ x: h.x + h.dx, y: h.y })) h.dx = -h.dx
      if (this.isWall({ x: h.x, y: h.y + h.dy })) h.dy = -h.dy
      if (!this.isWall({ x: h.x + h.dx, y: h.y + h.dy })) { h.x += h.dx; h.y += h.dy }
    }
  }

  step() {
    if (!this.alive || this.cleared) return []
    const events = []
    this.tick++
    this.turbo = Math.max(0, this.turbo - 1)
    this.frost = Math.max(0, this.frost - 1)
    this.moveHazards()
    if (this.dirQueue.length) this.dir = this.dirQueue.shift()
    const next = this.resolve(this.snake[0], this.dir)
    if (next.portal) events.push({ type: 'portal', id: next.portal, x: next.x, y: next.y })
    const body = this.grow > 0 ? this.snake : this.snake.slice(0, -1)
    const hit = this.isWall(next) ? 'wall' : this.isHazard(next) ? 'hazard' : body.some((p) => p.x == next.x && p.y == next.y) ? 'self' : null
    if (hit && this.shield > 0) {
      this.shield--
      return [...events, { type: 'shield_break', cause: hit, x: next.x, y: next.y, shieldLeft: this.shield }]
    }
    if (hit) {
      this.alive = false
      return [...events, { type: 'collision', cause: hit, x: next.x, y: next.y }]
    }
    this.snake.unshift({ x: next.x, y: next.y })
    if (this.grow > 0) this.grow--
    else this.snake.pop()
    if (this.item && this.tick >= this.item.expiresAt) this.spawnItem()
    if (this.item && this.item.x == next.x && this.item.y == next.y) events.push(...this.eat(this.item))
    return events
  }

  eat(item) {
    const type = ITEM_TYPES[item.type]
    this.combo = this.tick - this.lastEatTick <= COMBO_WINDOW ? this.combo + 1 : 1
    this.lastEatTick = this.tick
    const multiplier = Math.min(this.combo, 5)
    const points = type.points * multiplier
    this.score += points
    this.grow += type.grow
    if (type.effect == 'turbo') this.turbo = type.durationTicks
    if (type.effect == 'frost') this.frost = type.durationTicks
    if (type.effect == 'shield') this.shield = Math.min(MAX_SHIELD, this.shield + 1)
    const events = [{ type: 'eat', item: type.id, points, x: item.x, y: item.y }]
    if (this.combo > 1) events.push({ type: 'combo', combo: this.combo, multiplier })
    this.spawnItem()
    if (this.score >= this.stage.targetScore) {
      this.cleared = true
      events.push({ type: 'stage_clear', stageId: this.stage.id, score: this.score, nextStageId: this.stage.id < 5 ? this.stage.id + 1 : null })
    }
    return events
  }

  getEffectiveTickMs() {
    const factor = (this.turbo ? 0.6 : 1) * (this.frost ? 1.5 : 1)
    return Math.max(30, Math.round((this.stage.tickMs * factor) / (this.options.speed || 1)))
  }

  // BFS toward the item (portals included); falls back to the move with the most open neighbours.
  chooseAutoDir() {
    const head = this.snake[0]
    const blocked = new Set(this.snake.slice(0, -1).map((p) => this.key(p)))
    const open = (p) => !this.isWall(p) && !this.isHazard(p) && !blocked.has(this.key(p))
    const firstDirs = Object.keys(DIRS).filter((d) => d != OPPOSITE[this.dir] && open(this.resolve(head, d)))
    const seen = new Set([this.key(head)])
    const queue = firstDirs.map((d) => ({ p: this.resolve(head, d), first: d }))
    for (const n of queue) seen.add(this.key(n.p))
    while (queue.length && this.item) {
      const { p, first } = queue.shift()
      if (p.x == this.item.x && p.y == this.item.y) return first
      for (const d of Object.keys(DIRS)) {
        const q = this.resolve(p, d)
        if (!open(q) || seen.has(this.key(q))) continue
        seen.add(this.key(q))
        queue.push({ p: q, first })
      }
    }
    const room = (d) => Object.keys(DIRS).filter((n) => open(this.resolve(this.resolve(head, d), n))).length
    return firstDirs.sort((a, b) => room(b) - room(a))[0] ?? this.dir
  }

  getSnapshot() {
    return {
      stage: this.stage, tick: this.tick, score: this.score, combo: this.combo, dir: this.dir,
      snake: this.snake.map((p) => ({ ...p })), item: this.item && { ...this.item, ...ITEM_TYPES[this.item.type], type: this.item.type },
      hazards: this.hazards.map(({ x, y, dx, dy }) => ({ x, y, dx, dy })),
      effects: { shield: this.shield, turbo: this.turbo, frost: this.frost },
      alive: this.alive, cleared: this.cleared, tickMs: this.getEffectiveTickMs(),
    }
  }
}
