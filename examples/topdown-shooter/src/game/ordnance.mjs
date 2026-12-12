// 수류탄 · 로켓의 비행 · 던지기 · 발사(aim.md 5절).
// 수류탄의 한 틱은 aim.md 1절 「한 틱의 차례」를 따른다: stepGrenade → ticksLeft 1 줄임 → 0 이면 폭발.
// predictGrenade 도 같은 차례로 계산하므로 놓은 순간의 미리보기 끝점과 실제 폭발 지점이 같다.

import { GRENADE, GRENADE_BLAST, newGrenade, predictGrenade, stepGrenade, stepRocket } from './ballistics.mjs'
import { emit } from './events.mjs'
import { queueExplosion } from './explosions.mjs'

const throwGrenade = (game, owner, tx, ty) => {
  const loadout = owner.weapons
  if (loadout.grenades <= 0) return
  loadout.grenades -= 1
  const { map } = game
  const g = newGrenade(map, owner.x, owner.y, tx, ty)
  const predicted = predictGrenade(map, owner.x, owner.y, tx, ty)
  const id = game.nextId++
  game.ordnance.push({ id, kind: 'grenade', ownerId: owner.id, team: owner.team, ...g })
  emit(game, 'throw', {
    ordnanceId: id,
    x: owner.x,
    y: owner.y,
    angle: Math.atan2(ty - owner.y, tx - owner.x),
    predictedX: predicted.endX,
    predictedY: predicted.endY,
    camX: game.camera.x,
    camY: game.camera.y,
    fuse: GRENADE.fuse,
  })
}

export const launchRocket = (game, owner, angle, { damage, radius, speed, power }) => {
  game.ordnance.push({
    id: game.nextId++,
    kind: 'rocket',
    ownerId: owner.id,
    team: owner.team,
    x: owner.x,
    y: owner.y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    angle,
    traveled: 0,
    damage,
    radius,
    power,
  })
  emit(game, 'rocketLaunch', { x: owner.x, y: owner.y, angle, ownerId: owner.id })
}

// 남겨 둘 것이면 true
const flyGrenade = (game, g, dt) => {
  const bounced = stepGrenade(game.map, g, dt)
  if (bounced) emit(game, 'bounce', { x: g.x, y: g.y })
  g.ticksLeft -= 1
  if (g.ticksLeft > 0) return true
  queueExplosion(game, { x: g.x, y: g.y, ...GRENADE_BLAST, sourceId: g.ownerId, ordnanceId: g.id })
  return false
}

const flyRocket = (game, r, dt) => {
  const hit = stepRocket(game, r, dt)
  if (!hit) return true
  queueExplosion(game, { x: hit.x, y: hit.y, radius: r.radius, damage: r.damage, power: r.power, sourceId: r.ownerId, ordnanceId: r.id })
  return false
}

export const updateOrdnance = (game, dt) => {
  // 수류탄 투척은 이 자리 하나에서만 한다. 새 수류탄도 아래에서 이 틱의 첫 step 을 한다(aim.md 1절 「생성한 틱」).
  // 던진 뒤 G 모드를 끝내는 것은 controls.mjs 가 한다(G 모드는 이 터미널의 입력 상태다)
  for (const player of game.players) {
    const { controls } = player
    if (controls.throwRelease && player.alive) throwGrenade(game, player, controls.aimX, controls.aimY)
  }
  const list = game.ordnance
  let kept = 0
  for (const o of list) {
    const keep = o.kind == 'grenade' ? flyGrenade(game, o, dt) : flyRocket(game, o, dt)
    if (keep) list[kept++] = o
  }
  list.length = kept
}
