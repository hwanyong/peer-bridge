// 픽업 수치 표(gameplay.md 8절). 무기별 출현 가중치는 src/data/weapons.mjs 의 spawnWeight 를 읽으므로 여기에 다시 적지 않는다.

// 회복 · 방어구 · 수류탄 픽업의 효과. amount 는 늘리는 양, max 는 그 값의 상한이다.
// 체력 · 방어구의 상한은 player.maxHp · player.maxArmor 를 읽으므로 적지 않는다.
// label 은 획득 알림 글, color 는 알림 색이다.
export const PICKUP_EFFECTS = {
  health: { amount: 35, label: '+체력', color: 0xff5a5a },
  armor: { amount: 40, label: '+방어구', color: 0x5aa8ff },
  grenade: { amount: 1, max: 5, label: '+수류탄', color: 0x70d870 },
}

// 적이 죽을 때 떨어뜨리는 확률. 한 번 굴려 아래 순서대로 누적한 구간에 들어가면 그 종류 하나만 떨어뜨린다(합 43%).
export const DROP_CHANCES = [
  { item: 'health', chance: 0.1 },
  { item: 'armor', chance: 0.08 },
  { item: 'grenade', chance: 0.1 },
  { item: 'weapon', chance: 0.15 },
]

export const PICKUP_RULES = {
  weaponIntervalMin: 12,
  weaponIntervalMax: 20,
  maxWeaponPickups: 6,
  spawnLifeSeconds: 45,
  dropLifeSeconds: 20,
  // 맵의 무기 출현 지점이 비어 있다고 보는 기준 거리. 이 안에 다른 픽업이 있으면 찬 것으로 본다
  spawnClearRadius: 1,
  // 플레이어 반경에 더하는 획득 거리
  pickupReach: 0.8,
  messageSeconds: 2.5,
}
