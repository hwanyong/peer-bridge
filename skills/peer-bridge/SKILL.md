---
name: peer-bridge
description: >-
  Collaborate across AI coding agents (Claude Code, Google Antigravity, Codex CLI)
  via the peer-bridge (pbridge) local broker with zero configuration.
  Use whenever the user mentions "peer-bridge", "pbridge", "피어 브리지", cross-reviewing
  with another AI CLI, fanning out tasks across multiple AI agents, monitoring peers,
  working with AI agents on another computer ("have Codex on the Mac mini do it",
  "맥 미니의 Codex 에게 맡겨", "다른 컴퓨터의 세션에 물어봐"),
  or setting up which AIs peer-bridge uses for what.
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

## 2. Read the User's Preferences
```bash
pbridge preferences --json
```
If `exists` is true, `content` is Markdown the user recorded: which AIs they use, what each one is for, their priority order, models and effort, and rules for peers. Follow it when you choose runtimes, roles, `--model`, `--effort` and `--rounds`. The user's current prompt and the project's instruction files (`CLAUDE.md`, `AGENTS.md`) take precedence over it.
If a preferred runtime fails to start or answer, run `pbridge doctor --runtime <cc|agy|codex> --json` and move to the next runtime in the priority order.
If `exists` is false, choose runtimes from the request, and once in this conversation tell the user that "Set up peer-bridge for me" records their preferences (section 7).

## 3. Inspect or Spawn Collaborator Peers (Auto-Scoped to Current Project)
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

## 4. Collaborate (`send`, `task delegate`, `cross-review`, `fanout`)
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

## 5. Agents on Another Computer
When the user names another computer, run `pbridge remote list` and use the registered `<name>` that matches. Registering lets each computer do everything on the other, as if local.

**Not registered:** ask the user for the SSH destination (`user@host` or an ssh config alias; `pbridge remote find` lists computers in this network) and the name to call that computer. Then:
```bash
pbridge remote setup mini user@host    # SSH login, peer-bridge there, registration of both computers, AI logins
pbridge remote list                    # state, last error
pbridge remote map mini <local-dir> <remote-dir>   # only when the project folder differs there
pbridge remote remove mini
```
`setup` changes nothing without a confirmation. When it stops at `Needs your confirmation`, show the user what will change (for a host key, the fingerprint to compare on that computer), and run the printed command only after they agree. ssh asks for the password in a terminal, so for `--approve key` give the user the command to run themselves. Run `setup` again to go on; finished steps stay as they are.

**Use it:** `--on <name>` runs `peers`, `spawn`, `close`, `task`, `workflow`, `logs`, `daemon status|stop` on that computer. `send` takes no `--on`; address the peer as `<runtime>:<name>@<computer>`.
```bash
pbridge peers --on mini --all
pbridge spawn codex --name reviewer --mode headless --on mini --json
pbridge send codex:reviewer@mini "Review src/auth.mjs" --wait-reply --json
pbridge task delegate codex:reviewer "Review src/auth.mjs" --on mini --wait --json   # no @mini here
```
peer-bridge copies no files. Before asking for work on a file, make sure that computer has the same version of it (shared folder, git), or put the content in the message.

**Detached job** (`agy` or `codex`; outlives this turn). `cards`, `card wait|stop|tail` take no `--on`:
```bash
pbridge card launch --on mini --service codex --name review-1 --prompt-file task.md --json
pbridge card wait <sessionId> [--timeout <sec>]    # exit 0 ended · 3 state unknown too long · 4 still running
pbridge cards --all --json                         # without --all, finished sessions are not listed
pbridge card launch --resume <sessionId> --name review-1 --prompt-file next.md --json
```

**One command there** (no shell; pass `sh -c '…'` for pipes). stdin, stdout, stderr and the exit code come through:
```bash
pbridge remote exec mini --timeout 600 -- git status --short
pbridge remote exec --home -- <command>   # only inside a `card launch` session: runs on the computer that launched it, in the card's folder
```
Exit 123 means the result is unknown: check before running it again. 124 timed out, 125 did not start, 127 no such command there.

**Unknown result: check, never resend or relaunch.** The request may have run, and a second one duplicates the work.
| You see | Check with |
| --- | --- |
| `send` prints `UNKNOWN` (exit 3, `delivery_status: "unknown"`) | `pbridge logs --on mini`: is the message there? |
| `REMOTE_RESULT_UNKNOWN` | `pbridge peers --on mini --all`, `task list --on mini`, `workflow list --on mini` |
| `card launch` returns `confirmed: false` (exit 0), or a card is `unknown` | `pbridge card wait <sessionId>` (reconnects) |

`SESSION_NOT_ALLOWED` means this session was started with `--allow` and may not do that; nothing ran. Report it to whoever the message names, and do not try another way. Pass `--allow <message,run,exec,stop|none>` to `spawn` or `card launch` only when the user asks to limit a session.

`Waiting for approval … (ap_…)` means this session was started with `--ask`: keep the command running (give your shell tool a timeout over 10 minutes) and do not send it again. `card launch` returns at once instead; follow it with `pbridge card wait <sessionId>`. `SESSION_APPROVAL_DENIED` and `SESSION_APPROVAL_TIMEOUT` mean nothing ran: report it. Never approve your own request. When a message asks you to approve another session's request, read it with `pbridge approvals show <id>`, then run `pbridge approvals approve <id>` or `deny <id>`; ask the user when unsure. Pass `--ask <message,run,exec,stop>` to `spawn` or `card launch` only when the user asks for approvals.

If the check cannot connect either, tell the user the result is unknown. `REMOTE_UNREACHABLE` from `send` or `spawn` means it was not sent. Details: `docs/03-interface-spec.md` sections 5.7 (cards) and 8 (remote) at https://github.com/hwanyong/peer-bridge.

## 6. Ownership-Safe Cleanup & Live Monitoring
- Close ephemeral peers you spawned once their work is complete:
  ```bash
  pbridge close cc:reviewer --archive --json
  ```
- **Safety rule**: Never force-close `origin: "attached"` user sessions unless explicitly asked.
- Let the user know they can monitor all peers live with **0 LLM tokens** in any terminal tab using `pbridge tui` (`[p]` Project/All, `[a]` Active/History, `[c]`/`[Enter]` copy open/resume command, `[x]` stop/cleanup with confirmation).

## 7. Set Up or Change Preferences (When the User Asks)
When the user asks to set up peer-bridge, to record which AIs to use for what, or to change those preferences:
1. Run `pbridge doctor --json` and `pbridge preferences --json`. Show the user, for each runtime, whether it is installed and can take work now (`status`: `ok`, `warn`, `blocked`, `missing`, `error`). If preferences already exist, show them and ask what to change instead of asking every question again.
2. Ask the questions below in the user's language, one at a time. Offer suggested answers built from the doctor result and the earlier answers, so that a short reply such as "ok" is enough. Suggest only installed runtimes and mention the `missing` ones once.
   1. Which AIs should peer-bridge use, and which one do you usually talk to (the primary AI that hands out work)?
   2. What is each AI for? Suggest: implementation, code review, tests, UI and front-end, docs, research and analysis, security audit, final summary. One AI may have several.
   3. When more than one AI fits a task, which goes first? When one cannot take work (quota, login), which replaces it?
   4. Optional, skipped when the user says so: model and effort per AI (`--model`, `--effort`), cross-review rounds (`--rounds`), whether to ask before starting workers, and what peers must not do (for example commit, push, install packages, edit certain paths).
3. Draft the file from this template. Keep the headings, write the values in the user's words, and leave out the sections the user skipped. Show the draft and save it only after the user confirms.
   ```markdown
   # peer-bridge preferences

   ## Primary AI
   <runtime>: <how the user works with it>

   ## AIs and roles
   | Runtime | Use for | Model · effort |
   | --- | --- | --- |
   | <cc, agy or codex> | <roles> | <model and effort, or default> |

   ## Priority
   1. <runtime>
   2. <runtime>
   If an AI cannot take work, use the next one in this list.

   ## Workflows
   - <cross-review rounds, when to ask before starting workers>

   ## Rules for peers
   - <what peers must not do>
   ```
4. Save it with `pbridge preferences save`, not with your own file tools: when `PBRIDGE_HOME` does not exist yet, the command creates it with owner-only access. Pass the whole file each time, because the command replaces it.
   ```bash
   pbridge preferences save --json <<'EOF'
   # peer-bridge preferences
   ...
   EOF
   ```
   In PowerShell, pipe a here-string (`@'` ... `'@ | pbridge preferences save --json`), or write a draft file and run `pbridge preferences save --file <draft> --json`.
5. Tell the user the saved `path`, that `pbridge preferences` prints it, that they can edit that file directly, and that asking again changes it.
