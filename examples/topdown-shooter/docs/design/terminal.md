# 기술 설계 2: 터미널 입출력

## 1. 터미널 수명 (`src/term/terminal.mjs`, T1)

```js
openTerminal() -> term              // kitty 인자를 받지 않는다. push 는 setKitty 만 한다(아래)
term.write(str)
term.onData(handler)                // stdin 바이트(Buffer)
term.onResize(handler)              // ({ cols, rows })
term.size() -> { cols, rows }
term.pending() -> number            // stdout.writableLength. 0 보다 크면 앞 프레임을 아직 다 내보내지 못한 것이다(4절 「출력 밀림」)
term.setKitty(on)                   // on 이면 ESC[>11u(push), 아니면 ESC[<u(pop)를 쓰고 push 상태를 기억한다.
                                    // 지금 push 상태와 같은 값으로 부르면 아무것도 쓰지 않는다(push 는 많아야 한 겹).
                                    // ESC[>11u · ESC[<u 를 쓰는 유일한 함수다. 부르는 곳은 두 군데다:
                                    // --kitty on 이면 main.mjs(1.1절 끝 문단), --kitty auto 면 probe 의 2단계
term.close()                        // 켠 것을 모두 되돌린다. push 상태면 setKitty(false) 를 부른다. 두 번 불러도 한 번만 한다
```

켤 때 차례대로 쓰는 것과 끌 때 되돌리는 것:

| 켤 때 | 뜻 | 끌 때 |
|---|---|---|
| `stdin.setRawMode(true)` | 줄 단위 입력 · 반향 끄기 | `setRawMode(false)` |
| `ESC[?1049h` | 대체 화면 | `ESC[?1049l` |
| `ESC[?25l` | 커서 숨김 | `ESC[?25h` |
| `ESC[?1003h ESC[?1006h` | 모든 마우스 움직임 보고 · SGR 형식 | `ESC[?1006l ESC[?1003l` |
| `ESC[?1004h` | 포커스 이벤트 | `ESC[?1004l` |
| `ESC[?7l` | 자동 줄바꿈 끔. 맨 오른쪽 아래 칸을 써도 화면이 스크롤되지 않는다 | `ESC[?7h` |
| `ESC[>11u` (`term.setKitty(true)`. `--kitty on` 이면 `main.mjs`, `--kitty auto` 면 1.1절 기능 질의의 2단계) | kitty 키보드 프로토콜 플래그 1+2+8(구분 · 이벤트 종류 · 모든 키를 이스케이프로) | `ESC[<u`(push 상태일 때만) |

복구 경로: `process.on('exit')`, `SIGINT` · `SIGTERM` · `SIGHUP`, `uncaughtException` · `unhandledRejection`. `term.close()` 는 두 번 불려도 두 번째에는 아무것도 쓰지 않는다. 예외면 `term.close()` 뒤에 stack 을 stderr 에 쓰고 종료 코드 1 로 끝낸다. 신호면 `term.close()` 뒤에 종료 코드 128 + 신호 번호(`SIGINT` 130 · `SIGTERM` 143 · `SIGHUP` 129)로 끝낸다. raw 모드에서는 Ctrl+C 가 `SIGINT` 가 아니라 legacy 에서 바이트 `0x03`, kitty 에서 `ESC[99;5u` 로 온다. 입력 해석기는 둘 다 `{ key: 'c', ctrl: true }` 로 내고, `controls.mjs` 가 `game.status = 'quit'` 로 둔다. 그 뒤 루프가 끝나고 `main.mjs` 가 `term.close()` 를 부르고 종료 코드 0 으로 끝낸다(`architecture.md` 6절).

### 1.1 기능 질의 (`src/term/probe.mjs`, T2)

터미널이 무엇을 지원하는지 응답으로 확인한다. 응답이 없는 터미널을 시간 초과만으로 판정하지 않으려고, 질의 묶음의 끝에 항상 DA1(`ESC[c`)을 붙인다. DA1 은 거의 모든 터미널이 응답하고 응답이 질의 차례대로 오므로, DA1 응답이 온 시각에 그 앞 질의의 응답이 오지 않았으면 지원하지 않는 것으로 확정한다.

```js
createProbe(term, { kitty, ascii }) -> probe   // kitty: 'auto'|'off', ascii: 'auto'|'on'|'off'
                                               // --kitty on 이면 main.mjs 가 kitty: 'off' 로 넘긴다(아래 끝 문단)
probe.start(nowMs)                             // 1단계 질의를 쓴다
probe.handle(events, nowMs) -> InputEvent[]    // kittyReply · cpr · da1 을 소비하고 나머지를 돌려준다
probe.done -> boolean
probe.result -> { kitty: boolean, ambiguousWide: boolean | null }
```

| 단계 | 쓰는 것 | 판정 |
|---|---|---|
| 1 | `ESC[?u`(kitty 가 `auto` 일 때) · `ESC[1;1H·ESC[6n`(ascii 가 `auto` 일 때) · `ESC[c` | DA1 응답 전에 `kittyReply` 가 왔으면 2단계로. 안 왔으면 kitty 아님. `cpr` 의 열이 2 면 `·` 가 1칸(`ambiguousWide = false`), 3 이면 2칸(`true` → `--ascii` 로 그린다) |
| 2 | `term.setKitty(true)` 뒤 `ESC[?u` · `ESC[c` | DA1 전에 온 `kittyReply` 의 flags 에 1 · 2 · 8 이 모두 있으면(`flags & 11 == 11`) kitty. 아니면 `term.setKitty(false)` 를 부르고 legacy. flag 2(이벤트 종류)를 받지 못하면 놓음이 오지 않아 키가 계속 눌린 채로 남기 때문이다 |
| 시간 초과 | 단계마다 500ms 안에 DA1 응답이 없으면 | kitty 아님, `ambiguousWide = null`(기본 글자표). 2단계에서 초과하면 `term.setKitty(false)` 를 부른다 |

`--kitty off` 는 kitty 질의를 하지 않는다. `--ascii on|off` 는 `cpr` 질의를 하지 않고 그 값을 쓴다.

`--kitty on`(시험용)은 probe 가 아니라 `main.mjs`(T1)가 처리한다. 질의 없이 `term.setKitty(true)` 를 부르고 `game.caps.kitty = true`, `input.mode = 'kitty'` 로 둔 뒤, `createProbe` 에는 `kitty: 'off'` 로 넘긴다. probe 는 `on` 을 받지 않으므로 push 는 한 번만 일어나고, `term.close()` 의 pop 한 번으로 스택이 비워진다.

`main.mjs`(T1)는 입력 해석기의 출력을 `probe.handle` 에 먼저 넘기고, 돌려받은 이벤트를 `applyInputEvents` 에 넘긴다. 질의가 끝나기 전까지 input 은 legacy 로 해석한다(`--kitty on` 이면 처음부터 kitty). 질의가 끝나면 `probe.result` 를 옮겨 적는다: `ambiguousWide` 는 `game.caps.ascii` 로(`--ascii on|off` 면 그 값), `kitty` 는 `game.caps.kitty` 와 `input.mode` 로. `--kitty on` 이면 `kitty` 는 옮기지 않는다(probe 가 `kitty: 'off'` 로 돌았으므로 늘 false 다). T1 의 빈 구현은 `start` 에서 바로 `done = true`, `{ kitty: false, ambiguousWide: null }` 이다.

## 2. 입력 해석 (`src/term/input.mjs`, T2)

```js
createInputParser() -> parser
parser.feed(buffer, nowMs) -> InputEvent[]     // 잘린 시퀀스는 다음 feed 까지 보관
parser.flush(nowMs) -> InputEvent[]            // 혼자 온 ESC 를 30ms 뒤 Esc 키로 확정
createInputState() -> input
applyInputEvents(input, events, nowMs)         // input 상태를 갱신
```

InputEvent 모양:

| type | 필드 |
|---|---|
| `key` | `key`(정규화한 이름: `'w'`, `'up'`, `'space'`, `'enter'`, `'esc'`, `'f1'`, `'f3'`, `'1'` …), `ctrl`, `alt`, `shift`, `action: 'press' \| 'repeat' \| 'release'` |
| `mouse` | `x, y`(0부터 센 셀 좌표), `button: 'left' \| 'middle' \| 'right' \| 'none' \| 'wheelUp' \| 'wheelDown'`, `action: 'press' \| 'release' \| 'move'`, `ctrl`, `alt`, `shift` |
| `focus` | `focused` |
| `kittyReply` | `flags` |
| `cpr` | `row, col`(1부터 센다) |
| `da1` | 없음 |

해석할 시퀀스:

| 입력 | 형식 |
|---|---|
| SGR 마우스 | `ESC [ < b ; x ; y M`(누름 · 움직임) · `m`(놓음). x · y 는 1부터 센다. b 의 하위 2비트가 단추(0 왼쪽, 1 가운데, 2 오른쪽, 3 없음), 32 가 움직임, 64 가 휠(64 위, 65 아래), 4 · 8 · 16 이 shift · alt · ctrl |
| kitty 키(글자 · 제어 키) | `ESC [ code ; mods : event u`. event 1 누름 · 2 반복 · 3 놓음, mods 는 1 + 비트합(1 shift, 2 alt, 4 ctrl, 8 super, 64 caps lock, 128 num lock. 64 · 128 은 지우고 본다). mods 가 1 이고 event 가 1 이면 `;1:1` 을 빼고 `ESC [ 119 u` 로 온다. event 만 1 이면 `:1` 을 뺀다. code 는 소문자 글자의 코드 포인트(shift 를 눌러도 `w` 는 119)이고, 제어 키는 13 enter · 9 tab · 27 esc · 127 backspace · 32 space. flag 8 에서는 Ctrl+C 도 `ESC [ 99 ; 5 u` 로 온다 |
| kitty 키(방향 · F 키) | 방향키 `ESC [ 1 ; mods : event A~D`(누름 · 수정자 없음이면 `ESC [ A~D`). F1 · F2 · F4 는 `ESC [ 1 ; mods : event P` · `Q` · `S`(누름 · 수정자 없음이면 `ESC [ P` 꼴). F3 은 `ESC [ 13 ; mods : event ~` 이다(`ESC [ … R` 은 `cpr` 과 겹치므로 kitty 는 쓰지 않는다). 그 밖의 `ESC [ n ; mods : event ~` |
| kitty 수정자 키 자체 | code 57441 ~ 57452(왼쪽 · 오른쪽 shift · ctrl · alt · super · hyper · meta). flag 8 이면 shift 만 눌러도 온다. 키 이벤트로 내지 않고 버린다(수정자 상태는 다른 키의 mods 로 안다) |
| kitty 질의 응답 | `ESC [ ? flags u` → `kittyReply` |
| 커서 위치 응답 | `ESC [ row ; col R` → `cpr`. legacy 의 수정자 + F3(`ESC [ 1 ; mods R`)과 모양이 같으므로 legacy 에서 수정자 + F3 은 받지 않는다(수정자 없는 F3 은 `ESC O R`) |
| DA1 응답 | `ESC [ ? … c` → `da1` |
| 기존 키 | 출력 가능한 글자, `ESC [ A~D`(방향키), `ESC O P~S`(F1~F4), `ESC [ n ~`, 제어 문자(`0x03` = ctrl+c, `0x0d` = enter, `0x20` = space, `0x7f` = backspace) |
| 포커스 | `ESC [ I` · `ESC [ O` |
| `n ~` 꼴의 n → 키 이름 | legacy `ESC [ n ~` 와 kitty `ESC [ n ; mods : event ~` 가 같은 n 을 쓴다. 2 `insert` · 3 `delete` · 5 `pageUp` · 6 `pageDown` · 13 `f3`(kitty 만) · 15 `f5` · 17 `f6` · 18 `f7` · 19 `f8` · 20 `f9` · 21 `f10` · 23 `f11` · 24 `f12`. 표에 없는 n 은 버린다 |

input 상태:

```js
input = {
  mode: 'legacy' | 'kitty',          // main.mjs 가 정한다(1.1절 끝 문단)
  repeat: { delayMs: 550, intervalMs: 140, samples: { delay: [], interval: [] } },   // legacy 시간 창. 아래 「legacy 시간 창 맞추기」
  keys: Map<key, { down: boolean, since: ms, last: ms, repeats: number,
                   stamps: ms[],      // legacy 시간 창 표본용 입력 시각(최대 4개)
                   leader: key | null }>,   // 대각선 규칙에서 이 키를 참으로 붙잡는 다른 축의 키
  pressed: Set<key>,                 // 이번 틱에 새로 눌린 키. controls 가 읽고 비운다
  mouse: { x, y, left, middle, right, moved: boolean, seen: boolean },
  mousePressed: Set<button>, mouseReleased: Set<button>, wheel: number,
  focused: true,
  focusLost: false,                  // 이번 틱에 포커스를 잃었는가. controls 가 읽고 비운다(playing → paused)
  helpReturn: null,                  // 도움말을 열기 직전 status. controls 가 쓰고 도움말을 닫을 때 읽는다
}
isHeld(input, key, nowMs) -> boolean
```

키를 누르고 있는지의 판정(`isHeld`):

| 모드 | 판정 | 이유 |
|---|---|---|
| kitty | `down` 그대로. 놓음 이벤트에서 false | 터미널이 놓음을 알려 준다 |
| legacy | 처음 누른 뒤 `repeat.delayMs`, 반복 입력이 한 번이라도 온 뒤로는 마지막 입력에서 `repeat.intervalMs` 가 지나기 전까지 참 | 기존 방식은 놓음을 알리지 않는다. 첫 창이 운영체제 키 반복의 첫 지연을, 둘째 창이 반복 간격을 덮는다 |
| legacy | 같은 축의 반대 키(A ↔ D, W ↔ S)가 눌리면 이전 키를 바로 놓은 것으로 본다 | 방향을 바꿀 때 첫 창 동안 밀리지 않게 한다 |
| legacy | 다른 축의 이동 키(W 를 누른 채 D)가 눌리면, 새 키가 참인 동안 이전 이동 키도 참으로 둔다. 새 키가 거짓이 되면 둘 다 거짓 | 운영체제 키 반복은 마지막에 누른 키만 반복하므로, 이 규칙이 없으면 D 를 누르고 `intervalMs` 뒤에 W 가 놓인 것으로 판정되어 대각선 이동이 끊긴다 |
| 둘 다 | `focus` 이벤트의 `focused = false` 를 받으면 keys 의 모든 키와 마우스 단추를 놓음 처리한다 | 포커스를 잃는 동안 일어난 놓음은 어느 방식으로도 오지 않는다 |

legacy 모드에서도 마우스 단추는 놓음이 정확하다(SGR 의 `m`).

legacy 의 한계(`docs/process/decisions.md` D-14): 대각선 규칙 때문에 W · D 를 함께 누르다 W 만 놓으면 D 를 놓을 때까지 대각선으로 간다. 키를 한 번 짧게 누르면 `delayMs` 동안 이동한다(550ms 면 14단위/초 기준 7.7단위). 이 두 가지는 kitty 에서는 없다.

legacy 시간 창 맞추기: 운영체제 키 반복 설정은 터미널 너머(ssh 포함)에서 읽을 수 없으므로 실행 중에 잰다. 같은 키의 입력 간격 g1(누름 → 둘째 입력), g2 · g3(그 뒤 입력 사이)을 보고, g2 · g3 이 모두 g1 / 2 보다 짧을 때만 g1 을 첫 반복 지연 표본으로, g2 · g3 을 반복 간격 표본으로 넣는다(짧게 두 번 누른 것을 반복으로 세지 않는다). g1 이 1500ms 를 넘으면 버린다. 표본마다 최근 8개의 중앙값을 내서 `delayMs = 첫 반복 지연 중앙값 + 60`, `intervalMs = max(60, 반복 간격 중앙값 × 2)` 로 둔다. 두 값은 따로 바뀐다. 표본이 3개 모이기 전에는 처음 값 `delayMs` 550 · `intervalMs` 140 을 쓴다(키를 한 번 누른 채 두면 반복 간격 표본은 바로 모이고, 첫 반복 지연 표본은 누를 때마다 1개씩 모인다). 지금 값은 디버그 줄에 `rep <delayMs>/<intervalMs>` 로 쓴다.

## 3. 조작 값 (`src/game/controls.mjs`, T2)

```js
applyInput(game)    // tick.mjs 차례 1. game.controls 를 채우고 상태 전환을 처리한다
```

`game.controls`:

| 필드 | 값 |
|---|---|
| `moveX, moveY` | -1 · 0 · 1 (W A S D, 방향키) |
| `lastMoveKeyMs` | 이동 키 입력(누름 · 반복 · 놓음)이 마지막으로 온 실제 시각. `--log` 의 `move` 줄이 쓴다(`verification.md` 2절) |
| `aimX, aimY` | 조준점의 월드 좌표. 마우스를 본 적이 있으면 `screenToWorld(game, mouse.x, mouse.y)`, 없으면 가장 가까운 보이는 적의 위치(없으면 이전 값) |
| `fire` | 왼쪽 단추를 누르고 있음(수류탄 조준 모드가 아닐 때) |
| `firePressed` | 이번 틱에 왼쪽 단추를 새로 누름 |
| `fireBlocked` | 상태를 `playing` 으로 바꾼 틱에 왼쪽 단추가 눌려 있었고 아직 놓지 않음. 틱을 넘어 남는다(아래 「왼쪽 단추 막음」) |
| `throwAiming` | 오른쪽 단추를 누르고 있음, 또는 G 모드 |
| `throwRelease` | 이번 틱에 오른쪽 단추를 놓음, 또는 G 모드에서 왼쪽 클릭 |
| `dash` | 이번 틱에 Space 를 새로 누름 |
| `reload` | 이번 틱에 R 을 새로 누름(`playing` 일 때) |
| `switchTo` | 무기 칸 번호(1 ~ 9) 또는 `'next' \| 'prev' \| 'last'` 또는 null |
| `grenadeMode` | G 를 누를 때마다 뒤집힌다. 틱을 넘어 남는다(`resetGame` 에서 false). 수류탄을 던지면(`throwRelease`) false 로 돌아간다 |
| `cheatKillAll` | `--cheats` 일 때 이번 틱에 F6 을 새로 누름. `updateEnemies`(T8)가 읽어 처리한다 |
| `sandboxDigit` | `--sandbox` 일 때 이번 틱에 새로 누른 숫자 키(0 ~ 9) 또는 null |
| `sandboxClick` | `--sandbox` 일 때 이번 틱에 왼쪽 단추를 새로 누름 |

`--sandbox` 이면 숫자 키와 왼쪽 단추를 시험장이 쓰므로 `switchTo` 는 숫자 키에서 정하지 않고(휠 · Q 는 그대로) `fire` · `firePressed` 는 늘 false 다. 그 밖의 필드는 일반 게임과 같다.

상태 전환(`architecture.md` 6절)과 F3(디버그 표시), M(음소거, 어느 상태에서든 `toggleMute(game)` 을 부른다. `audio.md` 5절), Ctrl+C(끝내기)도 여기서 처리한다. `game.caps.mouseSeen` 을 input 상태에서 옮겨 적는다(`game.caps.kitty` · `game.caps.ascii` 는 1.1절의 `probe.result` 에서 `main.mjs` 가 적는다).

다시 시작한 틱: `applyInput` 은 상태 전환을 조작 값을 채우기 전에 처리한다. 전환이 `resetGame`(`architecture.md` 3절 · 6절)을 부르면 차례가 네 가지다. ① `game.status = 'playing'` 으로 둔다(`fresh` 의 `status` 는 `options.start` 가 아니면 `'title'` 이다). ② input 의 이번 틱 입력(`pressed` · `mousePressed` · `mouseReleased` · `wheel`)을 비운다. ③ `input.mouse.left` 가 참이면 `game.controls.fireBlocked = true` 로 둔다(아래 「왼쪽 단추 막음」). ④ 조작 값을 채우지 않고 돌아간다. 그래서 그 틱의 `game.controls` 는 `fireBlocked` 말고는 `createGame` 이 만든 처음 값 그대로이고, 제목 화면을 끝낸 왼쪽 클릭이 첫 틱의 `firePressed` 가 되지 않는다. `resetGame` 이 `game.controls` 를 새 객체로 바꾸므로 `applyInput` 은 `resetGame` 앞에서 잡아 둔 `game.controls` 참조를 그 뒤에 쓰지 않는다. `input` 은 `resetGame` 이 덮어쓰지 않으므로 누르고 있는 키는 다음 틱에 그대로 읽힌다.

왼쪽 단추 막음: 상태를 `playing` 으로 바꾼 왼쪽 클릭(`title` → `playing`, `paused` → `playing`)은 사격 · 투척이 되지 않는다. SGR 의 놓음 이벤트는 누름보다 한 틱 이상 늦게 올 수 있어서, 이 규칙이 없으면 놓음이 올 때까지 `fire` 가 참이고 연사 무기(`gameplay.md` 3절)가 쏜다. 규칙은 두 가지다. ① 상태가 `playing` 으로 바뀐 틱에 `input.mouse.left` 가 참이면 `fireBlocked = true` 로 둔다(`resetGame` 을 부른 전환은 위 차례 ③, 부르지 않은 `paused` → `playing` 은 조작 값을 채우기 전에). ② `fireBlocked` 가 참인 동안 왼쪽 단추에서 정하는 값(`fire` · `firePressed` · G 모드의 `throwRelease` · `sandboxClick`)은 false 이고, `input.mouse.left` 가 거짓이 된 틱에 `fireBlocked` 를 false 로 되돌린 뒤 그 틱의 값을 평소대로 정한다. 그래서 단추를 놓은 뒤 다시 누른 클릭부터 사격이 된다.

## 4. 셀 버퍼 (`src/term/screen.mjs`, T1)

```js
createScreen({ cols, rows, colorMode }) -> screen
screen.cols, screen.rows
screen.resize(cols, rows)                  // 다음 flush 는 전체를 다시 쓴다
screen.clear(bg = 0x000000)
screen.put(x, y, ch, fg, bg)               // bg 가 undefined 면 그 칸의 bg 를 둔다. 범위 밖이면 무시
screen.text(x, y, str, fg, bg) -> width    // 폭 2 글자(한글)를 처리한다. 쓴 칸 수를 반환
screen.fill(x, y, w, h, ch, fg, bg)
screen.tint(x, y, rgb, amount)             // fg · bg 를 rgb 쪽으로 amount(0~1) 섞는다
screen.light(x, y, rgb, amount)            // fg · bg 에 rgb × amount 를 더한다(채널마다 255 에서 자른다)
screen.dim(x, y, k)                        // fg · bg 에 k(0~1)를 곱한다
screen.get(x, y) -> { ch, fg, bg }
screen.flush() -> string                   // 이전 프레임과 다른 칸만 쓰는 출력 문자열
screen.lastBytes                           // 마지막 flush 출력의 바이트 수
screen.toText() -> string                  // 색 없이 글자만, 행을 줄바꿈으로 이은 것(node -e 확인용)
```

저장: 칸마다 `ch`(문자열 배열), `fg` · `bg`(`Uint32Array`, `0xRRGGBB`), 폭 2 글자의 뒤 칸은 `ch = ''` 로 둔다. 이전 프레임 사본을 두고 `flush` 가 비교한다.

`flush` 출력 규칙:

1. 맨 앞 `ESC[?2026h`, 맨 뒤 `ESC[?2026l`(동기화 출력. 지원하지 않는 터미널은 무시한다).
2. 바뀐 칸이 이어지면 커서 이동(`ESC[row;colH`)을 한 번만 쓴다.
3. 색이 앞 칸과 같으면 SGR 을 다시 쓰지 않는다.
4. 24비트: `ESC[38;2;r;g;bm` · `ESC[48;2;r;g;bm`. 256색: 6×6×6 큐브와 회색 단계 중 가까운 번호 `ESC[38;5;nm`.
5. 바뀐 칸 비율이 60% 를 넘으면 전체를 다시 쓴다(`ESC[H` 부터).
6. `screen.lastBytes` 에 이번 출력의 바이트 수(`Buffer.byteLength`)를 둔다.

출력 밀림: 카메라가 칸 경계를 넘으면(이동 속력 14단위/초면 초당 약 14번) 화면 거의 전체가 바뀌어 5번 규칙으로 전체를 다시 쓴다. 140 × 45 에서 칸마다 SGR 두 개와 글자를 쓰면 프레임당 약 250KB, 30fps 면 7MB/s 를 넘는다(칸당 약 40바이트로 잡은 어림이다. T11-1 이 `bytesPerFrame` 으로 잰다). 게임 안의 타이머로 잰 fps 는 터미널이 이 출력을 따라가지 못하는 것을 보이지 않으므로 다음 두 가지를 둔다.

| 무엇 | 규칙 |
|---|---|
| 프레임 건너뛰기 | `core/loop.mjs`(T1)는 렌더 차례에 `term.pending() > 0` 이면 `renderFrame` · `flush` 를 하지 않고 `skippedFrames` 를 1 올린다. 틱은 그대로 돈다. macOS 의 TTY stdout 은 동기 쓰기라 이 분기가 실행되지 않는다(k1 실측: tmux 안에서 2MB 를 `write` 한 직후 `writableLength` 0, `write` 31ms). 그때 밀림은 `write` 시간을 포함해 잰 프레임 시간(`frameMsAvg` · `frameMsMax`)으로 나타난다 |
| 기록 | `--log` 의 초당 요약에 `bytesPerFrame`(그 1초의 평균) · `bytesMax` · `skippedFrames` 를 넣는다(`verification.md` 2절). 디버그 줄에도 `KB/f` 와 건너뛴 수를 쓴다 |

색 양자화(채널을 몇 단계로 줄여 SGR 이 바뀌는 횟수를 줄이기)는 화면이 바뀌므로 지금 넣지 않는다. T11 이 T11-1 에서 `fps` · `frameMsMax` · `skippedFrames` 를 잰 뒤 정한다(`docs/process/decisions.md` D-15 · D-38).

색 모드 감지(`src/term/color.mjs`): `--color` 가 있으면 그것, 없으면 `COLORTERM` 이 `truecolor` · `24bit` 이거나 `TERM_PROGRAM` 이 `iTerm.app` · `WezTerm` · `ghostty` · `vscode` 이거나 `TERM` 에 `kitty` · `direct` 가 들어 있으면 truecolor, 아니면 256.

`src/term/color.mjs` 함수(`rgb` · `channels` 는 그 파일 안에서만 쓰고 export 하지 않는다, 죽은 export 를 두지 않는 규칙): `rgb(r, g, b)`, `channels(c) -> [r, g, b]`, `mix(a, b, t)`, `scale(c, k)`, `add(a, b)`, `ramp(colors, t)`(경사 표에서 t(0~1) 위치의 색), `sgrFg(c, mode)`, `sgrBg(c, mode)`, `detectColorMode(env, argv)`.

`src/term/width.mjs`: `charWidth(ch)` 는 한글 음절(U+AC00 ~ U+D7A3) · 한글 자모(U+1100 ~ U+115F, U+3130 ~ U+318F) · CJK(U+2E80 ~ U+A4CF, U+F900 ~ U+FAFF, U+FF00 ~ U+FF60)에 2, 나머지에 1 을 반환한다. 게임 화면의 글자는 모두 폭 1 글자만 쓴다(`render.md` 2절).
