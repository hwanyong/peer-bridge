---
id: 7
type: bug
title: worker 가 데몬을 시작한 Claude 세션의 id 를 물려받지 않게 하기
priority: high
tags: [model:standard, effort:medium]
depends_on: []
created_at: 2026-12-26T05:27:50Z
updated_at: 2026-12-26T05:28:24Z
status_history: [2026-12-26T05:27:50Z to-do, 2026-12-26T05:28:24Z in-progress]
session: 88279184-46b5-4f9d-a6cc-ae25c1289e00
session_started_at: 2026-12-26T05:28:22Z
---

## 목표

`pbridged` 가 띄우는 worker 가, 데몬을 시작한 Claude Code 세션의 `CLAUDE_CODE_SESSION_ID` 를 물려받지 않게 한다.

## 배경

- `src/client/rpc.mjs` 의 `startDaemonDetached` 는 부른 프로세스의 `process.env` 를 데몬에 그대로 넘긴다. Claude Code 세션이 데몬을 시작하면 그 세션 id 가 데몬에 남는다.
- `src/runtime/workers.mjs` 의 두 생성자(`this.env = { ...process.env, ...(env || {}) }`)가 데몬의 env 를 worker 에 그대로 넘긴다.
- 그래서 서로 다른 worker 가 같은 세션 id 를 갖는다. 이 값으로 소유자를 구분하는 도구(예: vmq)는 여러 worker 와 그 Claude 세션을 한 소유자로 본다.
- `src/card/supervisor.mjs` 는 카드 세션에서 이미 이 변수를 지운다. `peer.spawn` 쪽에는 없다.
- 2026-12-25 에 코드를 읽어 찾았다. 실행으로는 재현하지 않았다.

## 고칠 것

1. 먼저 재현한다: 임시 `PBRIDGE_HOME` 에서 `CLAUDE_CODE_SESSION_ID` 를 가짜 값으로 두고 데몬을 시작한 뒤, env 를 적는 가짜 서비스 CLI 를 worker 로 띄운다.
2. 물려받은 값이 worker 에 가지 않게 고친다. 데몬이 자기 env 에서 없애는 자리 한 곳으로 끝나는지 먼저 검토한다. tmux 창으로 띄우는 worker(`--mode pane`)도 확인한다.
3. 부른 쪽이 `peer.spawn` 의 `env` 로 명시한 값은 그대로 넘긴다.
4. 같은 방식으로 물려받는 다른 세션 식별 변수(`CODEX_THREAD_ID` · `CODEX_SESSION_ID` · `ANTIGRAVITY_CONVERSATION_ID` · `PBRIDGE_PEER_NAME` · `VM_QUEUE_*`)도 조사한다. 데몬이 실제로 쓰는 값이 있으므로 사용처를 모두 확인한 것만 고치고, 나머지는 `[result]` 에 적는다.

## 하지 않을 것

- 단위 시험 파일을 새로 쓰지 않는다(전역 CLAUDE.md 16조). 있는 시험은 그대로 통과해야 한다.
- 로그인 · PATH · 프록시처럼 worker 에 필요한 env 를 없애지 않는다.
- 사용자의 실제 `~/.peer-bridge` 데몬을 멈추거나 바꾸지 않는다.
- 판본을 올리지 않고, push · npm 배포를 하지 않는다.

## 끝난 판정

- 고치기 전에는 가짜 CLI 가 적은 env 에 그 값이 있고, 고친 뒤에는 없다. 두 실행의 명령과 출력을 `[result]` 에 적는다.
- `peer.spawn` 의 `env` 로 명시한 값은 worker 에 전달된다.
- `npm test` · `npm run release:check` 가 종료 코드 0 이다.

## Comments

### c1 [assign] from=main to=k7 at=2026-12-26T05:28:24Z

claude --bg 로 시작했다. session=88279184-46b5-4f9d-a6cc-ae25c1289e00 model=sonnet(model:standard) effort=medium
