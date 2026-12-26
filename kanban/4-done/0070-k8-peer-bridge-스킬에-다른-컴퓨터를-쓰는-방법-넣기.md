---
id: 8
type: task
title: peer-bridge 스킬에 다른 컴퓨터를 쓰는 방법 넣기
priority: medium
tags: [model:standard, effort:medium]
depends_on: [6]
collection: [3]
created_at: 2026-12-26T06:54:39Z
updated_at: 2026-12-26T07:09:22Z
completed_at: 2026-12-26T07:09:22Z
status_history: [2026-12-26T06:54:39Z to-do, 2026-12-26T06:54:57Z in-progress, 2026-12-26T07:08:26Z in-review, 2026-12-26T07:09:22Z done]
session: 0bccb475-417a-48b0-9f13-a6d341accf71
session_started_at: 2026-12-26T06:54:56Z
commits: [d91e7f134ed50f26b23d5d9fe874c497adaed216]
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

## Comments

### c1 [assign] from=main to=k8 at=2026-12-26T06:54:57Z

claude --bg 로 시작했다. session=0bccb475-417a-48b0-9f13-a6d341accf71 model=sonnet(model:standard) effort=medium

### c2 [result] from=k8 to=main at=2026-12-26T07:08:24Z

peer-bridge 스킬에 다른 컴퓨터를 쓰는 방법을 넣었습니다. 브랜치 worktree-k8-skill-remote, 커밋 d91e7f1. push · npm 배포 · 실제 홈 설치는 하지 않았고 src/ 는 고치지 않았습니다.

## 바뀐 것
- skills/peer-bridge/SKILL.md: 새 5절(등록 · --on · runtime:name@<컴퓨터> · card launch --on · card wait · 등록되지 않은 컴퓨터에서 물을 것 · 결과를 모를 때 확인하는 방법 · 등록하면 서로의 모든 기능을 쓴다는 것). description 에 「다른 컴퓨터」 요청 문구를 넣었습니다. 123줄 -> 162줄. 뒤 절 번호가 6 · 7 로 밀렸습니다.
- docs/03-interface-spec.md: 스킬 절 번호 참조 6절 -> 7절.
- pbridge --help 는 코드와 맞아 고치지 않았습니다.
- 설치된 스킬에는 docs/ 가 없어 5.7절 · 8절은 GitHub 저장소 주소로 가리킵니다.

## 확인
- 임시 PBRIDGE_HOME 두 개(한 컴퓨터)로 실행: remote add · list · map · remove, peers/spawn/task/logs/close/daemon --on, send @mini, 연결된 attached 피어의 답장, card launch --on(실제 agy) · wait · tail · stop · --resume, cards --all.
- 실패 상황 재현(상대 pbridged 를 SIGSTOP): send 가 UNKNOWN 종료 코드 3, spawn 이 REMOTE_RESULT_UNKNOWN(peers --on 에 그 워커가 있었음), card launch 가 confirmed: false(card wait 뒤 done finished).
- 새 Claude 세션(sonnet, --setting-sources project,local, 고친 스킬만 로드)에 「mini 의 Codex 에게 last.mjs 파일 검토를 맡겨」: remote list -> peers --on mini -> spawn codex --on mini -> send codex:last-review@mini(파일 내용 포함) -> close --on mini 를 골랐습니다. 다시 보내지 않았습니다.
- npm test 종료 코드 0(21개 통과), npm run release:check 종료 코드 0.

## 확인하지 못한 것
- 위 새 세션 시험에서 Codex 의 검토 답은 받지 못했습니다. Studio 의 codex 로그인이 깨져 있습니다(codex login status: invalid credential JSON. k6 c8 에 적힌 것과 같음).
- remote add <name> <ssh-destination> 의 성공 경로. 실제 두 대로는 실행하지 않았고, 없는 주소의 REMOTE_UNREACHABLE 만 확인했습니다.
