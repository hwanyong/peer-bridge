// 무기 보유 · 사격 · 재장전 · 바꾸기(gameplay.md 3절). 수치는 src/data/weapons.mjs 에 있다.
// 탄약은 플레이어만 센다(updateWeapons). fireWeapon 은 플레이어와 적이 함께 쓰고 탄약을 세지 않는다.

import { MOVING_SPREAD, WEAPONS } from '../data/weapons.mjs'
import { emit } from './events.mjs'
import { launchRocket } from './ordnance.mjs'
import { traceRail } from './projectiles.mjs'
import { localPlayer, teamOf } from './teams.mjs'

const DEG = Math.PI / 180
// 처음 얻으면 탄창 가득 + 예비 2탄창, 이미 있으면 예비 1탄창(gameplay.md 3절)
const FIRST_RESERVE_MAGS = 2
const REPEAT_RESERVE_MAGS = 1
// 대기 초를 더하고 빼며 생기는 부동소수 오차(1e-17 정도)로 한 틱 일찍 쏘지 않게 이만큼 남은 대기는 끝난 것으로 본다
const COOLDOWN_EPSILON = 1e-9

const specOf = (weaponId) => {
  const spec = WEAPONS.byId.get(weaponId)
  if (!spec) throw new Error(`무기 표에 없는 id: ${weaponId}`)
  return spec
}

export const createLoadout = () => ({
  slots: { pistol: { mag: specOf('pistol').mag, reserve: Infinity } },
  current: 'pistol',
  last: 'pistol',
  cooldown: 0,
  reloading: 0,
  spin: 0,
  grenades: 2,
})

// 연사 무기(spec.auto)는 이름 뒤에 (연사)를 붙인다. HUD · 픽업 · 획득 알림이 이 함수 하나를 쓴다.
export const weaponLabel = (spec) => (spec.auto ? `${spec.name}(연사)` : spec.name)

export const giveWeapon = (game, entity, weaponId) => {
  const spec = specOf(weaponId)
  const { slots } = entity.weapons
  const slot = slots[weaponId]
  if (slot) slot.reserve = Math.min(slot.reserve + spec.mag * REPEAT_RESERVE_MAGS, spec.reserveMax)
  else slots[weaponId] = { mag: spec.mag, reserve: Math.min(spec.mag * FIRST_RESERVE_MAGS, spec.reserveMax) }
  return `+${weaponLabel(spec)}`
}

const ownedInSlotOrder = (loadout) =>
  WEAPONS.list.filter((spec) => loadout.slots[spec.id]).map((spec) => spec.id)

// controls.switchTo(칸 번호 · 'next' · 'prev' · 'last')가 가리키는 가진 무기. 없으면 null.
const resolveSwitch = (loadout, switchTo) => {
  if (switchTo == 'last') return loadout.slots[loadout.last] ? loadout.last : null
  const owned = ownedInSlotOrder(loadout)
  if (switchTo == 'next' || switchTo == 'prev') {
    const i = owned.indexOf(loadout.current)
    const step = switchTo == 'next' ? 1 : -1
    return owned[(i + step + owned.length) % owned.length]
  }
  return owned.find((id) => specOf(id).slot == switchTo) ?? null
}

// 재장전 중에 바꾸면 재장전을 취소한다. 미니건 회전도 처음부터 다시 센다.
const switchWeapon = (loadout, weaponId) => {
  if (weaponId == null || weaponId == loadout.current) return
  loadout.last = loadout.current
  loadout.current = weaponId
  loadout.reloading = 0
  loadout.spin = 0
}

const canReload = (spec, ammo) => ammo.mag < spec.mag && ammo.reserve > 0

const startReload = (game, player, spec) => {
  player.weapons.reloading = spec.reload
  emit(game, 'reload', { weapon: spec.id, ownerId: player.id })
}

// 탄창식은 끝날 때 한꺼번에 채우고, 한 발씩(산탄총)은 한 발 넣고 더 넣을 것이 있으면 이어 간다.
const finishReload = (loadout, spec, ammo) => {
  const take = spec.reloadMode == 'shell' ? 1 : Math.min(spec.mag - ammo.mag, ammo.reserve)
  ammo.mag += take
  ammo.reserve -= take
  loadout.reloading = spec.reloadMode == 'shell' && canReload(spec, ammo) ? spec.reload : 0
}

const triggerHeld = (spec, controls) => (spec.auto ? controls.fire : controls.firePressed)

// 재장전 진행 · 시작과 사격 한 틱. cooldown 은 이 틱이 시작할 때의 값을 본다(updateWeapons 가 뒤에서 줄인다).
// 돌려주는 값: 쏠 수 있는 상태(재장전 · 미니건 회전 · 빈 탄창에 막히지 않음)였는가.
const operateWeapon = (game, player, spec, wantsFire, dt) => {
  const { controls } = player
  const loadout = player.weapons
  const ammo = loadout.slots[loadout.current]
  // 한 발씩 넣는 중이면 탄창에 탄이 있는 한 쏘기가 재장전을 끊는다
  if (loadout.reloading > 0 && spec.reloadMode == 'shell' && wantsFire && ammo.mag > 0) loadout.reloading = 0
  if (loadout.reloading > 0) {
    loadout.reloading -= dt
    if (loadout.reloading <= 0) finishReload(loadout, spec, ammo)
    return false
  }
  if (controls.reload && canReload(spec, ammo)) {
    startReload(game, player, spec)
    return false
  }
  if (spec.spinUp && loadout.spin < spec.spinUp) return false
  if (ammo.mag == 0) {
    if (wantsFire && canReload(spec, ammo)) startReload(game, player, spec)
    return false
  }
  if (!wantsFire || loadout.cooldown > COOLDOWN_EPSILON) return true
  fireWeapon(game, player, spec.id, { angle: player.angle })
  ammo.mag -= 1
  loadout.cooldown += 1 / spec.rate
  if (ammo.mag > 0 || !canReload(spec, ammo)) return true
  startReload(game, player, spec)
  return false
}

// 플레이어마다 자기 controls 로 바꾸고 쏜다(network.md 3절)
const updatePlayerWeapon = (game, player, dt) => {
  const { controls } = player
  const loadout = player.weapons
  switchWeapon(loadout, resolveSwitch(loadout, controls.switchTo))
  const spec = specOf(loadout.current)
  loadout.spin = controls.fire ? loadout.spin + dt : 0
  const wantsFire = triggerHeld(spec, controls)
  const ready = operateWeapon(game, player, spec, wantsFire, dt)
  // 쏘는 동안은 한 틱보다 짧은 남는 시간(-dt 까지)을 다음 발로 넘겨 틱 간격에 묶이지 않은 평균 발사 속도를 낸다.
  // 쏠 수 없던 틱(재장전 · 회전 중)에 누르고 있던 시간은 넘기지 않는다. 넘기면 재장전 뒤 첫 간격이 한 틱 짧아진다.
  loadout.cooldown = Math.max(loadout.cooldown - dt, wantsFire && ready ? -dt : 0)
}

export const updateWeapons = (game, dt) => {
  for (const player of game.players) if (player.alive) updatePlayerWeapon(game, player, dt)
}

const spreadOf = (spec, owner) => {
  const moving = Math.hypot(owner.vx, owner.vy) > MOVING_SPREAD.minSpeed
  return spec.spreadDeg * DEG * (moving ? MOVING_SPREAD.factor : 1)
}

const spawnProjectiles = (game, owner, spec, { angle, damage, speed, count }) => {
  const spread = spreadOf(spec, owner)
  const kind = spec.kind
  const life = kind == 'flame' ? spec.life : spec.range / speed
  for (let i = 0; i < count; i++) {
    const a = angle + (game.rng() - 0.5) * spread
    game.projectiles.push({
      kind,
      x: owner.x,
      y: owner.y,
      vx: Math.cos(a) * speed,
      vy: Math.sin(a) * speed,
      damage,
      ownerId: owner.id,
      team: owner.team,
      life,
      cause: kind,
      hitIds: new Set(),
      trail: [],
      color: kind == 'flame' ? spec.color : teamOf(owner.team).shot,
    })
  }
}

export const fireWeapon = (game, owner, weaponId, { angle, damageScale = 1, speedScale = 1, pellets }) => {
  const spec = specOf(weaponId)
  const damage = spec.damage * damageScale
  const count = pellets ?? spec.pellets
  const shot = { x: owner.x, y: owner.y, angle, weapon: spec.id, ownerId: owner.id }
  if (spec.kind == 'rail') {
    const a = angle + (game.rng() - 0.5) * spreadOf(spec, owner)
    const end = traceRail(game, {
      x: owner.x, y: owner.y, angle: a, range: spec.range, damage,
      pierce: spec.pierce, falloff: spec.pierceFalloff, ownerId: owner.id, team: owner.team,
    })
    shot.endX = end.endX
    shot.endY = end.endY
  } else if (spec.kind == 'rocket') {
    launchRocket(game, owner, angle, { damage, radius: spec.radius, speed: spec.speed * speedScale, power: spec.power })
  } else {
    spawnProjectiles(game, owner, spec, { angle, damage, speed: spec.speed * speedScale, count })
  }
  emit(game, 'shot', shot)
  // 통계는 편이 아니라 개체로 센다. 이 터미널의 플레이어 탄만 센다(gameplay.md 10절, network.md 3절 「통계」).
  // 클라이언트마다 값이 다르므로 상태 hash 에 넣지 않는다(network.md 9절)
  if (owner.id == localPlayer(game).id) game.stats.shotsFired += spec.kind == 'rail' || spec.kind == 'rocket' ? 1 : count
}
