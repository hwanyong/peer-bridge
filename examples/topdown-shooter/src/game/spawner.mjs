// 웨이브 · 적 출현(gameplay.md 6절). 첫 웨이브 번호는 options.wave 다.
// 상태는 game.wave 에만 둔다. state 는 'active'(출현 중 · 처치 대기) 또는 'rest'(쉬는 중, restUntil 까지)다.

import { ENEMIES, WAVE_RULES } from '../data/enemies.mjs'
import { createEnemy } from './enemies.mjs'
import { emit } from './events.mjs'
import { revivePlayers } from './player.mjs'

const BONUS_MESSAGE_SECONDS = 3
const BONUS_MESSAGE_COLOR = 0xffe060

const bruteCount = (number) => (number % WAVE_RULES.bruteEvery == 0 ? number / WAVE_RULES.bruteEvery : 0)
const quotaOf = (number) => WAVE_RULES.quotaBase + WAVE_RULES.quotaPerWave * number + bruteCount(number)
const intervalOf = (number) => Math.max(WAVE_RULES.intervalMin, WAVE_RULES.intervalBase - WAVE_RULES.intervalPerWave * number)
const capOf = (number) => Math.min(WAVE_RULES.capBase + WAVE_RULES.capPerWave * number, WAVE_RULES.capMax)

// 인원은 판 시작 때가 아니라 웨이브를 시작할 때 센다. 죽은 플레이어도 휴식 때 되살아나므로 세고, 빠진 플레이어는 세지 않는다
const squadQuota = (game, number) => {
  const count = game.players.filter((p) => !p.left).length
  return Math.ceil(quotaOf(number) * (1 + WAVE_RULES.quotaPerExtraPlayer * (count - 1)))
}

const startWave = (game) => {
  const { wave } = game
  wave.number = wave.number == 0 ? game.options.wave : wave.number + 1
  wave.quota = squadQuota(game, wave.number)
  wave.spawned = 0
  wave.killed = 0
  wave.state = 'active'
  wave.nextSpawnAt = game.time
  emit(game, 'waveStart', { number: wave.number, quota: wave.quota })
}

const finishWave = (game) => {
  const { wave, stats } = game
  const bonus = WAVE_RULES.bonusPerWave * wave.number
  stats.score += bonus
  game.messages.push({
    text: `웨이브 ${wave.number} 완료 +${bonus}`,
    color: BONUS_MESSAGE_COLOR,
    until: game.time + BONUS_MESSAGE_SECONDS,
    slot: null,
  })
  wave.state = 'rest'
  wave.restUntil = game.time + WAVE_RULES.restSeconds
  revivePlayers(game)
}

// 거한은 웨이브의 첫 출현 차례부터 먼저 낸다. 그 뒤는 가중치로 고른다.
const pickType = (game) => {
  const { wave, rng } = game
  if (wave.spawned < bruteCount(wave.number)) return 'brute'
  const weighted = []
  let total = 0
  for (const spec of ENEMIES.list) {
    if (!spec.spawnWeight || spec.firstWave > wave.number) continue
    const weight = spec.spawnWeight.base + spec.spawnWeight.perWave * wave.number
    weighted.push({ id: spec.id, weight })
    total += weight
  }
  let roll = rng() * total
  for (const entry of weighted) {
    roll -= entry.weight
    if (roll < 0) return entry.id
  }
  return weighted[weighted.length - 1].id
}

const isNear = (player, point) =>
  Math.abs(point.x - player.x) <= WAVE_RULES.nearHalfWidth && Math.abs(point.y - player.y) <= WAVE_RULES.nearHalfHeight

// 살아 있는 플레이어 어느 누구의 가까운 사각형 안에도 없고, 가장 가까운 살아 있는 플레이어에서 spawnMinDistance 이상
// 떨어진 S 중 무작위. 없으면 가장 가까운 살아 있는 플레이어에서 가장 먼 S.
const pickSpawnPoint = (game) => {
  const alive = game.players.filter((p) => p.alive)
  const spawns = game.map.enemySpawns.map((point) => ({
    point,
    dist: alive.reduce((near, p) => Math.min(near, Math.hypot(point.x - p.x, point.y - p.y)), Infinity),
  }))
  const usable = spawns.filter(({ point, dist }) => dist >= WAVE_RULES.spawnMinDistance && !alive.some((p) => isNear(p, point)))
  if (usable.length > 0) return usable[Math.floor(game.rng() * usable.length)].point
  return spawns.reduce((far, s) => (s.dist > far.dist ? s : far)).point
}

const spawnOne = (game) => {
  const { wave } = game
  const type = pickType(game)
  const { x, y } = pickSpawnPoint(game)
  const enemy = createEnemy(game, type, x, y, wave.number)
  game.enemies.push(enemy)
  emit(game, 'enemySpawn', { id: enemy.id, entityType: type, x, y })
  wave.spawned += 1
  wave.nextSpawnAt = game.time + intervalOf(wave.number)
}

// 이번 틱의 death 이벤트(updateEnemies 와 그 뒤 시스템이 낸 것 모두)를 센다. 이벤트는 틱 끝에 지워진다.
const countKills = (game) => {
  for (const event of game.events) if (event.type == 'death' && event.kind == 'enemy') game.wave.killed += 1
}

export const updateSpawner = (game, dt) => {
  if (game.options.noSpawn) return
  const { wave } = game
  if (wave.state == 'rest') {
    if (game.time >= wave.restUntil) startWave(game)
    return
  }
  countKills(game)
  if (wave.killed >= wave.quota) {
    finishWave(game)
    return
  }
  if (wave.spawned >= wave.quota || game.time < wave.nextSpawnAt) return
  const alive = game.enemies.reduce((n, enemy) => n + (enemy.alive ? 1 : 0), 0)
  if (alive >= capOf(wave.number)) return
  spawnOne(game)
}
