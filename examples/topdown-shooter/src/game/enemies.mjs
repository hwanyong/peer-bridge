// 적 행동 · 사격(gameplay.md 5절). 수치는 src/data/enemies.mjs 에 있다.
// 상태는 개체의 ai 칸과 game.flow 에만 둔다(모듈 안 변수에 두면 resetGame 이 지우지 못한다).

import { ENEMIES, ENEMY_RULES } from '../data/enemies.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { angleTo } from '../core/vec.mjs'
import { createFlowField, flowDirection, updateFlowField } from '../world/flowfield.mjs'
import { lineOfSight, moveCircle, speedFactor } from '../world/map.mjs'
import { applyDamage } from './damage.mjs'
import { emit } from './events.mjs'
import { hostilesOf, nearestHostile } from './teams.mjs'
import { fireWeapon } from './weapons.mjs'
import { launchRocket } from './ordnance.mjs'

const DEG = Math.PI / 180
// 처음 쏘는 때를 적마다 조금씩 어긋나게 하는 최대 초
const FIRST_SHOT_STAGGER = 0.5

const specOf = (type) => {
  const spec = ENEMIES.byId.get(type)
  if (!spec) throw new Error(`적 수치 표에 없는 type: ${type}`)
  return spec
}

const createAi = (game, spec) => ({
  cooldown: spec.id == 'rusher' ? 0 : game.rng() * FIRST_SHOT_STAGGER,
  burstLeft: 0,
  telegraph: 0,
  telegraphTotal: 0,
  phase: 'rest',
  phaseLeft: (spec.behavior.restSeconds ?? 0) * game.rng(),
  strafeSide: game.rng() < 0.5 ? -1 : 1,
  strafeLeft: 0,
  swayPhase: game.rng() * Math.PI * 2,
})

export const createEnemy = (game, type, x, y, wave) => {
  const spec = specOf(type)
  const hp = Math.round(spec.hp * (1 + ENEMY_RULES.hpPerWave * (wave - 1)))
  return {
    id: game.nextId++,
    kind: 'enemy',
    type,
    team: 'horde',
    x,
    y,
    vx: 0,
    vy: 0,
    radius: spec.radius,
    hp,
    maxHp: hp,
    armor: 0,
    angle: 0,
    alive: true,
    hitFlash: 0,
    weapons: {},
    ai: createAi(game, spec),
  }
}

// 목표(player)를 보는 방향 · 거리 · 시야. clear 는 몸 폭만큼 옆으로 띄운 두 선도 비어 있어 곧장 가도 되는가.
const observe = (game, enemy, player) => {
  const { map } = game
  const dx = player.x - enemy.x
  const dy = player.y - enemy.y
  const dist = Math.hypot(dx, dy)
  const ux = dist == 0 ? 0 : dx / dist
  const uy = dist == 0 ? 0 : dy / dist
  const sight = lineOfSight(map, enemy.x, enemy.y, player.x, player.y)
  let clear = false
  if (sight) {
    const margin = enemy.radius * ENEMY_RULES.wideSightMargin
    const ox = -uy * margin
    const oy = ux * margin
    clear = lineOfSight(map, enemy.x + ox, enemy.y + oy, player.x + ox, player.y + oy)
      && lineOfSight(map, enemy.x - ox, enemy.y - oy, player.x - ox, player.y - oy)
  }
  return { target: player, dist, ux, uy, angle: angleTo(enemy.x, enemy.y, player.x, player.y), sight, clear }
}

// 플레이어 쪽으로 가는 방향: 곧장 가도 되면 곧장, 아니면 흐름장
const approach = (game, enemy, view) => {
  if (view.clear) return { x: view.ux, y: view.uy }
  const { dx, dy } = flowDirection(game.flow, game.map, enemy.x, enemy.y)
  return { x: dx, y: dy }
}

// 플레이어 둘레를 도는 방향. 잠깐마다 도는 쪽을 다시 고른다.
const strafe = (game, enemy, view, behavior, dt) => {
  const { ai } = enemy
  ai.strafeLeft -= dt
  if (ai.strafeLeft <= 0) {
    const [low, high] = behavior.strafeSeconds
    ai.strafeSide = game.rng() < 0.5 ? -1 : 1
    ai.strafeLeft = low + (high - low) * game.rng()
  }
  const k = ai.strafeSide * behavior.strafeSpeedScale
  return { x: -view.uy * k, y: view.ux * k }
}

// minRange ~ maxRange 를 지킨다. 너무 가까우면 물러나고, 멀거나 시야가 없으면 다가오고, 그 안이면 옆으로 움직인다.
const keepRange = (game, enemy, view, behavior, dt) => {
  if (view.sight && view.dist < behavior.minRange) return { x: -view.ux, y: -view.uy }
  if (!view.sight || view.dist > behavior.maxRange) return approach(game, enemy, view)
  return strafe(game, enemy, view, behavior, dt)
}

// 플레이어의 지금 위치를 ±aimErrorDeg 오차로 겨눈다(앞을 내다보고 쏘지 않는다).
const aimAngle = (game, view) => view.angle + (game.rng() * 2 - 1) * ENEMY_RULES.aimErrorDeg * DEG

const shoot = (game, enemy, weapon, angle) => {
  fireWeapon(game, enemy, weapon.id, {
    angle,
    damageScale: weapon.damageScale,
    speedScale: weapon.speedScale,
    pellets: weapon.pellets,
  })
}

const BRAINS = {
  rusher: (game, enemy, spec, view) => {
    const { behavior } = spec
    const { ai } = enemy
    if (view.sight && view.dist <= behavior.melee.range && ai.cooldown <= 0) {
      const { target } = view
      applyDamage(game, target, behavior.melee.damage, {
        x: target.x, y: target.y, angle: view.angle, cause: 'melee', sourceId: enemy.id, knockback: behavior.melee.knockback,
      })
      ai.cooldown = behavior.melee.interval
    }
    if (view.dist <= behavior.stopDistance) return { x: 0, y: 0 }
    const head = approach(game, enemy, view)
    const sway = Math.sin(game.time * behavior.swayRate + ai.swayPhase) * behavior.swayAmplitude
    const x = head.x - head.y * sway
    const y = head.y + head.x * sway
    const length = Math.hypot(x, y)
    return length == 0 ? { x: 0, y: 0 } : { x: x / length, y: y / length }
  },

  rifleman: (game, enemy, spec, view, dt) => {
    const { behavior, weapon } = spec
    const { ai } = enemy
    if (view.sight && view.dist <= behavior.maxRange && ai.cooldown <= 0) {
      if (ai.burstLeft == 0) ai.burstLeft = behavior.burst
      shoot(game, enemy, weapon, aimAngle(game, view))
      ai.burstLeft -= 1
      ai.cooldown = ai.burstLeft > 0 ? 1 / WEAPONS.byId.get(weapon.id).rate : behavior.restSeconds
    }
    return keepRange(game, enemy, view, behavior, dt)
  },

  shotgunner: (game, enemy, spec, view) => {
    const { behavior, weapon } = spec
    const { ai } = enemy
    if (view.sight && view.dist <= behavior.fireRange && ai.cooldown <= 0) {
      shoot(game, enemy, weapon, aimAngle(game, view))
      ai.cooldown = behavior.cooldown
    }
    if (view.sight && view.dist <= behavior.stopDistance) return { x: 0, y: 0 }
    return approach(game, enemy, view)
  },

  heavy: (game, enemy, spec, view, dt) => {
    const { behavior, weapon } = spec
    const { ai } = enemy
    if (ai.telegraph > 0) {
      ai.telegraph -= dt
      if (ai.telegraph <= 0) {
        ai.telegraph = 0
        launchRocket(game, enemy, aimAngle(game, view), weapon.rocket)
        ai.cooldown = behavior.cooldown
      }
      return { x: 0, y: 0 }
    }
    const inBand = view.sight && view.dist >= behavior.minRange && view.dist <= behavior.maxRange
    if (inBand && ai.cooldown <= 0) {
      ai.telegraph = behavior.telegraphSeconds
      ai.telegraphTotal = behavior.telegraphSeconds
      emit(game, 'telegraph', { ownerId: enemy.id, x: enemy.x, y: enemy.y, angle: view.angle, duration: behavior.telegraphSeconds })
      return { x: 0, y: 0 }
    }
    return keepRange(game, enemy, view, behavior, dt)
  },

  brute: (game, enemy, spec, view, dt) => {
    const { behavior, weapon } = spec
    const { ai } = enemy
    ai.phaseLeft -= dt
    if (ai.phaseLeft <= 0) {
      const firing = ai.phase == 'rest'
      ai.phase = firing ? 'fire' : 'rest'
      ai.phaseLeft = firing ? behavior.fireSeconds : behavior.restSeconds
    }
    if (ai.phase == 'fire' && view.sight && ai.cooldown <= 0) {
      shoot(game, enemy, weapon, aimAngle(game, view))
      ai.cooldown = 1 / WEAPONS.byId.get(weapon.id).rate
    }
    if (view.dist <= behavior.stopDistance) return { x: 0, y: 0 }
    return approach(game, enemy, view)
  },
}

// 살아 있는 상대 편 개체가 없으면 서 있는다(방향도 그대로 둔다)
const IDLE = { x: 0, y: 0 }

const wishOf = (game, enemy, spec, targets, dt) => {
  const target = nearestHostile(game, enemy, targets)
  if (!target) return IDLE
  const view = observe(game, enemy, target)
  enemy.angle = view.angle
  return BRAINS[enemy.type](game, enemy, spec, view, dt)
}

const updateEnemy = (game, enemy, targets, dt) => {
  const spec = specOf(enemy.type)
  const { ai } = enemy
  enemy.hitFlash = Math.max(0, enemy.hitFlash - dt)
  ai.cooldown = Math.max(0, ai.cooldown - dt)
  const wish = wishOf(game, enemy, spec, targets, dt)
  const speed = spec.speed * speedFactor(game.map, enemy.x, enemy.y)
  const follow = Math.min(1, ENEMY_RULES.acceleration * dt)
  enemy.vx += (wish.x * speed - enemy.vx) * follow
  enemy.vy += (wish.y * speed - enemy.vy) * follow
  const moved = moveCircle(game.map, enemy.x, enemy.y, enemy.radius, enemy.vx * dt, enemy.vy * dt)
  enemy.x = moved.x
  enemy.y = moved.y
  if (moved.hitX) enemy.vx = 0
  if (moved.hitY) enemy.vy = 0
  // 도는 방향이 벽에 막히면 반대로 돈다
  if (moved.hitX || moved.hitY) ai.strafeSide = -ai.strafeSide
}

// 반경 합보다 가까운 두 적은 겹침의 절반씩 서로 밀려난다. 맵 충돌은 moveCircle 이 맡는다.
const separate = (game, enemies) => {
  const { map } = game
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i]
    if (!a.alive) continue
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j]
      if (!b.alive) continue
      const dx = b.x - a.x
      const dy = b.y - a.y
      const gap = a.radius + b.radius
      const d = Math.hypot(dx, dy)
      if (d >= gap) continue
      // 완전히 포개졌으면 방향이 없으므로 id 차이로 정한 각도로 민다(game.rng 를 쓰지 않는다)
      const nx = d == 0 ? Math.cos(a.id + b.id) : dx / d
      const ny = d == 0 ? Math.sin(a.id + b.id) : dy / d
      const push = (gap - d) * ENEMY_RULES.separationPush
      const pa = moveCircle(map, a.x, a.y, a.radius, -nx * push, -ny * push)
      const pb = moveCircle(map, b.x, b.y, b.radius, nx * push, ny * push)
      a.x = pa.x
      a.y = pa.y
      b.x = pb.x
      b.y = pb.y
    }
  }
}

// 치트(--cheats)는 단일 판 전용이므로(network.md 4절) 처치한 개체는 slot 0 의 플레이어다.
const killAll = (game) => {
  const player = game.players[0]
  for (const enemy of game.enemies) {
    if (!enemy.alive) continue
    applyDamage(game, enemy, ENEMY_RULES.killAllDamage, {
      x: enemy.x, y: enemy.y, angle: enemy.angle, cause: 'bullet', sourceId: player.id,
    })
  }
}

const refreshFlow = (game) => {
  if (!game.flow) {
    game.flow = createFlowField(game.map)
    updateFlowField(game, game.flow)
    return
  }
  if (game.time - game.flow.updatedAt >= ENEMY_RULES.flowInterval) updateFlowField(game, game.flow)
}

// 죽은 적을 빼는 것은 마지막 단계다(뒤 시스템이 death 이벤트의 좌표만 쓰도록 한다, gameplay.md 2절).
const removeDead = (enemies) => {
  let kept = 0
  for (const enemy of enemies) if (enemy.alive) enemies[kept++] = enemy
  enemies.length = kept
}

// 편마다 상대 편 목록을 한 번 만든다. 틱 안에서 죽은 개체는 nearestHostile 이 alive 로 거른다.
const cachedHostiles = (game, cache, team) => {
  if (!cache.has(team)) cache.set(team, hostilesOf(game, team))
  return cache.get(team)
}

export const updateEnemies = (game, dt) => {
  // 이 터미널의 입력(controls.mjs 가 만든 값)은 --cheats 일 때만 읽는다(network.md 3절 「시뮬레이션이 읽지 않는 칸」의 예외)
  if (game.options.cheats && game.controls.cheatKillAll) killAll(game)
  refreshFlow(game)
  const cache = new Map()
  for (const enemy of game.enemies) if (enemy.alive) updateEnemy(game, enemy, cachedHostiles(game, cache, enemy.team), dt)
  separate(game, game.enemies)
  removeDead(game.enemies)
}
