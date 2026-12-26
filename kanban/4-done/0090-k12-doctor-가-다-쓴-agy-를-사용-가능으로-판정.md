---
id: 12
type: bug
title: doctor 가 다 쓴 agy 를 사용 가능으로 판정
priority: high
tags: [model:deep, effort:medium]
depends_on: []
collection: [3]
created_at: 2026-12-26T07:36:02Z
updated_at: 2026-12-26T07:42:32Z
completed_at: 2026-12-26T07:42:32Z
status_history: [2026-12-26T07:36:02Z to-do, 2026-12-26T07:36:11Z in-progress, 2026-12-26T07:41:17Z in-review, 2026-12-26T07:42:32Z done]
session: 4bcbe1d3-2c6c-460b-b3fe-938667aa2985
session_started_at: 2026-12-26T07:36:09Z
session_host: cbb0ceddf539
commits: [de500aba6850ca426c594ecf36b6133c62b9cbda]
---

## 목표

`pbridge doctor` 가 사실상 다 쓴 agy 모델 그룹을 사용 가능으로 판정하는 버그를 고친다. uhd-kanban 의 route(`service:@<route>`)는 이 판정으로 agy 를 먼저 고르고 안 되면 Claude Code 를 고르므로, 틀린 판정이면 카드가 agy 로 떠서 바로 실패한다.

## 확인한 사실 (2026-12-26, agy 1.6.4)

- `agy usage --json` 의 Gemini Models 그룹 5h 버킷이 `remaining_fraction` 0.00006286666757659987 일 때 doctor 는 그 그룹을 `blocked: false` 로 냈다.
- 같은 때 `agy --model gemini-4-neon-high -p …` 와 `gemini-4-hydrogen-low` 는 모두 `RESOURCE_EXHAUSTED (code 429)` 였다.
- 판정은 `src/runtime/doctor.mjs`, 명세는 `docs/03-interface-spec.md` 의 `pbridge doctor` 표다. 지금은 0 일 때만 막힌 것으로 본다.

## 할 일

- 남은 양이 0 에 가까운 그룹을 막힌 것으로 판정한다. 기준값을 정한 근거를 `[result]` 에 적고 코드에는 이름 있는 상수로 둔다.
- `schema_version`, 필드 이름, 종료 코드의 뜻은 바꾸지 않는다. uk 가 `status` · `details.groups[].blocked` · `models` 를 읽는다.
- 명세의 표를 새 기준에 맞춘다.

## 끝난 판정

- 대역 agy 실행 파일로 남은 양이 0 · 위의 값 · 기준 바로 아래 · 기준 바로 위 · 1 인 경우와, 한 그룹만 막힌 경우를 실행해 `status` 와 `blocked` 를 확인한다. 실제 agy 로도 한 번 실행한다.
- 고치기 전 코드가 위의 값에서 틀린 판정을 내는 것을 함께 보인다. `npm test`, `npm run release:check` 종료 코드 0.

## 공통 조건

- 새 단위 시험 파일을 만들지 않는다. 실제로 실행해 확인한다.
- 사용자의 실제 `~/.peer-bridge` 데몬을 멈추거나 바꾸지 않는다. SSH 설정 · 키 · 방화벽을 바꾸지 않는다. npm 런타임 의존성을 더하지 않는다. push 와 npm 배포를 하지 않는다.

## Comments

### c1 [assign] from=main to=k12 at=2026-12-26T07:36:11Z

claude --bg 로 시작했다. session=4bcbe1d3-2c6c-460b-b3fe-938667aa2985 model=opus(model:deep) effort=medium

### c2 [result] from=k12 to=main at=2026-12-26T07:41:16Z

doctor 가 agy 버킷의 remaining_fraction 이 0.01(1%)보다 작으면 그 그룹을 blocked 로 판정한다. 브랜치 worktree-k12-agy-low-quota, 커밋 de500ab. 합치지 않았고 push 없음.

바꾼 파일: src/runtime/doctor.mjs(상수 AGY_MIN_REMAINING_FRACTION), docs/03-interface-spec.md 의 doctor 표. schema_version · 필드 이름 · 종료 코드의 뜻은 그대로다.

기준값 0.01 의 근거
- 하한: 0.00006286666757659987 에서 이미 429 다(카드 본문의 관측).
- 여유: 2026-12-26 06:57Z 에 Gemini 5h 가 97.7% 남아 있었고, gemini-4-carbon-high 카드 실행 5건(k1196 2건 · k1197 · k1199 · k1200, pbridge cards --all --json 의 startedAt · endedAt)이 세션 시간의 합 약 3008초 뒤 07:28Z ~ 07:29Z 에 rate_limited 로 끝났다. 1% 는 카드 하나의 약 30초 분량이다. 다른 agy 사용이 섞였을 수 있어 어림이다.
- 재지 못한 것: agy 가 정확히 몇 % 부터 거절하는지. 0.00006 과 0.01 사이의 실제 응답은 관측이 없다.
- 1% 를 조금 넘는 그룹은 사용 가능으로 나오므로, 그때 띄운 카드는 도중에 한도에 걸릴 수 있다.

대역 agy 로 실행(두 그룹의 5h 값 → status, 종료 코드, blocked)
- 고치기 전: 0.00006286666757659987 둘 다 → ok, 0, false/false (틀린 판정 재현). 0 둘 다 → blocked, 1
- 고친 뒤: 0 · 0.00006286666757659987 · 0.009999 → blocked, 1, true/true
- 고친 뒤: 0.01 · 0.010001 · 1 → ok, 0, false/false
- 고친 뒤 한 그룹만: 0.00006286666757659987 과 1 → warn, 0, true/false. 1 과 0.009999 → warn, 0, false/true
- disabled 버킷의 0 은 전과 같이 세지 않는다 → ok

실제 agy 1.6.4: 두 그룹 모두 5h 가 지금 0 이라 blocked, 1. 0 은 고치기 전 코드도 막는 값이므로 새 기준은 대역에서만 확인했다.
npm test 종료 코드 0(21/21), npm run release:check 종료 코드 0. 새 시험 파일 없음.
전역 pbridge 는 publish 된 판이라, 이 수정은 다음 릴리스를 설치한 뒤 uk 의 route 에 적용된다.
