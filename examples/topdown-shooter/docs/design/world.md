# 기술 설계 3: 월드

## 1. 좌표 단위 (`src/core/units.mjs`, T1)

터미널 칸은 세로가 가로의 약 2배다. 그래서 물리 계산은 가로 · 세로 길이가 같은 월드 단위(이하 「단위」)로 하고, 그릴 때만 칸으로 바꾼다.

| 이름 | 값 |
|---|---|
| `ASPECT` | 2. 칸 하나는 가로 1단위 × 세로 2단위다 |
| 타일 `(tx, ty)` 의 범위 | `x ∈ [tx, tx+1)`, `y ∈ [2ty, 2ty+2)` |
| `cellOf(x, y)` | `{ tx: Math.floor(x), ty: Math.floor(y / ASPECT) }` |
| `tileCenter(tx, ty)` | `{ x: tx + 0.5, y: (ty + 0.5) * ASPECT }` |
| 각도 | 라디안. 0 이 오른쪽(+x), π/2 가 아래(+y) |
| 시간 | 초 |

원은 월드 단위에서 원이므로 화면에서는 가로 반지름이 세로 반지름의 2배인 타원(칸 수 기준)이 되고, 눈으로는 원으로 보인다.

## 2. 맵 형식 (`src/data/maps/arena.txt`, T3)

글자 파일 한 장이 맵이다. 크기는 180열 × 60행(가로 180단위 × 세로 120단위)이다.

| 글자 | 타일 | 이동 막음 | 총알 막음 | 체력 | 부서지면 |
|---|---|---|---|---|---|
| `#` | 콘크리트 벽 | 예 | 예 | 없음(부서지지 않음) | - |
| `=` | 벽돌 벽 | 예 | 예 | 60 | 잔해 바닥 `:` |
| `x` | 나무 상자 | 예 | 예 | 30 | 잔해 바닥 `:` |
| `o` | 폭발 드럼통 | 예 | 예 | 20 | 폭발(반경 6, 피해 80) 뒤 그을린 바닥 `.` |
| `n` | 모래주머니(엄폐 타일, 아래 「엄폐 타일」) | 아니오 | 예 | 150 | 잔해 바닥 `:` |
| `.` | 콘크리트 바닥 | 아니오 | 아니오 | - | - |
| `,` | 풀 | 아니오 | 아니오 | - | - |
| `~` | 얕은 물(이동 속도 60%) | 아니오 | 아니오 | - | - |
| `:` | 잔해 바닥 | 아니오 | 아니오 | - | - |
| `+` | 플레이어 시작(바닥) | 아니오 | 아니오 | - | - |
| `S` | 적 출현 지점(바닥) | 아니오 | 아니오 | - | - |
| `W` | 무기 출현 지점(바닥) | 아니오 | 아니오 | - | - |

엄폐 타일: 이동은 막지 않고 총알은 막는 타일이다(위 표에서 「이동 막음」 아니오 · 「총알 막음」 예). 지금은 모래주머니 `n` 한 가지다(2026-12-11 사용자 요청, D-59). 3절의 `raycast` · `lineOfSight` 와 `projectiles.mjs` · `ballistics.mjs` 의 명중이 엄폐 타일 안에 있는 개체를 따로 다룬다(3절 「엄폐 타일 규칙」). 그리기(`src/render/world.mjs`): 글자표 `sandbag`(`render.md` 2절)을 전경 `#d8c08a` · 배경 `#6a5a3a` 로 그린다. 높이가 낮은 사물이라 벽처럼 윗면 · 앞면을 나누지 않고, `render/world.mjs` 의 `SOLID`(바로 위 벽의 앞면을 정하는 표)에 넣지 않는다. 데칼은 그리지 않는다(바닥 계열이 아니다).

맵 내용 요구: 바깥 테두리는 `#`. 방 · 복도 · 엄폐물이 섞인 구역 네 곳 이상, 출현 지점 `S` 를 가장자리 쪽에 10곳 이상, `W` 를 고르게 12곳 이상, 드럼통 `o` 를 20개 이상, 물 웅덩이 두 곳 이상, 모래주머니 `n` 을 가로나 세로로 3 ~ 6칸 이은 줄 12줄 이상(합계 50칸 이상, 구역마다 2줄 이상, 출현 지점 `S` · `W` · `+` 와 맞닿지 않게). 플레이어 시작 `+` 는 한 곳이고 가운데 근처다. 모든 바닥 타일은 플레이어 시작에서 이어져야 한다(T3 이 너비 우선 탐색으로 확인한다).

## 3. 맵 함수 (`src/world/map.mjs`, T3)

```js
loadMap(text) -> map
// map = { w, h, tiles: Uint8Array, hp: Int16Array, variant: Uint8Array,
//         start: { x, y }, enemySpawns: [{ x, y }], weaponSpawns: [{ x, y }] }
// variant 는 바닥 무늬 선택용 0~255 값(시드가 아니라 좌표 해시로 정한다)
TILE                       // { WALL, BRICK, CRATE, BARREL, FLOOR, GRASS, WATER, RUBBLE, SANDBAG } 번호 상수
tileAt(map, tx, ty)        // 맵 밖은 WALL
blocksMove(map, tx, ty), blocksShot(map, tx, ty)
//   두 함수 모두 TILE_SPECS 표(타일 번호 → { move, shot, hp, becomes }) 하나에서 만든 배열을 읽는다(D-60)
isCover(map, tx, ty)       // map.mjs 안에서만 쓴다(export 하지 않는다). blocksShot 이고 blocksMove 가 아니다(엄폐 타일)
moveCircle(map, x, y, r, dx, dy) -> { x, y, hitX: boolean, hitY: boolean }
//   축마다 따로 움직여 벽을 따라 미끄러지게 한다. 한 번에 움직이는 거리는 0.4단위 이하로 나눠 처리한다
//   한 걸음에서 어느 축이 막히면 닿아 있는 막는 타일의 가장 가까운 점 → 원 중심 단위 벡터(contactNormal)를 구하고,
//   못 간 나머지에서 그 벡터 쪽 성분을 빼 한 번 더 축마다 움직인다. 면에 닿으면 축 방향이라 결과가 같고,
//   타일 모서리에 닿으면 비스듬히 비켜 간다(k11: 모서리에 걸려 300초 멈춘 소총병)
raycast(map, x0, y0, x1, y1) -> { hit: boolean, x, y, tx, ty, dist, nx, ny }
//   월드 단위 DDA. 첫 번째 blocksShot 타일에서 멈춘다. nx · ny 는 부딪힌 면의 법선
//   반환값에 cover: boolean(멈춘 타일이 엄폐 타일인가)을 더한다. 시작 칸이 엄폐 타일이면 그 칸에서는 멈추지 않는다
lineOfSight(map, x0, y0, x1, y1) -> boolean
//   raycast 가 멈춘 타일이 끝점의 칸이고 그 칸이 엄폐 타일이면 참이다
coverHolds(wall, x, y) -> boolean
//   wall 은 raycast 결과. wall.cover 이고 cellOf(x, y) 가 (wall.tx, wall.ty) 면 참: 그 엄폐 타일 안의 개체는 그 사격에 맞는다
damageTile(game, tx, ty, amount)
//   체력을 깎고 0 이 되면 타일을 바꾸고 emit('tileDestroyed').
//   드럼통이면 explosions.mjs 의 queueExplosion(game, { x, y, radius: 6, damage: 80, power: 0.8, sourceId: 0, delay: 0.12 }) 를 부른다
speedFactor(map, x, y)     // 물이면 0.6, 아니면 1
```

엄폐 타일 규칙(D-61). 엄폐 타일은 지나갈 수 있으므로 개체가 그 안에 서 있을 수 있다. 규칙이 없으면 안에 선 개체는 쏘지 못하고(시작 칸에서 바로 멈춘다) 맞지도 않는다(바깥에서 온 사격이 그 타일 가장자리에서 멈춘다). 그래서 세 가지를 둔다.

| 자리 | 규칙 |
|---|---|
| `raycast` 시작 칸 | 엄폐 타일이면 건너뛴다. 안에 선 개체가 쏜 총알 · 로켓 · 레이저 조준선 · 수류탄이 그 칸을 나간다. 벽 `#` 같은 이동도 막는 타일은 지금처럼 dist 0 으로 멈춘다 |
| `lineOfSight` 끝 칸 | 엄폐 타일이면 그 칸에서 멈춘 것을 막힌 것으로 보지 않는다. 폭발 피해 · 적의 시야가 안에 선 개체를 본다 |
| 탄환 · 화염 · 관통탄 · 로켓의 명중 | 사격이 엄폐 타일에서 멈췄고 그 타일 안에 상대 편 개체의 중심이 있으면(`coverHolds`) 그 개체가 멈춘 점에서 맞는다. 그런 개체가 둘 이상이면 멈춘 점(`wall.x`, `wall.y`)에서 중심까지 가까운 차례, 같으면 `id` 가 작은 차례다. 종류마다: 총알은 벽 앞에서 맞은 개체가 없을 때만 그 칸의 첫 개체를 맞히고 사라진다. 화염은 벽 앞의 개체를 지나가며 맞힌 뒤 그 칸의 개체도 모두 맞히고 벽에서 사라진다. 관통탄은 벽 앞의 개체 뒤에 그 칸의 개체를 이어 붙여 남은 관통 수만큼 맞힌다. 로켓은 그 칸의 첫 개체를 맞히되, 벽에 맞았을 때처럼 벽 면에서 `SURFACE_BACKOFF`(`ballistics.mjs`, 0.05단위)만큼 비행 반대 방향으로 물린 점에서 터진다. 벽 면 위의 점은 비행 방향이 +x · +y 면 `cellOf` 가 모래주머니 칸을 내고, 그 점에서 터진 폭발은 `lineOfSight` 시작 칸 건너뛰기 때문에 줄 너머 개체까지 맞히기 때문이다. 그런 개체가 없으면 지금처럼 타일이 맞는다 |

엄폐 타일 줄을 사이에 둔 두 개체는 서로 총알 · 폭발을 막는다. 수류탄도 벽처럼 튕긴다(D-62). 엄폐 칸 안에 선 개체가 던져 그 칸 안에서 터진 수류탄은 시작 칸 건너뛰기로 줄 양쪽을 모두 맞힌다. 줄 위에 놓인 수류탄이라 양쪽에 열려 있다고 보고 그대로 둔다. 날아가다 떨어지는 피 입자의 데칼(`particles.mjs` 의 `decal`)은 칸을 가리지 않아 모래주머니 칸에도 남고, 모래주머니가 잔해가 되면 드러난다. 상자 · 벽돌도 지금 같으므로 고치지 않는다.

`blocksMove` · `blocksShot` 을 부르는 자리마다 무엇을 묻는지(D-60):

| 파일 | 묻는 것 | 쓰는 함수 |
|---|---|---|
| `src/world/map.mjs` `moveCircle` · `pushOut` | 개체가 지나갈 수 있는가 | `blocksMove` |
| `src/world/flowfield.mjs` | 적이 지나갈 수 있는가. 모래주머니를 지나는 길을 고른다 | `blocksMove` |
| `src/render/hud.mjs` 미니맵 | 지나갈 수 없는 곳 | `blocksMove` |
| `src/fx/particles.mjs` 튕김 | 날아가는 조각이 부딪히는가 | `blocksShot`(지금 `blocksMove` 에서 바꾼다) |
| `src/fx/effects.mjs` 피 웅덩이 · 그을음 데칼 | 바닥 계열 타일인가(데칼은 바닥 계열에만 그린다) | `blocksShot`(지금 `blocksMove` 에서 바꾼다) |
| `src/game/explosions.mjs` `igniteTile` | 불이 붙는 바닥인가 | `blocksShot`(지금 `blocksMove` 에서 바꾼다) |
| `raycast` · `lineOfSight` 를 거치는 자리(탄환 · 로켓 · 수류탄 · 폭발 · 적의 시야 · 조준선) | 사격 · 시야가 지나가는가 | `blocksShot` |

## 4. 카메라 (`src/world/camera.mjs`, T3)

```js
createCamera() -> camera   // { x, y, shakeX, shakeY }  x · y 는 화면 왼쪽 위의 월드 좌표
updateCamera(game, dt)
worldToScreen(game, x, y) -> { sx, sy }   // game.view 기준 터미널 칸 좌표(정수)
screenToWorld(game, sx, sy) -> { x, y }   // 칸의 가운데
tileOrigin(camera) -> { tx, ty }          // 화면 왼쪽 위 칸이 가리키는 타일. camera.x · camera.y / 2 를 반올림한다
```

바닥(`render/world.mjs`)과 두 변환 함수가 모두 `tileOrigin` 을 원점으로 쓴다. 그래서 개체 · 데칼 · 조준 미리보기를 그리는 모듈은 화면 칸을 `worldToScreen` 으로만 구한다. `camera.x` 를 직접 빼서 칸을 구하면 반올림 차이로 바닥과 한 칸 어긋난다(k3 결과, D-42).

카메라 목표는 플레이어 위치에서 조준점 쪽으로 25% 옮긴 점이고, 지수 감쇠(초당 8)로 따라간다. 맵 밖을 보이지 않게 맵 경계에서 자른다(맵이 화면보다 작은 축은 가운데 정렬).

흔들림: `game.fx.shake.trauma`(0~1)는 효과 모듈(T7)이 올리고 낮춘다. 카메라는 `s = trauma²` 로 `shakeX = round(3 × s × 잡음)`, `shakeY = round(1 × s × 잡음)` 칸을 더한다. 잡음은 `game.rng` 가 아니라 시간의 사인 합으로 만든다(시드 재현성을 흔들림이 바꾸지 않게 한다).

## 5. 흐름장 (`src/world/flowfield.mjs`, T8)

```js
createFlowField(map) -> field          // { dist: Int32Array, updatedAt }
updateFlowField(game, field)           // 플레이어 타일에서 너비 우선 탐색(8방향, 대각선은 두 옆 칸이 비었을 때만)
flowDirection(field, map, x, y) -> { dx, dy }   // 이웃 중 dist 가 가장 작은 쪽의 단위 벡터
```

모래주머니는 `blocksMove` 가 거짓이라 다른 바닥과 같은 거리 1 로 센다(지나가는 동안 느려지지 않는다. 사용자 원문 「이동에만 방해가 안되게끔」). `updateEnemies` 가 0.25초마다 갱신한다. 맵이 10800 타일이므로 한 번에 1ms 이내를 목표로 한다(T8 이 `--log` 요약의 틱 시간으로 잰다).
