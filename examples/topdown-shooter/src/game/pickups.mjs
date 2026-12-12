// 무기 · 회복 · 방어구 · 수류탄 출현과 획득(gameplay.md 8절).
// 상태는 game.pickups · game.itemTimer 에만 둔다(resetGame 이 지운다).

import { DROP_CHANCES, PICKUP_EFFECTS, PICKUP_RULES } from '../data/pickups.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { emit } from './events.mjs'
import { giveWeapon } from './weapons.mjs'

const range = (rng, lo, hi) => lo + rng() * (hi - lo)

// 출현 가중치가 0 보다 큰 무기만 가중치로 고른다
const pickWeaponId = (rng) => {
  const candidates = WEAPONS.list.filter((spec) => spec.spawnWeight > 0)
  const total = candidates.reduce((sum, spec) => sum + spec.spawnWeight, 0)
  let roll = rng() * total
  for (const spec of candidates) {
    roll -= spec.spawnWeight
    if (roll < 0) return spec.id
  }
  return candidates[candidates.length - 1].id
}

const addPickup = (game, item, weapon, x, y, lifeSeconds) => {
  game.pickups.push({
    id: game.nextId++,
    item,
    weapon: weapon ?? null,
    x,
    y,
    bornAt: game.time,
    until: game.time + lifeSeconds,
  })
  emit(game, 'itemSpawn', { item, weapon: weapon ?? null, x, y })
}

const dropFromDeath = (game, event) => {
  if (event.kind != 'enemy') return
  let roll = game.rng()
  for (const { item, chance } of DROP_CHANCES) {
    roll -= chance
    if (roll >= 0) continue
    const weapon = item == 'weapon' ? pickWeaponId(game.rng) : null
    addPickup(game, item, weapon, event.x, event.y, PICKUP_RULES.dropLifeSeconds)
    return
  }
}

const isSpotEmpty = (game, spot) =>
  game.pickups.every((p) => Math.hypot(p.x - spot.x, p.y - spot.y) >= PICKUP_RULES.spawnClearRadius)

const scheduleNextWeapon = (game) => {
  game.itemTimer.nextWeaponAt = game.time + range(game.rng, PICKUP_RULES.weaponIntervalMin, PICKUP_RULES.weaponIntervalMax)
}

// 시각이 되면 비어 있는 W 한 곳에 낸다. 6개가 차 있거나 빈 곳이 없으면 이번 차례는 건너뛰고 다음 시각을 다시 정한다.
const spawnWeaponOnTimer = (game) => {
  if (game.time < game.itemTimer.nextWeaponAt) return
  scheduleNextWeapon(game)
  const onMap = game.pickups.filter((p) => p.item == 'weapon').length
  if (onMap >= PICKUP_RULES.maxWeaponPickups) return
  const empty = game.map.weaponSpawns.filter((spot) => isSpotEmpty(game, spot))
  if (empty.length == 0) return
  const spot = empty[Math.floor(game.rng() * empty.length)]
  addPickup(game, 'weapon', pickWeaponId(game.rng), spot.x, spot.y, PICKUP_RULES.spawnLifeSeconds)
}

// 주울 수 없으면 null. 주우면 알림 글과 색을 돌려준다.
const collect = (game, player, pickup) => {
  if (pickup.item == 'weapon') {
    const spec = WEAPONS.byId.get(pickup.weapon)
    return { label: giveWeapon(game, player, pickup.weapon), color: spec.color }
  }
  const effect = PICKUP_EFFECTS[pickup.item]
  if (pickup.item == 'health') {
    if (player.hp >= player.maxHp) return null
    player.hp = Math.min(player.hp + effect.amount, player.maxHp)
  } else if (pickup.item == 'armor') {
    if (player.armor >= player.maxArmor) return null
    player.armor = Math.min(player.armor + effect.amount, player.maxArmor)
  } else {
    if (player.weapons.grenades >= effect.max) return null
    player.weapons.grenades = Math.min(player.weapons.grenades + effect.amount, effect.max)
  }
  return { label: effect.label, color: effect.color }
}

const collectNearby = (game, player) => {
  const reach = player.radius + PICKUP_RULES.pickupReach
  for (let i = game.pickups.length - 1; i >= 0; i--) {
    const pickup = game.pickups[i]
    if (Math.hypot(pickup.x - player.x, pickup.y - player.y) > reach) continue
    const result = collect(game, player, pickup)
    if (!result) continue
    game.pickups.splice(i, 1)
    emit(game, 'pickup', { item: pickup.item, weapon: pickup.weapon, label: result.label, x: pickup.x, y: pickup.y })
    // 획득 알림은 주운 플레이어의 터미널에만 보인다(hud.mjs 가 slot 으로 거른다, D-94)
    game.messages.push({ text: result.label, color: result.color, until: game.time + PICKUP_RULES.messageSeconds, slot: player.slot })
  }
}

export const updatePickups = (game, dt) => {
  // 이번 틱의 death 를 읽는다. 떨어뜨린 픽업이 낸 itemSpawn 은 같은 배열 끝에 붙으므로 길이를 먼저 고정한다
  const count = game.events.length
  for (let i = 0; i < count; i++) {
    const event = game.events[i]
    if (event.type == 'death') dropFromDeath(game, event)
  }
  spawnWeaponOnTimer(game)
  game.pickups = game.pickups.filter((p) => p.until > game.time)
  // 살아 있는 플레이어 누구나 줍는다. slot 차례로 돌므로 같은 틱에 둘이 닿으면 slot 이 작은 쪽이 줍는다(network.md 3절)
  for (const player of game.players) if (player.alive) collectNearby(game, player)
}
