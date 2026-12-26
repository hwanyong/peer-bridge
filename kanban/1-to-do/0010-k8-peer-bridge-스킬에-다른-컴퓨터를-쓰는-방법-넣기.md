---
id: 8
type: task
title: peer-bridge 스킬에 다른 컴퓨터를 쓰는 방법 넣기
priority: medium
tags: [model:standard, effort:medium]
depends_on: [6]
collection: [3]
created_at: 2026-12-26T06:54:39Z
updated_at: 2026-12-26T06:54:39Z
status_history: [2026-12-26T06:54:39Z to-do]
---

## 목표

AI 세션이 `peer-bridge` 스킬만 읽고 원격 기능을 스스로 쓸 수 있게 한다. k5 · k6 에서 만든 기능이 `skills/peer-bridge/SKILL.md` 에 없다.

## 고칠 파일

`skills/peer-bridge/SKILL.md` 와, 그 스킬이 가리키는 `skills/peer-bridge/` 아래의 참고 문서. 필요하면 `pbridge --help` 와 문서의 어긋난 곳도 고친다.

## 넣을 내용

- 사용자가 「맥 미니의 Codex 에게 맡겨」, 「다른 컴퓨터의 세션에 물어봐」 처럼 말할 때 쓰는 명령: `pbridge remote add · list · remove · map`, `--on <이름>`, `runtime:name@<컴퓨터>` 주소, `pbridge card launch --on`, `card wait`.
- 등록되지 않은 컴퓨터를 사용자가 말했을 때 할 일(무엇을 사용자에게 물어야 하는지).
- `confirmed: false`, 상태 `unknown`, `REMOTE_RESULT_UNKNOWN` 이 나왔을 때 다시 보내거나 다시 띄우지 않고 확인하는 방법.
- 등록하면 두 컴퓨터가 서로의 기능을 모두 쓴다는 것. 권한을 제한하는 안을 넣지 않는다(2026-12-25 사용자 결정).
- 스킬은 매번 문맥에 들어가므로 짧게 쓰고, 자세한 것은 `docs/03-interface-spec.md` 5.7절 · 8절을 가리킨다.

## 하지 않을 것

- `src/` 의 동작을 바꾸지 않는다. 결함을 찾으면 `[question]` 으로 올린다.
- 새 단위 시험 파일을 만들지 않는다. push 와 npm 배포를 하지 않는다. 사용자의 실제 홈에 스킬을 설치하지 않는다.

## 끝난 판정

- 적은 명령을 하나씩 실제로 실행해 옵션과 출력이 문서와 같은지 확인한다(임시 `PBRIDGE_HOME`, k5 c6 의 한 컴퓨터 방법).
- 고친 스킬을 읽힌 새 Claude 세션에 「mini 의 Codex 에게 이 파일 검토를 맡겨」 처럼 명령을 알려 주지 않고 부탁했을 때, 그 세션이 맞는 명령을 고르는지 확인한다.
- `npm test`, `npm run release:check` 종료 코드 0.

## 참고할 카드

k5 의 `[result]`(c6), k6 의 `[result]`(c8 · c12)
