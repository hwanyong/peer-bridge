# peer-bridge (`pbridge`)

**English** | [한국어](README.ko.md)

**Stop copying the code Claude Code wrote and pasting it into Codex for a review.** Mention `peer-bridge` in your prompt, and **Claude Code**, **Codex CLI** and Google **Antigravity** hand work to each other and review each other's code, under the logins you already have.

![One prompt to Claude Code: Antigravity writes src/duration.mjs and its tests, Codex CLI reviews them and approves in round 1, node --test passes 3 of 3](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/05-cross-review-demo.gif)

*peer-bridge 0.11.1 on macOS, recorded in real time. One prompt to Claude Code: Antigravity wrote the code and tests, Codex CLI approved them in round 1, and `node --test` passed 3 of 3, 37 s after the prompt. How it was recorded: [`docs/promo/demo/`](docs/promo/demo/README.md).*

**Install once** (Node.js 22.13 or later):

```bash
npm install -g peer-bridge
pbridge skills install
```

**Then ask in plain language**, for example in Claude Code:

```text
Use peer-bridge: have Codex CLI review src/auth.mjs, then fix what it finds.
```

**Codex on another of your computers?** Connect it once over SSH with `pbridge remote setup mini <user>@<address>`, then ask the same way ([how it works](#how-do-i-give-a-task-to-codex-on-another-computer)):

```text
Use peer-bridge: have Codex CLI on mini review src/auth.mjs.
```

There is no config file to edit. More prompts and install notes: [Quickstart](#quickstart-2-steps-zero-configuration).

- **Built with it:** [a top-down shooter that runs in the terminal](examples/topdown-shooter/), made by claude-peer sessions that exchanged messages over `peer-bridge`.
- **Platforms:** daily use has been confirmed on macOS only, and connections between computers have been tested with the real AI CLIs only where those CLIs run on a Mac. For Linux and Windows, see [Desktop OS Compatibility](#desktop-os-compatibility).

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

---

## Approach: Compose the Official Tools

peer-bridge is not an all-in-one agent app. The three vendors already ship remote access, mobile clients, worktrees and cloud runs for their own agents, and Cua Driver lets any agent operate desktop GUI apps. OpenAI's [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) hands reviews and tasks from Claude Code to Codex on the same computer. peer-bridge lets Claude Code, Codex and Antigravity hand work to each other in any direction, on one computer or between your own computers, and leaves the rest to the official tools:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/06-official-tools-architecture.en.dark.svg">
  <img alt="Architecture diagram: where peer-bridge sits among the official tools, in three zones. Vendor cloud, where a task keeps running while the laptop is closed: Claude Code cloud sessions, Codex cloud tasks and Antigravity Remote Agents; the Claude app or claude.ai/code, the ChatGPT app and antigravity.google.com drive their vendor's cloud run. Phone or browser: the same three clients drive the agents on your computer through Remote Control (claude remote-control), Codex in the ChatGPT app (with the ChatGPT desktop app) and Antigravity Remote Control (agy --remote-control). Your computer: Claude Code (claude, a git worktree with --worktree), Codex (codex) and Antigravity (agy). Any of them calls pbridge spawn, send or workflow through the peer-bridge skill; the peer-bridge daemon pbridged runs a headless worker of another vendor (claude -p, codex exec, or agy with stream-json input and output) and returns the reply to the caller. The highlighted path is one example: Claude Code hands a review to a Codex worker. pbridge tui --all reads pbridged and the session files in ~/.claude/sessions, ~/.codex/sessions and ~/.gemini/antigravity*, and lists every agent session with 0 LLM tokens. Any agent calls Cua Driver (cua-driver mcp or its CLI), which operates desktop GUI apps. The blue boxes and arrows are what peer-bridge adds: pbridged with its calls, runs and reads, and pbridge tui --all. Every gray box, the headless workers included, is an official tool used as it is." src="https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/06-official-tools-architecture.en.light.svg">
</picture>

| You want | Where it comes from |
| :--- | :--- |
| Drive a Claude Code session on your computer from a phone or browser | Claude Code [Remote Control](https://code.claude.com/docs/en/remote-control) (`claude remote-control`, `/remote-control`) with the Claude app for iOS and Android, or claude.ai/code |
| Drive Codex on your computer from a phone | [Codex in the ChatGPT app](https://developers.openai.com/codex/remote) for iOS and Android, paired with the ChatGPT desktop app on that computer |
| Drive Antigravity from a phone or any browser | [Antigravity Remote Control](https://antigravity.google/docs/remote-control) (`agy --remote-control`, `agy remote-control start`) at antigravity.google.com |
| Keep a task running while the laptop is closed | Claude Code [cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web), Codex cloud tasks, Antigravity [Remote Agents](https://antigravity.google/docs/remote-agents) |
| A git worktree per session | `claude --worktree`, `claude remote-control --spawn worktree` |
| Operate desktop GUI apps | [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) (`cua-driver mcp` or its CLI), from any agent |
| From Claude Code, have Codex review your changes or take over a task on the same computer | OpenAI's [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) (`/codex:review`, `/codex:rescue`), or **peer-bridge** ([differences](#how-is-peer-bridge-different-from-openais-official-codex-plugin-for-claude-code)) |
| Claude Code, Codex and Antigravity hand work to each other in any direction: cross-review, fan-out | **peer-bridge** |
| Connect AI sessions on your own computers to each other: message a session there, or run a task there | **peer-bridge** ([`pbridge remote setup`](docs/03-interface-spec.md)), over SSH |
| Every agent session across vendors and projects in one list, with 0 LLM tokens | **`pbridge tui --all`** |

**It runs in the terminal you already use.** `pbridge` and `pbridge tui` work in a plain shell, in tmux, and in Windows Terminal or PowerShell. They also work in a Claude Code session that you drive from your phone through Remote Control, because that session runs on your own machine. The workers that peer-bridge starts are headless and need no window. What it adds is small: a 286 kB package (0.12.0) with zero dependencies (a CLI, a terminal UI and an optional MCP server) and one daemon process that used 18 MiB of memory at idle, or 42 MiB with `pbridge tui` open (0.11.1, physical footprint, Mac mini M1).

---

## Quickstart (2 Steps, Zero Configuration)

Requires **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, zero external npm dependencies).

### Step 1 — Install Once
```bash
npm install -g peer-bridge
pbridge skills install
```
The first command installs the `pbridge` CLI and runs no install script. The second writes the `peer-bridge` AI skill into `~/.agents/skills`, `~/.claude/skills`, and `~/.codex/skills` when present. There are **zero config files to edit and zero hooks modified**.

*(Run `pbridge skills install` again after you upgrade, so that the skill matches the new version. To remove the skill, run `pbridge skills uninstall` before `npm uninstall -g peer-bridge`: uninstalling the package leaves the skill in place.)*

### Step 2 — Just Mention `peer-bridge` in Any AI Prompt
Open **Claude Code**, **Antigravity**, or **Codex CLI** in any project and ask in plain language:

> *"Use peer-bridge: implement `src/widget.mjs` with Antigravity and cross-review it with Claude Code."*

> *"Start peer-bridge and fan out a security & performance audit across Codex and Antigravity, then summarize the findings."*

To record once which AI does what, see [Record Which AI Does What](#record-which-ai-does-what-preferencesmd-optional).

Prefer starting the daemon yourself or watching live progress in a side terminal?
```bash
pbridge daemon start   # optional: start the shared background broker yourself
pbridge tui            # optional: watch all peers live (0 LLM tokens)
```

---

## Record Which AI Does What (`preferences.md`, Optional)

Without a `preferences.md`, your AI chooses the runtimes and their roles from each prompt alone, so you repeat lines such as "Codex implements, Claude Code reviews" in every prompt. Paste this prompt once into Claude Code, Antigravity or Codex CLI:

```text
Set up peer-bridge for me. Ask me one question at a time: which AIs I use, what each one is for, and which to prefer. Then save my answers.
```

The `peer-bridge` skill tells the AI to run `pbridge doctor --json` first, to see which CLIs are installed and can take work now, and then to ask these questions one at a time with suggested answers:

| Question | Example answer |
| :--- | :--- |
| Which AIs should peer-bridge use, and which one do you talk to? | Claude Code, Codex CLI and Antigravity. I talk to Claude Code |
| What is each AI for? | Codex CLI: implementation and tests. Claude Code: review and the final summary. Antigravity: UI drafts |
| When several fit a task, which goes first? Which one replaces an AI that cannot take work (quota, login)? | Codex CLI, then Antigravity, then Claude Code |
| Optional: model and effort, cross-review rounds, asking before starting workers, what peers must not do | Codex CLI with `--effort high`, 2 rounds, never commit or push |

The AI shows a draft and, after you confirm it, saves it with `pbridge preferences save` to `~/.peer-bridge/preferences.md` (`$PBRIDGE_HOME/preferences.md` when `PBRIDGE_HOME` is set). From then on, each time you mention peer-bridge, the skill tells the AI to read the file with `pbridge preferences --json` and to follow it when it picks runtimes, roles, `--model`, `--effort` and `--rounds`. Your prompt and the project's `CLAUDE.md` or `AGENTS.md` take precedence over the file.

<details>
<summary>An example <code>preferences.md</code> for the answers above</summary>

```markdown
# peer-bridge preferences

## Primary AI
cc: I talk to Claude Code, and it hands out the work.

## AIs and roles
| Runtime | Use for | Model · effort |
| --- | --- | --- |
| codex | implementation, tests | default · high |
| cc | code review, final summary | default |
| agy | UI drafts | default |

## Priority
1. codex
2. agy
3. cc
If an AI cannot take work, use the next one in this list.

## Workflows
- cross-review: 2 rounds

## Rules for peers
- Do not commit or push.
```

</details>

After the setup, prompts can stay short:

| You want | Prompt |
| :--- | :--- |
| Code from one AI, a review from another | *"Use peer-bridge to implement and review `src/auth.mjs`."* |
| Several AIs audit in parallel, then one summary | *"Use peer-bridge to audit this repo for security and performance with every AI, then summarize."* |
| A second opinion on a plan | *"Use peer-bridge to ask the reviewer what is wrong with this plan."* |
| The AIs that can take work now | *"Use peer-bridge to check which AIs can take work now."* |
| Change one preference | *"Change my peer-bridge preferences: Antigravity is out of quota this week."* |

`pbridge preferences` prints the file. Edit it directly, or ask the AI to change it.

---

## Visual Walkthrough: How `peer-bridge` Works in Action

### 1. Install → Prompt → Automated Multi-Agent Cross-Review (Zero Config)

You never need to memorize CLI flags or edit `.mcp.json`. Mention `peer-bridge` in your prompt and your agent activates the installed skill to start `pbridged`, spawn project-scoped workers, verify disk artifacts (`verifyArtifacts`), run the `cross-review` loop, and archive ephemeral workers:

```mermaid
sequenceDiagram
    autonumber
    participant User as Developer Prompt
    participant Agent as Primary AI (Skill: peer-bridge)
    participant Broker as pbridged (SQLite WAL)
    participant Author as agy:ui-author (Headless)
    participant Reviewer as cc:code-reviewer (Headless)
    participant TUI as pbridge tui (0 LLM Tokens)

    User->>Agent: "Use peer-bridge: build src/widget.mjs & cross-review with Claude"
    Agent->>Broker: pbridge daemon start & workflow cross-review
    Broker->>TUI: monitor.push (Working)
    Broker->>Author: <task-contract> Implement src/widget.mjs
    Author-->>Broker: Writes src/widget.mjs + summary
    Broker->>Broker: verifyArtifacts(["src/widget.mjs"]) ✔
    Broker->>Reviewer: <task-contract> Review src/widget.mjs
    Reviewer-->>Broker: VERDICT: APPROVED
    Broker->>TUI: monitor.push (Done · approved=true)
    Broker-->>Agent: { status: "completed", rounds: 1, approved: true }
    Agent-->>User: Done! src/widget.mjs implemented & approved.
```

### 2. Monitor Every AI Agent Across All Projects (`pbridge tui --all`)

`pbridge tui` (alias `pbridge-tui`) merges **broker-spawned workers** (`[cc+]`, `[agy+]`, `[codex+]`), **attached interactive sessions**, **passively discovered host sessions** across Claude Code (`~/.claude`), Google Antigravity CLI (`~/.gemini/antigravity-cli`), and Codex CLI (`~/.codex`), and **claude-peer card sessions** (`claude-peer card`, listed by running `claude-peer cards --json`; badge `[claude-peer]`) into one CJK-aligned terminal dashboard. Monitoring uses **0 LLM tokens** (local IPC, read-only filesystem metadata and the `claude-peer cards --json` output) and displays **only genuinely active sessions by default**: it automatically prunes deleted transcripts, exited stale jobs, orphan Claude `team-lead` stubs, and removed workspaces.

![pbridge tui --all multi-runtime terminal monitor](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

**TUI Interactive Shortcuts & Controls:**

| Key / Flag | Action |
| :--- | :--- |
| `[p]` / `--all` | Toggle **Current Project** ↔ **All Projects** (current project pinned on top) |
| `[a]` / `--history` | Toggle **Active-only** default view ↔ **Stopped session history** |
| `[c]` / `[y]` / `[Enter]` | **Copy direct open/resume command** (`claude attach`, `cd <cwd> && claude --resume`, `cd <cwd> && agy --resume`, `cd <cwd> && codex resume`, `claude-peer attach <sessionId>` for a running claude-peer card, `tmux select-pane`) to clipboard (`pbcopy` / `wl-copy` / `xclip` / `xsel` / `clip` / OSC 52 fallback); also included as `open_command` in `pbridge tui --json` |
| `[x]` / `Del` | **Stop & clean up session**: shows the exact deletion plan first (processes to SIGTERM, files and directories to delete, CLI commands to run), then deletes only on **`Shift+Y`**; any other key cancels. Cleanly terminates `peer-bridge`-spawned workers (`[cc+]`, `[agy+]`, etc.) and allows explicit, permanent deletion of external or stopped host sessions (`cc`, `agy`, `codex`). On a card session row (`pbridge card launch`) it archives instead: the row is hidden and nothing is deleted (`pbridge card unarchive <id>` shows it again); a running card is refused. A claude-peer card row is refused: its record belongs to claude-peer, and `pbridge card archive` hides only cards started with `pbridge card launch` |
| `[d]` / `[r]` / `[q]` | Toggle compact view / refresh immediately / quit viewer |

### 3. Single Central Daemon, Per-Project Isolation (`[p]` Toggle)

Run **one** central `pbridged` daemon (`~/.peer-bridge`) across your machine while keeping every repository isolated. Running `pbridge tui` inside a Git repository automatically scopes the view and peer names (`cc:reviewer`) to that project; press **`p`** inside the viewer (or pass `--all`) to toggle between **Current Project** and **All Projects**.

### 4. Real-World Showcase Built End-to-End with `peer-bridge`

[`examples/ansi-snake/`](examples/ansi-snake/) is a playable, zero-dependency Truecolor terminal Snake game (5 themed stages, 5 item types, portals, moving hazards, combos, directional particle bursts, head-to-tail color waves, high-score persistence, and autopilot) built and cross-reviewed by `peer-bridge` agents.

![examples/ansi-snake truecolor terminal game built with peer-bridge](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/04-ansi-snake-showcase.png)

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

### 5. Terminal Topdown Shooter Built with claude-peer, `peer-bridge` and uhd-kanban (`examples/topdown-shooter`)

[`examples/topdown-shooter/`](examples/topdown-shooter/) is a top-down shooter drawn only with terminal text and colors. You move `@` with the keyboard and aim with the mouse against endless enemy waves. It has 8 weapons with random pickups, a trajectory and blast-radius preview for grenades and rockets, blood, hit and particle effects, 17 sound effects, and 2 to 4 player co-op over TCP. It is zero-dependency Node.js ESM. A claude-peer main session finished the design first, then worked through 19 uhd-kanban cards with other claude-peer sessions that exchanged messages over `peer-bridge` (8 h 53 min, 86 commits). The evaluation of that run is in [`examples/topdown-shooter/docs/evaluation/`](examples/topdown-shooter/docs/evaluation/README.md) (Korean).

![examples/topdown-shooter while aiming a grenade with the right mouse button, 9 seconds into wave 1 of a game started without test options: a dotted trajectory, the landing mark x, a red blast radius and the fuse time 2.0s, with three rushers r around it. The player @ stands in a room next to an assault rifle pickup. The HUD with HP, wave and score is at the top, a minimap at the top right, and the weapon bar and the grenade count at the bottom](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/examples/topdown-shooter/docs/screenshots/play-1-grenade-aim.png)

It needs Node.js 22 or later and a terminal with mouse reporting (SGR 1006) of at least 100 × 30 cells (140 × 45 recommended). The in-game text is Korean.

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge/examples/topdown-shooter
npm start            # same as: node src/main.mjs
```

Press Enter or click on the title screen to start. W A S D move, the mouse aims and the left button fires. Hold the right button to preview a grenade throw and release it to throw. Space rolls, 1 to 9 or the wheel switch weapons, H shows help, and Ctrl+C quits. Options such as the effects playground (`--sandbox`) and co-op (`--connect`) are listed in [`examples/topdown-shooter/README.md`](examples/topdown-shooter/README.md).

Key releases: in a terminal that implements flags 1, 2 and 8 of the [kitty keyboard protocol](https://sw.kovidgoyal.net/kitty/keyboard-protocol/), the game receives the moment a key is released and movement is exact. In other terminals, and inside tmux, it estimates releases from key repeat. Key repeat applies only to the most recently pressed key, so holding two keys or pressing another key while moving can stop movement, and movement can continue briefly after a release. The `키 놓음 감지` line on the title screen shows which mode is active (`kitty 지원` or `근사`).

---

## System Architecture

```mermaid
flowchart LR
    subgraph Clients["AI Coding Agents (Installed CLI Skill)"]
        CC["Claude Code (cc)"]
        AGY["Google Antigravity (agy)"]
        CDX["OpenAI Codex CLI (codex)"]
    end

    subgraph Daemon["Single Central Daemon (pbridged)"]
        IPC["Unix Domain Socket (macOS/Linux)<br/>Windows Named Pipe (win32)"]
        ROUTER["Project-Scoped Resolver<br/>& Loop Guard (max_hops)"]
        ORCH["Workflow Orchestrator<br/>cross-review · fanout-join"]
        DB[("node:sqlite WAL<br/>peers · messages · tasks · workflows")]
    end

    TUI["Standalone Viewer (pbridge tui)<br/>0 LLM Tokens · Read-Only Host Discovery"]

    CC <--> IPC
    AGY <--> IPC
    CDX <--> IPC
    IPC <--> ROUTER
    ROUTER <--> ORCH
    ROUTER <--> DB
    IPC -. "monitor.subscribe" .-> TUI
```

---

## Why `peer-bridge`? (Ecosystem Positioning & Comparison)

Multi-agent coding tools generally fall into four buckets — each with a trade-off. **Native single-CLI teams** suffer from *model monoculture* (one vendor reviewing its own blind spots). **MCP-only CLI bridges** require editing `.mcp.json` per host and inject tool schemas into every turn's context window. **`tmux` session switchers** keep humans manually juggling panes and rarely run natively on Windows. **Full-stack desktop/web ADEs** are powerful platforms, but heavy when you just want a fast terminal workflow.

`peer-bridge` fills the lightweight gap: **a zero-dependency, zero-config UNIX message bus across AI CLIs.**

| Capability | **`peer-bridge` (`pbridge`)** | Native Single-CLI Teams *(Claude Agent Teams, Antigravity `/swarm`)* | MCP-Based CLI Bridges *(`pal-mcp-server` / `clink`, `multicli`)* | `tmux` Session Switchers *(`Claude Squad`, `Agent Deck`)* | Full-Stack Desktop / Web ADEs *(`Paseo`, `Superset`, `Overstory`)* |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Core Architecture** | **Zero-config local IPC + SQLite WAL UNIX message bus; SSH between your own computers** | Built-in intra-vendor teammate bus | Per-host MCP server wrappers | Human-driven `tmux` + worktree tabs | Heavy daemon + Desktop/Web/Mobile GUI |
| **Setup Friction** | **`npm i -g` + `pbridge skills install` (2 commands, 0 config edits)** | Built-in / env flag | Per-CLI `.mcp.json` + runtime setup | Binary + `tmux` dependency | App install + daemon + profile setup |
| **Cross-Vendor Collaboration** (`cc` ↔ `agy` ↔ `codex`) | **Yes: breaks single-model blind spots** | No (single vendor / model family only) | Yes | Manual human copy-paste across panes | Yes |
| **Idle Context / Schema Token Overhead** | **No MCP tool schemas** (one skill name and description in each CLI's skill list; the skill body loads on demand; MCP optional) | Low (native) | High (MCP tool schemas injected every turn) | 0 tokens | Low–Medium |
| **Verified Engineering Workflows** | **Built-in `verifyArtifacts` (expected files must exist on disk) + multi-round `cross-review` & `fanout-join`** | Prompt-only coordination | Mostly synchronous / read-only advice | None (manual human steering) | Mostly advisor / Kanban ticket routing |
| **Live Monitoring (`0` LLM Tokens)** | **`pbridge tui` merges spawned + passive `~/.claude`, `~/.gemini/antigravity-cli`, `~/.codex` sessions (active-only default + `[c]` resume copy)** | Single-CLI scope only | Logs / host chat only | `tmux` panes (spawned sessions only) | Full GUI dashboard |
| **Dependencies & Native OS Support** | **0 npm deps (`node:sqlite`); native macOS, Linux & Windows Named Pipes** | Host CLI | Python / Node dependency trees | Requires `tmux` (no native Win32) | Electron / Swift / Rust + Web stack |
| **Host Config & Session Safety** | **Never edits `settings.json`/hooks; CLI protects user sessions by default & TUI `[x]` warns before deleting external sessions** | Native | Modifies host MCP configs | Controls `tmux` panes | Isolated app state |

### When to Choose `peer-bridge` (and When to Combine It)

- **Choose `peer-bridge` when** you live in the terminal, want heterogeneous models (Claude + Antigravity + Codex) to implement and cross-review real code and check that the expected files exist on disk, and refuse to maintain `.mcp.json` configs, hooks, or heavy desktop apps.
- **Use native subagents / Agent Teams when** a quick bounded sub-task only needs one model family inside a single CLI.
- **Use OpenAI's [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) when** you work in Claude Code on one computer and Codex is the only other agent you need ([differences](#how-is-peer-bridge-different-from-openais-official-codex-plugin-for-claude-code)).
- **To connect AI sessions on your own computers to each other, use `peer-bridge`.** Run `pbridge remote setup mini <user>@<address>` once: it checks each step (SSH login, peer-bridge there, registration, AI logins) and asks before it changes anything. After that, a session on one computer can message a session on the other and get its reply, and `pbridge card launch --on mini` runs a task there ([interface spec §5.7 and §8](docs/03-interface-spec.md)).
- **To drive a session yourself from a phone or browser, and for cloud runs and worktrees, use the vendors' own tools** (see [Approach](#approach-compose-the-official-tools)): Claude Code Remote Control and the Claude app, Codex in the ChatGPT app, Antigravity Remote Control. peer-bridge works alongside them in the same terminal sessions.
- **A full-stack ADE (like Paseo) can still join.** Such tools are not built-in runtimes; they register their sessions through the open JSON-RPC API (`runtime: "custom"`, [interface spec §5.5](docs/03-interface-spec.md)).

---

## Desktop OS Compatibility

> [!WARNING]
> **Daily use has been confirmed on macOS only.** CI runs the tests on macOS, Linux and Windows, but peer-bridge has not yet been confirmed in daily use with the real Claude Code, Antigravity and Codex CLI on Linux or Windows. Remote connections are in the same state. Between macOS, Linux (Ubuntu 26.04) and Windows 10, the connection, the delivery of messages and cards, and `pbridge remote exec` were really run, but with test scripts in place of the AI CLIs. **The real Claude Code, Codex and Antigravity running on Linux or Windows have not been tested over a remote connection.** The real Claude Code and Codex on a Mac did answer messages sent from Linux and Windows. If you use it on Linux or Windows, please report what works and what does not in [GitHub Issues](https://github.com/hwanyong/peer-bridge/issues).

| Operating System | IPC Transport (`pbridged`) | `pbridge spawn --mode pane` | `pbridge tui --tmux-split` / `--tmux-popup` |
| :--- | :--- | :--- | :--- |
| **macOS** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | A `tmux` window in the session `pbridge` | `tmux split-window` / `tmux display-popup`, inside `tmux` |
| **Linux** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | A `tmux` window in the session `pbridge` | `tmux split-window` / `tmux display-popup`, inside `tmux` |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`), `.cmd` / `.exe` / `.mjs` binaries | A Windows Terminal tab titled `<runtime>-<name>` in the window named `pbridge` (`wt.exe -w pbridge new-tab`) | A Windows Terminal split pane / a new tab in the current window, inside Windows Terminal |

**What CI checks.** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and every pull request, with Node.js 22.13.0 (the minimum in `engines`) and the current Node.js LTS:

| Check | macOS | Linux | Windows |
| :--- | :---: | :---: | :---: |
| `npm test`: 21 unit tests. The daemon talks over the real Unix domain socket or named pipe; the workers are stand-ins | ✓ | ✓ | ✓ |
| `npm run release:check`: installs the packed tarball and reads every `--json` output through a pipe. It checks the arguments `pbridge spawn` passes in headless and pane mode, that `close` ends a pane peer's CLI, that `card stop` ends the service process and its children, that a reused pid does not show an ended card as running, that `daemon stop` does not end another program that has the pid in `pbridged.pid`, that `card launch --env-json` refuses a file other users can read, the provider of a running `claude --settings` session, the Antigravity presence lock check, and that a new `PBRIDGE_HOME` is closed to other users. `claude`, `codex`, `agy` and, on Windows, `wt.exe` are stand-ins that record their arguments | ✓ | ✓ | ✓ (pane mode through a `wt.exe` stand-in) |
| The real `claude`, `codex` and `agy` | - | - | - |

The runners are GitHub's `macos-latest`, `ubuntu-latest` and `windows-latest` images (`macos-26-arm64`, `ubuntu-26.04` and `windows-2025-vs2026` on 2026-12-19). Windows 10 / 11 desktop editions, other Linux distributions and Intel Macs are not run. The real CLIs need your logins, so they run only by hand: `npm run test:e2e` (Claude Code and Antigravity) and the demo recording above (macOS). peer-bridge is MIT-licensed and comes without warranty.

---

## Frequently Asked Questions (FAQ)

### How do I have Codex review the code that Claude Code wrote?
Ask Claude Code in the same session: *"Use peer-bridge: have Codex CLI review src/auth.mjs, then fix what it finds."* Claude Code starts a Codex worker in your project, sends it the request and gets the review back as the reply. You can also run the same steps yourself:

```bash
pbridge daemon start
pbridge spawn codex --name reviewer
pbridge send codex:reviewer "Review src/auth.mjs" --wait-reply
```

To have one AI write and the other review until it approves, for at most 2 rounds:

```bash
pbridge spawn cc --name author
pbridge workflow cross-review --author cc:author --reviewer codex:reviewer --prompt "Reject empty passwords in src/auth.mjs" --rounds 2
```

### How do I give a task to Codex on another computer?
Connect that computer once with `pbridge remote setup mini <user>@<address>`, then name it in your prompt: *"Use peer-bridge: have Codex CLI on mini run the tests of this project and fix what fails."* `remote setup` checks the SSH login, Node.js, peer-bridge and the AI logins there, and asks before it changes anything. To run the steps yourself:

```bash
# a message to a Codex worker there, and its reply
pbridge spawn codex --name reviewer --on mini
pbridge send codex:reviewer@mini "Review src/auth.mjs" --wait-reply

# a longer task that keeps running there if the connection drops
pbridge card launch --on mini --service codex --name fix-tests --prompt-file task.md
```

- peer-bridge copies no files. The project must be on both computers, for example through git or a shared folder. If its folder differs there, set the pair with `pbridge remote map`.
- Register only computers you trust. Each registered computer can start AI sessions and run commands on the other.
- The real Codex CLI has been tested this way between two Macs. Codex running on Linux or Windows has not been tested over a remote connection: there, test scripts took the place of the AI CLIs ([Desktop OS Compatibility](#desktop-os-compatibility)).

### How is `peer-bridge` different from OpenAI's official Codex plugin for Claude Code?
The [Codex plugin](https://github.com/openai/codex-plugin-cc) lets Claude Code use Codex on the same computer. `peer-bridge` lets Claude Code, Codex CLI and Antigravity hand work to each other in any direction, also between your own computers. This table is based on the README and code of plugin version 1.0.6, read on 2026-12-26:

| | Codex plugin for Claude Code | `peer-bridge` |
| :--- | :--- | :--- |
| Who asks | Claude Code | Claude Code, Codex CLI or Antigravity |
| Who does the work | Codex | Claude Code, Codex CLI or Antigravity |
| Where it runs | The same computer | The same computer, or another of yours over SSH |
| How you ask | `/codex:review`, `/codex:adversarial-review`, `/codex:rescue`. Tasks also in plain language | Plain language that mentions `peer-bridge`, or the `pbridge` commands |
| What is reviewed | The command picks your uncommitted changes, or your branch against `--base <ref>` | What you name in the prompt |
| Review loop | Optional review gate: Claude Code cannot stop while the Codex review finds issues | `cross-review`: the author fixes what the reviewer finds, up to `--rounds` |
| Move a Claude Code conversation into Codex | `/codex:transfer` | Not available |

**Choose the plugin** if you work in Claude Code on one computer and want Codex reviews. Its review commands need no prompt, and it is OpenAI's own plugin. **Choose `peer-bridge`** if Codex or Antigravity should also ask for work, if Antigravity or Claude Code should do it, or if the work should run on another computer.

### Do I need to configure `.mcp.json` or hooks before using `peer-bridge`?
No. Run `npm install -g peer-bridge`, then `pbridge skills install`. The second command installs a CLI-first `SKILL.md` into your global AI skill folders (`~/.agents/skills/peer-bridge`, `~/.claude/skills/peer-bridge`, plus `~/.codex/skills` if present). Just mention `peer-bridge` in your AI prompt. No config files, hooks, or MCP setup are required.

### Does the `pbridge tui` terminal viewer consume extra LLM API tokens?
No. `pbridge tui` consumes **zero LLM tokens**. It subscribes to lightweight local IPC state events from `pbridged` and reads passive host session metadata files (`~/.claude/jobs/*/state.json`, `~/.claude/sessions/*.json`, `~/.gemini/antigravity-cli/conversation_summaries.db` + `presence/*.lock`, `~/.codex/sessions/**/*.jsonl`) directly via `node:fs` and `node:sqlite`.

### Will `peer-bridge` interfere with my existing Claude Code hooks, `/agents`, or `SendMessage`?
No. The default zero-config installation **never touches `~/.claude/settings.json` or any hooks**. Even if you later opt into the optional project-scoped push-hook adapter (`pbridge install cc --project .`), it passes through all native Claude Code sessions/teams untouched.

### Can one `pbridged` daemon manage multiple projects without name collisions?
Yes. `pbridged` scopes active peer uniqueness and routing by Git/project root (`cwd`). You can run `cc:reviewer` in `project-a` and `cc:reviewer` in `project-b` simultaneously on one daemon without collisions. Commands run inside `project-a` resolve `cc:reviewer` to `project-a`, while cross-project messages use `<runtime>:<project>/<name>` (e.g., `cc:project-b/reviewer`).

### Does `peer-bridge` work natively on Windows, macOS, and Linux?
Yes, with the CI coverage listed in [Desktop OS Compatibility](#desktop-os-compatibility). The core daemon (`pbridged`), CLI (`pbridge`), headless workers, MCP server (`pbridge-mcp`), and standalone TUI viewer (`pbridge tui`) run natively on macOS, Linux, and Windows 10/11 (Node.js `>= 22.13.0`). On Windows, `peer-bridge` automatically switches from Unix domain sockets to deterministic Windows Named Pipes (`\\.\pipe\peer-bridge-*`) and handles `.cmd`/`.exe`/`.mjs` binary execution. Pane mode uses `tmux` on macOS and Linux and Windows Terminal on Windows.

### Does `peer-bridge` support other agent tools such as Paseo, T3, herdr, or hermes?
Not as built-in runtimes. `peer-bridge` spawns and discovers only `cc`, `agy`, and `codex`. Any other tool can connect through the same local socket with newline-delimited JSON-RPC 2.0: it registers its session with `peer.register` (`runtime: "custom"`, `origin: "attached"`, the `pid` of its own process), receives messages with `channel.subscribe`, `message.poll`, or `message.wait`, sends with `message.send`, reports delegated tasks with `task.complete`, and updates `model` / `provider` / `effort` with `peer.heartbeat`. `metadata.engine` sets its TUI badge. When the process with that `pid` ends without `peer.close`, the daemon marks the peer `closed`, so a message to a session registered again under the same name does not fail with `AMBIGUOUS_TARGET`. The methods and arguments are in [interface spec §5.5](docs/03-interface-spec.md).

---

## Under the Hood & Advanced Options

<details>
<summary>CLI Reference (What the AI Skill Runs Under the Hood / Manual Scripting)</summary>

```bash
# Daemon & Skill management
pbridge --version                  # installed peer-bridge version
pbridge daemon start | status | stop
pbridge skills status | install | uninstall
pbridge preferences [--json]                        # your recorded preferences: which AIs, what each one is for, priority
pbridge preferences save [--file <path>] [--json]   # replace them with Markdown from --file or stdin (the AI runs this in the setup)
pbridge doctor [--runtime cc|agy|codex] [--settings <file>]... [--cwd <dir>] [--provider <codex-provider>] [--json]   # can each CLI take work now? (auth, quota, endpoint reachability; one cc result per --settings file)
pbridge usage [--runtime cc|agy|codex] [--json]   # how much of each AI's limits is used
pbridge card launch --service agy|codex --name k12 --prompt-file task.md [--model m] [--effort e] [--resume <id>] [--between-turns '<JSON argv>'] --json   # one detached task session, no daemon
pbridge card launch --on <computer> …         # run it on a computer registered with pbridge remote add
pbridge card stop <id> | tail <id> [--follow] | wait <id> [--timeout <s>]
pbridge card archive <id> | unarchive <id>   # hide a finished card session from pbridge tui (nothing is deleted) / show it again
pbridge cards [--all] [--json]   # card sessions (uhd-kanban executor contract v1)

# Your other computers. setup checks SSH login, Node.js, peer-bridge and AI logins there, does what is missing after you confirm it, and registers both
pbridge remote find                           # computers in this network with SSH turned on (macOS)
pbridge remote setup <name> <user>@<address> [--check]   # safe to run again; --check changes nothing
pbridge remote add <name> <ssh-destination> | list | remove <name> | map <name> <local-dir> <remote-dir>
pbridge remote disconnect <name> | connect <name>   # stop using a computer and keep it registered, then use it again
pbridge remote exec <name> [--cwd <dir>] [--timeout <s>] -- <command>    # run one command there; --home instead of <name>, inside a card session, means the computer that launched it
pbridge peers --on <name>                     # also spawn, close, task, workflow, logs
pbridge send agy:ui@<name> "<message>" [--wait-reply]

# Standalone TUI monitor (alias: pbridge-tui)
pbridge tui                  # Active peers in current project ([p] Project/All, [a] Active/History)
pbridge tui --all            # All projects (current project pinned on top)
pbridge tui --history        # Include stopped session history ([a] toggles live)
pbridge tui --once | --json  # Non-interactive snapshot / JSON (includes open_command)

# Spawn, message, delegate, and orchestrate manually
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless
pbridge spawn cc --name local-reviewer --settings ~/.claude/profiles/local.json   # claude --settings <file>
pbridge spawn cc --name tester --allowed-tools "Bash(npm test *) Edit"   # claude --allowedTools <rules> (CLI and RPC only, not MCP)
pbridge spawn codex --name reader --allow message,run   # limit what it and the sessions it starts may do through pbridge: message, run, exec, stop, none (default: no limit; also on card launch)
pbridge spawn codex --name worker --ask run,exec   # it may do these only after you approve each request: pbridge approvals, or [w] in pbridge tui
pbridge spawn codex --name local-tester --provider strata --model qwen4-35b-a3b-ultra   # codex -c model_provider=strata
pbridge spawn codex --name omlx-tester --profile ccswitch-omlx   # codex exec -p ccswitch-omlx ($CODEX_HOME/ccswitch-omlx.config.toml), on resume turns too
pbridge spawn codex --name deep-reviewer --effort high   # codex -c model_reasoning_effort=high (agy and cc: --effort high)
pbridge send cc:code-reviewer "Audit src/engine.mjs" --wait-reply
pbridge send cc:other-project/code-reviewer "Share API schema diff"
pbridge task delegate agy:ui-author "Create src/widget.mjs" --artifact src/widget.mjs --require-artifacts --wait
pbridge workflow cross-review --author agy:ui-author --reviewer cc:code-reviewer --prompt "Build & review" --rounds 2
pbridge workflow fanout --workers agy:ui-author,codex:perf-auditor --prompt "Audit repo" --join cc:code-reviewer
pbridge peers                # Current project only (--all for all projects)
pbridge close agy:ui-author --archive
```

</details>

<details>
<summary>Advanced (Optional): Real-Time Push Hooks & MCP Server (<code>pbridge install</code>)</summary>

Only needed if you want two **already-open interactive human TUI sessions** (e.g., a live Claude Code terminal + a live Antigravity terminal) to push-wake each other mid-conversation via MCP `claude/channel` or hooks. Defaults to `--project` scope (non-destructive merge with `.bak` backups) so global user configs stay untouched:

```bash
pbridge install cc --project /path/to/repo
pbridge install agy --project /path/to/repo
pbridge install codex --project /path/to/repo
pbridge install all --project /path/to/repo --dry-run
```

Exposed MCP tools (`pbridge-mcp`, 9 tools): `list_peers`, `send_peer_message`, `wait_peer_messages`, `spawn_peer`, `close_peer`, `delegate_task`, `complete_task`, `get_task_status`, `run_workflow`.

</details>

<details>
<summary>Development, Testing & Architecture Docs</summary>

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge
npm test                                # Core unit & integration test suite (21 tests)
npm run release:check                   # Before a release: installs the npm pack tarball in a temp prefix, checks spawn args and --json read through a pipe
npm --prefix examples/ansi-snake test   # Showcase game test suite (9 tests)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — Runtime extension interfaces & delivery mechanisms
- [`docs/02-architecture.md`](docs/02-architecture.md) — Local broker, SQLite WAL state, and orchestrator design
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — Unified addressing, loop guards, and ownership safety rules

</details>

---

## License

[MIT](LICENSE) © 2026 Hwanyong Yoo
