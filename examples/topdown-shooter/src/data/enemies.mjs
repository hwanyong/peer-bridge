// 적 수치 표(gameplay.md 5절)와 웨이브 규칙(gameplay.md 6절). list 는 표의 객체 배열, byId 는 id → 객체.
// 칸 이름은 gameplay.md 5절 ENEMIES 주석에 있다. state.mjs 의 scoreKill 이 byId.get(event.entityType) 의
// name(이름) · score(점수) · color(색)를 읽는다(D-45). render/entities.mjs 는 glyph · color · weapon.id,
// ui/screens.mjs 도움말은 glyph · name · color 를 읽는다(D-49).
// 설계 표에 없는 칸(이 파일과 game/enemies.mjs · game/spawner.mjs 만 읽는다):
//   behavior: 행동 수치(거리 · 초 · 횟수). 거리는 월드 단위, 시간은 초다.
//   spawnWeight: 웨이브 n 의 출현 가중치 = base + perWave × n. null 이면 가중치로 고르지 않는다(거한).
//   weapon.rocket: 중화기병의 로켓 수치. launchRocket 의 { damage, radius, speed, power } 를 그대로 넘긴다.

const list = [
  {
    id: 'rusher', name: '돌격병', glyph: 'r', color: 0xff8c3a, hp: 40, speed: 13, radius: 0.7,
    weapon: null, score: 100, firstWave: 1,
    spawnWeight: { base: 5, perWave: 0 },
    // sway: 진행 방향 옆으로 흔드는 크기(진행 방향 대비 비율)와 각속도(라디안/초)
    behavior: { stopDistance: 1.4, swayAmplitude: 0.6, swayRate: 3, melee: { damage: 15, interval: 0.6, range: 1.6, knockback: 6 } },
  },
  {
    id: 'rifleman', name: '소총병', glyph: 'R', color: 0xe04848, hp: 60, speed: 8, radius: 0.7,
    weapon: { id: 'rifle', damageScale: 0.3, speedScale: 0.55, pellets: 1 }, score: 150, firstWave: 1,
    spawnWeight: { base: 4, perWave: 0 },
    // 거리 minRange ~ maxRange 를 지키며 옆으로 움직인다. strafeSeconds 마다 옆 방향을 다시 고른다.
    behavior: { minRange: 20, maxRange: 35, strafeSeconds: [1.5, 3], strafeSpeedScale: 0.6, burst: 3, restSeconds: 1.2 },
  },
  {
    id: 'shotgunner', name: '산탄병', glyph: 'S', color: 0xd0a030, hp: 90, speed: 9, radius: 0.75,
    weapon: { id: 'shotgun', damageScale: 0.5, speedScale: 1, pellets: 6 }, score: 200, firstWave: 3,
    spawnWeight: { base: 3, perWave: 0 },
    // stopDistance 까지 다가오고, fireRange 안이면 쏜다
    behavior: { stopDistance: 10, fireRange: 12, cooldown: 1.6 },
  },
  {
    id: 'heavy', name: '중화기병', glyph: 'H', color: 0xb050e0, hp: 150, speed: 6, radius: 0.8,
    weapon: { id: 'rocket', damageScale: 1, speedScale: 1, pellets: 1, rocket: { damage: 60, radius: 5, speed: 30, power: 0.7 } },
    score: 300, firstWave: 5,
    spawnWeight: { base: 1, perWave: 0.2 },
    behavior: { minRange: 15, maxRange: 50, strafeSeconds: [1.5, 3], strafeSpeedScale: 0.5, telegraphSeconds: 1.0, cooldown: 4 },
  },
  {
    id: 'brute', name: '거한', glyph: 'M', color: 0xff3030, hp: 700, speed: 5, radius: 1.4,
    weapon: { id: 'minigun', damageScale: 0.35, speedScale: 0.6, pellets: 1 }, score: 1500, firstWave: 5,
    spawnWeight: null,
    behavior: { stopDistance: 4, fireSeconds: 1.5, restSeconds: 1.5 },
  },
]

export const ENEMIES = { list, byId: new Map(list.map((spec) => [spec.id, spec])) }

// 모든 적에게 같은 규칙(gameplay.md 5절)
export const ENEMY_RULES = {
  hpPerWave: 0.05,          // 웨이브 n 의 체력 배율 = 1 + hpPerWave × (n - 1)
  aimErrorDeg: 4,           // 플레이어의 현재 위치를 겨눈 각도에 ±이 값(도) 안의 오차를 더한다
  flowInterval: 0.25,       // 흐름장 갱신 간격(초)
  acceleration: 10,         // 목표 속도로 다가가는 비율(초당)
  wideSightMargin: 0.9,     // 곧장 가도 되는지 볼 때 몸 폭(반경 × 이 값)만큼 옆으로 띄운 선도 본다
  separationPush: 0.5,      // 겹친 두 적이 각각 겹침의 이 비율만큼 밀려난다
  killAllDamage: 9999,      // controls.cheatKillAll 의 피해
}

// 웨이브 규칙(gameplay.md 6절)
export const WAVE_RULES = {
  quotaBase: 6,
  quotaPerWave: 3,
  bruteEvery: 5,            // n 이 이 수의 배수면 n / 이 수 명의 거한을 할당량에 더한다
  intervalBase: 1.8,
  intervalPerWave: 0.08,
  intervalMin: 0.35,
  capBase: 12,
  capPerWave: 2,
  capMax: 40,
  spawnMinDistance: 30,
  bonusPerWave: 500,
  restSeconds: 4,
  // 플레이어 가까이로 보는 사각형의 반 넓이(월드 단위). 140 × 45 칸 화면에서 HUD 를 뺀 넓이의 절반이다(network.md 3절).
  // 카메라 · 화면 크기를 읽으면 클라이언트마다 출현 지점이 갈리므로 화면 대신 이 고정 사각형을 쓴다
  nearHalfWidth: 70,
  nearHalfHeight: 42,
  quotaPerExtraPlayer: 0.5, // 웨이브 정원에 인원 한 명마다 더하는 비율: quota × (1 + 이 값 × (인원 − 1))
}
