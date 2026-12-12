# 기술 설계 4: 게임 규칙과 수치

수치는 T11(통합 · 밸런스)이 플레이해 보고 고칠 수 있다. 고친 값은 `src/data/*.mjs` 에만 두고 이 문서의 표도 함께 고친다.

## 1. 플레이어 (`src/game/player.mjs`, T5)

| 항목 | 값 |
|---|---|
| 반경 | 0.7단위 |
| 체력 | 100(최대 100) |
| 방어구 | 시작 0, 최대 100. 받는 피해의 60% 를 방어구가 대신 받고 그만큼 방어구가 준다 |
| 이동 속도 | 14단위/초. 목표 속도로 초당 20 비율로 다가간다. 대각선은 정규화한다 |
| 구르기 | Space. 0.18초 동안 42단위/초로 이동 방향(멈춰 있으면 조준 방향)으로 돌진, 그동안 피해를 받지 않는다. 재사용 대기 1.2초. `dash` 이벤트 |
| 조준 각도 | `angle = atan2(aimY - y, aimX - x)` |
| 죽음 | hp 0 이면 `death` 이벤트(`kind: 'player'`). 살아 있는 플레이어가 없는 상태가 1.2초 이어지면 `status = 'over'`(게임 단위 판정, `network.md` 3절 「죽음 · 끝」) |

```js
createPlayer(game, slot, name) -> entity     // 출발 위치는 player.mjs 안의 startPosition(map, slot)
updatePlayer(game, dt)
removePlayer(game, slot)                     // network.md 3절
revivePlayers(game)                          // spawner.mjs finishWave 가 부른다. network.md 3절
```

## 2. 피해 (`src/game/damage.mjs`, T5)

```js
applyDamage(game, target, amount, { x, y, angle, cause, sourceId, knockback = 0 })
// --god 이면 플레이어는 깎지 않는다(이벤트는 낸다). 구르는 중이면 무시한다.
// 방어구 계산 → hp 감소 → hitFlash = 0.1 → 넉백 속도 더하기 → emit('damage')
// hp 가 0 이하가 되면 alive = false, emit('death'), scoreKill(game, deathEvent)(적일 때)
```

적 목록에서 죽은 적을 빼는 것은 `updateEnemies` 의 마지막 단계다(같은 틱의 뒤 시스템이 `death` 이벤트의 좌표만 쓰도록 한다).

## 3. 무기 (`src/game/weapons.mjs` · `src/data/weapons.mjs`, T5)

| id | 이름 | 칸 | kind | 연사(`auto`) | 피해 | 발수 | 발사 속도(발/초) | 퍼짐(도) | 탄속(단위/초) | 사거리 | 탄창 | 예비 최대 | 재장전(초) | 흔들림 | 출현 가중치 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `pistol` | 권총 | 1 | bullet | 아니오 | 20 | 1 | 5 | 2 | 100 | 70 | 12 | 무한 | 0.9 | 0.05 | 0 |
| `smg` | 기관단총 | 2 | bullet | 예 | 11 | 1 | 14 | 7 | 100 | 60 | 32 | 192 | 1.4 | 0.04 | 30 |
| `shotgun` | 산탄총 | 3 | bullet | 아니오 | 9 | 8 | 1.4 | 14 | 90 | 35 | 6 | 36 | 한 발씩 0.45 | 0.18 | 25 |
| `rifle` | 돌격소총 | 4 | bullet | 예 | 19 | 1 | 9 | 3 | 120 | 90 | 30 | 180 | 1.8 | 0.06 | 25 |
| `sniper` | 저격소총 | 5 | rail | 아니오 | 120 | 1 | 0.9 | 0.3 | 즉시 | 120 | 5 | 25 | 2.4 | 0.25 | 12 |
| `flamer` | 화염방사기 | 6 | flame | 예 | 3 | 2 | 30 | 10 | 28 | 14 | 150 | 450 | 2.5 | 0.02 | 10 |
| `minigun` | 미니건 | 7 | bullet | 예 | 9 | 1 | 22 | 8 | 110 | 70 | 200 | 400 | 3.0 | 0.04 | 8 |
| `rocket` | 로켓발사기 | 8 | rocket | 아니오 | 120(폭발) | 1 | 0.8 | 0 | 45 | 80 | 1 | 6 | 2.0 | 0.3 | 8 |

- 연사 무기(표의 연사 「예」: 기관단총 · 돌격소총 · 화염방사기 · 미니건)는 왼쪽 단추를 누르고 있으면 계속 쏜다. 나머지는 누를 때마다 한 발이다. 화면에는 `weaponLabel` 의 `(연사)` 로 구분한다(D-50).
- 퍼짐은 각 발마다 `±퍼짐/2` 안에서 `game.rng` 로 고른다. 이동 중이면 1.5배.
- 저격소총: 총알을 만들지 않고 `raycast` 로 바로 맞힌다. 개체를 3명까지 꿰뚫고 하나 꿰뚫을 때마다 피해 ×0.7. `shot` 이벤트에 끝점 `endX, endY` 를 넣는다.
- 화염방사기: 틱마다 화염 입자(발수 2)를 만든다. 입자는 0.5초 산다. 같은 입자는 한 개체를 한 번만 맞힌다. 끝난 자리의 바닥에 20% 확률로 `igniteTile(game, tx, ty, 3)`(T9, 9절)을 부른다.
- 미니건: 누르고 0.5초가 지나야 쏘기 시작한다(`spin`).
- 로켓발사기: `launchRocket(game, owner, angle, spec)`(T9)을 부른다.
- 무기를 처음 얻으면 탄창 가득 + 예비 2탄창. 이미 있으면 예비에 1탄창을 더한다(최대까지).
- 탄창이 비면 자동으로 재장전한다. 재장전 중 무기를 바꾸면 재장전을 취소한다.

```js
WEAPONS                                   // data/weapons.mjs. { list, byId }: 위 표의 객체 배열과 id → 객체 Map
//   칸: id · name · slot · kind · auto · damage · pellets · rate · spreadDeg · speed(rail 은 0) · range · mag · reserveMax ·
//       reload · reloadMode('mag' | 'shell') · shake · spawnWeight · color(무기 색. gunDir · 픽업 배경 · HUD 무기 줄이 쓴다).
//       rail 은 pierce · pierceFalloff, flame 은 life · igniteChance · igniteSeconds, rocket 은 radius · power, minigun 은 spinUp
MOVING_SPREAD                             // data/weapons.mjs. { factor: 1.5, minSpeed: 1 }. 속력이 minSpeed 를 넘으면 퍼짐 × factor.
                                          //   k9 의 조준 퍼짐 괄호(aim.md)도 이 값을 읽는다
createLoadout() -> { slots: { pistol: { mag: 12, reserve: Infinity } }, current: 'pistol', last: 'pistol',
                     cooldown: 0, reloading: 0, spin: 0, grenades: 2 }
//   reloading 은 남은 재장전 초(0 이면 재장전 중 아님). HUD 가 막대를 그릴 때 무기의 reload 값으로 나눈다.
//   G 모드는 여기가 아니라 game.controls.grenadeMode 다(terminal.md 3절)
giveWeapon(game, entity, weaponId) -> label   // 획득 알림 글. '+' + weaponLabel(spec)(예: '+산탄총' · '+기관단총(연사)')
weaponLabel(spec) -> string                // 화면에 쓰는 무기 이름. 연사 무기(auto)면 이름 뒤에 '(연사)'. HUD 무기 줄 · 픽업 이름 ·
                                          //   획득 알림이 모두 이 함수로 쓴다(render.md 3절 · 4절, D-50)
updateWeapons(game, dt)                   // 플레이어만. controls 를 읽는다. 표의 연사가 「예」인 무기는
                                          // controls.fire 가 참인 틱마다, 「아니오」인 무기는 controls.firePressed 가
                                          // 참인 틱에만 쏜다(둘 다 cooldown 이 0 일 때). 미니건의 spin 은 fire 동안 센다
fireWeapon(game, owner, weaponId, { angle, damageScale = 1, speedScale = 1, pellets, team })
//   탄환 · 관통탄 · 화염 · 로켓을 만들고 emit('shot'). 적도 이 함수로 쏜다(탄약은 세지 않는다).
//   pellets 를 주면 무기 표의 발수 대신 그 값을 쓴다(산탄병의 6발)
```

## 4. 탄환 (`src/game/projectiles.mjs`, T5)

```js
projectile = { kind: 'bullet' | 'flame', x, y, vx, vy, damage, ownerId, team /* 쏜 개체의 team(10절) */,
               life, cause, hitIds: Set, trail: [{ x, y }] /* 직전 위치 3개 */, color }
updateProjectiles(game, dt)
traceRail(game, { x, y, angle, range, damage, pierce, falloff, ownerId, team })   // 저격소총의 즉시 명중. weapons.mjs 가 부른다
```

통계: `stats.shotsFired` 는 플레이어(`ownerId == localPlayer(game).id`, 편이 아니라 개체로 가린다. 10절)가 만든 탄 수로 센다(산탄 한 번 = 8, 화염 한 번 = 2, 관통탄 · 로켓 = 1). `stats.shotsHit` 은 개체를 맞힌 플레이어 탄 수이고 탄 하나당 한 번이다. 그래서 명중률이 1 을 넘지 않는다. `stats.timeAlive` 는 `updatePlayer` 가 살아 있는 플레이어가 한 명 이상인 틱마다 플레이어 수와 상관없이 `dt` 한 번 더한다(`network.md` 3절 「통계」).

- 한 틱의 이동 선분에서 벽(`raycast`)과 상대 편 개체(`hostilesOf(game, p.team)`, 10절. 원과 선분의 교차) 중 가까운 것을 맞힌다.
- 벽이 엄폐 타일이고 그 타일 안에 상대 편 개체의 중심이 있으면(`coverHolds`) 그 개체를 벽에서 멈춘 점에서 맞힌다. 총알 · 화염 · 관통탄(`traceRail`) · 로켓(`ballistics.mjs` `stepRocket`)마다의 조건과 둘 이상일 때의 차례, 로켓이 터지는 점은 `world.md` 3절 「엄폐 타일 규칙」 표의 명중 행이 정한다.
- 벽: `bulletHitWall` 를 내고 `damageTile(game, tx, ty, damage)` 를 부른다. 화염은 벽에서 사라지기만 한다.
- 개체: `applyDamage(..., { cause, knockback: 4 })`. 총알은 사라지고 화염은 지나간다.
- 사거리를 넘거나 `life` 가 다하면 사라진다.
- 탄환 · 관통탄 · 로켓 직격은 상대 편 개체만 맞히고 같은 편끼리는 맞히지 않는다. 폭발은 모두를 맞힌다(9절, 10절).

## 5. 적 (`src/game/enemies.mjs` · `src/data/enemies.mjs`, T8)

| id | 이름 | 글자 | 색 | 체력 | 속도 | 반경 | 무기 | 행동 | 점수 | 첫 웨이브 |
|---|---|---|---|---|---|---|---|---|---|---|
| `rusher` | 돌격병 | `r` | `#ff8c3a` | 40 | 13 | 0.7 | 근접 15 피해 / 0.6초, 거리 1.6 | 흐름장으로 곧장 달려오며 좌우로 흔든다 | 100 | 1 |
| `rifleman` | 소총병 | `R` | `#e04848` | 60 | 8 | 0.7 | `rifle` 피해 ×0.3 · 탄속 ×0.55 | 거리 20 ~ 35 를 지키며 옆으로 움직이고, 시야가 있으면 3발 점사 뒤 1.2초 쉰다 | 150 | 1 |
| `shotgunner` | 산탄병 | `S` | `#d0a030` | 90 | 9 | 0.75 | `shotgun` 피해 ×0.5 · 6발 | 거리 10 까지 다가와 쏜다. 재사용 1.6초 | 200 | 3 |
| `heavy` | 중화기병 | `H` | `#b050e0` | 150 | 6 | 0.8 | 로켓 피해 60 · 반경 5 · 탄속 30 | 거리 15 ~ 50 에서 시야가 있으면 1.0초 조준 예고(`telegraph`) 뒤 발사. 재사용 4초 | 300 | 5 |
| `brute` | 거한 | `M` | `#ff3030` | 700 | 5 | 1.4 | `minigun` 피해 ×0.35 · 탄속 ×0.6 | 1.5초 연사 · 1.5초 쉼을 되풀이하며 다가온다 | 1500 | 5, 10, 15 … |

- 이동: 시야가 없으면 흐름장 방향, 있으면 행동 표대로. 적끼리 반경 합보다 가까우면 서로 밀어낸다. 맵 충돌은 `moveCircle`.
- 웨이브 n 의 적 체력은 `× (1 + 0.05 × (n - 1))`.
- 조준 오차: 적은 플레이어의 현재 위치를 ±4도 오차로 쏜다(앞을 내다보고 쏘지 않는다).
- 산탄병은 `fireWeapon(…, 'shotgun', { pellets: 6, damageScale: 0.5, team: 'enemy' })` 로 쏜다. 적의 무기 배율 · 발수는 `src/data/enemies.mjs` 의 `weapon` 칸(`{ id, damageScale, speedScale, pellets }`)에 둔다.
- `controls.cheatKillAll` 이 참이면 살아 있는 적 전부에 `applyDamage`(피해 9999, `cause: 'bullet'`, `sourceId` 플레이어)를 한다(`architecture.md` 7절 `--cheats`).
- 흐름장은 `game.flow`, 웨이브 상태는 `game.wave` 에 둔다(`architecture.md` 3절).

```js
ENEMIES                                    // data/enemies.mjs. { list, byId }: 표의 객체 배열과 id → 객체 Map
//   칸: id · name(이름) · glyph(글자) · color(색, 0xRRGGBB) · hp · speed · radius · weapon · score · firstWave.
//   weapon 은 총을 쓰는 적만 { id, damageScale, speedScale, pellets } 이고 돌격병은 null 이다.
//   읽는 곳: scoreKill(name · score · color) · render/entities.mjs(glyph · color · weapon.id) · ui/screens.mjs 도움말(glyph · name · color)
createEnemy(game, type, x, y, wave) -> entity
updateEnemies(game, dt)
```

## 6. 스폰 (`src/game/spawner.mjs`, T8)

| 항목 | 값 |
|---|---|
| 웨이브 할당량 | `6 + 3n` 명(`quotaBase` · `quotaPerWave`). 플레이어가 여럿이면 `Math.ceil(할당량 × (1 + 0.5 × (인원 − 1)))`, 인원은 웨이브를 시작할 때 센 `left` 가 아닌 플레이어 수(`quotaPerExtraPlayer`, `network.md` 3절) |
| 종류 가중치 | 돌격병 5, 소총병 4, 산탄병 3(n ≥ 3), 중화기병 `1 + n/5`(n ≥ 5) |
| 거한 | n 이 5의 배수면 할당량에 `n/5` 명을 더한다. 이 거한들은 웨이브의 첫 출현 차례부터 먼저 나오고(가중치로 고르지 않는다), 그 뒤 나머지 `6 + 3n` 명을 가중치로 고른다 |
| 출현 간격 | `max(0.35, 1.8 - 0.08n)` 초마다 한 명 |
| 동시 생존 상한 | `min(12 + 2n, 40)` 명 |
| 출현 위치 | 살아 있는 플레이어 누구로부터도 \|dx\| ≤ 70 이고 \|dy\| ≤ 42 단위인 사각형 밖이고(`nearHalfWidth` · `nearHalfHeight`, 140 × 45 칸 화면에서 HUD 를 뺀 넓이의 절반), 가장 가까운 살아 있는 플레이어에서 30단위 이상(`spawnMinDistance`) 떨어진 `S` 중 무작위. 없으면 가장 가까운 살아 있는 플레이어에서 가장 먼 `S`. 값은 모두 `src/data/enemies.mjs` 의 `WAVE_RULES` (D-92) |
| 웨이브 끝 | 할당량을 모두 처치하면 보너스 `500 × n` 점, 4초 쉰 뒤 다음 웨이브(`waveStart`) |

`--no-spawn` 이면 아무것도 하지 않는다. 첫 웨이브 번호는 `options.wave`(기본 1)다. 무기 출현 타이머는 `game.itemTimer`(T10)이고 이 모듈은 쓰지 않는다.

```js
updateSpawner(game, dt)
```

## 7. 점수 (`src/game/state.mjs` 의 `scoreKill`, T1)

- 처치 점수 × 연속 처치 배수. 배수는 `1 + min(combo, 28) / 4`(최대 ×8). `combo` 는 이번 처치를 넣어 센 연속 처치 수라 첫 처치(`combo` 1)도 ×1.25 다(D-39).
- 배수 식은 `state.mjs` 의 `comboMultiplier(game)` 한 곳에 있다. 연속이 끊겼으면(`game.time > stats.comboUntil`) 1 을 낸다. `scoreKill` 과 HUD 의 점수 옆 배수가 이 함수를 부른다(D-46).
- 적 종류는 `death` 이벤트의 `entityType` 으로 읽는다(D-45).
- 직전 처치 뒤 2.5초 안에 다시 처치하면 `combo += 1`, 아니면 `combo = 1`.
- `stats.kills += 1`, `messages` 에 처치 알림(예: `combo` 2 의 소총병이면 `소총병 처치 +150 ×1.5`, `+` 뒤는 배수를 곱하기 전 처치 점수)을 넣는다(3초). `×` 는 글자표의 `times` 로 쓴다(`--ascii` 면 `x`, D-47).

## 8. 픽업 (`src/game/pickups.mjs` · `src/data/pickups.mjs`, T10)

| 종류 | 효과 | 출현 |
|---|---|---|
| 무기 | `giveWeapon` | 12 ~ 20초마다 비어 있는 `W` 한 곳에 출현 가중치로 고른 무기. 맵 위 무기 픽업은 최대 6개 |
| 구급상자 | hp +35(최대까지) | 적이 죽을 때 10% |
| 방어구 | armor +40(최대까지) | 적이 죽을 때 8% |
| 수류탄 | 수류탄 +1(최대 5) | 적이 죽을 때 10% |
| 무기(떨어뜨림) | 위와 같음 | 적이 죽을 때 15% |

- 플레이어 반경 + 0.8 안에 들어오면 주워진다. 체력 · 방어구가 가득이면 줍지 않는다.
- `W` 의 무기는 45초, 떨어뜨린 것은 20초 뒤 사라진다. 사라지기 5초 전부터 깜박인다.
- 출현할 때 `itemSpawn`, 주울 때 `pickup` 이벤트. `game.messages` 에도 획득 알림을 넣는다.
- 다음 무기 출현 시각은 `game.itemTimer.nextWeaponAt` 에 둔다.

```js
pickup = { id, item: 'weapon' | 'health' | 'armor' | 'grenade', weapon, x, y, until, bornAt }
updatePickups(game, dt)
```

## 9. 폭발 (`src/game/explosions.mjs`, T9)

| 항목 | 값 |
|---|---|
| 피해 | 반경 R 안, 중심에서 대상까지 `lineOfSight` 가 참인 개체(엄폐 타일 안의 대상은 그 칸에서 막히지 않는다, `world.md` 3절)에 `damage × (1 - 0.75 × d/R)` |
| 자기 피해 | 개체가 낸 폭발(`sourceId == target.id`)이 그 개체를 맞히면 50%. 플레이어만이 아니라 모든 개체에 같다(D-65) |
| 넉백 | 중심 반대 방향으로 `30 × power × (1 - d/R)` 단위/초 |
| 타일 | 중심에서 `0.6R` 안의 타일에 `damageTile(…, damage)`(드럼통 연쇄가 여기서 생긴다) |
| 불 | `0.5R` 안의 바닥 타일 중 30% 에 `igniteTile(…, 3)`. 불 위의 개체는 초당 12 피해(`cause: 'fire'`) |
| 흔들림 | `power` 를 이벤트에 싣고 효과 모듈이 trauma 로 바꾼다 |

| 폭발 원인 | R | 피해 | power |
|---|---|---|---|
| 수류탄 | 7 | 100 | 0.9 |
| 로켓(플레이어) | 7 | 120 | 1.0 |
| 로켓(중화기병) | 5 | 60 | 0.7 |
| 드럼통 | 6 | 80 | 0.8 |

```js
queueExplosion(game, { x, y, radius, damage, power, sourceId, ordnanceId = 0, delay = 0 })
igniteTile(game, tx, ty, duration)   // 바닥 타일이면 game.fires 에 { tx, ty, until: time + duration } 를 넣고(이미 있으면 until 을 늘린다)
                                     // emit('ignite'). blocksShot 타일(벽 · 상자 · 드럼통 · 모래주머니) · 물 타일이면 아무것도 하지 않는다. 폭발의 불과 화염 탄환이 함께 쓴다
updateExplosions(game, dt)      // delay 가 다한 것을 터뜨리고 emit('explosion'), 불 타일 갱신
```

## 10. 편 (`src/data/teams.mjs` · `src/game/teams.mjs`, T16)

개체마다 소속 편 `team` 을 둔다. 화면 표시 · 명중 대상 · 탄환 색이 모두 이 칸을 읽는다(2026-12-11 사용자 요청: 「추후 멀티 플레이 고려하여 만들거야. 그러니 적군 아군 구분에 대해서 고민해」, D-63 ~ D-65). 멀티 플레이(네트워크 · 여러 플레이어 조작)는 2026-12-11 사용자 지시(thread `user-request-6`)로 범위에 들어왔고, 플레이어 목록 규칙은 `network.md` 3절이 갖는다.

| 칸 | 뜻 |
|---|---|
| `entity.kind` | 누가 조종하는가. `'player'`(사람) · `'enemy'`(AI). 지금처럼 남긴다 |
| `entity.team` | 소속 편의 id. 플레이어 `'squad'`, 적 `'horde'` |
| `entity.slot` | 플레이어만. 같은 편 안의 플레이어 차례(0부터). 지금은 0 하나다 |

```js
// src/data/teams.mjs
TEAMS = { list: [...], byId: Map }
// 편 = { id, name, mark, shot, members }
//   mark: 그 편 개체가 선 칸의 배경색, shot: 그 편 탄환 · 로켓의 색,
//   members: 플레이어 slot 마다의 글자색(플레이어가 없는 편은 빈 배열)
// squad: { name: '분대', mark: 0x0a4a40, shot: 0xfff4a0, members: [0x40e0ff, 0x7cff6a, 0xffd84a, 0xff8cf0] }
// horde: { name: '적', mark: 0x5a0a18, shot: 0xff5040, members: [] }

// src/game/teams.mjs
combatants(game) -> entity[]              // 싸우는 개체 전부. [...살아 있고 left 가 아닌 game.players, ...game.enemies]. 개체 목록을 만드는 곳은 이 함수 하나다
isHostile(teamA, teamB) -> boolean        // 「상대 편인가」의 판정 하나. 지금은 teamA != teamB
hostilesOf(game, team) -> entity[]        // combatants 가운데 살아 있고 isHostile(team, e.team) 인 개체
nearestHostile(game, entity, hostiles = hostilesOf(game, entity.team)) -> entity | null  // 적 AI 목표와 render/enemy-overlays 예고선이 같은 판정을 쓴다
localPlayer(game) -> entity               // game.players[game.localSlot]. 렌더 · 효과 · 소리 · UI · controls.mjs 만 부른다
teamOf(id) -> 편                          // TEAMS.byId 에서 찾고 없으면 Error
memberColor(entity) -> 색                 // teamOf(entity.team).members[entity.slot]. slot 이 members 길이 이상이면 Error(편 표에 색을 더하라는 뜻)
```

| 규칙 | 값 |
|---|---|
| 탄환 · 관통탄 · 로켓 직격 | `hostilesOf(game, 쏜 개체의 team)` 만 맞힌다. 지금 `projectiles.mjs` · `ballistics.mjs` 에 따로 있는 `targetsOf` 두 개를 이 함수 하나로 바꾼다 |
| 폭발 · 불 | 편과 상관없이 반경 안 · 불 타일 위의 모두(9절). `explosions.mjs` 의 `hurtEntities` · `burnEntities` 가 `combatants(game)` 를 돈다. 자기 폭발은 50%. 드럼통 폭발은 `sourceId: 0` 이라 누구의 것도 아니다 |
| 화면 | `entities.mjs` 가 탄 · 로켓 머리 칸 배경을 칠할지 `isHostile(localPlayer(game).team, p.team)` 로 정한다 |
| 사격 편 | `fireWeapon` · `throwGrenade` · `launchRocket` 이 `owner.team` 을 탄환 · 수류탄 · 로켓의 `team` 에 넣는다. 인자 `team` 은 없앤다(지금 `enemies.mjs` 가 넘기는 `team: 'enemy'` 와 `weapons.mjs` `fireWeapon` 의 `side` · `ordnance.mjs` 의 `teamOf` 가 `kind` 로 편을 고르는 것을 지운다) |
| 통계 | `stats.shotsFired` · `shotsHit` 은 `ownerId == localPlayer(game).id` 로 센다. 같은 편의 다른 플레이어 탄을 세지 않는다 |

편 표(`TEAMS`)에 행을 더하면 편이 셋 이상이 된다. 화면 표시(`render.md` 3절)와 명중 · 폭발 규칙은 `team` · `combatants` · `isHostile` 만 읽으므로 다시 만들지 않는다. 동맹 · 개인전 같은 관계가 생기면 `isHostile` 하나를 고친다. 멀티 플레이를 붙일 때 바뀌는 자리는 아래 표의 여섯 곳이다(설계 검토 2 가 `src` 를 읽어 찾은 자리 포함). 아래 표의 「멀티 플레이 때」 열은 T17 이 `network.md` 3절 규칙대로 만든다(D-77).

| 자리 | 지금 | 멀티 플레이 때 |
|---|---|---|
| `src/game/teams.mjs` `combatants` | `[game.player, ...game.enemies]` | 플레이어 목록과 적 목록 |
| 플레이어 개체를 만드는 곳(`player.mjs`) | `slot: 0` | 들어온 차례 |
| `src/game/enemies.mjs` `observe` · 근접 공격 · 조준 | `game.player` 하나를 본다 | 가장 가까운 상대 편 개체(`hostilesOf`)를 고른다 |
| `src/world/flowfield.mjs` | `game.player` 타일에서 너비 우선 탐색 | 상대 편 플레이어 타일 여러 곳에서 시작한다 |
| `src/render/aim.mjs` 피해 예상 대상 | `game.enemies` | `hostilesOf(game, game.player.team)` |
| `src/render/entities.mjs` 플레이어 그리기 | `game.player` 하나 | 플레이어 목록 |


