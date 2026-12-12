# 기술 설계 6: 효과

효과는 게임 규칙에 영향을 주지 않는다. 효과 모듈은 `game.events` 와 개체 목록을 읽기만 하고, 게임 규칙 모듈은 효과 모듈을 부르지 않는다. 그래서 효과의 난수는 `game.rng` 가 아니라 `game.fx.rng`(`createRng(seed + 1)`)를 쓴다. 같은 시드에서 효과를 바꿔도 게임 진행이 같다.

효과 모듈이 쓰는 곳은 세 가지뿐이다: `game.fx` 의 칸(파티클 · 데칼 · 광원 · 떠오르는 글자 · `shake` · `hurt`), 그리고 그리기 전용 목록 `game.corpses`(5절 `death`). 시체는 게임 규칙이 읽지 않으므로 이 예외가 게임 진행을 바꾸지 않는다.

## 1. 파티클 (`src/fx/particles.mjs`, T4)

배열 묶음(`Float32Array` 여러 개)으로 된 고정 크기 풀이다. 최대 4000개. 가득 차면 남은 수명이 가장 짧은 것을 덮어쓴다.

```js
createParticles(capacity = 4000) -> particles
spawnParticle(particles, spec)
// spec = { x, y, vx = 0, vy = 0, z = 0, vz = 0, gravity = 0, drag = 0, life,
//          glyphs: string,            // 수명 비율에 따라 앞에서 뒤로 고른다. 예 '█▓▒░'
//          colors: number[],          // 같은 방식의 색 경사
//          bg: false,                 // 참이면 글자 대신 배경색을 칠한다(글자는 그대로)
//          light: 0,                  // 0 보다 크면 그 칸에 색을 더한다(screen.light)
//          collide: 'none' | 'stop' | 'bounce',
//          decal: null | { color, strength, glyph }   // 바닥(z ≤ 0)에 닿거나 수명이 다하면 데칼을 남긴다
//          layer: 'low' | 'high' }    // low 는 개체 아래, high 는 개체 위
updateParticles(game, dt)
drawParticles(game, screen, layer)
countParticles(particles) -> number
```

z 를 가진 파티클(파편 · 피 · 탄피)은 vz 와 gravity 로 위로 떴다 떨어진다. 그리는 위치는 `(x, y - z × 0.5)` 다(높이를 화면 위쪽 이동으로 보인다).

## 2. 데칼 (`src/fx/decals.mjs`, T4)

바닥 타일마다 한 칸이다.

```js
createDecals(map) -> decals          // color: Uint32Array, strength: Float32Array, glyph: string[]
addDecal(decals, tx, ty, { color, strength, glyph = null, mode = 'blend' | 'max', dries = false })
updateDecals(decals, dt)             // dries 가 참인 데칼(피)만 30초 동안 DRIED_BLOOD_COLOR 로 변하고 strength 0.5 까지 옅어진 뒤 남는다.
                                     // strength 가 0.5 이하이면 옅어지지 않는다. 파티클 spec 의 decal 에도 dries 를 넣는다
decalAt(decals, tx, ty) -> null | { color, strength, glyph }
```

`render/world.mjs`(T3)는 바닥 칸을 그린 뒤 `decalAt` 으로 배경을 `mix(bg, color, strength)` 로 섞고, glyph 가 있으면 글자를 바꾼다.

효과 레시피(5절, T7)는 피 데칼에 `dries: true` 를 준다. 그을음 · 파편 데칼에는 주지 않는다.

## 3. 점광원과 어둠 (`src/fx/lights.mjs`, T4)

맵 전체를 밝기 0.55 로 어둡게 두고, 플레이어 주변(반경 26단위)은 밝기 1 로 둔다. 총구 불꽃 · 폭발 · 불은 잠깐 빛을 더한다.

```js
createLights() -> lights
addLight(lights, { x, y, radius, color, intensity, life })   // 최대 64개
updateLights(lights, dt)
applyLighting(game, screen)     // frame.mjs 가 개체 · 파티클을 그린 뒤 부른다
```

`applyLighting`: 게임 화면 칸마다 `밝기 = max(주변, 플레이어 빛)` 으로 `screen.dim` 한 뒤, 광원마다 반경 안의 칸에 `screen.light(x, y, color, intensity × (1 - d/r)² × 남은수명비율)`. 벽에 가린 칸도 밝힌다(시야 계산을 하지 않는다. 비용 때문이다).

## 4. 떠오르는 글자 (`src/fx/floaters.mjs`, T4)

```js
addFloater(floaters, { x, y, text, color, life = 0.8, vy = -6 })
updateFloaters(floaters, dt)
drawFloaters(game, screen)      // 수명 끝 30% 에서 색을 어둡게 한다
```

## 5. 이벤트별 효과 레시피 (`src/fx/effects.mjs`, T7)

```js
applyEffects(game, dt)    // tick.mjs 차례 11. 이벤트를 하나씩 처리한 뒤 particles · decals · lights · floaters · shake 를 갱신
// 갱신 호출: updateParticles(game, dt) · updateDecals(game.fx.decals, dt) · updateLights(game.fx.lights, dt) ·
//            updateFloaters(game.fx.floaters, dt). 이 네 가지를 부르는 곳은 applyEffects 하나다(D-48)
```

색 경사와 글자는 `src/fx/palette.mjs`(T4)의 이름으로 읽는다. 색: `FLASH_COLORS` · `SPARK_COLORS` · `BLOOD_COLORS` · `FIRE_COLORS` · `FIREBALL_COLORS` · `FLAME_COLORS` · `EMBER_COLORS` · `SMOKE_COLORS` · `DEBRIS_COLORS` · `FLESH_COLORS` · `BRASS_COLORS` · `SHELL_RED_COLORS` · `SHOCKWAVE_COLORS` · `RAIL_COLORS` · `DASH_COLORS`. 데칼 색: `BLOOD_DECAL_COLOR` · `DRIED_BLOOD_COLOR` · `SOOT_COLOR`. 글자: `fxGlyph(game, name)`, name 은 `flash` · `spark` · `blood` · `fire` · `fireball` · `flame` · `ember` · `smoke` · `smokeThin` · `dust` · `debris` · `flesh` · `shell` · `shockwave` · `railBeam` · `dashGhost` · `sparkle` · `rocketSpark`. 시체 `%` 는 글자표(`render.md` 2절)의 `corpse` 다. 파티클의 `glyphs` · `colors` 는 수명 비율로 한 칸을 고른다(보간하지 않는다). `layer` 를 주지 않으면 `'high'` 다.

`death` 의 적 종류는 `entityType` 이다(`architecture.md` 5절, D-45).

| 이벤트 | 만드는 것 |
|---|---|
| `shot` | 총구 불꽃(총구 앞 1 ~ 2칸, `*` `+` 흰색 → 노랑, 0.05초, high), 광원(반경 6, `#ffc060`, 0.06초), 탄피(`,` 황동색, 총구 옆 수직 방향으로 튀고 z 호, 바닥에 닿으면 사라짐. 산탄총은 빨간 탄피), 산탄총 · 로켓은 연기(`░` 회색 0.6초). 저격소총은 시작점에서 `endX, endY` 까지 칸마다 밝은 청백색 `─` 계열 글자와 배경 빛(0.15초 동안 어두워짐) |
| 탄환 꼬리 | 매 틱 `game.projectiles` 를 읽어 그리지 않는다. 탄환 그리기는 `render/entities.mjs`(T5)가 `trail` 로 한다. 화염 입자는 효과 모듈이 위치마다 `▓▒░` 주황 · 노랑 bg 파티클과 광원을 더한다 |
| `bulletHitWall` | 불꽃 4 ~ 6개(`'` `` ` `` `.` `*` 노랑 → 주황, 0.15 ~ 0.3초, 반사 방향 콘), 먼지 1 ~ 2개(`░` 회색), 벽돌 · 상자 · 모래주머니면 그 재질 색 파편(모래주머니는 `#c8b07a` · `#9a8458` · `#5e5034`, D-59) |
| `damage`(적) | 피 분사: 총알 방향 ±35도 콘으로 8 ~ 14개(`.` `,` `'` 빨강 → 검붉음, z 호, 바닥에 닿으면 데칼 strength 0.4), 피해 수치 떠오르는 글자(흰색, 치명 피해 50 이상은 노랑) |
| `damage`(플레이어) | 피 분사(작게), 흔들림 trauma +0.25, `game.fx.hurt = 0.4`(HUD 가 화면 테두리를 빨갛게 그린다) |
| `death` | 큰 피 분사(20 ~ 30개), 바닥에 피 웅덩이(반경 1 ~ 2타일 데칼, 1초 동안 퍼짐), 시체를 `game.corpses` 에 넣음(`%` 검붉음). `cause` 가 `explosion` 이면 대신 살점 파편 6 ~ 10개(`~` `"` `%` 분홍 · 빨강, 큰 z 호, 피 자국을 남기며 날아감)와 시체 없음 |
| `explosion` | 다섯 단계를 한 번에 만든다. ① 섬광: 반경 0.5R 칸 배경 흰색 0.05초 ② 불덩이: 중심에서 바깥으로 30 ~ 50개(`█▓▒░` 흰색 → 노랑 → 주황 → 빨강 → 어두운 회색, 0.4 ~ 0.8초, drag) ③ 충격파: 0.25초 동안 반경 0 → R 로 커지는 고리(`·` 밝은 회색, 칸마다 bg 빛) ④ 파편 12 ~ 20개(z 호, 갈색 · 회색) ⑤ 연기 10 ~ 15개(`░▒` 회색, 2 ~ 3초, 천천히 퍼짐). 그 밖에 그을음 데칼(반경 0.7R, 검은 회색), 광원(반경 2R, `#ff9040`, 0.3초), trauma += power × (플레이어와 가까울수록 1, 거리 60 에서 0), 불씨(`.` 주황 1 ~ 2초) |
| `throw` | 없음(미리보기가 끝남) |
| `bounce` | 먼지 2개 |
| `rocketLaunch` | 뒤쪽 연기 분출 8개, 광원 |
| 로켓 비행 중 | 매 틱 `game.ordnance` 의 로켓 꼬리에 연기 `░` 1개와 불꽃 `*` 1개 |
| 수류탄 비행 중 | 효과 모듈은 만들지 않는다. `render/entities.mjs`(T5)가 수류탄을 `(x, y - z × 0.5)` 에 `o` 로, 바닥 위치 `(x, y)` 에 그림자 `.`(어두운 회색)를 그리고, 신관이 0.5초 남으면 빨갛게 깜박인다 |
| `pickup` | 반짝임 8개(`*` `+` 무기 색), 떠오르는 글자(획득 알림) |
| `itemSpawn` | 광원(반경 4, 무기 색, 0.5초), 반짝임 |
| `enemySpawn` | 먼지 4개 |
| `dash` | 0.2초 동안 지나간 칸에 `@` 잔상(청록 → 어두움) |
| `tileDestroyed` | 재질 색 파편 10개(z 호), 먼지 연기 |
| `ignite` | 그 타일에 3초 동안 불 파티클을 0.1초마다(`^` `*` `'` 노랑 · 주황 · 빨강 깜박임, 광원) |
| `telegraph` | 없음(`render/enemy-overlays.mjs` 가 예고선을 그린다) |
| `waveStart` | 화면 가운데 떠오르는 글자 `웨이브 n`(2초) |

## 6. 화면 흔들림 (T7)

`game.fx.shake.trauma` 는 0 ~ 1 이다. 효과 모듈이 위 표대로 더하고 초당 1.5 씩 줄인다. 카메라(T3)가 trauma 를 칸 이동으로 바꾼다(`world.md` 4절). 플레이어 피격 표시 `game.fx.hurt` 도 초당 1.0 씩 줄인다.

## 7. 효과 시험장 (`src/ui/sandbox.mjs`, T4)

```js
updateSandbox(game)             // tick.mjs 차례 1a. controls.sandboxDigit 이면 game.sandbox.digit 을 바꾸고,
                                // controls.sandboxClick 이면 aimX · aimY 자리에서 아래 표의 이벤트를 emit(0 번은 직접 만든다)
drawSandbox(game, screen)       // frame.mjs 차례 13a. 맨 위 줄(HUD 위 줄을 덮는다)
```

`--sandbox` 는 `--start` · `--no-spawn` · `--god` 를 함께 켠다(`architecture.md` 7절). 그래서 제목 화면 없이 시작하고, 적이 나오지 않고, 플레이어가 피해를 받지 않는다. 이 세 가지는 `options` 에 있으므로 R(다시 시작)의 `resetGame` 뒤에도 남는다. 숫자 키로 고른 이벤트를 왼쪽 클릭한 자리에서 `emit` 한다. 숫자 키와 왼쪽 단추는 `controls.mjs` 가 시험장 몫으로 넘긴다(`terminal.md` 3절). 그래서 시험장에서는 무기 바꾸기(숫자 키)와 사격을 하지 않는다. 효과는 T7 의 레시피가 만들므로, T7 이 끝나기 전에는 0 번 키(엔진 시험: 파티클 · 데칼 · 광원 · 떠오르는 글자를 직접 만든다)만 보인다.

| 키 | 클릭 자리에서 내는 이벤트 |
|---|---|
| 0 | 엔진 시험(이벤트 없이 아래 「0 번 키의 출력」을 직접 만든다) |
| 1 | `shot`(돌격소총, 플레이어에서 클릭 방향) |
| 2 | `bulletHitWall` |
| 3 | `damage`(적) |
| 4 | `death`(총알) |
| 5 | `death`(폭발) |
| 6 | `explosion`(R 7) |
| 7 | `ignite`(`until` 은 지금 + 3초. 화재 타일은 만들지 않고 효과만 본다) |
| 8 | `pickup` |
| 9 | `tileDestroyed` |

0 번 키의 출력(클릭한 칸의 월드 좌표 (x, y) 에서, `game.fx.rng` 로):

| 만드는 것 | 값 | 확인할 범위 |
|---|---|---|
| 파티클 | `spawnParticle` 100번. 불꽃 경사(`palette.mjs`), 속력 4 ~ 12 단위/초 무작위 방향, 수명 0.5 ~ 1.0초, `collide: 'bounce'`, `layer: 'high'` | 클릭 직후 `countParticles` 가 100 늘고(4000 에서 자른다), 1.0초 뒤 클릭 전 값으로 돌아온다 |
| 데칼 | 클릭한 타일에 `addDecal`(그을음 색, strength 1, `mode: 'max'`) | 30초 뒤에도 `decalAt` 이 null 이 아니다 |
| 광원 | `addLight`(radius 6, `#ffd080`, intensity 1, life 1.0) | 켜진 동안 중심 칸의 bg 가 클릭 전보다 밝고, 1.0초 뒤 클릭 전 값과 같다 |
| 떠오르는 글자 | `addFloater`(text `TEST`, 흰색, life 0.8) | 0.8초 동안 보이고 사라진다 |

이 시험장은 README 에 효과 시연 방법으로 적는다.
