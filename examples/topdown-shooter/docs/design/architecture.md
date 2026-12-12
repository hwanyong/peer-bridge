# 기술 설계 1: 구조

`docs/design/` 의 문서는 열한 편이다. 카드 본문은 이 문서들의 절을 가리킨다.

| 문서 | 다루는 것 |
|---|---|
| `architecture.md`(이 문서) | 언어 · 디렉터리 · 모듈과 주인 카드 · 게임 상태 · 틱 순서 · 이벤트 · 명령행 인자 |
| `terminal.md` | 터미널 수명 · 입력 해석 · 셀 버퍼와 출력 |
| `world.md` | 좌표 단위 · 맵 형식 · 충돌 · 광선 검사 · 카메라 · 길 찾기용 흐름장 |
| `gameplay.md` | 플레이어 · 무기 · 탄환 · 적 · 스폰 · 픽업 · 점수의 수치 |
| `aim.md` | 레티클 · 레이저 조준선 · 수류탄과 로켓 미리보기 · 탄도 함수 |
| `effects.md` | 파티클 · 데칼 · 점광원 · 떠오르는 글자 · 이벤트별 효과 레시피 · 화면 흔들림 |
| `render.md` | 그리는 순서 · 글자표 · 색 · HUD · 화면(제목 · 일시 정지 · 게임 오버 · 도움말) |
| `verification.md` | 실행 확인 도구 `tools/drive.mjs` · `--log` 형식 · 카드별 확인 시나리오 |
| `conventions.md` | 코드 규칙 · 주석과 커밋 글 규칙 · 카드 작업 절차 |
| `audio.md` | 소리: 재생 수단 · 재생 횟수 제한 · 소리 표 · 생성 원본과 WAV 만들기 · 끄는 방법(2026-12-11 추가 요청) |
| `network.md` | 멀티 플레이: 방식 · 포트 · 플레이어 목록 · 시뮬레이션 조작 값 · 프로토콜 · 서버 · 보안 위 끝 · 클라이언트 · 결정성(2026-12-11 사용자 지시, thread `user-request-6`) |

## 1. 언어와 의존성

| 결정 | 근거 |
|---|---|
| Node.js(v26) ESM, 파일 확장자 `.mjs` | 이 Mac 에 이미 있다. `process.stdin.setRawMode` · `process.stdout` 의 `resize` 이벤트로 터미널 입출력을 직접 다룰 수 있다 |
| 외부 패키지 0개 | `npm install` 단계가 없어 `npm start` 하나로 실행된다. 렌더러 · 입력 해석이 게임의 핵심이라 직접 만든다 |
| `package.json` 의 `"type": "module"`, `"scripts": { "start": "node src/main.mjs" }`, `"engines": { "node": ">=22" }` | 실행 명령이 한 가지다 |

## 2. 디렉터리와 주인 카드

모듈마다 주인 카드가 하나다. 카드는 자기 파일만 고친다. 다른 카드의 파일에 고칠 것이 있으면 고치지 않고 `uk comment` 로 `question` 을 남긴다(`conventions.md` 3절). 카드 번호는 `docs/tasks.md` 의 표가 정한다.

| 파일 | 하는 일 | 주인 |
|---|---|---|
| `package.json` | 실행 명령 | T1 |
| `src/main.mjs` | 명령행 인자 해석, 터미널 수명, 게임 루프 시작 | T1 |
| `src/core/loop.mjs` | 고정 시간 간격(1/60초) 시뮬레이션 루프와 렌더 주기 | T1 |
| `src/core/rng.mjs` | 시드 난수(mulberry32) | T1 |
| `src/core/vec.mjs` | 벡터 · 각도 계산 함수 | T1 |
| `src/core/units.mjs` | 좌표 단위 상수와 셀 변환 | T1 |
| `src/core/log.mjs` | `--log` JSONL 기록 | T1 |
| `src/term/terminal.mjs` | 대체 화면 · 마우스 보고 · kitty 키보드 프로토콜 켜고 끄기, 복구 | T1 |
| `src/term/screen.mjs` | 셀 버퍼와 차이 출력 | T1 |
| `src/term/color.mjs` | 색 계산 · SGR 문자열 · 256색 대체 | T1 |
| `src/term/width.mjs` | 글자 폭(한글 2칸) | T1 |
| `src/game/state.mjs` | 게임 상태 만들기 · 다시 시작 | T1 |
| `src/game/events.mjs` | `emit` 과 이벤트 종류 표 | T1 |
| `src/game/tick.mjs` | 틱 순서(4절) | T1 |
| `src/render/frame.mjs` | 그리는 순서(`render.md` 1절) | T1 |
| `src/render/glyphs.mjs` | 글자표(기본 · `--ascii`) | T1 |
| `src/render/view.mjs` | 게임 화면 영역 `computeView(cols, rows)`, 범위 판정 `inView`, 칸 선 긋기 `lineCells`(Bresenham) | T1 |
| `tools/drive.mjs` | tmux 로 게임을 띄워 키 · 마우스를 보내고 화면을 읽는 확인 도구 | T1 |
| `src/term/input.mjs` | 바이트열 → 키 · 마우스 · 포커스 · 질의 응답 이벤트 | T2 |
| `src/term/probe.mjs` | 터미널 기능 질의(kitty 키보드 · 모호 폭, `terminal.md` 1.1절) | T2 |
| `src/game/controls.mjs` | 입력 상태 → 이번 틱의 조작 값 | T2 |
| `src/world/map.mjs` | 맵 읽기 · 타일 질의 · 원 충돌 · 광선 검사 · 타일 피해 | T3 |
| `src/world/camera.mjs` | 카메라 추적 · 흔들림 적용 · 화면 ↔ 월드 변환 | T3 |
| `src/data/maps/arena.txt` | 맵 한 장. T1 은 빈 구현으로 `world.md` 2절 형식의 60 × 20 맵(바깥 `#`, 안 `.`, 가운데 `+` 한 곳)을 쓴다 | T3 |
| `src/render/world.mjs` | 바닥 · 벽 · 데칼 그리기 | T3 |
| `src/fx/particles.mjs` | 파티클 풀 | T4 |
| `src/fx/decals.mjs` | 바닥 자국 | T4 |
| `src/fx/lights.mjs` | 점광원과 주변 어둠 | T4 |
| `src/fx/floaters.mjs` | 떠오르는 글자(피해 수치 · 획득 알림) | T4 |
| `src/fx/palette.mjs` | 색 경사 · 글자 경사 표 | T4 |
| `src/ui/sandbox.mjs` | `--sandbox` 효과 시험장 | T4 |
| `src/game/player.mjs` | 플레이어 이동 · 구르기 · 피해 · 죽음 | T5 |
| `src/game/weapons.mjs` | 무기 보유 · 사격 · 재장전 · 바꾸기 | T5 |
| `src/data/weapons.mjs` | 무기 수치 표 | T5 |
| `src/game/projectiles.mjs` | 총알 · 관통탄 · 화염 입자의 이동과 명중 | T5 |
| `src/game/damage.mjs` | 개체 피해 · 넉백 · 죽음 처리 공통 함수 | T5 |
| `src/render/entities.mjs` | 플레이어 · 적 · 시체 · 탄환 · 픽업 그리기 | T5 |
| `src/render/hud.mjs` | 위 1줄 · 아래 2줄 HUD · 미니맵 · 피격 테두리 | T6 |
| `src/ui/screens.mjs` | 제목 · 일시 정지 · 게임 오버 · 도움말 · 크기 부족 화면 | T6 |
| `src/ui/title-art.mjs` | 제목 글자 그림 데이터 | T6 |
| `src/fx/effects.mjs` | 이벤트 → 효과 레시피, 화면 흔들림 값 | T7 |
| `src/game/enemies.mjs` | 적 행동 · 사격 | T8 |
| `src/data/enemies.mjs` | 적 수치 표 | T8 |
| `src/game/spawner.mjs` | 웨이브 · 적 출현 | T8 |
| `src/world/flowfield.mjs` | 플레이어까지의 흐름장(너비 우선 탐색) | T8 |
| `src/render/enemy-overlays.mjs` | 적의 조준 예고선 · 체력 막대 | T8 |
| `src/game/ordnance.mjs` | 수류탄 · 로켓의 비행 · 던지기 · 발사 | T9 |
| `src/game/ballistics.mjs` | 탄도 계산(실제 비행과 미리보기가 함께 쓰는 함수) | T9 |
| `src/game/explosions.mjs` | 폭발 피해 · 연쇄 · 타일 파괴 · 화재 타일 | T9 |
| `src/render/aim.mjs` | 레티클 · 레이저 조준선 · 미리보기 | T9 |
| `src/game/pickups.mjs` | 무기 · 회복 · 방어구 · 수류탄 출현과 획득 | T10 |
| `src/data/pickups.mjs` | 픽업 수치 표 | T10 |
| `src/data/sounds.mjs` | 소리 표(`audio.md` 3절) | T14 |
| `src/data/sounds/*.wav` | 소리 원본 17개(ElevenLabs 생성, `audio.md` 3.1절) | 메인 세션 |
| `src/audio/wav.mjs` | 원본 WAV 읽기 · 자르기 · 음량 → WAV 바이트열 | T14 |
| `tools/measure-sounds.mjs` | 원본마다 길이 · 최댓값 · 앞 무음 길이 출력 | T14 |
| `src/audio/sound.mjs` | 재생 수단 고르기 · WAV 보관 · 이벤트 → 소리 재생 · 음소거 | T14 |
| `src/data/teams.mjs` | 편 표(`gameplay.md` 10절) | T16 |
| `src/game/teams.mjs` | 싸우는 개체 목록 · 상대 편 판정 · 편 찾기 · 플레이어 slot 색. `localPlayer` 는 T17 이 더한다 | T16 |
| `src/game/digest.mjs` | 상태 hash `stateHash`(`network.md` 9절) | T17 |
| `src/game/sim-controls.mjs` | 시뮬레이션 조작 값 · 선로 형식 · 합치기(`network.md` 4절) | T18 |
| `src/net/protocol.mjs` | 메시지 형식 검사 · 줄 나누기 · 위 끝 상수(`network.md` 5절 · 7절) | T18 |
| `src/net/build-hash.mjs` | 빌드 hash(`network.md` 9절) | T18 |
| `src/net/server.mjs` · `src/server.mjs` | 서버 상태 · 틱 시계 · 인증 · 위 끝(`network.md` 6절 · 7절), 서버 인자 해석 | T18 |
| `tools/net-probe.mjs` | 서버 시험 클라이언트(T18-2 · T18-3 · T19-4) | T18 |
| `src/net/client.mjs` | 접속 · 인증 · 틱 큐 · 조작 값 보내기(`network.md` 8절) | T19 |
| `tools/watch-cards.mjs` | 카드 세션의 `result` · `question` 코멘트를 감시해 메인 세션에 알리고, 답하지 않은 것은 10분 뒤 다시 알린다(`docs/tasks.md` 3절, D-32) | 메인 세션 |
| `tools/measure-afplay.mjs` | `afplay` 를 띄우는 비용 측정(`audio.md` 1절 표를 다시 잴 때) | 메인 세션(D-54) |
| `README.md` | 실행법 · 조작법 · 구조 요약 | T12 |

2026-12-11 추가 요청의 카드는 주인이 끝난(done) 파일을 고친다. k13(연사 표시)은 `src/game/weapons.mjs` · `src/render/hud.mjs` · `src/render/entities.mjs` · `src/ui/screens.mjs`, k14(소리)는 위 T14 파일 세 개와 `src/main.mjs` · `src/game/state.mjs` · `src/game/tick.mjs` · `src/game/controls.mjs` · `src/core/log.mjs` · `src/term/terminal.mjs` · `src/render/hud.mjs` · `src/ui/screens.mjs` 를 고친다. 두 카드가 함께 고치는 `hud.mjs` · `screens.mjs` 때문에 k14 는 k13 커밋 뒤에 실행한다(`docs/tasks.md` 2절, D-57).

두 번째 추가 요청(같은 날)의 카드: k15(통과할 수 있는 사물)는 `src/world/map.mjs` · `src/data/maps/arena.txt` · `src/render/world.mjs` · `src/render/glyphs.mjs` · `src/game/projectiles.mjs` · `src/game/ballistics.mjs` · `src/game/explosions.mjs` · `src/fx/particles.mjs` · `src/fx/effects.mjs`, k16(편 구분)은 위 T16 파일 두 개와 `src/game/player.mjs` · `src/game/damage.mjs` · `src/game/enemies.mjs` · `src/game/weapons.mjs` · `src/game/ordnance.mjs` · `src/game/projectiles.mjs` · `src/game/ballistics.mjs` · `src/game/explosions.mjs` · `src/render/entities.mjs` · `src/ui/screens.mjs` 를 고친다. k15 는 k13 · k14 와 겹치는 파일이 없어 k13 과 함께 실행하고, k16 은 k13(`weapons.mjs` · `entities.mjs` · `screens.mjs`) · k14(`screens.mjs`) · k15(`projectiles.mjs` · `ballistics.mjs` · `explosions.mjs`) 커밋 뒤에 실행한다(D-66).

T1 은 T2 ~ T10 의 파일을 이 문서와 각 설계 문서의 시그니처대로 빈 구현(아무것도 하지 않거나 빈 값을 반환하는 함수)으로 만든다. `tick.mjs` · `frame.mjs` 가 처음부터 모든 모듈을 부르므로, 뒤 카드는 자기 파일의 본문만 채우고 연결 파일은 고치지 않는다. 빈 구현은 주인 카드가 채우면서 없어진다.

## 3. 게임 상태

`src/game/state.mjs` 의 `createGame(options, view)` 가 만든다. `view` 는 `computeView(cols, rows)`(`render/view.mjs`)의 결과다. `main.mjs` 는 `term.size()` 로, `node -e` 확인은 `computeView(140, 45)` 로 만들어 넘긴다. 모든 시스템은 이 객체 하나를 첫 인자로 받는다. 모듈 최상위에 가변 상태를 두지 않는다.

```js
game = {
  options,            // 명령행 인자 해석 결과(7절)
  rng,                // createRng(seed). Math.random 을 쓰지 않는다
  time: 0,            // 게임 시간(초). 일시 정지 동안 멈춘다
  tick: 0,
  status,             // 'title' | 'lobby' | 'playing' | 'paused' | 'over' | 'help' | 'quit'. 처음 값은 options.connect ? 'lobby' : options.start ? 'playing' : 'title'
                      // 'lobby' 는 네트워크 판에만 있다. 네트워크 판의 전환은 network.md 8절 「상태 전환」이 정한다(6절 표는 단일 판)
                      // 'quit' 는 controls.mjs 가 끝내기(6절)에서 둔다. loop.mjs 가 그 틱 뒤 멈추므로 'quit' 로 그리는 프레임은 없다
  map,                // world/map.mjs loadMap 결과
  camera,             // world/camera.mjs createCamera 결과
  view,               // 게임 화면 영역 { left, top, cols, rows }. createGame 의 인자로 받고,
                      // 화면 크기 바뀜(main.mjs 의 onResize) · renderFrame 차례 2 에서 computeView 로 다시 정한다
                      // 그래서 첫 틱의 camera · screenToWorld 도 view 를 읽을 수 있다
  input,              // term/input.mjs createInputState 결과
  controls,           // game/controls.mjs applyInput 이 채운다. 틱마다 다시 정하는 값과,
                      // 틱을 넘어 남는 grenadeMode(G 모드)를 함께 갖는다(terminal.md 3절)
                      // 처음 값: terminal.md 3절 표의 모든 필드가 0 · false · null, aimX/aimY 는 player.x/player.y
  sandbox: { digit: 0 },   // ui/sandbox.mjs 가 쓴다. --sandbox 가 아니면 읽지 않는다
  players: [],        // 플레이어 개체, 차례가 slot(network.md 3절, T17). game.player 는 T17 이 지웠다. 이 터미널의 플레이어는 localPlayer(game)
  localSlot: 0,       // 이 터미널의 플레이어 slot. 네트워크 판은 start 메시지의 slot
  enemies: [],
  projectiles: [],    // 총알 · 관통탄 · 화염 입자
  ordnance: [],       // 수류탄 · 로켓
  pickups: [],
  corpses: [],        // { x, y, glyph, color, time } 최대 200개, 넘치면 오래된 것부터 지운다
  pendingExplosions: [], // { x, y, radius, damage, power, sourceId, ordnanceId, delay }. ordnanceId 는 수류탄 · 로켓의 id, 그 밖은 0
  fires: [],          // 불타는 타일 { tx, ty, until }
  fx: {               // 효과 모듈의 상태. createGame 이 아래 생성 함수(T4 의 빈 구현)를 부른다
    rng,              // createRng(seed + 1). 효과 전용 난수(effects.md 머리말)
    particles,        // fx/particles.mjs createParticles()
    decals,           // fx/decals.mjs createDecals(map)
    lights,           // fx/lights.mjs createLights()
    floaters,         // fx/floaters.mjs createFloaters()
    shake: { trauma: 0 },
    hurt: 0,          // 플레이어 피격 표시(0~1). effects 가 올리고 낮추고 hud 가 읽는다
  },
  events: [],         // 이번 틱의 이벤트(5절)
  stats: { score: 0, kills: 0, combo: 0, comboUntil: 0, timeAlive: 0, shotsFired: 0, shotsHit: 0 },   // 웨이브 번호는 wave.number 하나에만 둔다
  wave: { number: 0, quota: 0, spawned: 0, killed: 0, state: 'rest', restUntil: 0, nextSpawnAt: 0 },   // spawner.mjs 가 쓴다. nextSpawnAt 은 다음 출현의 game.time
  flow: null,         // world/flowfield.mjs createFlowField 결과. enemies.mjs 가 처음 갱신할 때 만들고 0.25초마다 갱신한다(field.updatedAt)
  itemTimer: { nextWeaponAt: 0 },   // pickups.mjs 가 쓴다. 다음 무기 출현의 game.time
  messages: [],       // 처치 · 획득 알림 { text, color, until, slot }. slot 은 그 알림을 볼 플레이어의 slot, null 이면 모두(처치 · 웨이브). hud.mjs 가 slot 이 null 이거나 localPlayer 의 slot 인 것만 그린다(D-94)
  nextId: 1,
  caps: { kitty: false, ascii: false, mouseSeen: false, colorMode: 'truecolor' },   // kitty · ascii 는 probe.result(terminal.md 1.1절)
  debug: { visible: false, fps: 0, frameMs: 0, tickMs: 0, bytesPerFrame: 0, skippedFrames: 0 },
                      // visible 은 F3(controls.mjs)이 뒤집는다. 나머지는 loop.mjs 가 실제 시간 1초마다 직전 1초 값으로 바꾼다
                      // (frameMs · tickMs · bytesPerFrame 은 평균, fps · skippedFrames 는 횟수. --log 요약 줄과 같은 값)
  log: null,          // --log 가 없으면 null. 있으면 main.mjs 가 core/log.mjs createLog(path, audio) 결과 { fd, moveX, moveY, audio } 를 넣는다. writeSecond 가 audio.counts 를 요약 줄의 sound* 칸으로 붙이고 비운다(audio 가 null 이면 0)
  audio: null,        // main.mjs 가 audio/sound.mjs openAudio 결과를 넣는다(audio.md 5절). node -e 확인에서는 null 이라 소리가 나지 않는다
                      // moveX · moveY 는 move 줄 판정에 쓰는 앞 틱 값(verification.md 2절)
  net: null,          // 단일 판은 null. --connect 판이면 main.mjs 가 net/client.mjs connectToServer 결과(소켓 · 받은 틱 큐 · 로비 인원 · 서버 상태 · 끊김 이유 · 어긋남 알림)를 넣는다
                      // 단일 판과 네트워크 판은 game.net 이 null 인지로만 가른다(D-93). controls.mjs · screens.mjs · loop.mjs 가 읽는다
}
```

모듈이 쓰는 상태는 위 모양에 이름이 있는 칸에만 둔다. 위에 없는 칸이 필요하면 그 카드가 `question` 으로 묻고, 메인 세션이 이 문서와 `state.mjs` 를 고친다.

`resetGame(game, options = game.options)`(다시 시작)은 `fresh = createGame(options, game.view)` 를 만든 뒤, `caps` · `input` · `debug` · `log` · `audio` · `net` 을 뺀 `fresh` 의 모든 칸을 기존 `game` 객체에 덮어쓴다(`Object.assign`). `options` 인자는 네트워크 판이 `start` 메시지로 새로 만든 값을 넘길 때만 쓴다(`network.md` 8절 「판 시작」). 단일 판은 인자 없이 불러 지금 `options` 그대로다. 새 객체를 돌려주지 않는다. `resetGame` 은 `applyInput`(`controls.mjs`) 안에서 불리는데 `loop.mjs` · `main.mjs` 는 처음 만든 `game` 참조를 들고 있기 때문이다. `options` 와 `view` 는 `fresh` 에도 같은 값이 들어가므로 그대로 남는다. 나머지 칸은 모두 처음 값으로 돌아간다. 시드는 `options.seed` 그대로다(같은 시드면 같은 판이 다시 시작된다). 시험장(`--sandbox`)의 「적이 나오지 않음 · 피해 없음」도 `options` 에 있으므로(7절) 다시 시작해도 남는다.

`resetGame` 을 부르는 곳은 단일 판의 `applyInput` 과 네트워크 판의 `start` 처리(`src/net/client.mjs`) 두 곳이다. 아래는 `applyInput` 쪽이다. `Object.assign` 이 `controls` 와 `status` 도 `fresh` 의 값(새 `controls` 객체, `options.start` 가 아니면 `'title'`)으로 바꾸므로, 그 뒤 처리는 `applyInput` 이 정한다(`terminal.md` 3절 「다시 시작한 틱」): `status` 를 `'playing'` 으로 두고, 그 틱의 조작 값은 `fresh` 의 처음 값 그대로 둔다(왼쪽 단추가 눌려 있으면 `fireBlocked` 만 true 로 둔다. `terminal.md` 3절 「왼쪽 단추 막음」).

개체(플레이어와 적이 함께 쓰는 모양):

```js
entity = {
  id, kind: 'player' | 'enemy', type,      // type 은 적 수치 표의 id, 플레이어는 'player'
  team,                                    // 소속 편 id(gameplay.md 10절). 플레이어 'squad', 적 'horde'. kind 는 조종 주체(사람 · AI)다
  slot: 0,                                 // 플레이어만. 같은 편 안의 플레이어 차례(gameplay.md 10절)
  team,                                    // 소속 편 id(gameplay.md 10절). 플레이어 'squad', 적 'horde'. kind 는 조종 주체(사람 · AI)다
  slot: 0,                                 // 플레이어만. 같은 편 안의 플레이어 차례(gameplay.md 10절)
  x, y, vx, vy, radius,                    // 월드 단위(world.md 1절)
  hp, maxHp, armor,                        // armor 는 플레이어만 쓴다
  angle,                                   // 조준 방향(라디안, 0 = 오른쪽, 아래가 +)
  alive: true,
  hitFlash: 0,                             // 남은 초. 0 보다 크면 흰색으로 그린다
  dashTime: 0, dashCooldown: 0,            // 플레이어만. 남은 구르기 초 · 남은 재사용 초(0 이면 준비). player.mjs 가 쓰고
                                           // damage.mjs(dashTime > 0 이면 피해 없음) · render/hud.mjs(dashCooldown) · render/entities.mjs 가 읽는다
  dashDirX: 0, dashDirY: 0,                // 플레이어만. 구르는 방향(단위 벡터). 구르기를 시작할 때 고정한다(gameplay.md 1절)
  deathTime: null,                         // 플레이어만. 죽은 game.time, 살아 있으면 null. damage.mjs · removePlayer 가 쓰고, player.mjs 가 모든 플레이어의 가장 늦은 deathTime 부터 1.2초 뒤 status 'over'(network.md 3절)
  weapons: { ... },                        // weapons.mjs 가 정한다(gameplay.md 3절)
  ai: { ... },                             // 적만. enemies.mjs 가 정한다
}
```

## 4. 틱 순서

`src/core/loop.mjs` 는 1/60초 고정 간격으로 `tickGame(game, 1/60)` 를 부르고, 렌더 간격(기본 1/30초)마다 `renderFrame(game, screen)` 과 `screen.flush()` 를 부른다. 한 번에 따라잡는 틱은 최대 5개다(그 이상 밀리면 버린다). 렌더 차례에 `term.pending() > 0` 이면 그 프레임을 건너뛴다(`terminal.md` 4절 「출력 밀림」). `tickGame` 뒤 `game.status` 가 `'quit'` 이면 루프를 끝낸다(6절).

`src/game/tick.mjs` 의 `tickGame`:

| 차례 | 호출 | 모듈 |
|---|---|---|
| 1 | `applyInput(game)` 입력 상태에서 이번 틱의 조작 값을 만들고 화면 전환(일시 정지 · 도움말 · 다시 시작)을 처리 | `game/controls.mjs` |
| 1a | `options.sandbox` 이면 `updateSandbox(game)` 고른 숫자 키와 클릭(`controls.sandboxDigit` · `sandboxClick`)으로 이벤트를 낸다 | `ui/sandbox.mjs` |
| 2 | `status != 'playing'` 이면 효과 갱신(차례 11)만 하고 끝낸다 | `tick.mjs` |
| 3 | `updatePlayer(game, dt)` | `game/player.mjs` |
| 4 | `updateWeapons(game, dt)` 플레이어 사격 · 재장전 · 바꾸기 | `game/weapons.mjs` |
| 5 | `updateEnemies(game, dt)` 흐름장 갱신 포함 | `game/enemies.mjs` |
| 6 | `updateProjectiles(game, dt)` | `game/projectiles.mjs` |
| 7 | `updateOrdnance(game, dt)` 수류탄 · 로켓 | `game/ordnance.mjs` |
| 8 | `updateExplosions(game, dt)` `pendingExplosions` 처리 · 화재 타일 | `game/explosions.mjs` |
| 9 | `updateSpawner(game, dt)` | `game/spawner.mjs` |
| 10 | `updatePickups(game, dt)` 출현 · 획득 · 적 사망 이벤트를 읽어 떨어뜨리기 | `game/pickups.mjs` |
| 11 | `applyEffects(game, dt)` 이번 틱 이벤트로 효과를 만들고, 파티클 · 데칼 · 광원 · 떠오르는 글자 · 흔들림을 갱신 | `fx/effects.mjs` |
| 12 | `updateCamera(game, dt)` | `world/camera.mjs` |
| 13 | `writeEvents(game)` `--log` 가 있으면 기록 | `core/log.mjs` |
| 13a | `playSounds(game)` 이번 틱 이벤트로 효과음을 낸다(`audio.md` 2절 · 3절) | `audio/sound.mjs` |
| 14 | `game.events.length = 0`, `game.time += dt`, `game.tick += 1` | `tick.mjs` |

이벤트는 차례 14 에서 지운다. 그래서 같은 틱에서 뒤 차례의 시스템은 앞 차례가 낸 이벤트를 읽을 수 있다(예: 차례 10 의 픽업이 차례 6 의 `death` 를 읽는다).

## 5. 이벤트

시스템 사이의 결합은 `game.events` 로만 한다. 게임 규칙 모듈은 효과를 직접 만들지 않고 이벤트를 낸다. `src/game/events.mjs` 의 `emit(game, type, fields)` 가 `{ type, t: game.time, ...fields }` 를 넣는다. 표에 없는 type 을 넣으면 예외를 던진다. `fields` 에 `type` · `t` 가 있어도 예외를 던진다. 뒤에 펼친 값이 이벤트 type · 시각을 덮어 그 이벤트를 아무도 찾지 못하기 때문이다. 개체 종류(적 수치 표의 id, 플레이어는 `'player'`)는 `entityType` 으로 넣는다(D-45).

| type | 필드 | 내는 모듈 | 읽는 모듈 |
|---|---|---|---|
| `shot` | `x, y, angle, weapon, ownerId`, 관통탄이면 `endX, endY` 도 | weapons | effects · sound |
| `bulletHitWall` | `x, y, angle, tx, ty, tile` | projectiles | effects |
| `damage` | `targetId, amount, x, y, angle, cause` | damage | effects · sound |
| `death` | `id, kind, entityType, x, y, angle, cause, killerId` | damage | effects · pickups · spawner · sound |
| `explosion` | `x, y, radius, power, sourceId, ordnanceId` | explosions | effects · log · sound |
| `throw` | `ordnanceId, x, y, angle, predictedX, predictedY, camX, camY, fuse` | ordnance | effects · log · sound |
| `bounce` | `x, y` | ordnance | effects |
| `rocketLaunch` | `x, y, angle, ownerId` | ordnance | effects · sound |
| `pickup` | `item, weapon, label, x, y` | pickups | effects · sound |
| `itemSpawn` | `item, weapon, x, y` | pickups | effects |
| `enemySpawn` | `id, entityType, x, y` | spawner | effects |
| `waveStart` | `number, quota` | spawner | effects · sound |
| `reload` | `weapon, ownerId` | weapons | log · sound |
| `dash` | `x, y, angle` | player | effects · sound |
| `tileDestroyed` | `tx, ty, tile` | map(`damageTile`) | effects |
| `ignite` | `tx, ty, until` | explosions(`igniteTile`. 화염 탄환도 이 함수를 부른다) | effects |
| `telegraph` | `ownerId, x, y, angle, duration` | enemies | effects |

`cause` 값: `'bullet' | 'rail' | 'flame' | 'explosion' | 'melee' | 'fire'`.

`pickup` · `itemSpawn` 의 `weapon`: 픽업 개체의 `weapon`(무기 id). `item` 이 `'weapon'` 이 아니면 null. effects 가 `WEAPONS.byId.get(weapon)` 으로 무기 색을 고른다(`effects.md` 5절, D-94).

HUD 와 화면(`render/hud.mjs` · `ui/screens.mjs`)은 이벤트를 읽지 않는다. 이벤트는 틱 차례 14 에서 지워지고 `renderFrame` 은 틱 뒤에 돌기 때문이다. HUD 는 상태를 읽는다: `fx.hurt`(피격 테두리), `messages`(처치 · 획득 알림), `player.weapons.reloading`(재장전 막대), `wave`(웨이브 · 쉬는 시간), `controls.grenadeMode`.

점수는 `state.mjs` 의 `scoreKill(game, event)` 가 매긴다. `damage.mjs` 가 `death` 를 낼 때 같은 자리에서 부른다(`gameplay.md` 7절).

## 6. 상태 전환

| 지금 | 입력 | 다음 |
|---|---|---|
| `title` | Enter · 왼쪽 클릭 | `playing`(`resetGame`) |
| `playing` | P · Esc · 포커스 잃음 | `paused` |
| `paused` | P · Esc · 왼쪽 클릭 | `playing` |
| `paused` · `over` | R | `playing`(`resetGame`) |
| `paused` · `over` · `title` | X | `quit` |
| 어디서나 | Ctrl+C | `quit` |
| 어디서나 | H · F1 | `help`(나가면 이전 상태) |
| `playing` | 플레이어 hp 0 | `over` |

`playing`(`resetGame`) 두 줄은 `applyInput` 이 `resetGame` 을 부른 뒤 `game.status = 'playing'` 으로 둔다(`terminal.md` 3절 「다시 시작한 틱」). `fresh` 의 `status` 는 `options.start` 가 아니면 `'title'` 이기 때문이다. `playing` 으로 바꾼 왼쪽 클릭은 단추를 놓을 때까지 사격 · 투척이 되지 않는다(`terminal.md` 3절 「왼쪽 단추 막음」).

`quit` 두 줄은 `applyInput` 이 `game.status = 'quit'` 만 두고, 프로세스를 끝내지 않는다. 터미널 수명의 주인은 `main.mjs` 다(2절). `loop.mjs` 는 `tickGame` 을 부른 뒤마다 `status` 를 보고 `'quit'` 이면 타이머를 멈추고 렌더하지 않고 끝난다. `main.mjs` 는 루프가 끝나면 `term.close()` 를 부르고 종료 코드 0 으로 끝낸다. 신호(`SIGINT` · `SIGTERM` · `SIGHUP`)로 끝나는 경로는 이와 따로 `terminal.mjs` 의 처리기가 맡는다(`terminal.md` 1절).

## 7. 명령행 인자

`src/main.mjs` 가 해석해 `game.options` 에 둔다. 칸 이름은 인자 이름의 camelCase 다(`--no-spawn` → `options.noSpawn`, `--god` → `options.god`). 모르는 인자는 사용법을 stderr 에 내고 종료 코드 2 로 끝낸다. 네트워크 판 인자(`--connect` · `--name` · `--password`)와 함께 쓸 수 없는 인자는 `network.md` 2절이 정한다.

| 인자 | 기본값 | 뜻 |
|---|---|---|
| `--seed <정수>` | 현재 시각 | 난수 시드 |
| `--fps <정수>` | 30 | 렌더 주기 |
| `--ascii auto\|on\|off` | `auto` | 글자표를 ASCII 로 바꾼다(`render.md` 2절). `auto` 는 시작할 때 `·` 의 폭을 재서 2칸이면 켠다(`terminal.md` 1.1절) |
| `--color truecolor\|256` | 자동 감지 | 색 모드 |
| `--kitty auto\|on\|off` | `auto` | kitty 키보드 프로토콜. `on` 은 질의 없이 켠 것으로 본다(시험용, `terminal.md` 1.1절) |
| `--log <경로>` | 없음 | 이벤트와 초당 요약을 JSONL 로 쓴다(`verification.md` 2절) |
| `--sound auto\|player\|bell\|off` | `auto` | 소리 재생 수단(`audio.md` 1절 · 6절). `player` 는 재생 명령이 없으면 종료 코드 2 |
| `--volume <0~100>` | 70 | 효과음 음량. WAV 를 만들 때 곱한다(`audio.md` 4절) |
| `--start` | 꺼짐 | 제목 화면을 건너뛴다 |
| `--god` | 꺼짐 | 플레이어가 피해를 받지 않는다(시험용) |
| `--no-spawn` | 꺼짐 | 적이 나오지 않는다(시험용) |
| `--give <무기id,…>` | 없음 | 시작할 때 무기를 준다(시험용) |
| `--sandbox` | 꺼짐 | 효과 시험장(`effects.md` 7절). `main.mjs` 가 인자를 해석할 때 `options.start` · `options.noSpawn` · `options.god` 도 참으로 둔다. 시험장을 시작하는 함수는 따로 없다 |
| `--wave <정수>` | 1 | 이 웨이브부터 시작한다(시험용. 웨이브 14 이상이면 동시 생존 상한이 40 이다) |
| `--connect <호스트:포트>` | 없음 | 멀티 플레이 서버에 접속한다. 시뮬레이션 인자(`--seed` · `--wave` · `--god` · `--no-spawn` · `--give` · `--cheats` · `--sandbox` · `--start`)와 함께 쓰면 종료 코드 2(`network.md` 2절) |
| `--name <이름>` | 없음 | 멀티 플레이 이름(1 ~ 12자). `--connect` 에 필요하고 없으면 종료 코드 2 |
| `--password <암호>` | 환경 변수 `SHOOTER_PASSWORD` | 접속 암호(12바이트 이상). `ps` 에 보이므로 환경 변수를 권한다 |
| `--cheats` | 꺼짐 | 시험용 키를 켠다. F6: 살아 있는 적 전부에 `applyDamage`(피해 9999, `cause: 'bullet'`, `sourceId` 플레이어)를 해서 처치로 센다. 이 인자가 없으면 F6 은 아무것도 하지 않는다 |

시험용 인자(`--god` · `--no-spawn` · `--give` · `--wave` · `--cheats`)를 쓴 판은 HUD 위 줄 오른쪽 끝에 `TEST` 를 쓴다(T6). 점수가 실제 플레이와 섞이지 않게 하려는 것이다.
