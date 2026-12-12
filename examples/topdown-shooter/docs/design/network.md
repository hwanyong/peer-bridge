# 기술 설계 10: 멀티 플레이(네트워크)

2026-12-11 사용자 지시(thread `user-request-6`, 원문: 「모든 게임 요소가 완성이 될 때까지 진행해. 현재 컴퓨터는 DDNS까지 설정되어 있으니 포트번호만 정해주면 멀티게임 가능해」)로 실제 네트워크 멀티 플레이를 범위에 넣었다. 같은 편(분대) 플레이어 최대 4명이 함께 적 웨이브와 싸운다(협동). 판단은 D-75 ~ D-85 · D-87.

| 카드 | 이 문서의 절 |
|---|---|
| k17 플레이어 목록 | 3절 · 9절(`stateHash`) |
| k18 서버 · 프로토콜 · 보안 | 2절 · 4절 · 5절 · 6절 · 7절 · 9절(빌드 hash) |
| k19 네트워크 클라이언트 · 로비 | 8절 · 9절(hash 보고) |

## 1. 방식: 서버가 틱마다 조작 값을 모아 보내고, 클라이언트마다 같은 시뮬레이션을 돌린다

서버(`src/server.mjs`)는 게임을 돌리지 않는다. 1/60초마다 틱 번호를 하나 올리고, 그 틱에 쓸 플레이어별 시뮬레이션 조작 값(4절)을 모아 모든 클라이언트에 보낸다. 클라이언트는 받은 틱을 차례대로 `tickGame` 에 넣는다. 같은 시드 · 같은 코드 · 같은 조작 값이면 모든 클라이언트의 게임 상태가 같다(9절). 이 방식은 lockstep(모든 참가자가 같은 입력으로 같은 시뮬레이션을 한 틱씩 진행하는 방식)의 한 갈래이고, 서버가 틱을 정하므로 느린 클라이언트를 기다리지 않는다(D-75).

| 항목 | 값 |
|---|---|
| 내 조작이 내 화면에 보이기까지 | 서버까지 왕복 시간(RTT) + 렌더 간격(최대 1/30초). 클라이언트 쪽 예측(prediction)은 만들지 않는다(10절) |
| 늦게 온 조작 | 서버가 받은 뒤의 첫 틱에 들어간다. 틱을 기다리지 않는다 |
| 끊긴 플레이어 | 서버가 다음 틱 메시지에 `leave` 로 적는다. 모든 클라이언트가 같은 틱에 그 플레이어를 뺀다 |
| 상태가 어긋남(desync) | 120틱마다 `stateHash` 를 서버에 보내고, 서버가 다르면 판을 끝낸다(9절) |

## 2. 포트 · 실행

| 항목 | 값 |
|---|---|
| 포트 | **48620/TCP**. 2026-12-11 13:43Z 에 `lsof -nP -iTCP:48620 -sTCP:LISTEN` 이 아무것도 내지 않았다(종료 코드 1). 공유기 포트 포워딩은 사용자가 이 포트를 이 Mac 으로 둔다 |
| 서버 | `SHOOTER_PASSWORD=<암호> node src/server.mjs --bind 0.0.0.0` (밖에서 받을 때). 기본 `--bind` 는 `127.0.0.1` |
| 자동 확인 | 서버를 `127.0.0.1` 에만 묶는다(`--bind` 기본값). 이 Mac 은 사용자가 쓰는 화면이고, node 가 모든 주소에서 듣기 시작하면 macOS 방화벽이 허용 여부를 묻는 창을 띄울 수 있다. 밖에서 접속하는 시험은 사용자가 한다 |
| 클라이언트 | `SHOOTER_PASSWORD=<암호> node src/main.mjs --connect <호스트>:48620 --name <이름>`. 호스트는 인자로만 받는다. 저장소 · 문서에 사용자의 호스트 이름 · IP 를 적지 않는다 |

서버 인자(`src/server.mjs`, 모르는 인자는 사용법을 stderr 에 내고 종료 코드 2):

| 인자 | 기본값 | 뜻 |
|---|---|---|
| `--port <정수>` | 48620 | 듣는 포트 |
| `--bind <주소>` | `127.0.0.1` | 듣는 주소. 밖에서 받으려면 `0.0.0.0` 을 적는다 |
| `--password <암호>` | 환경 변수 `SHOOTER_PASSWORD` | 접속 암호. 둘 다 없거나 12바이트보다 짧으면 stderr 에 알리고 종료 코드 2. 인자는 `ps` 에 보이므로 사용법 글이 환경 변수를 권한다 |
| `--max-players <1~4>` | 4 | 한 판의 플레이어 수 위 끝. 4 는 분대 `members` 색 수다(`gameplay.md` 10절). 인증한 연결(로비 · 대기)의 위 끝 8 과 다르다(7절) |
| `--seed <정수>` | 판마다 `crypto.randomInt` | 시드 |
| `--wave` · `--god` · `--no-spawn` · `--give` | 없음 | 단일 판과 같은 뜻(`architecture.md` 7절). `start` 메시지의 `options` 로 모든 클라이언트에 같게 간다 |
| `--log <경로>` | 없음 | 서버 사건을 JSONL 로(6절). 없으면 stdout 에 같은 줄 |

`listen` 이 실패하면(`EADDRINUSE` 등) stderr 에 이유를 쓰고 종료 코드 1.

클라이언트 인자(`src/main.mjs` 에 더한다): `--connect <호스트:포트>`, `--name <이름>`(7절 이름 규칙, 기본값 없음, 없으면 종료 코드 2), `--password <암호>`(없으면 `SHOOTER_PASSWORD`). `--connect` 와 시뮬레이션을 바꾸는 인자(`--seed` · `--wave` · `--god` · `--no-spawn` · `--give` · `--cheats` · `--sandbox` · `--start`)를 함께 쓰면 종료 코드 2 다. 그 값은 서버가 정한다. 화면 · 소리 인자(`--fps` · `--ascii` · `--color` · `--kitty` · `--sound` · `--volume` · `--log`)는 그대로 쓴다.

## 3. 플레이어 목록 (k17)

`gameplay.md` 10절 「멀티 플레이 때 바뀌는 자리」 표의 여섯 곳을 포함해, `game.player` 하나를 플레이어 목록으로 바꾼다. 단일 판은 플레이어 1명인 목록이고 같은 코드로 돈다(D-77).

| 칸 · 함수 | 뜻 |
|---|---|
| `game.players` | 플레이어 개체 배열, 차례가 `slot`. 개체에 `name`(문자열, 단일 판은 `''`) · `controls`(4절 시뮬레이션 조작 값) · `left`(끊겨 빠짐, 처음 false)를 더한다 |
| `game.localSlot` | 이 터미널의 플레이어 `slot`. 단일 판은 0 |
| `game.player` | **지운다.** 시뮬레이션이 「이 터미널의 플레이어」를 읽으면 클라이언트마다 결과가 갈린다. `grep -rn 'game\.player\b' src` 가 아무것도 내지 않아야 한다 |
| `localPlayer(game)` | `game.players[game.localSlot]`. `src/game/teams.mjs` 에 더한다. 부르는 곳은 렌더 · 효과 · 소리 · UI · `controls.mjs` 뿐이다 |
| `game.controls` | 이 터미널의 입력에서 `applyInput` 이 만든 값으로 남는다(`terminal.md` 3절). 시뮬레이션은 읽지 않는다 |
| `createGame(options, view)` | `options.roster`(`[{ slot, name }]`, 없으면 `[{ slot: 0, name: '' }]`) · `options.localSlot`(없으면 0)으로 플레이어를 만든다. 출발 위치는 맵의 플레이어 출발점에서 slot 마다 오른쪽으로 2단위씩, 막힌 칸이면 다음 빈 칸. `player.mjs` 안의 `startPosition(map, slot)`(export 하지 않는다)이 정하고 `createPlayer(game, slot, name)` · `revivePlayers` 가 부른다 |

`tickGame(game, dt, frame)`:

| 차례 | 하는 일 |
|---|---|
| 1 | `frame` 이 없으면 `applyInput(game)`(지금과 같다). `frame` 이 있으면(네트워크 판) 건너뛴다. 네트워크 판의 `applyInput` 은 로컬 1/60초 틱마다 루프가 한 번 부른다(8절). 그러지 않으면 한 루프에 frame 을 여러 개 돌릴 때 전환 · 누름 판정과 입력 비우기가 frame 수만큼 되풀이된다 |
| 1b(새로) | `frame` 이 없으면(단일 판) `localPlayer(game).controls = toSimControls(game.controls)`. 있으면(`frame = { controls: [slot 마다 값 또는 null], leave: [slot…] }`) `leave` 의 플레이어를 `removePlayer` 하고, 각 플레이어의 `controls` 에 `frame.controls[slot]`(null 이면 `emptySimControls()`)을 둔다 |
| 3 ~ 10 | 모든 시스템이 `game.players` 를 돌고 각 플레이어의 `controls` 만 읽는다 |

규칙:

| 자리 | 규칙 |
|---|---|
| `teams.mjs` `combatants` | `[...살아 있고 left 가 아닌 players, ...game.enemies]` |
| `player.mjs` · `weapons.mjs` · `ordnance.mjs`(수류탄) | 플레이어마다 자기 `controls` 로 움직이고 쏜다 |
| `enemies.mjs` `observe` · 근접 · 조준 | `teams.mjs` `nearestHostile(game, entity, hostiles = hostilesOf(game, entity.team))` 로 가장 가까운 상대 편 개체. `render/enemy-overlays.mjs` 예고선도 같은 함수를 부른다. 없으면 IDLE 이고 `angle` 을 바꾸지 않는다 |
| `world/flowfield.mjs` | 살아 있는 플레이어 타일 모두를 시작점으로 너비 우선 탐색 |
| `spawner.mjs` | 출현 지점 후보에서 「화면 안」 판정(`worldToScreen` · `inView`, 카메라 · 화면 크기를 읽어 클라이언트마다 갈린다)을 지우고, 살아 있는 플레이어 어느 하나로부터 \|dx\| ≤ 70 이고 \|dy\| ≤ 42 단위(140 × 45 칸 화면에서 HUD 를 뺀 넓이의 절반)인 지점을 뺀다. 남는 지점이 없을 때는 지금의 대체 규칙을 그대로 쓴다. 출현 지점 거리는 가장 가까운 살아 있는 플레이어까지. 웨이브 정원 `Math.ceil(quota × (1 + 0.5 × (인원 − 1)))`, 인원은 `left` 가 아닌 플레이어 수(판 시작 때 정하지 않고 웨이브를 시작할 때 센다) |
| `pickups.mjs` | 살아 있는 플레이어 누구나 줍는다. 같은 틱에 둘이 닿으면 slot 이 작은 쪽 |
| 죽음 · 끝 | 끝 판정은 `updatePlayer` 의 플레이어 한 명 기준 판정(`deathTime` 1.2초)을 지우고 게임 단위로 한 번 한다. 죽은 플레이어는 그 자리에 남지 않고(시체는 남긴다) 조작을 받지 않는다. 웨이브 휴식(`wave.state` 가 `'rest'` 가 되는 틱, `spawner.mjs` `finishWave` 가 `player.mjs` `revivePlayers(game)` 를 부른다)에 살아 있는 플레이어가 한 명 이상이면, 죽은 플레이어(`left` 빼고)가 출발 위치에서 체력 최대 · 기본 무기로 되살아난다. 살아 있는 플레이어가 없으면 되살리지 않는다(D-91). 살아 있는 플레이어가 없는 상태가 1.2초 이어지면 `status = 'over'`. 그 1.2초는 플레이어들의 `deathTime` 가운데 가장 늦은 것부터 센다. 단일 판은 지금과 같다(혼자 죽으면 1.2초 뒤 `over`) |
| `removePlayer(game, slot)` | `left = true`, `alive = false`. 살아 있던 플레이어면 `deathTime = game.time` 을 둔다(마지막 남은 플레이어가 빠질 때 끝 판정의 1.2초를 그 틱부터 센다). 그리지 않고 `combatants` · 줍기 · 흐름장에서 빠진다. 시체 · 떨어뜨림 없음 |
| 통계 | `stats` 는 분대 공동이다. `timeAlive` 는 플레이어 수와 상관없이 틱마다 `dt` 한 번만 더한다. `shotsFired` · `shotsHit` 은 `ownerId == localPlayer(game).id`(k16 규칙에서 `game.player` 를 바꾼 것) |
| 카메라 | `localPlayer` 를 따른다. 죽었으면 살아 있는 플레이어 가운데 slot 이 가장 작은 쪽, 아무도 없으면 멈춘다 |
| 렌더 | `entities.mjs` 가 `left` 가 아닌 살아 있는 플레이어 모두를 `memberColor` 로 그린다. `hud.mjs` 는 `localPlayer` 의 체력 · 무기를, 미니맵은 플레이어 모두를 그 색 점으로. 이름은 2명 이상일 때 플레이어 칸 위 줄에 그 색으로(7절 이름 규칙을 지난 글자만이므로 그대로 쓴다). 이름은 모든 플레이어의 몸 · 총 방향 글자를 그린 뒤에 그리고, 앞서 그린 이름과 같은 줄에서 칸이 겹치면 인원 수까지 한 줄씩 위로 올린다(출발 위치가 2단위 간격이라 판 시작에 모여 있다). 그래도 자리가 없으면 플레이어 칸 위 줄에 그린다 |
| 효과 · 소리 | `fx.hurt` · 화면 흔들림의 플레이어 피격은 `localPlayer` 의 것만. 다른 플레이어의 총소리는 난다 |
| 시뮬레이션이 읽지 않는 칸 | `src/game/*` · `src/world/*`(`controls.mjs` · `camera.mjs` · `tick.mjs` 의 차례 1 · 1b 빼고)는 `game.view` · `game.camera` · `game.input` · `game.controls` · `game.caps` · `game.debug` · `game.audio` · `game.fx` · `game.localSlot` 을 읽지 않는다. `worldToScreen` · `screenToWorld` · `inView` · `glyph(` 도 부르지 않는다(카메라 · 화면 크기 · `caps` 를 읽는다). 예외 네 곳: `ordnance.mjs` 의 `throw` 이벤트 필드 `camX` · `camY`(효과만 읽는 이벤트 값이라 상태를 바꾸지 않는다), `enemies.mjs` 가 `game.options.cheats` 일 때 읽는 `game.controls.cheatKillAll`(단일 판 전용, 4절), `state.mjs` `scoreKill` 의 알림 글 `glyph(game, 'times')`(`game.messages` 는 화면에만 쓰고 hash 에 넣지 않는다), `teams.mjs` 의 `localPlayer(game)` 정의(`game.localSlot`)와 그것을 쓰는 통계 두 칸 `shotsFired` · `shotsHit`(9절에서 hash 에 넣지 않는다). `ordnance.mjs` 가 `controls.grenadeMode` 에 쓰는 줄은 지운다(같은 일을 `controls.mjs` 가 한다) |

## 4. 시뮬레이션 조작 값 (`src/game/sim-controls.mjs`, k18)

시뮬레이션이 읽는 조작 값만 모은 모양이다. 단일 판의 차례 1b · 서버의 합치기 · 선로(wire) 형식이 모두 이 파일 하나를 쓴다.

| 필드 | 값 | 선로 값 | 서버 합치기(틱 사이에 여러 번 받았을 때) |
|---|---|---|---|
| `moveX` · `moveY` | -1 · 0 · 1 | 그대로 | 마지막 값 |
| `aimX` · `aimY` | 월드 좌표 | `Math.round(v × 16)` 정수, \|값\| ≤ 1,048,576 | 마지막 값 |
| `fire` | boolean | 비트 1 | 마지막 값 |
| `firePressed` · `reload` · `dash` · `throwRelease` | boolean(그 틱에 새로 누름) | 비트 2 · 4 · 8 · 16 | OR, 틱에 넣은 뒤 false |
| `switchTo` | 1 ~ 9 · `'next'` · `'prev'` · `'last'` · null | 0(null) · 1 ~ 9 · 10 · 11 · 12 | 마지막 null 아닌 값, 틱에 넣은 뒤 null |

```js
// src/game/sim-controls.mjs
emptySimControls() -> controls              // 전부 0 · false · null
toSimControls(localControls) -> controls    // game.controls 에서 위 필드만, aim 은 1/16 로 맞춘 값(단일 판과 네트워크가 같은 값을 쓴다)
encodeSimControls(controls) -> [moveX, moveY, aimX16, aimY16, bits, switchCode]
decodeSimControls(array) -> controls | null // 길이 · 정수 · 범위가 하나라도 틀리면 null
mergeSimControls(pending, next) -> pending  // 위 「서버 합치기」 열
```

`cheatKillAll` · `sandboxDigit` · `sandboxClick` 은 넣지 않는다. 셋 다 단일 판 전용이다(`--connect` 와 `--cheats` · `--sandbox` 를 함께 쓸 수 없다, 2절). 그래서 `enemies.mjs` 가 `game.options.cheats` 일 때 `game.controls.cheatKillAll` 을 읽는 줄은 3절 「시뮬레이션이 읽지 않는 칸」의 두 번째 예외로 남긴다.

## 5. 프로토콜 (`src/net/protocol.mjs`, k18)

TCP 위 줄 단위 JSON(한 줄에 객체 하나, 끝은 `\n`). 받은 `Buffer` 를 바이트 `0x0A` 로 나눈 뒤 줄마다 UTF-8 로 푼다(`TextDecoder` 의 `fatal: true`, 틀린 UTF-8 은 형식 오류). 줄 길이 위 끝(7절)은 바이트로 센다. `type` 이 메시지 종류다. 형식 검사는 키 집합을 표와 정확히 비교하고(`Object.keys` 의 개수와 이름) 값마다 타입 · 정수 여부 · 범위를 본다. 그래서 `__proto__` 같은 키도 「표에 없는 키」로 걸린다. 틀리면 받은 쪽이 연결을 끊는다. 받은 객체를 그대로 다른 곳에 넘기거나 펼치지(`...`) 않고, 쓸 값을 필드마다 새 객체에 옮긴다.

클라이언트 → 서버:

| `type` | 필드 | 언제 |
|---|---|---|
| `hello` | `v`(프로토콜 판, 1) · `build`(9절, 16진 64자) · `name` · `proof`(16진 64자) | `challenge` 를 받은 뒤 한 번 |
| `input` | `c`(4절 선로 배열) | 로비가 아닐 때 로컬 틱마다(초당 60) |
| `start` | 없음 | 로비에서 Enter |
| `over` | `t`(정수) | 시뮬레이션이 `over` 가 된 틱 |
| `hash` | `t` · `h`(16진 8자) | 120틱마다 |
| `ping` | 없음 | 로비 · 대기 · 판 끝 화면에서 2초마다(무응답 15초 규칙, 7절) |

서버 → 클라이언트:

| `type` | 필드 | 언제 |
|---|---|---|
| `challenge` | `v` · `nonce`(16진 32자) | 연결 직후 |
| `welcome` | `id`(연결 번호) · `state`(`'lobby'` · `'running'`) · `roster` | 인증 성공 |
| `reject` | `reason`(`'version'` · `'build'` · `'auth'` · `'name'` · `'full'`) | 인증 실패. 보낸 뒤 끊는다 |
| `roster` | `list`(`[{ id, name }]`) · `state` | 로비 인원이 바뀔 때 |
| `start` | `seed` · `options`(`{ wave, god, noSpawn, give }`) · `roster`(`[{ slot, name }]`) · `slot`(받는 쪽의 slot, 대기 중이면 null) | 판 시작 |
| `tick` | `t` · `c`(slot 마다 선로 배열 또는 null) · `l`(이 틱에 빠지는 slot 배열, 없으면 생략) | 틱마다 |
| `lobby` | `reason`(`'over'` · `'desync'` · `'empty'`) · `t`(서버가 마지막으로 보낸 `tick` 의 `t`, D-90) | 판이 끝남 |

`id` 는 연결마다 서버가 1 부터 붙이는 번호이고 slot 과 다르다. slot 은 `start` 때 로비 인원 가운데 연결 차례로 앞의 `--max-players` 명에게 0 부터 붙이고, 나머지는 대기로 다음 판에 넣는다.

상태에 맞지 않는 메시지: 경합으로 생길 수 있는 것은 버린다(`running` 중 `start` · 로비에서 `input` · `hash` · `over`, 두 사람이 거의 같이 Enter 를 누르거나 판 끝과 겹친 메시지). 생길 수 없는 것은 끊는다(`hello` 두 번, 인증 전에 `hello` 아닌 것).

`hash` 의 `t` 는 `t % 120 == 0`, 서버의 지금 틱 이하, 마지막으로 비교한 `t` 보다 커야 한다. 서버가 들고 있는 비교 대기 `t` 는 4개까지이고, 넘으면 가장 오래된 것을 받은 값만으로 비교하고 지운다. `over` 의 `t` 는 지금 틱 이하이고 한 판에 한 번이다. 어긋나면 끊는다(`input`).

클라이언트가 서버 메시지를 검사하는 규칙(악의적 서버 · 가운데서 바꾼 연결에 대비):

| 메시지 | 검사 |
|---|---|
| `start` | `seed` 는 1 ~ 2³¹−1 정수. `options` 의 키는 정확히 `wave`(1 ~ 99 정수) · `god` · `noSpawn`(boolean) · `give`(`src/data/weapons.mjs` 에 있는 id 의 배열, 9개 이하). `createGame` 에 넘길 options 는 이 네 값과 클라이언트의 화면 · 소리 인자로 새로 만들고, `cheats` · `sandbox` · `start` 는 false 로 둔다. `roster` 는 1 ~ 4명, slot 이 0 ~ n−1 로 겹치지 않고 이어지며 이름이 7절 규칙을 지난다. `slot` 은 0 ~ n−1 또는 null |
| `tick` | `t` 가 앞 `t` + 1(첫 틱은 1). `c` 길이가 roster 인원과 같고 원소마다 null 또는 `decodeSimControls` 가 null 이 아님. `l` 은 아직 빠지지 않은 slot |
| `roster` · `welcome` | 이름 규칙, 인원 8명 이하 |
| 큐 | 받아 두고 아직 돌리지 않은 틱이 600개(10초)를 넘으면 끊고 알린다 |

## 6. 서버 (`src/net/server.mjs` · `src/server.mjs`, k18)

| 상태 | 들어가는 때 | 하는 일 |
|---|---|---|
| `lobby` | 서버 시작 · 판 끝 | 인증한 연결을 로비 인원으로 둔다. 아무나 `start` 를 보내면 로비 인원(위 끝 `--max-players`)으로 판을 시작한다 |
| `running` | `start` | 틱마다 `tick` 을 보낸다. 첫 틱의 `t` 는 1 이고, 클라이언트가 그 틱을 `tickGame` 에 넣은 뒤의 `game.tick` 과 같다. 판 중에 인증한 연결은 대기(`start` 의 `slot` null 을 받지 않고 `welcome` 의 `state` 로 안다)로 두고 다음 판에 넣는다 |

틱 시계: `process.hrtime.bigint()` 로 판 시작부터 지난 시간을 재고, 5ms 마다 깨어나 밀린 틱을 차례대로 낸다. 한 번에 10틱보다 많이 밀렸으면 10틱만 내고 시계를 지금으로 맞춘다(서버가 멈췄던 시간은 게임에서 빠진다). 틱마다 플레이어별 합친 값(4절)을 `tick` 의 `c` 에 넣고 OR · null 필드를 비운다. 한 번도 `input` 을 보내지 않은 플레이어는 null 이다.

판 끝: 남은 플레이어 모두에게서 같은 `t` 의 `over` 를 받으면 `lobby`(`'over'`). 처음 `over` 를 받으면 그 `t` 뒤로 `tick` 을 보내지 않는다(끝 판정은 게임 단위라 결정성이 맞으면 모두 같은 `t` 에서 끝난다). 처음 `over` 를 받고 10초가 지나면 받은 것만으로 `lobby`. 남은 플레이어가 0명이면 `lobby`(`'empty'`). `hash` 는 같은 `t` 의 값을 남은 플레이어 모두에게서 받으면 비교하고(5절 위 끝), 다르면 `lobby`(`'desync'`)와 로그 줄. 틱 타이머 콜백 안의 예외도 잡아 로그 줄을 남기고 서버를 계속 돌린다. 끊긴(`destroyed`) 소켓에는 쓰지 않는다.

로그 줄(JSONL): `listen` · `connect`(원격 주소) · `auth`(ok · 실패 이유) · `close`(이유: 7절의 위 끝 이름 · `eof` · `error`) · `start`(seed · 인원) · `leave` · `over` · `desync`(t · 받은 hash 들) · 초마다 `stats`(연결별 보낸 바이트). 암호 · `proof` 는 적지 않는다. 거절한 이름은 원래 값 대신 바이트 길이만 적는다(`JSON.stringify` 는 C1 제어 문자 U+0080 ~ U+009F 를 escape 하지 않는다).

## 7. 보안 위 끝 (k18 · k19)

서버 포트는 인터넷에 열린다. 받은 바이트는 `JSON.parse` 와 5절의 형식 검사만 거치고 코드로 실행하지 않는다(`eval` · `Function` · 동적 `import` · `vm` 를 쓰지 않는다). 한 연결에서 잘못이 생기면 그 연결만 끊고 서버는 계속 돈다(모든 소켓에 `error` 처리, 메시지 처리의 예외를 연결 단위로 잡는다).

| 항목 | 위 끝 · 규칙 | 넘으면 |
|---|---|---|
| 한 줄 길이(클라이언트 → 서버) | 512바이트(줄바꿈 전 버퍼 포함) | 끊음(`line`) |
| 한 줄 길이(서버 → 클라이언트, 클라이언트가 검사) | 65,536바이트 | 클라이언트가 끊고 알림 |
| 메시지 수 | 연결마다 token bucket(초당 150개 채움, 최대 150개) | 끊음(`rate`) |
| 인증한 연결 | 로비 · 대기 · 판을 합해 8개. 한 판의 플레이어는 그중 `--max-players`(≤ 4)명 | `reject('full')` |
| 인증 전 연결 | 32개, 그중 같은 원격 주소 2개. 같은 주소가 2개를 넘으면 새 연결을 바로 `destroy`, 전체 32개가 차면 가장 오래된 인증 전 연결을 끊고 새 연결을 받는다 | `destroy` |
| 인증 시간 | 연결 뒤 5초 안에 `hello` | 끊음(`timeout`) |
| 무응답 | 15초 동안 받은 메시지 없음 | 끊음(`idle`) |
| 인증 실패 | 인증 전에 끊긴 것은 이유(`auth` · `timeout` · `line` · `input` · 형식 오류)와 상관없이 그 원격 주소의 실패로 센다. 1분에 5번이면 5분 동안 그 주소의 연결을 바로 `destroy` | `auth` 로그 |
| 쓰기 밀림 | `socket.writableLength` 가 1 MiB 를 넘음 | 끊음(`slow`) |
| 암호 | 보내지 않는다. 키 = `scrypt(암호, 'peer-bridge-demo-shooter/1', 32, { N: 16384, r: 8, p: 1 })` 를 서버 · 클라이언트가 시작할 때 한 번 만든다. 서버가 `crypto.randomBytes(16)` nonce 를 주고 클라이언트가 `HMAC-SHA256(키, nonce ‖ '\n' ‖ v ‖ '\n' ‖ build ‖ '\n' ‖ name)` 를 보낸다(가운데서 이름 · 판을 바꾸면 proof 가 틀린다). 서버는 proof 가 16진 64자인지 먼저 보고(길이가 다르면 `timingSafeEqual` 이 예외를 낸다) `crypto.timingSafeEqual` 로 비교 | `reject('auth')` |
| 이름 | 1 ~ 12자, `^[가-힣A-Za-z0-9_-]+$`. 서버와 클라이언트가 둘 다 검사한다(이름은 다른 사람의 터미널에 그려지므로 제어 문자 · ESC 가 들어가면 안 된다) | `reject('name')` · 클라이언트는 끊음 |
| 같은 이름 | 로비 · 대기에 같은 이름이 있으면 | `reject('name')` |
| 조작 값 | `decodeSimControls` 가 null | 끊음(`input`) |
| 전송 암호화 | 없다(TLS 는 10절의 만들지 않는 것). 오가는 것은 게임 조작 값 · 이름이고 암호는 선로에 없다 | - |

남는 위험: ① 선로를 엿본 사람은 (nonce, proof) 한 쌍으로 암호를 오프라인에서 추측해 볼 수 있다. scrypt 와 12바이트 최소 길이가 한 번의 추측 비용을 올릴 뿐이다. ② 서버는 자신을 증명하지 않는다. 가짜 서버 · 가운데 중계가 보낼 수 있는 것은 5절 「클라이언트가 서버 메시지를 검사하는 규칙」이 막는 범위다.

## 8. 클라이언트 (`src/net/client.mjs` · `main.mjs` · `loop.mjs` · `screens.mjs`, k19)

| 차례 | 하는 일 |
|---|---|
| 접속 | `openAudio` 와 같이 `openTerminal` 전에 연결 · 인증한다(실패 이유를 stderr 에 쓰고 종료 코드 1. 터미널을 열기 전이라 복구할 화면이 없다). 연결 시간 위 끝 5초 |
| 로비 | 새 `status` `'lobby'`. `screens.mjs` 가 인원 이름(slot 차례대로 `members` 색), 「Enter: 시작 · Esc: 나가기」, 대기 중이면 「진행 중인 판이 끝나면 들어갑니다」를 그린다. 로비에서는 2초마다 `ping` |
| 판 시작 | `start` 를 받으면 5절 검사를 지난 값으로 options 를 새로 만들어(펼치지 않는다) `resetGame` 과 같은 차례로 `createGame` 의 칸을 덮어쓰고 `status = 'playing'`. `slot` 이 null(대기)이면 로비 화면에 남는다 |
| 틱 | 로컬 루프는 지금처럼 1/60초마다 `applyInput` 을 한 번 하고 `encodeSimControls(toSimControls(game.controls))` 를 `input` 으로 보낸다. 받은 `tick` 은 큐에 쌓고, 루프 한 번에 큐의 틱을 `tickGame(game, 1/60, frame)` 으로 돌린다. 큐가 2개 이하면 전부, 넘으면 최대 8개. **버리지 않는다**(`MAX_CATCHUP_TICKS` 의 버림은 단일 판에만). `tickGame` 은 frame 이 있으면 `applyInput` 을 부르지 않는다(3절 차례 1). 큐 위 끝 · 틱 번호 검사는 5절 |
| 상태 전환 | 네트워크 판에서 `game.status` 는 서버 메시지(`start` · `lobby`)와 시뮬레이션(`over`)만 바꾼다. 로컬 입력이 바꾸는 것은 끝내기(`quit`) · 음소거(M) · F3 뿐이다. 그래서 P · Esc · 포커스 잃음(`focusLost`) · H · F1 · `r` · 제목 화면의 Enter · 클릭이 `paused` · `help` · `resetGame` 으로 가지 않는다(가면 그 클라이언트가 받은 frame 을 쓰면서 시뮬레이션을 건너뛰어 바로 어긋난다). 로비 · 판 끝 화면의 Enter 는 `start` 를 보낸다. 도움말은 로비 화면 아래에 줄여 그린다. `controls.mjs` 가 이 갈래를 갖는다 |
| 끝 | 시뮬레이션이 `over` 가 되면 `over` 를 보낸다. 그 뒤 받은 `tick` 은 돌리지 않고 버린다(큐에 쌓지 않는다). `over` 화면은 「Enter: 다음 판」. `lobby` 를 받은 뒤 Enter 면 `start` 를 보낸다. `lobby('desync')` 면 화면 가운데 「동기화가 깨졌습니다(틱 N)」 |
| 연결 끊김 | 서버가 끊거나 틀린 메시지를 받으면 `status = 'over'` 와 같은 화면에 「서버와 연결이 끊겼습니다」, Esc 로 끝낸다. 종료 코드 0 |
| 로그 | `--log` 에 `net` 줄(연결 · 인증 · 시작 · 끝 · 끊김 이유)과 초 요약에 `netQueue`(큐 최대 길이) · `netBytes`(받은 바이트) |

## 9. 결정성

| 규칙 | 내용 |
|---|---|
| 난수 | 시뮬레이션은 `game.rng` 만 쓴다(지금 규칙). 효과는 `game.fx.rng` |
| 반복 차례 | 배열 · `Map` 의 넣은 차례. `Object.keys` 로 차례를 정하는 반복을 시뮬레이션에 새로 넣지 않는다 |
| 조작 값 | 각 클라이언트는 자기 조작도 서버가 돌려준 `tick` 의 값으로 시뮬레이션한다(로컬 값을 바로 쓰지 않는다) |
| 빌드 hash | `src/net/build-hash.mjs` `buildHash()`: `src` 아래 모든 파일(`src/data/sounds/` 와 이름이 `.` 으로 시작하는 파일 · 폴더 빼고)을 상대 경로 차례로 경로 · 길이 · 내용을 SHA-256 에 넣는다. `.` 으로 시작하는 것(`.DS_Store` · SMB 의 `._` 파일)은 머신마다 생기고 지워져 같은 코드에서도 `reject('build')` 가 나므로 뺀다(D-90). 시뮬레이션이 import 하는 파일이 `src/game` · `src/world` 밖(`render/view.mjs` · `render/glyphs.mjs` · `fx/*` · `term/input.mjs` · `ui/sandbox.mjs` · `audio/sound.mjs`)에도 있어 목록을 고르지 않는다. 실행 중인 Node 의 주 판(`process.versions.node` 의 첫 숫자)도 섞는다. 서버와 클라이언트 값이 다르면 `reject('build')` |
| 남는 위험 | CPU 아키텍처가 다른 두 Mac · PC 에서 V8 의 수학 함수(`Math.sin` · `Math.atan2` 등) 결과가 같다는 것은 Node 주 판만으로 보장되지 않는다. 다르면 상태 hash 가 잡아 판을 끝낸다(desync 검출) |
| 상태 hash | `src/game/digest.mjs` `stateHash(game) -> 16진 8자`(k17). 서버 `t` 가 120 의 배수인 틱을 `tickGame` 에 넣은 직후에 계산한다. 넣는 것: `tick` · `rng` 상태(`createRng` 가 낸 함수의 `state()` 메서드, 32비트) · 플레이어마다 `alive` · `x` · `y` · `hp` · `armor` · 든 무기 id · 가진 무기 전부의 `mag` · `reserve`(무기 표 차례) · 수류탄 수 · 적마다 `id` · `x` · `y` · `hp` · 탄환 · 날아가는 수류탄 · 로켓(따로 센다) · 픽업 수 · `wave.number` · `stats.score` 를 FNV-1a 32비트로. 수는 `Float64Array` 의 바이트로 넣는다. 넣지 않는 것: `stats.shotsFired` · `shotsHit`(로컬 플레이어 것만 세서 클라이언트마다 다르다) · `game.messages` · `game.fx` · `camera` · `view` |

## 10. 만드는 것과 만들지 않는 것(예산)

2026-12-11 13:36Z 에 남은 예산은 약 $87, k12 와 사용자 시험 몫 $10 을 빼면 약 $77 이다. 어림(지금까지 카드 세션 $0.3 ~ $7.3, 메인 task 한 번 $0.5 ~ $2): k14 남은 몫 $3, k16 $3, k17 $6, k18 $4, k19 $6, k11 $6, 검토 피어 $4, 메인 세션 $20, 합계 약 $52. 그래서 아래 「만든다」를 이번 범위로 둔다(D-84).

| 만든다 | 만들지 않는다(이유) |
|---|---|
| 협동 2 ~ 4명, 로비 · 시작 · 판 끝 · 다음 판 | 대전(PvP): 편 표에 행을 더하면 규칙은 섰지만(`gameplay.md` 10절) 되살아남 · 점수 규칙을 새로 정해야 한다 |
| 판 중 끊김 처리 · 판 사이 들어오기 | 판 중에 들어오기 · 같은 slot 으로 다시 붙기: 진행 중인 상태를 보내야 한다(1절 방식에는 상태 전송이 없다) |
| desync 검출과 판 끝 | desync 복구: 상태 전송이 필요하다 |
| 7절 위 끝 · HMAC 인증 | TLS: Node `tls` 는 있지만 인증서 발급 · 배포를 사용자가 해야 한다 |
| | 클라이언트 쪽 예측: 내 조작이 RTT 만큼 늦게 보인다. 예측은 되감기 · 다시 돌리기가 필요해 이 예산으로는 만들지 않는다 |
