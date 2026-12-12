---
id: 12
type: task
title: README · 문서 정리 · 시연 기록
priority: medium
tags: [service:claude-peer, model:sonnet, effort:medium]
depends_on: [11]
created_at: 2026-12-11T09:40:55Z
updated_at: 2026-12-11T17:16:53Z
completed_at: 2026-12-11T17:16:53Z
status_history: [2026-12-11T09:40:55Z to-do, 2026-12-11T17:01:30Z in-progress, 2026-12-11T17:05:11Z in-review, 2026-12-11T17:16:53Z done]
session: d2873e6f-dc47-4b30-a70b-46a393318f3e
session_started_at: 2026-12-11T17:01:29Z
session_executor: claude-peer
session_service: claude-peer
---

## 목표

이 저장소를 peer-bridge 의 예시로 올릴 수 있게 문서를 마무리한다.

먼저 읽을 것: `docs/design/conventions.md` 2절(글 규칙), `docs/plan.md`, `docs/tasks.md`, `docs/process/*.md`, k11 의 `result` 코멘트.

## 범위(파일)

`README.md`(새로), `docs/design/*.md` 와 `docs/tasks.md` 의 표가 지금 코드와 다른 자리.

## 입력과 출력

- `README.md` 에 들어갈 것: 한 줄 소개, 요구 사항(Node.js 22 이상, 마우스 보고를 지원하는 터미널, 권장 크기 140 × 45), 실행법(`npm start`, 인자 표), 조작 표, 터미널별 참고(kitty 키보드 프로토콜을 지원하는 터미널에서는 키 놓음이 정확하다, 모호 폭 글자를 2칸으로 그리는 터미널은 `--ascii`), 효과 시험장(`--sandbox`) 사용법, 소리(`--sound` · `--volume` · M, backend 표와 Linux backend 는 확인하지 않았다는 것, `docs/design/audio.md`), 연사 무기 표시 `(연사)`, 구조 요약(`docs/design/architecture.md` 2절로 가는 링크와 모듈 묶음 표), 이 저장소를 만든 과정 요약(claude-peer 메인 세션 · card 세션 · serve 피어 · uhd-kanban 카드 · `docs/process/` 링크).
- 화면 예시는 `tools/drive.mjs capture` 출력 그대로를 코드 블록으로 넣는다(그림 파일을 만들지 않는다).

## 완료 조건

1. README 의 모든 명령을 실제로 돌려 적힌 대로 동작한다.
2. 설계 문서의 시그니처 · 수치 표가 코드와 같다(다른 자리를 결과에 적고 고쳤다).
3. 글 규칙 위반(em dash, 단위 없는 수량)이 0개(`grep` 으로 센다).

## 확인 방법

README 의 명령을 차례로 돌리고 결과를 `result` 에 적는다.

## Comments

### c1 [assign] from=user to=k12 at=2026-12-11T17:01:30Z

claude-peer card 로 시작했다. session=d2873e6f-dc47-4b30-a70b-46a393318f3e service=claude-peer model=sonnet(model:sonnet) effort=medium

### c2 [result] from=k12 to=main at=2026-12-11T17:05:11Z

## 바꾼 파일
README.md(새로) · docs/design/architecture.md · docs/design/aim.md · docs/design/world.md · docs/design/terminal.md · docs/design/verification.md. 커밋하지 않았다.

## README 명령을 돌린 결과(drive.mjs · tmux 로, 모두 종료 후 stop 으로 지웠다)
| 명령 | 읽은 출력 | 판정 |
|---|---|---|
| `npm start`(tmux 140x45) | 제목 화면(제목 글자 그림 · 조작 안내 · `키 놓음 감지: 근사 · 색: truecolor · 마우스: 대기 · 소리: afplay`) | 통과 |
| `--start --seed 12 --wave 2 --god --give smg --sound off`, 6초 뒤 capture | README 화면 예시(적 4 · `2 기관단총(연사)` 표시) | 통과 |
| `--sandbox`, 키 6, 클릭 | 맨 위 줄 `sandbox key 6  explosion(R 7)  particles 96` | 통과 |
| `--ascii on` | `n` · `=` · `#` 같은 ASCII 글자로 그려짐 | 통과 |
| `--bogus` / `--sound bogus` / `--volume 101` | 종료 코드 2, `모르는 인자: --bogus` · `--sound 의 값이 맞지 않는다: bogus` | 통과 |
| `--connect localhost:1`(--name 없음) · `src/server.mjs`(암호 없음) | 둘 다 종료 코드 2 | 통과 |
| 서버 `SHOOTER_PASSWORD=… node src/server.mjs --port 48655 --god` + 클라이언트 `--connect 127.0.0.1:48655 --name Alpha` | 서버 `listen` 줄, `lsof` 127.0.0.1:48655 LISTEN, 클라이언트 HUD 판 진입 | 통과(포트는 48620 대신 48655 로 돌렸다. 2인 접속은 안 돌림) |
안 돌린 것: `--bind 0.0.0.0` · 밖에서 접속 · Linux backend · 소리 자체(들을 수 없다) · `--kitty on`.

## 설계 문서 고친 자리
| 파일 | 틀린 것 | 고친 것 |
|---|---|---|
| architecture.md 2절 | `tools/watch-cards.mjs` 행이 없었다 | 행 추가 |
| architecture.md 2절 | 「두 번째 추가 요청」 문단이 두 번(한쪽은 k16 파일 목록에 damage.mjs 없음) | tasks.md k16 행과 같은 쪽만 남김 |
| architecture.md 7절 | `--connect` · `--name` · `--password` 행 없음 | 행 추가(network.md 2절과 같은 값) |
| architecture.md 7절 | `--cheats` 의 `killerId` 플레이어 | `sourceId`(src/game/enemies.mjs:267 · gameplay.md 5절과 같음) |
| aim.md 3곳 · world.md · terminal.md | k11 이 export 를 뗀 solveThrow · throwGrenade · isCover · rgb · channels 가 모듈 시그니처처럼 적힘 | 「이 파일 안에서만 쓴다」 표기 |
| verification.md 2곳 | `적 둘을` · `probe 둘을` | `두 개를` |
이미 맞는 것: gameplay.md 3절 무기 표 · 5절 적 표 · 6절 스폰 · 8절 픽업 값을 src/data 를 import 해 출력한 값과 대조했다(weapons 8행 · enemies 5행 · WAVE_RULES · DROP_CHANCES · PICKUP_RULES 같음). k11 이 남긴 문서 몫(world.md moveCircle 접선, verification.md 이벤트 줄 kind, network.md 렌더 행, effects.md clearDecals)은 이미 들어 있었다. 설계 문서 안 `^함수(` 시그니처 이름은 모두 src 에 정의가 있다(없는 것 0, 대조 스크립트 출력).

## 완료 조건
1. README 명령: 위 표.
2. 설계 표 대조: 위 표(전수는 아니다. 무기 · 적 · 스폰 · 픽업 · 인자 · 파일 목록 · 함수 이름만 대조했고 render.md · effects.md · terminal.md 의 수치 표는 대조하지 않았다).
3. em dash: `grep -o "—" README.md docs/plan.md docs/tasks.md docs/design/*.md | wc -l` 이 1, conventions.md 2절 표의 백틱 안 예시 한 곳이다. 단위 없는 수량: 고유어 수사 정규식 grep 에서 남은 것은 되받는 말(`둘이 어긋나면` 등) 두 곳뿐이다.

## 남은 문제 · 넘길 것
- plan.md 8절 2번(30 FPS)은 k11 결과대로 채우지 못했다(평균 29.35). README 「성능」에 그대로 적었다. plan.md 는 고치지 않았다(기준 자체라서).
- conventions.md 3절 8번 `pbridge send custom:shooter-main …` 알림은 카드 지시대로 보내지 않았다.
- PPID 1 인 오래된 `node src/main.mjs` 다섯 개(pid 29263 · 65275 · 72819 · 94834 · 95214)는 이 카드 것이 아니라 그대로 뒀다.
- README 의 「peer-bridge 링크」는 저장소 주소를 몰라 넣지 않았다. 올릴 때 메인 세션이 더한다.

### c3 [done-evidence] from=main to=k12 at=2026-12-11T17:16:53Z

커밋 e249ef5(README.md · docs/design/aim.md · architecture.md · terminal.md · verification.md · world.md, 바뀐 파일이 카드 범위와 같다).
다시 돌린 시나리오:
- `node src/main.mjs --bogus` · `--volume 101` · `--connect localhost:1`(--name 없음) · `env -u SHOOTER_PASSWORD node src/server.mjs`: 넷 다 종료 코드 2, stderr 에 사용법.
- `drive.mjs start k12-main -- --sandbox --sound off`, 키 6, (70,25) 왼쪽 클릭, capture 첫 줄 `sandbox key 6  explosion(R 7)  particles 65`(파티클 수는 capture 시각 차이), stop 으로 지웠다.
- `grep -o "—" README.md docs/plan.md docs/tasks.md docs/design/*.md | wc -l` 이 1(conventions.md:29 백틱 안 예시).
- 고친 자리 대조: `src/term/color.mjs` 에 `rgb` · `channels` export 없음, `solveThrow` · `throwGrenade` · `isCover` export 없음(grep 출력 없음), `src/game/enemies.mjs:267` 이 `sourceId: player.id`.
