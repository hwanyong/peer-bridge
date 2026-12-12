// 무기 수치 표(gameplay.md 3절). list 는 표의 객체 배열, byId 는 id → 객체.
// 칸 이름: slot(무기 칸 번호) · auto(누르고 있으면 계속 쏜다) · pellets(발수) · rate(발/초) · spreadDeg(퍼짐, 도) ·
// speed(탄속, 단위/초. rail 은 즉시라 0) · range(사거리, 단위) · mag(탄창) · reserveMax(예비 최대) ·
// reload(재장전 초. reloadMode 가 'shell' 이면 한 발마다의 초) · shake(흔들림) · spawnWeight(출현 가중치) ·
// color(무기 색. gunDir 글자 · 픽업 배경 · 효과가 쓴다. render.md 3절 · effects.md 5절).
// kind 별 칸: rail 은 pierce(꿰뚫는 개체 수) · pierceFalloff(하나 꿰뚫을 때마다 피해 배율),
// flame 은 life(입자 수명 초) · igniteChance · igniteSeconds, rocket 은 radius · power(폭발, gameplay.md 9절),
// spinUp 은 누르고 이 초가 지나야 쏘기 시작한다(미니건).

const list = [
  {
    id: 'pistol', name: '권총', slot: 1, kind: 'bullet', auto: false, damage: 20, pellets: 1, rate: 5, spreadDeg: 2,
    speed: 100, range: 70, mag: 12, reserveMax: Infinity, reload: 0.9, reloadMode: 'mag', shake: 0.05, spawnWeight: 0,
    color: 0xd8d8d8,
  },
  {
    id: 'smg', name: '기관단총', slot: 2, kind: 'bullet', auto: true, damage: 11, pellets: 1, rate: 14, spreadDeg: 7,
    speed: 100, range: 60, mag: 32, reserveMax: 192, reload: 1.4, reloadMode: 'mag', shake: 0.04, spawnWeight: 30,
    color: 0x80c0ff,
  },
  {
    id: 'shotgun', name: '산탄총', slot: 3, kind: 'bullet', auto: false, damage: 9, pellets: 8, rate: 1.4, spreadDeg: 14,
    speed: 90, range: 35, mag: 6, reserveMax: 36, reload: 0.45, reloadMode: 'shell', shake: 0.18, spawnWeight: 25,
    color: 0xffb040,
  },
  {
    id: 'rifle', name: '돌격소총', slot: 4, kind: 'bullet', auto: true, damage: 19, pellets: 1, rate: 9, spreadDeg: 3,
    speed: 120, range: 90, mag: 30, reserveMax: 180, reload: 1.8, reloadMode: 'mag', shake: 0.06, spawnWeight: 25,
    color: 0xa0e060,
  },
  {
    id: 'sniper', name: '저격소총', slot: 5, kind: 'rail', auto: false, damage: 120, pellets: 1, rate: 0.9, spreadDeg: 0.3,
    speed: 0, range: 120, mag: 5, reserveMax: 25, reload: 2.4, reloadMode: 'mag', shake: 0.25, spawnWeight: 12,
    color: 0xc0e8ff, pierce: 3, pierceFalloff: 0.7,
  },
  {
    id: 'flamer', name: '화염방사기', slot: 6, kind: 'flame', auto: true, damage: 3, pellets: 2, rate: 30, spreadDeg: 10,
    speed: 28, range: 14, mag: 150, reserveMax: 450, reload: 2.5, reloadMode: 'mag', shake: 0.02, spawnWeight: 10,
    color: 0xff7020, life: 0.5, igniteChance: 0.2, igniteSeconds: 3,
  },
  {
    id: 'minigun', name: '미니건', slot: 7, kind: 'bullet', auto: true, damage: 9, pellets: 1, rate: 22, spreadDeg: 8,
    speed: 110, range: 70, mag: 200, reserveMax: 400, reload: 3.0, reloadMode: 'mag', shake: 0.04, spawnWeight: 8,
    color: 0xffe060, spinUp: 0.5,
  },
  {
    id: 'rocket', name: '로켓발사기', slot: 8, kind: 'rocket', auto: false, damage: 120, pellets: 1, rate: 0.8, spreadDeg: 0,
    speed: 45, range: 80, mag: 1, reserveMax: 6, reload: 2.0, reloadMode: 'mag', shake: 0.3, spawnWeight: 8,
    color: 0xff9030, radius: 7, power: 1.0,
  },
]

export const WEAPONS = { list, byId: new Map(list.map((w) => [w.id, w])) }

// 이동 중 퍼짐 배율(gameplay.md 3절). 사격(weapons.mjs)과 퍼짐 괄호(render/aim.mjs, T9)가 같은 판정을 쓴다.
// minSpeed 는 「이동 중」으로 보는 개체 속력(단위/초)이다.
export const MOVING_SPREAD = { factor: 1.5, minSpeed: 1 }
