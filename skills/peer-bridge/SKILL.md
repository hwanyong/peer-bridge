---
name: peer-bridge
description: >-
  Collaborate across AI coding agents (Claude Code, Google Antigravity, Codex CLI)
  via the peer-bridge (pbridge) local broker with zero configuration.
  Use whenever the user mentions "peer-bridge", "pbridge", "피어 브리지", cross-reviewing
  with another AI CLI, fanning out tasks across multiple AI agents, or monitoring peers.
---
<!-- peer-bridge:managed-skill -->

# peer-bridge (Zero-Config CLI Skill)

Orchestrate and message other AI coding agents (`cc`, `agy`, `codex`, and tools registered as `custom` peers) directly through the `pbridge` CLI, with no `.mcp.json` or hook configuration required. (If `peer-bridge` MCP tools are also loaded in this session, they talk to the exact same local broker.)

All commands below assume `pbridge` is on `PATH` (`npm install -g peer-bridge`). If `pbridge` is missing, fall back to `npx -p peer-bridge pbridge`.

## 1. Ensure the Local Daemon Is Running
```bash
pbridge daemon status --json
# If running is false and the user asked to use peer-bridge:
pbridge daemon start --json
```

## 2. Inspect or Spawn Collaborator Peers (Auto-Scoped to Current Project)
Commands automatically scope to the current Git/project root (`--all` lists peers across all projects).
```bash
pbridge peers --json

# Spawn headless workers for this project (--no-mcp avoids loading desktop MCP servers in cc workers)
pbridge spawn cc --name reviewer --no-mcp --mode headless --json
pbridge spawn agy --name author --model flash --mode headless --json
pbridge spawn codex --name auditor --mode headless --json
# --effort sets reasoning effort for any runtime (agy/cc: --effort, codex: -c model_reasoning_effort)
pbridge spawn codex --name deep-auditor --effort high --mode headless --json
```
*Tip*: Instruct headless workers to run non-interactive tests/checks only (no interactive TTY prompts).

## 3. Collaborate (`send`, `task delegate`, `cross-review`, `fanout`)
- **Direct message / question** (routes within the current project; use `<runtime>:<project>/<role>` for cross-project):
  ```bash
  pbridge send cc:reviewer "Review src/auth.mjs for edge cases" --wait-reply --json
  ```
  `--wait-reply` returns the reply: a headless worker's turn result (`worker_result`), or for any other peer the next message it sends back (`reply`), for up to 180 s (`--timeout <sec>`, then `reply_status: "timeout"`).
  When you answer a `<peer-message>`, send to its `reply-to` handle and pass its `thread-id` as `thread_id`, so a sender waiting with `--wait-reply` receives your answer.
- **Structured task delegation with disk artifact verification**:
  ```bash
  pbridge task delegate agy:author "Implement src/auth.mjs" \
    --artifact src/auth.mjs --require-artifacts --wait --json
  ```
- **Iterative author + reviewer approval loop (`cross-review`)**:
  ```bash
  pbridge workflow cross-review \
    --author agy:author \
    --reviewer cc:reviewer \
    --prompt "Implement and verify src/auth.mjs" \
    --artifact src/auth.mjs \
    --rounds 2 --json
  ```
- **Parallel multi-agent fan-out with optional join synthesizer**:
  ```bash
  pbridge workflow fanout \
    --workers agy:author,codex:auditor \
    --prompt "Audit performance and security" \
    --join cc:reviewer --json
  ```

## 4. Ownership-Safe Cleanup & Live Monitoring
- Close ephemeral peers you spawned once their work is complete:
  ```bash
  pbridge close cc:reviewer --archive --json
  ```
- **Safety rule**: Never force-close `origin: "attached"` user sessions unless explicitly asked.
- Let the user know they can monitor all peers live with **0 LLM tokens** in any terminal tab using `pbridge tui` (`[p]` Project/All, `[a]` Active/History, `[c]`/`[Enter]` copy open/resume command, `[x]` stop/cleanup with confirmation).
