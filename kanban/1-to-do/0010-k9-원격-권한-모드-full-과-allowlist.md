---
id: 9
type: task
title: "원격 권한 모드: full 과 allowlist"
priority: medium
tags: [model:deep, effort:high]
depends_on: [8]
collection: [3]
created_at: 2026-12-26T06:59:34Z
updated_at: 2026-12-26T06:59:34Z
status_history: [2026-12-26T06:59:34Z to-do]
---

## 목표

등록한 컴퓨터마다 이쪽에 할 수 있는 일을 정한다. 이 카드는 `full` 과 `allowlist` 두 가지 모드를 만든다. `ask` 는 뒤의 카드가 만든다.

2026-12-25 사용자: 「권한의 단계를 두는 건 어때? 비스트 모드 안전 모드 등, 지금처럼 내가 원하는 대로 모든 권한이 풀려 있는 모드와(나는 이걸 선호) 권한을 요청하거나 화이트리스트로만 한다거나」 → 제안을 듣고 「둘다 진행」.

## 동작

- 기본값은 `full` 이고 지금과 똑같다. 이미 등록한 컴퓨터(모드가 적히지 않은 항목)도 `full` 이다. 등록할 때 모드를 묻거나 낮추기를 권하지 않는다.
- `pbridge remote mode <이름>` 은 지금 모드를 내고, `pbridge remote mode <이름> full` 과 `pbridge remote mode <이름> allowlist <기능>[,<기능>]` 은 바꾼다. `pbridge remote list` 에도 모드가 나온다. 다시 등록해도 모드는 유지한다.
- 각 컴퓨터는 자기가 받을 요청만 정한다. 등록한 컴퓨터가 연결을 통해 이쪽의 모드를 읽거나 바꾸는 요청은 어느 모드에서나 거절한다.
- 기능의 이름은 RPC 메서드가 아니라 사용자가 아는 일의 단위로 둔다(예: message · list · run · stop · logs). 메서드마다 어느 기능인지 한 표에 두고, 표에 없는 메서드는 `allowlist` 에서 거절한다. 새 메서드가 빠졌을 때 허용되지 않게 한다.
- 검사는 원격 요청이 모두 지나는 `src/remote/hub.mjs` 의 `_answer` 한 곳에 둔다.
- 연결 유지와 등록 해제(`daemon.ping` · `remote.unpair`)는 모드와 무관하게 된다. 이쪽이 상대에 띄운 카드 세션의 상태 보고와 between-turns(`card.update` · `card.between_turns`)도 막지 않는다. 막으면 내가 띄운 일이 깨진다.
- `allowlist` 에서 카드 세션의 중지 · 로그 · 이어 가기는 그 컴퓨터가 띄운 세션에만 된다. `full` 에서는 지금처럼 모든 세션에 된다.
- 거절은 전용 오류 코드로 내고, 메시지에 어느 컴퓨터가 무엇을 막았는지와 그 컴퓨터에서 실행할 명령을 적는다. `card launch` 는 거절을 실패로 내고 unknown 으로 남기지 않는다.
- 모드를 바꾸면 다음 요청부터 바로 적용한다. 이미 실행 중인 세션은 멈추지 않는다.
- 문서에 한계를 적는다: `run` 을 허용하면 실행된 AI 가 파일을 읽고 명령을 실행할 수 있어 사실상 `full` 과 같다. `message` 만 허용해도 받은 AI 가 그 내용대로 행동할 수 있다.

## 끝난 판정

- 두 데몬에서 `full` 의 결과가 고치기 전과 같다. `allowlist message,list` 에서 메시지 · 답장 · 목록은 되고 spawn · card launch · 중지 · 로그 · task · workflow 는 모두 거절된다. 기능마다 허용과 거절을 하나씩 실행한다.
- 허용하지 않은 컴퓨터로 이쪽이 띄운 카드 세션은 끝까지 돌고 상태와 between-turns 가 온다.
- 상대가 모드를 바꾸려는 요청이 거절된다. 데몬을 다시 시작해도 모드가 남는다.
- 실제 Mac mini 에서 `full` 과 `allowlist` 를 한 번씩 확인하고 `full` 로 되돌린다.

## 공통 조건

- 새 단위 시험 파일을 만들지 않는다. 확인은 PBRIDGE_HOME 만 다른 데몬 두 개와, 실제 Mac mini(10.10.10.1, SSH)에서 실제로 실행해 한다. 방법은 k5 c6 · k6 c8 · c12 를 따른다. 시험 파일은 두 Mac 에서 경로가 같은 `examples/` 아래 새 폴더에 두고 끝나면 지운다.
- 사용자의 실제 `~/.peer-bridge` 데몬을 멈추거나 바꾸지 않는다. SSH 설정 · 키 · 방화벽을 바꾸지 않는다. npm 런타임 의존성을 더하지 않는다. push 와 npm 배포를 하지 않는다.
- `docs/03-interface-spec.md` 8절, `skills/peer-bridge/SKILL.md`, `pbridge --help` 를 새 동작에 맞춘다. 스킬에는 짧게만 적는다.
- 검사가 실패를 보이는지 사본에서 한 번 깨 본다. `npm test`, `npm run release:check` 종료 코드 0.
