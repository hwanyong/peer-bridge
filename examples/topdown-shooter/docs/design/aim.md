# 기술 설계 5: 조준과 미리보기

## 1. 탄도 함수 (`src/game/ballistics.mjs`, T9)

실제 수류탄 · 로켓의 비행(`ordnance.mjs`)과 미리보기(`render/aim.mjs`)는 같은 함수를 쓴다. 미리보기가 따로 계산하면 둘이 어긋나므로, 한 틱을 진행하는 함수는 이 파일에 하나만 둔다.

수류탄은 높이 `z` 를 가진다. 미리보기 · 폭발 · 판정의 좌표는 바닥 위치 `(x, y)` 이고, `z` 는 바닥 튕김과 그리기에만 쓴다. 비행 중인 수류탄을 그릴 때만 `(x, y - z × 0.5)` 로 올리고 `(x, y)` 에 그림자를 그린다(`effects.md` 5절 「수류탄 비행 중」, `render/entities.mjs`).

```js
GRENADE = { gravity: 60, fuse: 2.0, maxRange: 40, groundBounce: 0.35, groundFriction: 0.5,
            rollDecel: 25, wallBounce: 0.5, restSpeed: 0.5 }
ROCKET = { speed: 45, range: 80, radius: 0.4 }

stepGrenade(map, g, dt) -> 'wall' | 'ground' | null
//   g = { x, y, z, vx, vy, vz, rolling, ticksLeft }. g 를 바꾼다. 튕긴 종류를 반환한다
//   공중: vz -= gravity·dt, z += vz·dt. z ≤ 0 이면 z = 0, vz = -vz·groundBounce, vx · vy ×= groundFriction,
//         |vz| < 2 이면 rolling = true
//   굴러감: 속력을 rollDecel·dt 만큼 줄이고 restSpeed 아래면 멈춘다
//   벽: 다음 위치가 blocksMove 타일이면 raycast 의 법선으로 속도를 반사하고 ×wallBounce.
//       raycast 가 법선을 내지 못하면(모서리에 정확히 맞음) 두 축을 모두 반사한다(vx = -vx, vy = -vy)
//   ticksLeft 는 바꾸지 않는다(아래 「한 틱의 차례」)
solveThrow(map, x, y, tx, ty) -> { vx, vy, vz }   // ballistics.mjs 안에서만 쓴다(export 하지 않는다)
//   목표까지 거리 d(최대 maxRange). 비행 시간 T = clamp(d / 32, 0.35, 1.1), vz = gravity·T/2.
//   벽이 없을 때 터지는 점(ticksLeft 가 0 이 되는 틱의 위치)이 목표가 되도록 수평 속력 배율을
//   이분 탐색(12번)으로 정한다. 굴러가다 멈추는 시각이 fuse 보다 늦으면 멈추는 점이 아니라 터지는 점에 맞춘다
predictGrenade(map, x, y, tx, ty) -> { points: [{ x, y, z, t }], bounces: [{ x, y }], endX, endY, fuse }
//   newGrenade 로 g 를 새로 만들어(인자로 받은 어떤 객체도 바꾸지 않는다) 아래 「한 틱의 차례」를
//   ticksLeft 가 0 이 될 때까지 되풀이한다. endX · endY 는 마지막 차례 뒤의 위치. points 는 3틱마다 하나
newGrenade(map, x, y, tx, ty) -> g
//   실제 비행과 미리보기가 함께 쓰는 생성 함수. 시작점은 (x, y) 그대로(던지는 개체의 중심 owner.x · owner.y,
//   총구 오프셋 없음), z = 0.5, ticksLeft = round(fuse × 60), 속도는 solveThrow
```

한 틱의 차례(실제 비행 `updateOrdnance` 와 `predictGrenade` 가 똑같이 따른다): ① `stepGrenade(map, g, 1/60)` ② `g.ticksLeft -= 1` ③ `ticksLeft == 0` 이면 그 자리에서 폭발. 신관을 실수 `fuse -= dt` 로 누적하지 않는다. 120번째 틱과 121번째 틱 중 어디서 0 을 지나는지가 부동소수점 오차로 갈리기 때문이다.

생성한 틱: `updateOrdnance`(틱 차례 7)는 먼저 `controls.throwRelease` 를 보고 `throwGrenade` 로 수류탄을 만든 뒤, 새 수류탄을 포함한 모든 수류탄에 위 차례를 한 번씩 한다. 그래서 수류탄은 만든 틱에 첫 step 을 하고, `ticksLeft` 가 120 이면 120번 step 한 위치에서 터진다. `predictGrenade` 도 step 을 120번 한다.

| 정한 것 | 값 | 이유 |
|---|---|---|
| 개체와 충돌 | 하지 않는다. 적 · 플레이어를 지나간다 | 미리보기는 개체가 움직일 것을 모른다 |
| 던지는 개체의 속도 상속 | 하지 않는다 | 미리보기는 놓는 순간의 이동을 모른다 |
| 비행 중 타일이 바뀜 | 어긋날 수 있다(상자가 부서지거나 화재 타일). 허용하고 T9-2 에서 그런 경우를 빼고 센다 | 미리보기가 미래의 타일 파괴를 알 수 없다 |

```js
stepRocket(game, r, dt) -> null | { kind: 'wall' | 'enemy' | 'player' | 'range', x, y }
predictRocket(game, owner, angle) -> { points: [{ x, y }], endX, endY, hitKind }
//   owner 의 위치 · team · id 로 계산한다(k17 에서 game.player 를 읽던 자리를 인자로 바꿨다)
//   지금 개체 위치로 계산한다(개체가 움직이면 실제와 달라질 수 있다)
```

## 2. 레티클과 레이저 조준선 (`src/render/aim.mjs`, T9)

```js
drawAim(game, screen)      // frame.mjs 가 파티클 · 광원 뒤, HUD 앞에 부른다. status 가 'playing' 일 때만
```

| 요소 | 그리는 법 |
|---|---|
| 레티클 | 조준점 칸에 `+`(밝은 흰색). 조준점에서 1.2단위 안에 적이 있으면 빨강 |
| 퍼짐 괄호 | 레티클 좌우에 `[` `]`. 간격 `w = clamp(round(거리 × tan(퍼짐/2)), 0, 6)` 칸. 이동 중이면 퍼짐 ×1.5 를 반영한다 |
| 사거리 밖 | 조준점이 사거리보다 멀면 레티클을 회색으로 그린다 |
| 레이저 조준선 | 총구에서 조준점(또는 그 앞의 벽)까지 칸마다 `screen.tint(x, y, 0xff2020, 0.12)`. 글자는 바꾸지 않는다 |
| 저격소총 조준선 | 같은 선을 사거리 끝(또는 벽)까지 `·` 빨강으로 그리고 tint 0.3 |
| 재장전 중 | 레티클 대신 남은 재장전 비율을 `◜◝◞◟` 중 하나로 돌려 그린다(`--ascii` 이면 `|/-\`) |

선은 월드 좌표의 선분을 칸 좌표로 바꾼 뒤 Bresenham 으로 그린다.

## 3. 수류탄 미리보기 (T9)

조작 값 `throwAiming` 이 참인 동안 그린다. 수류탄이 0개면 레티클 옆에 `수류탄 없음` 만 그린다.

| 요소 | 그리는 법 |
|---|---|
| 궤적 | `predictGrenade` 의 points 를 칸으로 바꿔 `·`. 색은 경과 시간 t/fuse 로 흰색 → 노랑 → 주황 경사. 높이 z > 2 인 점은 한 단계 밝게 |
| 튕김 지점 | `x`(주황) |
| 터지는 지점 | 끝점 칸에 `*`(빨강), 그 옆에 남은 신관 시간 `2.0s` |
| 폭발 반경 | 끝점 중심 반경 R(7)의 원. 칸 가운데까지 거리 d 가 `R - 0.6 ≤ d ≤ R + 0.4` 인 칸에 `·`(주황 빨강), `d < R` 인 칸 배경에 `tint(0xff3010, 0.15)` |
| 피해 예상 대상 | 반경 안에 있고 중심에서 시야가 있는 적의 칸 배경에 `tint(0xff0000, 0.45)` |
| 깜박임 | 반경 원의 밝기를 `0.75 + 0.25 × sin(time × 10)` 으로 바꾼다 |

`throwRelease` 가 오면 `ordnance.mjs` 의 `throwGrenade(game, player, aimX, aimY)` 가 같은 `newGrenade` 로 수류탄을 만들고 `throw` 이벤트에 `ordnanceId`, 미리보기 끝점 `predictedX, predictedY`(`predictGrenade` 를 다시 부른 값), 그 순간의 카메라 `camX, camY` 를 싣는다. 터질 때의 `explosion` 이벤트에는 같은 `ordnanceId` 가 실린다(드럼통 등 수류탄 · 로켓이 아닌 폭발은 0). 확인은 두 가지다(`verification.md` 시나리오 T9-2). ① `predictedX/Y` 와 `explosion.x/y` 의 차이가 0.5단위 이하: 실제 비행과 `predictGrenade` 의 결정성. ② 놓기 직전 화면에서 읽은 `*` 칸이 `explosion.x/y` 를 `camX/camY` 로 바꾼 칸과 같음: 화면에 그린 미리보기가 실제와 같은지. ① 만으로는 `drawAim` 이 그린 것을 보지 않는다.

## 4. 로켓 미리보기 (T9)

현재 무기가 `rocket` 이면 늘 그린다.

| 요소 | 그리는 법 |
|---|---|
| 경로 | 총구에서 `predictRocket` 끝점까지 칸마다 로켓 방향의 `gunDir` 글자(`render.md` 2절, 어두운 주황) |
| 폭발 반경 | 수류탄과 같은 원(R = 7) |
| 피해 예상 대상 | 수류탄과 같다 |

## 5. 수류탄 · 로켓 비행 (`src/game/ordnance.mjs`, T9)

```js
// game.ordnance 의 원소. k5 의 render/entities.mjs 가 k9 보다 먼저 이 모양으로 그린다
ordnance = {
  id, kind: 'grenade' | 'rocket', ownerId, team: 'player' | 'enemy',
  x, y, vx, vy,
  // 수류탄만: z, vz, rolling, ticksLeft(남은 틱. 신관 표시는 ticksLeft / 60 초)
  // 로켓만: angle, traveled(지나온 거리), damage, radius, power
}
throwGrenade(game, owner, tx, ty)          // 이 파일 안에서만 쓴다(export 하지 않는다). 수류탄 1개를 쓰고 emit('throw'). 수류탄이 0개면 아무것도 하지 않는다
launchRocket(game, owner, angle, { damage, radius, speed, power, team })   // emit('rocketLaunch')
updateOrdnance(game, dt)                   // stepGrenade · stepRocket. 튕기면 emit('bounce'), 다하면 queueExplosion
```

로켓은 꼬리에 연기 파티클을 남긴다(효과 모듈이 `game.ordnance` 를 읽어 매 틱 만든다, `effects.md` 5절).
