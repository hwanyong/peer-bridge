// 플레이어 만들기 · 이동 · 구르기 · 조준 각도 · 되살아남 · 빠짐 · 게임 오버(gameplay.md 1절, network.md 3절).
// 플레이어마다 자기 controls(시뮬레이션 조작 값, network.md 4절)만 읽는다. 이 터미널의 입력(controls.mjs 가 만든 값)은 읽지 않는다.
// 피해는 damage.mjs 의 applyDamage 가 깎는다. 이 모듈은 되살아날 때 말고는 hp 를 바꾸지 않는다.

import { cellOf } from '../core/units.mjs'
import { norm } from '../core/vec.mjs'
import { blocksMove, moveCircle, speedFactor } from '../world/map.mjs'
import { emit } from './events.mjs'
import { emptySimControls } from './sim-controls.mjs'
import { createLoadout } from './weapons.mjs'

const RADIUS = 0.7
const MAX_HP = 100
const MAX_ARMOR = 100
const MOVE_SPEED = 14
// 목표 속도로 다가가는 비율(초당). 틱 길이에 따라 결과가 달라지지 않게 지수 감쇠로 쓴다.
const ACCEL_RATE = 20
const DASH_SECONDS = 0.18
const DASH_SPEED = 42
const DASH_COOLDOWN = 1.2
const GAME_OVER_DELAY = 1.2
// 출발 위치: 맵의 출발점에서 slot 마다 오른쪽으로 이만큼(network.md 3절)
const START_SPACING = 2

// 맵의 출발점에서 slot × 2단위 오른쪽. 그 칸이 막혔으면 오른쪽으로 한 칸씩 옮겨 처음 비어 있는 칸.
// 맵 끝까지 비어 있는 칸이 없으면 출발점 그대로 둔다.
const startPosition = (map, slot) => {
  const y = map.start.y
  for (let x = map.start.x + START_SPACING * slot; x < map.w; x += 1) {
    const { tx, ty } = cellOf(x, y)
    if (!blocksMove(map, tx, ty)) return { x, y }
  }
  return { x: map.start.x, y }
}

// 플레이어만 갖는 칸: slot · name · controls(시뮬레이션 조작 값) · left(끊겨 빠짐) ·
// dashTime(남은 구르기 초) · dashCooldown(남은 재사용 초, render/hud.mjs 가 읽는다) ·
// dashDirX · dashDirY(구르는 방향, 단위 벡터) · deathTime(죽은 game.time, 살아 있으면 null).
export const createPlayer = (game, slot, name) => {
  const { x, y } = startPosition(game.map, slot)
  return {
    id: game.nextId++,
    kind: 'player',
    type: 'player',
    team: 'squad',
    slot,
    name,
    controls: emptySimControls(),
    left: false,
    x,
    y,
    vx: 0,
    vy: 0,
    radius: RADIUS,
    hp: MAX_HP,
    maxHp: MAX_HP,
    armor: 0,
    maxArmor: MAX_ARMOR,
    angle: 0,
    alive: true,
    hitFlash: 0,
    weapons: createLoadout(),
    dashTime: 0,
    dashCooldown: 0,
    dashDirX: 0,
    dashDirY: 0,
    deathTime: null,
  }
}

// 끊긴 플레이어를 뺀다. 그리지 않고 combatants · 줍기 · 흐름장에서 빠진다. 시체 · 떨어뜨림은 없다.
// deathTime 을 둬서 마지막 남은 플레이어가 빠질 때도 「살아 있는 플레이어가 없는 상태」를 그 틱부터 센다.
export const removePlayer = (game, slot) => {
  const player = game.players[slot]
  if (!player || player.left) return
  if (player.alive) player.deathTime = game.time
  player.left = true
  player.alive = false
}

// 웨이브 휴식이 시작되는 틱(spawner.mjs finishWave)에 죽은 플레이어를 출발 위치에서 체력 최대 · 기본 무기로 되살린다.
// 살아 있는 플레이어가 없으면 되살리지 않는다. 그 판은 게임 오버로 가는 중이고, 단일 판에서 죽은 뒤 불 · 폭발이
// 마지막 적을 처치해도 지금처럼 1.2초 뒤 끝나게 한다.
export const revivePlayers = (game) => {
  if (!game.players.some((p) => p.alive)) return
  for (const player of game.players) {
    if (player.alive || player.left) continue
    const { x, y } = startPosition(game.map, player.slot)
    Object.assign(player, {
      x, y, vx: 0, vy: 0, hp: player.maxHp, armor: 0, alive: true, hitFlash: 0,
      weapons: createLoadout(), dashTime: 0, dashCooldown: 0, deathTime: null,
    })
  }
}

// 멈춰 있으면 조준 방향으로 구른다.
const startDash = (game, player, moveX, moveY) => {
  const move = norm(moveX, moveY)
  const moving = move.x != 0 || move.y != 0
  player.dashDirX = moving ? move.x : Math.cos(player.angle)
  player.dashDirY = moving ? move.y : Math.sin(player.angle)
  player.dashTime = DASH_SECONDS
  player.dashCooldown = DASH_COOLDOWN
  emit(game, 'dash', { x: player.x, y: player.y, angle: Math.atan2(player.dashDirY, player.dashDirX) })
}

const movePlayer = (game, player, dt) => {
  const { controls } = player
  const { map } = game
  player.hitFlash = Math.max(0, player.hitFlash - dt)
  player.angle = Math.atan2(controls.aimY - player.y, controls.aimX - player.x)

  player.dashTime = Math.max(0, player.dashTime - dt)
  player.dashCooldown = Math.max(0, player.dashCooldown - dt)
  if (controls.dash && player.dashCooldown == 0) startDash(game, player, controls.moveX, controls.moveY)

  const factor = speedFactor(map, player.x, player.y)
  if (player.dashTime > 0) {
    player.vx = player.dashDirX * DASH_SPEED * factor
    player.vy = player.dashDirY * DASH_SPEED * factor
  } else {
    const move = norm(controls.moveX, controls.moveY)
    const follow = 1 - Math.exp(-ACCEL_RATE * dt)
    player.vx += (move.x * MOVE_SPEED * factor - player.vx) * follow
    player.vy += (move.y * MOVE_SPEED * factor - player.vy) * follow
  }

  const moved = moveCircle(map, player.x, player.y, player.radius, player.vx * dt, player.vy * dt)
  player.x = moved.x
  player.y = moved.y
  if (moved.hitX) player.vx = 0
  if (moved.hitY) player.vy = 0
}

// 끝 판정은 게임 단위로 한 번: 살아 있는 플레이어가 없는 상태가 1.2초 이어지면 'over'.
// 그 상태는 마지막으로 죽거나 빠진 플레이어의 deathTime 부터다. 버틴 시간(timeAlive)은 인원과 상관없이 틱마다 한 번 더한다.
export const updatePlayer = (game, dt) => {
  const { players } = game
  if (!players.some((p) => p.alive)) {
    const downAt = players.reduce((latest, p) => Math.max(latest, p.deathTime ?? -Infinity), -Infinity)
    if (game.time - downAt >= GAME_OVER_DELAY) game.status = 'over'
    return
  }
  game.stats.timeAlive += dt
  for (const player of players) if (player.alive) movePlayer(game, player, dt)
}
