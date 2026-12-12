// 개체 피해 · 넉백 · 죽음 처리 공통 함수(gameplay.md 2절). 이 함수 밖에서 hp 를 깎지 않는다.
// 적이 죽으면 같은 자리에서 state.mjs 의 scoreKill(game, deathEvent) 를 부른다(gameplay.md 7절).
// 죽은 적을 game.enemies 에서 빼는 것은 updateEnemies(T8)의 마지막 단계다.

import { emit } from './events.mjs'
import { scoreKill } from './state.mjs'

// 받는 피해 가운데 방어구가 대신 받는 비율(gameplay.md 1절)
const ARMOR_SHARE = 0.6
const HIT_FLASH_SECONDS = 0.1

// 구르는 동안(player.dashTime > 0)은 피해를 받지 않는다. 이벤트도 내지 않는다.
const isInvulnerable = (target) => target.kind == 'player' && target.dashTime > 0

export const applyDamage = (game, target, amount, { x, y, angle, cause, sourceId, knockback = 0 }) => {
  if (!target.alive || amount <= 0) return
  if (isInvulnerable(target)) return
  const absorbed = Math.min(target.armor, amount * ARMOR_SHARE)
  const loss = amount - absorbed
  // --god 은 플레이어의 체력 · 방어구를 그대로 두고 이벤트만 낸다(효과 확인이 이벤트를 읽는다)
  const spared = target.kind == 'player' && game.options.god
  if (!spared) {
    target.armor -= absorbed
    target.hp = Math.max(0, target.hp - loss)
  }
  target.hitFlash = HIT_FLASH_SECONDS
  target.vx += Math.cos(angle) * knockback
  target.vy += Math.sin(angle) * knockback
  emit(game, 'damage', { targetId: target.id, amount: loss, x, y, angle, cause })
  if (target.hp > 0) return
  target.alive = false
  const death = emit(game, 'death', {
    id: target.id,
    kind: target.kind,
    entityType: target.type,
    x: target.x,
    y: target.y,
    angle,
    cause,
    killerId: sourceId,
  })
  if (target.kind == 'player') {
    target.deathTime = game.time
    return
  }
  scoreKill(game, death)
}
