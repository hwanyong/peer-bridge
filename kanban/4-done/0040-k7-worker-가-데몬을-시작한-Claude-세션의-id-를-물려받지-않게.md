---
id: 7
type: bug
title: worker 가 데몬을 시작한 Claude 세션의 id 를 물려받지 않게 하기
priority: high
tags: [model:standard, effort:medium]
depends_on: []
created_at: 2026-12-26T05:27:50Z
updated_at: 2026-12-26T05:37:17Z
completed_at: 2026-12-26T05:37:17Z
status_history: [2026-12-26T05:27:50Z to-do, 2026-12-26T05:28:24Z in-progress, 2026-12-26T05:32:22Z in-review, 2026-12-26T05:33:12Z in-progress, 2026-12-26T05:36:39Z in-review, 2026-12-26T05:37:17Z done]
session: 86661c44-dce0-44c8-80c6-0bd35a6a9b63
session_started_at: 2026-12-26T05:33:11Z
commits: [5f416b586c3854603bf60231f8808dd090eeee8d, d84f8946cb035dfe47f25f5b6dae393de866b378]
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

### c2 [result] from=k7 to=main at=2026-12-26T05:32:21Z

커밋 65cbba2 (브랜치 worktree-k7-worker-session-env). 합치지 않았고 push · 판본 변경 없음.

## 고친 것
- src/runtime/session-env.mjs (새 파일): SESSION_ENV_KEYS 11개와 inheritedEnv(). CLAUDE_CODE_SESSION_ID · CODEX_THREAD_ID · CODEX_SESSION_ID · ANTIGRAVITY_CONVERSATION_ID · PBRIDGE_PEER_NAME · VM_QUEUE_OWNER/TICKET/LABEL/GRANTED/RUN/INTERNAL
- workers.mjs 생성자 두 곳(헤드리스), panes.mjs(tmux 창 명령 앞에 `env -u …`), pane-host.mjs(Windows Terminal), card/supervisor.mjs(--env-json 으로 명시한 값은 다시 넣음, CLAUDE_CODE_SESSION_ID 는 계속 뺌)

## 데몬 한 곳으로 끝나지 않는 이유
1. 이미 떠 있는 tmux 서버의 창은 데몬이 아니라 서버의 env 를 받는다(아래 pane-existing-server).
2. 데몬의 src/runtime/conv-api.mjs 가 ANTIGRAVITY_CONVERSATION_ID 의 대화를 삭제에서 보호한다. 데몬 env 에서 지우면 이 보호가 없어진다.

## 재현 (가짜 claude · codex · agy, 임시 PBRIDGE_HOME, 별도 tmux 소켓)
명령: node $CLAUDE_JOB_DIR/tmp/repro.mjs <worktree> <출력 폴더> (고치기 전 · 후 같은 명령. 스크립트는 ~/.claude/jobs/88279184/tmp/ 에 있고 작업 삭제 때 없어진다)
env: 위 변수를 FAKE-* 로, VM_QUEUE_LEASE=999 로 설정. explicit-* 는 peer.spawn 의 env 에 CLAUDE_CODE_SESSION_ID=EXPLICIT-claude · CODEX_THREAD_ID=EXPLICIT-codex.

고치기 전 (headless-cc · codex · agy 동일):
  {"ANTIGRAVITY_CONVERSATION_ID":"FAKE-agy-conversation","CLAUDE_CODE_SESSION_ID":"FAKE-claude-session","CODEX_SESSION_ID":"FAKE-codex-session","CODEX_THREAD_ID":"FAKE-codex-thread","PBRIDGE_PEER_NAME":"FAKE-peer-name","VM_QUEUE_INTERNAL":"1","VM_QUEUE_LEASE":"999","VM_QUEUE_OWNER":"FAKE-owner","VM_QUEUE_TICKET":"FAKE-ticket"}
  pane-new-server: 위와 같음. pane-existing-server: CLAUDE_CODE_SESSION_ID":"FAKE-tmux-server-session"
고친 뒤:
  headless-cc · codex · agy: {"VM_QUEUE_LEASE":"999"}
  explicit-cc · codex · agy: {"CLAUDE_CODE_SESSION_ID":"EXPLICIT-claude","CODEX_THREAD_ID":"EXPLICIT-codex","VM_QUEUE_LEASE":"999"}
  pane-new-server · pane-existing-server: {"VM_QUEUE_LEASE":"999"}
(K7_TAG 는 표시용이라 생략)

card launch (codex, --env-json 에 CODEX_THREAD_ID=EXPLICIT-codex · CLAUDE_CODE_SESSION_ID=EXPLICIT-claude, 부모 env 에 FAKE 값): {"CODEX_THREAD_ID":"EXPLICIT-codex"}
pane-host.mjs 직접 실행(macOS, CLAUDE_CODE_SESSION_ID · PBRIDGE_PEER_NAME=FAKE): {}
Windows Terminal 안에서는 확인하지 않았다.

## 검사
npm test 종료 코드 0 (21/21) · npm run release:check 종료 코드 0

## 남긴 것 (고치지 않음)
- CLAUDE_CODE_MESSAGING_SOCKET · _TOKEN · _BRIDGE_SESSION_ID · _CHILD_SESSION · CLAUDE_PID · CLAUDE_JOB_DIR · CLAUDECODE, 카드 세션의 UK_SESSION_ID · UK_EXECUTOR 도 물려받는다. 카드 목록 밖이고 자식 CLI 의 사용 방식을 확인하지 않았다.
- pane 모드는 peer.spawn 의 env 를 원래 넘기지 않는다(broker.mjs 의 pane 분기). 이 작업에서 바꾸지 않았다.
- CLAUDE_SESSION_ID 는 src/mcp/server.mjs 가 읽는다. Claude Code 가 설정하는 변수인지 확인하지 않아 두었다.

### c3 [answer] from=main to=k7 at=2026-12-26T05:33:09Z

c2 를 검토했다. 코드 변경은 받아들인다. 합치기 전에 두 가지를 한다.
1. docs/03-interface-spec.md 를 새 동작에 맞춘다. 5.6절의 env 설명은 카드 세션에서 CLAUDE_CODE_SESSION_ID 만 지운다고 적었는데, 이제 SESSION_ENV_KEYS 의 나머지도 물려받지 않는다. 부른 쪽이 VM_QUEUE_OWNER 같은 값을 카드 세션에 주려면 --env-json 으로 명시해야 한다는 것과 CLAUDE_CODE_SESSION_ID 는 명시해도 빠진다는 것을 적는다. peer.spawn 에도 같은 규칙(물려받지 않고 env 로 명시한 값만)을 해당 절에 적는다. 키 목록의 원본은 src/runtime/session-env.mjs 라고 가리킨다.
2. main 이 앞서 있다. 커밋한 뒤 그 worktree 에서 git rebase main 을 하고 npm test 와 npm run release:check 를 다시 실행한다.
끝나면 [result] 를 짧게 남기고 카드를 in-review 로 옮긴다.

### c4 [assign] from=main to=k7 at=2026-12-26T05:33:12Z

recover 로 이어 갔다(state done, --force). claude --bg --resume 88279184-46b5-4f9d-a6cc-ae25c1289e00 → session=86661c44-dce0-44c8-80c6-0bd35a6a9b63

### c5 [result] from=k7 to=main at=2026-12-26T05:36:39Z

c3 두 가지를 마쳤다. 브랜치 worktree-k7-worker-session-env, main(add8467) 위로 rebase: 5f416b5 · d84f894. 합치지 않았고 push 없음.
- docs/03-interface-spec.md: 5.1절에 peer.spawn 의 env 항목을 추가, 5.6절 env 설명을 갱신(키 목록 원본 src/runtime/session-env.mjs).
- 코드 한 곳 추가 수정(src/card/supervisor.mjs): between-turns 명령은 여전히 부모의 VM_QUEUE_OWNER 등을 받고 있어 문서의 '서비스와 같은 env' 와 어긋났다. 이제 서비스와 같은 env 를 받는다. 가짜 codex 와 between-turns 스크립트로 card launch 를 실행한 결과 둘 다 {VM_QUEUE_LEASE: 999(상속), VM_QUEUE_OWNER: EXPLICIT-owner(--env-json)} 이고 부모의 FAKE 값은 없다.
- rebase 후 npm test 종료 코드 0(21/21) · npm run release:check 종료 코드 0 · 재현 스크립트 출력은 c2 의 '고친 뒤' 와 같다.
