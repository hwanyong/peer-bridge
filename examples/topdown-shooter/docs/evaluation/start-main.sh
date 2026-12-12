#!/bin/sh
# claude-peer 메인 세션(custom:shooter-main)을 띄운다.
# 쓰기 도구는 ACCEPT 에 적은 발신자의 메시지에만 준다. 이 목록 밖의 발신자는 거절된다(claude-peer src/bridge.mjs _isAccepted).
#   cli:monitor            모니터 세션(Claude Code)이 pbridge send 로 보내는 지시
#   cli:kanban             card 세션 · 감시 스크립트가 pbridge send 로 보내는 카드 알림
#   custom:shooter-*       메인이 claude-peer serve 로 띄우는 피어 5개 이름
# run_command 는 CLAUDE_PEER_* 를 지우므로(src/tools.mjs buildSanitizedCommandEnv) card 한도는 여기서 넘기지 않는다.
# 이 스크립트를 실행한 Claude Code 세션을 가리키거나 그 세션의 권한을 주는 변수를 메인에 넘기지 않는다(관찰 O-20).
# CLAUDE_CODE_SESSION_ID 가 넘어가면 uk 가 그 세션을 보낸 쪽으로 적고, MESSAGING_TOKEN · MESSAGING_SOCKET 은 그 세션 이름으로 세션 사이 메시지를 보내는 값이다. CLAUDECODE · CLAUDE_CODE_CHILD_SESSION · CLAUDE_CODE_ENTRYPOINT · AI_AGENT 는 「Claude Code 가 띄운 셸이다」 표식이라 claude-peer 에서는 거짓이다.
unset CLAUDE_CODE_SESSION_ID CLAUDE_CODE_BRIDGE_SESSION_ID CLAUDE_CODE_MESSAGING_TOKEN CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_CHILD_NOTES_DIR CLAUDE_CODE_SESSION_ATTENDED CLAUDE_PID CLAUDE_JOB_DIR CLAUDECODE CLAUDE_CODE_ENTRYPOINT AI_AGENT
P=<projects>/peer-bridge-demo-shooter
E=<projects>/peer-bridge-demo-shooter-eval
ACCEPT=cli:monitor,cli:kanban,custom:shooter-review,custom:shooter-qa,custom:shooter-dev1,custom:shooter-dev2,custom:shooter-dev3
export PATH="$P/.tools/bin:$PATH"
cd "$P" || exit 1
claude-peer serve --name shooter-main --cwd "$P" --model opus --effort high \
  --allow-write --accept-from "$ACCEPT" --max-turns 600 --max-budget-usd 40 --max-tokens 32000 --context 2>&1 | tee -a "$E/main-serve.log"
