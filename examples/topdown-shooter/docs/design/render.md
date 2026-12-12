# 기술 설계 7: 그리기 · HUD · 화면

## 1. 그리는 순서 (`src/render/frame.mjs`, T1)

```js
renderFrame(game, screen)
```

| 차례 | 호출 | 모듈 |
|---|---|---|
| 1 | 화면이 100 × 30 보다 작으면 `drawTooSmall(game, screen)` 만 하고 끝낸다 | `ui/screens.mjs` |
| 2 | `game.view = computeView(screen.cols, screen.rows)`(`{ left: 0, top: 1, cols, rows: rows - 3 }`), `screen.clear()`. 같은 함수를 `main.mjs` 가 `createGame` 에 넘길 `view` 를 만들 때와 화면 크기 바뀜에서도 부른다(`architecture.md` 3절) | `frame.mjs` |
| 3 | `status == 'title'` 이면 `drawTitle` 만 하고 끝낸다 | `ui/screens.mjs` |
| 4 | `drawWorld(game, screen)` 바닥 · 데칼 · 벽 | `render/world.mjs` |
| 5 | `drawParticles(game, screen, 'low')` | `fx/particles.mjs` |
| 6 | `drawEntities(game, screen)` 시체 → 픽업 → 적 → 플레이어 → 탄환 → 수류탄 · 로켓 | `render/entities.mjs` |
| 7 | `drawEnemyOverlays(game, screen)` | `render/enemy-overlays.mjs` |
| 8 | `drawParticles(game, screen, 'high')` | `fx/particles.mjs` |
| 9 | `applyLighting(game, screen)` | `fx/lights.mjs` |
| 10 | `drawFloaters(game, screen)` | `fx/floaters.mjs` |
| 11 | `drawAim(game, screen)` | `render/aim.mjs` |
| 12 | `drawHud(game, screen)` | `render/hud.mjs` |
| 13 | `drawOverlay(game, screen)` 일시 정지 · 게임 오버 · 도움말 | `ui/screens.mjs` |
| 13a | `options.sandbox` 이면 `drawSandbox(game, screen)` 맨 위 줄에 고른 키 · 이벤트 이름 · 파티클 수 | `ui/sandbox.mjs` |
| 14 | `game.debug.visible` 이면 디버그 줄(FPS · 프레임 ms · 틱 ms · `KB/f` · 건너뛴 프레임 수 · 적 수 · 파티클 수 · 입력 모드 · `rep <delayMs>/<intervalMs>` · 색 모드 · `controls.moveX/moveY` · `controls.aimX/aimY` · 플레이어 `x, y` · 지금 무기 id). 뒤 카드의 확인이 이 줄을 읽는다 | `frame.mjs` |

게임 화면 밖(HUD 줄)에 월드를 그리지 않도록 world · entities · particles · aim 은 `game.view` 범위로 자른다. `src/render/view.mjs`(T1)의 `inView(game, sx, sy)` 를 쓴다.

## 2. 글자표 (`src/render/glyphs.mjs`, T1)

게임 화면의 글자는 폭 1 글자만 쓴다. `--ascii` 는 동아시아 모호 폭(East Asian Width `A`) 글자를 2칸으로 그리는 터미널을 위한 대체다. 아래 기본 글자 가운데 `·` `•` `█▓▒` `▤` `≈` `─│╲╱` `┌┐└┘` `●○` `×` 가 모호 폭이다(`░` 와 `◜◝◞◟` 는 `N`. Python `unicodedata.east_asian_width` 로 확인했다). 한국어 사용자는 iTerm2 의 모호 폭을 2칸으로 그리는 설정을 켠 경우가 있으므로, `--ascii auto`(기본)는 시작할 때 `·` 를 쓰고 커서 열을 재서 2칸이면 ASCII 글자표를 고른다(`terminal.md` 1.1절). `glyph` 는 `game.caps.ascii` 를 읽는다.

| 이름 | 기본 | `--ascii` |
|---|---|---|
| `wall` | `█` | `#` |
| `wallShade` | `▓` | `#` |
| `brick` | `▒` | `=` |
| `crate` | `▤`(없으면 `▒`) | `x` |
| `barrel` | `0` | `0` |
| `sandbag` | `◠`(U+25E0, East Asian Width `N`) | `n` |
| `floor` | `·` ` ` (무늬 variant 로 고름) | `.` ` ` |
| `grass` | `,` `"` `'` | `,` `"` `'` |
| `water` | `~` `≈` | `~` |
| `rubble` | `:` `;` | `:` |
| `shade` | `█▓▒░ ` | `#%+-. ` |
| `dot` | `·` | `.` |
| `bullet` | `•` | `*` |
| `trail` | `·` | `.` |
| `player` | `@` | `@` |
| `corpse` | `%` | `%` |
| `gunDir` | `─ ╲ │ ╱`(선 글자는 양쪽 방향이 같으므로 8방향을 네 글자로 그린다: 각도를 45도 구간으로 나눠 0 · 180도 `─`, 45 · 225도 `╲`, 90 · 270도 `│`, 135 · 315도 `╱`. 아래가 +y 다) | `- \ \| /` |
| `spinner` | `◜◝◞◟` | `\|/-\` |
| `hpFull` · `hpEmpty` | `█` · `░` | `#` · `-` |
| `reticle` | `+` | `+` |
| `spreadL` · `spreadR` | `[` · `]` | `[` · `]` |
| `laser` | `·` | `.` |
| `arc` | `·` | `.` |
| `bounceMark` | `x` | `x` |
| `impactMark` | `*` | `*` |
| `grenade` | `o` | `o` |
| `shadow` | `.` | `.` |
| `pickupWeapon` | `!` | `!` |
| `pickupHealth` | `+` | `+` |
| `pickupArmor` | `]` | `]` |
| `pickupGrenade` | `o` | `o` |
| `grenadeFull` · `grenadeEmpty` | `●` · `○` | `o` · `-` |
| `boxTL` · `boxTR` · `boxBL` · `boxBR` · `boxH` · `boxV` | `┌ ┐ └ ┘ ─ │` | `+ + + + - \|` |
| `minimapWall` · `minimapDot` | `▒` · `•` | `#` · `*` |
| `barFull` · `barEmpty` | `█` · `░` | `#` · `-` |
| `times` | `×` | `x` |

`glyph(game, name)` 로 읽는다. 다른 모듈에 글자를 직접 적지 않는다. 예외는 두 가지다. ① 효과 레시피(`effects.md` 5절 표)가 쓰는 글자는 경사든 한 글자든 모두 `fx/palette.mjs`(T4)에 이름을 붙여 두고 `--ascii` 판을 함께 둔다(`─` · `·` 같은 모호 폭 글자의 ASCII 짝 포함). 시체 `%` 처럼 이 표에 이름이 있는 글자는 이 표의 이름을 쓴다. ② 적의 글자(`r R S H M`)는 `src/data/enemies.mjs` 에 두고 ASCII 글자만 쓴다. 이 표에 없는 글자가 필요하면 고치지 말고 `question` 으로 묻는다(메인 세션이 이 표와 `glyphs.mjs` 에 더한다).

## 3. 개체 그리기 (`src/render/entities.mjs`, T5)

| 개체 | 그리는 법 |
|---|---|
| 플레이어 | `@` 를 글자색 `memberColor(player)`(slot 0 은 밝은 청록 `#40e0ff`) · 배경 편 표시 색(`teamOf(player.team).mark`, 분대 `#0a4a40`)으로. 조준 방향 옆 칸에 `gunDir` 글자(무기 색, 배경 없음). 구르는 중이면 글자를 밝게, hitFlash 면 글자를 흰색으로(배경은 그대로) |
| 적 | 수치 표의 글자 · 색(종류 구분)을 배경 편 표시 색(`teamOf(enemy.team).mark`, 적 `#5a0a18`) 위에. 조준 방향 옆 칸에 `gunDir`(근접은 없음, 배경 없음). hitFlash 면 글자를 흰색으로. 체력 막대는 T8 의 overlays 가 그린다 |
| 시체 | `%` 검붉음(`#5a0d0d`), 20초 뒤 더 어둡게 |
| 탄환 | 머리 `bullet` 를 그 탄 편의 `shot` 색(분대 `#fff4a0`, 적 `#ff5040`)으로, `trail` 2칸을 점점 어둡게. 이 터미널의 플레이어(`localPlayer(game)`)의 상대 편 탄은 머리 칸 배경을 그 편의 `mark` 로 칠한다(꼬리는 배경 없음) |
| 화염 입자 | 그리지 않는다(효과 모듈이 파티클로 그린다) |
| 수류탄 | `effects.md` 5절 표의 「수류탄 비행 중」 |
| 로켓 | 방향에 맞는 `gunDir` 글자를 그 편의 `shot` 색으로. 플레이어의 상대 편 로켓은 탄환처럼 배경을 그 편의 `mark` 로 |
| 픽업 | 무기는 `!`, 구급상자 `+`(초록), 방어구 `]`(하늘색), 수류탄 `o`(올리브). 배경을 무기 색으로 0.6초 주기로 밝혔다 어둡게 한다. 플레이어에서 12단위 안의 무기 픽업은 위 칸에 `weaponLabel`(`gameplay.md` 3절, 예: `기관단총(연사)`)을 어둡게 쓴다. 사라지기 5초 전부터 깜박인다 |

편 표시(D-64): 개체 칸의 배경이 편을, 글자색이 개체(플레이어 slot · 적 종류)를 나타낸다. 바닥 장식(`·` `,` `'` `"`)은 배경이 바닥색이고 글자만 있으므로, 배경이 칠해진 칸은 개체로 읽힌다. 두 `mark` 는 채도가 0.8 이상인 어두운 색이라 바닥(채도 0.21) · 풀(색상 118도) · 물(색상 214도)과 색상 · 채도로 갈리고, 글자색과의 명도 대비는 분대 4.9 ~ 7.9 · 적 3.4 ~ 6.1 이다(`python3` 로 WCAG 대비식을 계산했다). `applyLighting` 이 먼 칸을 어둡게 해도 색상은 남는다. 탄환 · 로켓의 배경은 「나를 맞힐 수 있는 것」을 표시하므로 상대 편 기준이고, 개체의 배경은 편마다 정해진 색이다(편이 셋 이상이어도 서로 갈린다).

## 4. HUD (`src/render/hud.mjs`, T6)

```js
drawHud(game, screen)
```

| 자리 | 내용 |
|---|---|
| 0행 | `HP` 막대 20칸(빨강 → 초록 경사) + 수치, `AR` 막대 10칸(하늘색) + 수치, `웨이브 n`(쉬는 중이면 남은 초), `처치 n`, `점수 n`(세 자리마다 쉼표) `×배수`(배수 > 1 이면 노랑), 버틴 시간 `mm:ss`, 시험용 인자를 쓴 판이면 오른쪽 끝에 `TEST`(`architecture.md` 7절) |
| 아래 2행 중 위 | 무기 칸 1 ~ 8(HUD 는 상태만 읽는다, `architecture.md` 5절 끝): 가진 무기는 `n weaponLabel`(`1 권총` · `2 기관단총(연사)`), 지금 무기는 반전 색, 없는 칸은 어두운 번호만. 모두 들어가지 않으면 지금 무기만 `n weaponLabel` 로 쓰고 나머지는 번호만 쓴다. 오른쪽 끝에 `탄창/예비`(권총 예비는 `--`), 재장전 중이면 진행 막대 |
| 아래 2행 중 아래 | 수류탄 `● ● ○ ○ ○`(`--ascii` 이면 `o o - - -`), 구르기 재사용 표시, 수류탄 조준 모드(G) 표시, 음소거면 `소리 꺼짐`(`audio.md` 6절), 오른쪽에 최근 처치 알림 1개 |
| 오른쪽 위 구석(게임 화면 안) | 미니맵 30 × 10 칸: 맵 전체를 줄여 벽은 어두운 회색, 적은 빨강 점, 무기 픽업은 노랑, 플레이어는 청록, 지금 화면 범위는 테두리. 배경을 어둡게 해 게임 화면과 구분한다 |
| 게임 화면 테두리 | `game.fx.hurt > 0` 이면 가장자리 2칸 배경에 빨강 `tint(0xff0000, hurt)` |
| 게임 화면 가운데 위 | 웨이브 시작 배너는 효과 모듈의 떠오르는 글자가 그린다 |

한글은 폭 2 이므로 `screen.text` 의 반환값으로 다음 x 를 정한다.

## 5. 화면 (`src/ui/screens.mjs` · `src/ui/title-art.mjs`, T6)

```js
drawTitle(game, screen)
drawOverlay(game, screen)     // paused · over · help 에서만 그린다
drawTooSmall(game, screen)
```

| 화면 | 내용 |
|---|---|
| 제목 | `title-art.mjs` 의 큰 글자 `TOPDOWN SHOOTER`(`█` 로 만든 6행 글꼴, 색 경사가 시간에 따라 흐른다), 조작 요약, 감지한 터미널 기능(키 놓음 감지: kitty 지원 / 근사, 색: truecolor / 256, 마우스: 감지 / 대기, 소리: `afplay` 등 backend 이름 / BEL / 없음(`audio.md` 6절)), `Enter 또는 클릭으로 시작 · H 도움말 · X 끝내기`. 배경에 느린 불씨 파티클 |
| 일시 정지 | 게임 화면 전체를 `dim(0.4)`, 가운데 상자에 `일시 정지` 와 `P 계속 · R 다시 시작 · H 도움말 · X 끝내기` |
| 게임 오버 | 화면을 붉게 tint, `전사` 큰 글자, 점수 · 처치 · 도달 웨이브 · 버틴 시간 · 명중률(`shotsHit / shotsFired`), `R 다시 시작 · X 끝내기` |
| 도움말 | `docs/plan.md` 5절 조작 표와 적 · 픽업 글자 설명, 연사 무기 목록 행(`연사` 뒤에 `WEAPONS.list` 에서 `auto` 인 무기 이름을 무기 색으로). 편 행: 분대는 `glyph(game, 'player')` 를, 적은 `ENEMIES.list` 의 글자 전부를 각 편의 `mark` 배경으로 그리고 그 뒤에 편 이름(`TEAMS` 의 `name`)과 `적 탄환은 붉은 바탕`을 쓴다(예: `@ 분대  rRSHM 적 · 적 탄환은 붉은 바탕`). 모래주머니 행(글자표 `sandbag` 견본과 `지나갈 수 있고 총알은 막는다`). 아무 키나 누르면 이전 화면 |
| 크기 부족 | `터미널을 100x30 이상으로 키워 주세요 (지금 WxH)` |

상자 테두리는 `┌─┐│└┘`(`--ascii` 이면 `+-+|`) 로 그린다. 이 글자들도 `glyphs.mjs` 에 둔다.
