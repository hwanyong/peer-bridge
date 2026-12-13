# TOPDOWN SHOOTER

터미널의 글자와 색만으로 그리는 탑뷰(위에서 내려다보는 시점) 슈팅 게임이다. 키보드와 마우스로 `@` 를 조종해 끝없이 나오는 적을 쏘고, 협동 멀티 플레이(2 ~ 4명)도 된다. 의존성이 없는 Node.js ESM 코드이고, peer-bridge 로 claude-peer 세션들과 uhd-kanban 카드를 엮어 만든 결과물의 예시다.

이 폴더는 [peer-bridge](https://github.com/hwanyong/peer-bridge) 저장소의 `examples/topdown-shooter/` 다. peer-bridge 자체의 설명은 저장소 루트의 [README](../../README.md) 에 있다. 이 문서의 명령과 경로는 모두 `examples/topdown-shooter/` 기준 상대 경로이므로 이 폴더 안에서 실행한다.

## 화면 예시

시험용 인자(`--god` · `--give` · `--wave` 등) 없이 띄운 판을 플레이하며 찍은 화면이다. 게임은 `node tools/drive.mjs start play47 -- --seed 47 --sound off` 로 140 × 45 칸 tmux 에서 띄웠고(`tools/drive.mjs` 가 `--color truecolor` 를 더한다), 제목 화면에서 Enter 로 시작했다. 플레이는 사람이 아니라 자동 입력 스크립트(이 저장소에 넣지 않았다)가 했다. 그 스크립트는 tmux 로 마우스 · 키 입력을 보내 가장 가까운 적을 조준해 쏘고, 보이는 무기 픽업 쪽으로 걷고, 시작 5초가 지난 뒤 처음으로 적이 화면에서 6 ~ 22칸 거리(가로는 절반으로 센다)에 들어왔을 때 그 적에게 수류탄을 한 번 던졌다. 화면은 `tmux capture-pane -e` 의 출력을 `docs/evaluation/src/ansi.mjs` 로 SVG 로 바꾼 뒤 `docs/evaluation/src/render.mjs`(Chrome headless, 2배 해상도)로 PNG 를 찍었다.

**00:09 수류탄 조준.** 오른쪽 단추를 누르고 있는 동안 궤적(점선), 떨어질 자리(`x`), 폭발 반경(붉은 영역), 던진 뒤 터질 때까지의 시간(`2.0s`)이 나온다. 폭발 반경 근처에 돌격병(`r`) 3명이 있고, 플레이어(`@`)가 선 방 안에 돌격소총 픽업(`!`)이 있다.

![00:09 수류탄 조준 화면. 화면 가운데 위의 방에 플레이어 @ 와 돌격소총 픽업이 있고, 아래쪽에 점선 궤적, 떨어질 자리 x, 붉은 폭발 반경, 터질 때까지의 시간 2.0s 가 그려져 있다. 그 둘레에 돌격병 r 3명이 있다. 맨 위 HUD 는 HP 100 · 웨이브 1 · 처치 0 · 00:09, 오른쪽 위는 미니맵, 맨 아래는 무기 줄(1 권총)과 수류탄 2개다](docs/screenshots/play-1-grenade-aim.png)

**00:11 폭발 뒤.** 수류탄이 떨어진 자리에 파편과 그을린 바닥이 남았다. 돌격병 2명이 플레이어 오른쪽 아래 4 ~ 6줄 거리에 있다. 이 수류탄으로 처치한 적은 없어 처치 수는 0 그대로다. 수류탄 줄의 채운 원이 1개로 줄었다.

![00:11 수류탄이 터진 뒤의 화면. 떨어진 자리에 노란색 · 주황색 파편과 그을린 바닥이 있고, 화면의 돌격병 r 4명 중 2명이 플레이어 @ 의 오른쪽 아래 가까이에 있다. HUD 는 HP 100 · 웨이브 1 · 처치 0 · 00:11, 수류탄은 1개 남았다](docs/screenshots/play-2-after-explosion.png)

**00:41 웨이브 2.** 처치 9 · 점수 2,088 · HP 65 다. 왼쪽 위의 붉은 바닥은 핏자국이고, 소총병(`R`) 둘레에 조준선이 보인다. 무기 줄에 주운 기관단총(연사)과 돌격소총(연사)이 있다.

![00:41 웨이브 2 화면. 왼쪽 위 방에 넓은 붉은 핏자국이 있고, 위쪽의 소총병 R 들이 조준선을 그리며 플레이어 @ 를 노린다. 조준 표시 [ + ] 가 소총병 하나에 걸려 있다. HUD 는 HP 65 · 웨이브 2 · 처치 9 · 점수 2,088 · 00:41, 무기 줄은 1 권총 2 기관단총(연사) 4 돌격소총(연사)다](docs/screenshots/play-3-wave-2.png)

## 요구 사항

| 항목 | 값 |
|---|---|
| Node.js | 22 이상(`package.json` 의 `engines`). 개발과 확인은 v26.10.0 에서 했다 |
| 터미널 | 마우스 보고(SGR 1006)를 지원하는 터미널. 24비트 색이 없으면 256색으로 그린다 |
| 터미널 크기 | 권장 140 × 45 칸. 최소 100 × 30 칸이고, 작으면 크기를 키우라는 안내만 나온다 |
| 의존성 | 0개. `npm install` 이 필요 없다 |

## 실행

```sh
cd examples/topdown-shooter
npm start
```

첫 줄은 peer-bridge 저장소 루트에서 이 폴더로 들어가는 명령이다. `npm start` 는 `node src/main.mjs` 와 같다. 제목 화면이 나오고 Enter 나 클릭으로 시작한다. 모르는 인자나 맞지 않는 값은 사용법을 stderr 에 쓰고 종료 코드 2 로 끝난다.

| 인자 | 기본값 | 뜻 |
|---|---|---|
| `--seed <정수>` | 현재 시각 | 난수 시드 |
| `--fps <정수>` | 30 | 렌더 주기 |
| `--ascii auto\|on\|off` | `auto` | ASCII 글자표. `auto` 는 모호 폭 글자 `·` 가 2칸으로 그려지면 켠다 |
| `--color truecolor\|256` | 자동 감지 | 색 모드 |
| `--kitty auto\|on\|off` | `auto` | kitty 키보드 프로토콜 |
| `--log <경로>` | 없음 | 이벤트와 초당 요약을 JSONL 로 쓴다(`docs/design/verification.md` 2절) |
| `--sound auto\|player\|bell\|off` | `auto` | 효과음 재생 수단 |
| `--volume <0~100>` | 70 | 효과음 음량 |
| `--start` | 꺼짐 | 제목 화면을 건너뛴다 |
| `--sandbox` | 꺼짐 | 효과 시험장(아래) |
| `--connect <호스트:포트>` | 없음 | 멀티 플레이 서버에 접속한다(아래) |
| `--name <이름>` | 없음 | 멀티 플레이 이름(1 ~ 12자). `--connect` 에 필요하다 |
| `--password <암호>` | 환경 변수 `SHOOTER_PASSWORD` | 접속 암호 |

시험용 인자 `--god`(피해 없음) · `--no-spawn`(적 없음) · `--give <무기id,…>` · `--wave <정수>` · `--cheats`(F6 으로 적 전부 처치)도 있다. 이 인자를 쓴 판은 HUD 맨 위 줄 오른쪽 끝에 `TEST` 가 나온다. 전체 표는 `docs/design/architecture.md` 7절이다.

## 조작

| 입력 | 동작 |
|---|---|
| W A S D 또는 방향키 | 이동 |
| 마우스 이동 | 조준 |
| 마우스 왼쪽 단추 | 사격. 연사 무기는 누르는 동안 계속 쏘고, 나머지는 누를 때마다 한 발이다 |
| 마우스 오른쪽 단추(누르고 있다가 놓기) | 수류탄 조준. 누르는 동안 궤적과 폭발 반경을 미리 보여 주고 놓으면 던진다 |
| G | 수류탄 조준 모드 전환. 이 모드에서는 왼쪽 클릭이 던진다 |
| 휠 · 1 ~ 9 · Q | 무기 바꾸기(Q 는 직전 무기) |
| R | 재장전 |
| Space | 구르기(짧은 무적 돌진, 재사용 대기 1.2초) |
| P · Esc | 일시 정지 |
| H · F1 | 도움말 |
| F3 | 디버그 표시(FPS · 개체 수 · 입력 모드) |
| M | 소리 켜기 · 끄기 |
| Ctrl+C | 즉시 끝내기. 터미널 상태를 되돌린다 |

마우스 이벤트가 한 번도 오지 않은 터미널에서는 가장 가까운 적을 자동으로 조준한다. 게임 오버 화면에서는 R 로 다시 시작하고 X 로 끝낸다.

### 연사 무기 표시

무기 이름 뒤에 `(연사)` 가 붙은 무기(기관단총 · 돌격소총 · 화염방사기 · 미니건)는 왼쪽 단추를 누르는 동안 계속 쏜다. HUD 무기 줄(`2 기관단총(연사)`) · 바닥 픽업 이름 · 획득 알림 · 도움말에 나온다.

## 터미널별 참고

| 터미널 | 동작 |
|---|---|
| kitty 키보드 프로토콜의 flag 1 · 2 · 8 을 지원하는 터미널 | 키 놓음이 정확하다. 시작할 때 질의해 세 flag 가 모두 있으면 켠다(`src/term/probe.mjs` 의 `KITTY_FLAGS_REQUIRED`). 제목 화면의 기능 감지 줄에 `키 놓음 감지: kitty 지원`이 나온다 |
| 그 밖의 터미널(flag 1 만 지원하는 터미널, tmux 안 포함) | 키 놓음을 반복 입력 간격으로 근사한다(`키 놓음 감지: 근사`). 키 반복은 마지막에 누른 키에만 걸리므로 두 키를 함께 누르거나 이동 중 다른 키를 누르면 이동이 끊길 수 있다. 키를 뗀 뒤에도 잠깐 더 움직인다. 짧게 눌렀다 떼면 첫 반복 지연 + 60ms(처음 값 550ms), 누르고 있다 떼면 반복 간격의 2배까지다(`src/term/input.mjs` 의 `learnRepeat`) |
| 모호 폭 글자(`·` 등)를 2칸으로 그리는 터미널 | `--ascii on` 으로 실행한다. `--ascii auto` 는 시작할 때 폭을 재서 스스로 켠다 |

`--kitty off` · `--ascii off` 는 해당 질의를 하지 않는다. 터미널 감지 방법은 `docs/design/terminal.md` 1.1절이다.

## 효과 시험장

```sh
node src/main.mjs --sandbox
```

`--start` · `--no-spawn` · `--god` 를 함께 켠다. 숫자 키로 이벤트를 고르고 왼쪽 클릭한 자리에서 그 효과를 낸다. 이 모드에서는 무기 바꾸기와 사격을 하지 않는다.

| 키 | 클릭 자리에서 내는 효과 |
|---|---|
| 0 | 엔진 시험(파티클 100개 · 바닥 자국 · 점광원 · 떠오르는 글자 `TEST`) |
| 1 | 돌격소총 사격 |
| 2 | 총알이 벽에 맞음 |
| 3 | 적 피격 |
| 4 | 총알로 죽음 |
| 5 | 폭발로 죽음 |
| 6 | 폭발(반경 7) |
| 7 | 불 붙음 |
| 8 | 픽업 획득 |
| 9 | 타일 파괴 |

맨 위 줄에 고른 키 · 이벤트 · 파티클 수가 나온다(`sandbox key 6  explosion(R 7)  particles 96`). 설명은 `docs/design/effects.md` 7절이다.

## 소리

효과음은 `src/data/sounds/*.wav` 17개(ElevenLabs 로 생성한 원본)를 시작할 때 잘라 만들어 운영체제의 재생 명령으로 낸다. 의존성을 늘리지 않으려고 재생 명령을 자식 프로세스로 띄운다.

| backend | 쓰는 곳 | 명령 | 확인 |
|---|---|---|---|
| `afplay` | macOS | `/usr/bin/afplay <wav>` | 확인했다(`--sound player --volume 0` 으로 287초 판을 돌려 `failed 0` 을 얻었다. 소리 자체는 이 세션이 듣지 못했다) |
| `paplay` · `pw-play` · `aplay` | Linux | PATH 에서 이 차례로 처음 찾은 것 | **확인하지 않았다.** Linux 에서 돌려 보지 못했다 |
| `bell` | SSH 접속이거나 재생 명령이 없을 때 | 터미널에 BEL(`\x07`) | 소리가 한 가지뿐이다 |
| `off` | `--sound off` | 없음 | |

| 방법 | 동작 |
|---|---|
| `--sound auto\|player\|bell\|off` | 기본 `auto`. `player` 는 재생 명령을 못 찾으면 종료 코드 2 로 끝난다 |
| `--volume <0~100>` | 기본 70. 범위 밖이면 종료 코드 2 |
| `M` | 소리 켜기 · 끄기. HUD 에 `소리 꺼짐` 이 나온다 |

재생 횟수 제한과 소리 표는 `docs/design/audio.md` 다.

## 멀티 플레이

협동 2 ~ 4명이다. 서버가 틱마다 조작 값을 모아 보내고 클라이언트마다 같은 시뮬레이션을 돈다(대전 · 판 중 입장 · TLS 는 없다, `docs/design/network.md` 10절).

```sh
# 서버(암호는 12바이트 이상. 기본 포트 48620/TCP, 기본 듣는 주소 127.0.0.1)
SHOOTER_PASSWORD=<암호> node src/server.mjs
# 밖에서 받을 때
SHOOTER_PASSWORD=<암호> node src/server.mjs --bind 0.0.0.0
# 클라이언트(플레이어마다)
SHOOTER_PASSWORD=<암호> node src/main.mjs --connect <호스트>:48620 --name <이름>
```

로비에서 Enter 를 누르면 판이 시작한다. `--connect` 는 `--seed` · `--wave` · `--god` 같은 시뮬레이션 인자와 함께 쓸 수 없다(서버가 정한다). 밖에서 접속하려면 공유기에서 48620/TCP 를 서버 컴퓨터로 포워딩한다. 서버 인자 표는 `docs/design/network.md` 2절이다.

## 구조

`docs/design/architecture.md` 2절이 파일마다 하는 일과 주인 카드를 적은 표다. 모듈 묶음은 아래와 같다.

| 디렉터리 | 하는 일 | 설계 문서 |
|---|---|---|
| `src/core/` | 고정 간격 루프 · 시드 난수 · 벡터 · 좌표 단위 · `--log` 기록 | `architecture.md` |
| `src/term/` | 터미널 수명 · 입력 해석 · 기능 질의 · 셀 버퍼 · 색 · 글자 폭 | `terminal.md` |
| `src/world/` | 맵 · 충돌 · 광선 검사 · 카메라 · 흐름장 | `world.md` |
| `src/game/` | 플레이어 · 무기 · 탄환 · 적 · 웨이브 · 픽업 · 폭발 · 편 · 상태 hash | `gameplay.md` |
| `src/render/` | 월드 · 개체 · HUD · 조준 표시 · 그리는 순서 | `render.md` · `aim.md` |
| `src/fx/` | 파티클 · 바닥 자국 · 점광원 · 떠오르는 글자 · 이벤트별 효과 | `effects.md` |
| `src/ui/` | 제목 · 일시 정지 · 게임 오버 · 도움말 · 효과 시험장 | `render.md` · `effects.md` |
| `src/audio/` · `src/data/sounds*` | WAV 자르기 · 재생 수단 · 소리 표 | `audio.md` |
| `src/net/` · `src/server.mjs` | 서버 · 클라이언트 · 프로토콜 · 인증 | `network.md` |
| `src/data/` | 무기 · 적 · 픽업 · 편 · 소리 수치 표와 맵 | `gameplay.md` |
| `tools/` | tmux 로 게임을 띄워 확인하는 `drive.mjs`, 서버 시험 `net-probe.mjs`, 소리 측정, 카드 감시 | `verification.md` |

상태는 `game` 객체 하나에 둔다. 한 틱의 호출 차례는 `architecture.md` 4절 표가 정한다. 시험은 단위 시험이 아니라 `tools/drive.mjs` 로 실제 실행해 화면과 `--log` 를 읽어 한다(`verification.md`).

## 성능

140 × 45 칸 tmux 위에서 `--wave 14` 로 5분을 돌린 값이다(`--log` 의 `second` 줄 집계, `docs/process/` 기록). `--sound off` 판은 fps 평균 29.35 · 최소 25 였고 30 FPS 목표를 채우지 못했다. 원인은 렌더가 아니라 프레임당 66 ~ 160 KB 의 터미널 쓰기였다(렌더 + flush 문자열 중앙값 1.12ms).

## 이 저장소를 만든 과정

사람은 요청과 예산($180)을 정했고, 구현은 AI 세션들이 서로 메시지를 주고받으며 했다.

| 역할 | 무엇 | 하는 일 |
|---|---|---|
| 메인 세션 | claude-peer `custom:shooter-main` | 기획 · 설계 · 작업 분해 · 카드 실행 · 검토 · 커밋 · `docs/process/` 기록 |
| card 세션 | `claude-peer card` 로 카드마다 띄운 세션(k1 ~ k19) | 카드 하나의 파일 목록 안에서 구현하고 `result` 코멘트를 남긴다 |
| serve 피어 | claude-peer `custom:shooter-review` · `custom:shooter-qa` | 설계 검토 · 결과 검토 · 플레이 확인 |
| 작업 카드 | uhd-kanban 의 `kanban/` | 범위 · 입력과 출력 · 완료 조건 · 확인 방법을 가진 카드 19장. `uk run` 으로 세션에 맡기고 `uk comment` 로 묻고 답한다 |
| 연결 | [peer-bridge](../../README.md)(`pbridge`) | 세션 사이 메시지 중계. 카드 완료 알림이 메인 세션을 깨운다 |

설계를 먼저 끝내고(`docs/plan.md` · `docs/design/` · `docs/tasks.md`) 검토를 거친 뒤 구현했다. 과정 기록은 `docs/process/` 에 있다.

| 문서 | 내용 |
|---|---|
| `docs/process/brief.md` | 착수 지시 전문 |
| `docs/process/log.md` | 단계별 작업 기록 |
| `docs/process/decisions.md` | 판단 기록(D-번호) |
| `docs/process/budget.md` | 세션별 지출(잰 값) |

카드 작업 절차와 글 규칙은 `docs/design/conventions.md` 다.

이 과정을 밖에서 지켜본 모니터 세션의 평가(진행 · 비용 · 이점 · 문제 · 개선안 · 도식)는 [`docs/evaluation/README.md`](docs/evaluation/README.md) 에 있다. 이 문서와 `docs/evaluation/` 은 게임 저장소가 아니라 peer-bridge 의 `examples/` 에만 있다.
