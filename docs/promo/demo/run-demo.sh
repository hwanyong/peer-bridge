#!/bin/zsh
# Bottom pane of the recording. Prints each command as it is run, flags included, then runs it.
# One prompt to Claude Code; Claude Code uses the peer-bridge skill to have Antigravity write the code
# and Codex CLI review it. Afterwards the tests are run here, outside any agent.
# --setting-sources project,local keeps the real ~/.claude (CLAUDE.md, rules, hooks, user skills) out of
# the session; the skill comes from the project copy that setup.sh made. Logins are the real ones.
# The prompt asks for English replies because agy otherwise answers in the macOS language
# (the recording machine's macOS language is Korean, and `agy -p 'say what 2+2 is'` replied in Korean).
set -u
HERE=${0:A:h}
source "$HERE/env.sh"
pbdemo_use_prefix || exit 1
cd "$PBDEMO_DIR/duration-app"

show() { print -r -- $'\e[1m$\e[0m '"$1" }

PROMPT_TEXT='Use peer-bridge: have Antigravity write src/duration.mjs, which exports parseDuration(text) that turns strings such as "1h30m", "45s" and "2h" into seconds and throws a RangeError for anything else, plus tests in test/duration.test.mjs using node:test. Have Codex CLI review it in a cross-review of at most 2 rounds, and tell both agents to write every reply in English. Then run node --test once, close the peers, and report the verdict, the number of rounds and the test result in at most 4 lines.'

args=(
  -p "$PROMPT_TEXT"
  --setting-sources project,local
  --permission-mode dontAsk
  --allowedTools "${PBDEMO_ALLOWED_TOOLS[@]}"
  --append-system-prompt "$PBDEMO_ALLOWED_NOTE"
  --strict-mcp-config --mcp-config '{"mcpServers":{}}'
  --no-session-persistence
  --max-budget-usd 5
  --output-format stream-json --verbose
)

# The daemon starts here, before bin/ goes on PATH, so the agents it starts see the real pbridge.
show 'pbridge daemon start'
pbridge daemon start
show "claude ${(j: :)${(@q-)args}}"
start=$(date +%s)
print -r -- "start $(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$PBDEMO_DIR/timing.log"
PATH="$HERE/bin:$PATH" claude "${args[@]}" | tee "$PBDEMO_DIR/claude-stream.jsonl" | node "$HERE/show-stream.mjs"
end=$(date +%s)
print -r -- "end $(date -u +%Y-%m-%dT%H:%M:%SZ) elapsed $((end - start)) s" >> "$PBDEMO_DIR/timing.log"

print
show 'node --test'
node --test 2>&1 | tail -8
show 'git status --short'
git status --short
print
print -r -- "wall clock from the prompt to here: $((end - start)) s"
print -r -- 'DEMO DONE'
sleep 600
