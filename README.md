# peer-bridge (`pbridge`)

**English** | [한국어](README.ko.md)

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**`peer-bridge` (`pbridge`)** is an open-source, zero-dependency **local message broker, multi-agent workflow orchestrator, MCP server, and zero-LLM-token terminal UI (`TUI`) monitor** that connects **Claude Code**, **Google Antigravity**, **OpenAI Codex CLI**, **Google Gemini CLI**, and **Paseo** coding agents on **macOS, Linux, and Windows**.

**Zero per-project configuration.** Install once with `npm install -g peer-bridge` — the universal `peer-bridge` AI skill is automatically installed for your coding CLIs without touching `settings.json`, hooks, or `.mcp.json`. From then on, simply mention **`peer-bridge`** in your normal AI prompt and let the agent handle daemon startup, peer spawning, cross-reviews, and cleanup automatically.

---

## Quickstart (2 Steps, Zero Configuration)

Requires **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, zero external npm dependencies).

### Step 1 — Install Once
```bash
npm install -g peer-bridge
```
That automatically installs both the `pbridge` CLI and the `peer-bridge` AI skill (`~/.agents/skills`, `~/.claude/skills`, and `~/.codex/skills` / `~/.gemini/skills` when present) — **zero config files to edit, zero hooks modified**.

*(Using `pnpm` or `bun`, which skip `postinstall` scripts? Run `pbridge skills install` once.)*

### Step 2 — Just Mention `peer-bridge` in Any AI Prompt
Open **Claude Code**, **Antigravity**, **Codex CLI**, or **Gemini CLI** in any project and ask in plain language:

> *"Use peer-bridge: implement `src/widget.mjs` with Antigravity and cross-review it with Claude Code."*

> *"Start peer-bridge and fan out a security & performance audit across Codex and Gemini, then summarize the findings."*

Prefer starting the daemon yourself or watching live progress in a side terminal?
```bash
pbridge daemon start   # optional: start the shared background broker yourself
pbridge tui            # optional: watch all peers live (0 LLM tokens)
```

---

## Visual Walkthrough: How `peer-bridge` Works in Action

### 1. Install → Prompt → Automated Multi-Agent Cross-Review (Zero Config)

You never need to memorize CLI flags or edit `.mcp.json`. Mention `peer-bridge` in your prompt and your agent activates the auto-installed skill to start `pbridged`, spawn project-scoped workers, verify disk artifacts (`verifyArtifacts`), run the `cross-review` loop, and archive ephemeral workers:

![Zero-config npm install to prompt-driven cross-review walkthrough](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/03-live-workflow-walkthrough.png)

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

`pbridge tui` merges **broker-spawned workers** (`[cc+]`, `[agy+]`, `[codex+]`, `[gemini+]`), **attached interactive sessions**, and **passively discovered host sessions** (`~/.claude`, `~/.codex`, `~/.paseo`) into one CJK-aligned terminal dashboard. Monitoring uses **0 LLM tokens** (local IPC + read-only filesystem metadata only), and `[x]` only terminates `peer-bridge`-spawned workers while protecting your live interactive sessions.

![pbridge tui --all multi-runtime terminal monitor](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

### 3. Single Central Daemon, Per-Project Isolation (`[p]` Toggle)

Run **one** central `pbridged` daemon (`~/.peer-bridge`) across your machine while keeping every repository isolated. Running `pbridge tui` inside a Git repository automatically scopes the view and peer names (`cc:reviewer`) to that project; press **`p`** inside the viewer (or pass `--all`) to toggle between **Current Project** and **All Projects**.

![pbridge tui per-project scoped view](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/02-tui-project-scope.png)

### 4. Real-World Showcase Built End-to-End with `peer-bridge`

[`examples/ansi-snake/`](examples/ansi-snake/) is a playable, zero-dependency Truecolor terminal Snake game (5 themed stages, 5 item types, portals, moving hazards, combos, directional particle bursts, head-to-tail color waves, high-score persistence, and autopilot) built and cross-reviewed by `peer-bridge` agents.

![examples/ansi-snake truecolor terminal game built with peer-bridge](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/04-ansi-snake-showcase.png)

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

---

## System Architecture

```mermaid
flowchart LR
    subgraph Clients["AI Coding Agents (Auto-Installed CLI Skill)"]
        CC["Claude Code (cc)"]
        AGY["Google Antigravity (agy)"]
        CDX["OpenAI Codex CLI (codex)"]
        GEM["Google Gemini CLI (gemini)"]
        PAS["Paseo (paseo)"]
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
    GEM <--> IPC
    PAS <--> IPC
    IPC <--> ROUTER
    ROUTER <--> ORCH
    ROUTER <--> DB
    IPC -. "monitor.subscribe" .-> TUI
```

---

## Why `peer-bridge`? (Feature Comparison)

| Capability | `peer-bridge` (`pbridge`) | Single-CLI Subagents | Ad-hoc File / Shell Scripts | Cloud Agent Frameworks |
| :--- | :--- | :--- | :--- | :--- |
| **Setup & Configuration** | **1 command (`npm i -g`), auto-skill** | Built into CLI | Manual glue per CLI | API keys + config files |
| **Cross-Vendor Collaboration** (`cc` ↔ `agy` ↔ `codex` ↔ `gemini` ↔ `paseo`) | **Yes (5 runtimes)** | Single vendor only | Manual wrappers | API-only (no local CLI sessions) |
| **Monitoring LLM Token Cost** | **0 tokens** (local IPC + FS) | Uses host model context | Poll-based / manual | Extra telemetry / orchestration |
| **Runtime Dependencies** | **0 npm packages** (`node:sqlite`) | Built into CLI | Fragile shell tooling | Heavy Python/JS dependency trees |
| **Multi-Project Isolation on 1 Daemon** | **Automatic Git-root scoping** | Per-window only | Manual path flags | Separate deployments |
| **Artifact Verification & Cross-Review** | **Built-in (`verifyArtifacts`, `cross-review`, `fanout-join`)** | Manual prompting | None | Custom code required |
| **Native Session Safety Guards** | **Zero hook conflict, blocks closing user sessions** | Native only | Easy to kill wrong PID | N/A |

---

## Desktop OS Compatibility

| Operating System | IPC Transport (`pbridged`) | CLI & Headless Workers | Standalone Viewer (`pbridge tui`) | Optional `tmux` Modes |
| :--- | :--- | :---: | :---: | :---: |
| **macOS** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | Full | Full | Supported (`--tmux-split`, `--tmux-popup`) |
| **Linux** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | Full | Full | Supported (`--tmux-split`, `--tmux-popup`) |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`) | Full (`.cmd`/`.exe`/`.mjs` aware) | Full (Windows Terminal / PowerShell) | WSL2 only |

---

## Frequently Asked Questions (FAQ)

### Do I need to configure `.mcp.json` or hooks before using `peer-bridge`?
No. `npm install -g peer-bridge` automatically installs a CLI-first `SKILL.md` into your global AI skill folders (`~/.agents/skills/peer-bridge`, `~/.claude/skills/peer-bridge`, plus `~/.codex/skills` and `~/.gemini/skills` if present). Just mention `peer-bridge` in your AI prompt — zero config files, hooks, or MCP setup required.

### Does the `pbridge tui` terminal viewer consume extra LLM API tokens?
No. `pbridge tui` consumes **zero LLM tokens**. It subscribes to lightweight local IPC state events from `pbridged` and reads passive host session metadata files (`~/.claude/jobs/*/state.json`, `~/.claude/sessions/*.json`, `~/.codex/sessions/**/*.jsonl`) directly via `node:fs`.

### Will `peer-bridge` interfere with my existing Claude Code hooks, `/agents`, or `SendMessage`?
No. The default zero-config installation **never touches `~/.claude/settings.json` or any hooks**. Even if you later opt into the optional project-scoped push-hook adapter (`pbridge install cc --project .`), it passes through all native Claude Code sessions/teams untouched.

### Can one `pbridged` daemon manage multiple projects without name collisions?
Yes. `pbridged` scopes active peer uniqueness and routing by Git/project root (`cwd`). You can run `cc:reviewer` in `project-a` and `cc:reviewer` in `project-b` simultaneously on one daemon without collisions. Commands run inside `project-a` resolve `cc:reviewer` to `project-a`, while cross-project messages use `<runtime>:<project>/<name>` (e.g., `cc:project-b/reviewer`).

### Does `peer-bridge` work natively on Windows, macOS, and Linux?
Yes. The core daemon (`pbridged`), CLI (`pbridge`), headless workers, MCP server (`pbridge-mcp`), and standalone TUI viewer (`pbridge tui`) run natively on macOS, Linux, and Windows 10/11 (Node.js `>= 22.13.0`). On Windows, `peer-bridge` automatically switches from Unix domain sockets to deterministic Windows Named Pipes (`\\.\pipe\peer-bridge-*`) and handles `.cmd`/`.exe`/`.mjs` binary execution. Only optional `tmux` pane flags require macOS, Linux, or WSL2.

---

## Under the Hood & Advanced Options

<details>
<summary>CLI Reference (What the AI Skill Runs Under the Hood / Manual Scripting)</summary>

```bash
# Daemon & Skill management
pbridge daemon start | status | stop
pbridge skills status | install | uninstall

# Standalone TUI monitor
pbridge tui                  # Current project only ([p] toggles Project / All)
pbridge tui --all            # All projects (current project pinned on top)
pbridge tui --once | --json  # Non-interactive snapshot / JSON

# Spawn, message, delegate, and orchestrate manually
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless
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
pbridge install gemini --project /path/to/repo
pbridge install all --project /path/to/repo --dry-run
```

Exposed MCP tools (`pbridge-mcp`, 9 tools): `list_peers`, `send_peer_message`, `wait_peer_messages`, `spawn_peer`, `close_peer`, `delegate_task`, `complete_task`, `get_task_status`, `run_workflow`.

</details>

<details>
<summary>Development, Testing & Architecture Docs</summary>

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge
npm test                                # Core unit & integration test suite (20 tests)
npm --prefix examples/ansi-snake test   # Showcase game test suite (9 tests)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — Runtime extension interfaces & delivery mechanisms
- [`docs/02-architecture.md`](docs/02-architecture.md) — Local broker, SQLite WAL state, and orchestrator design
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — Unified addressing, loop guards, and ownership safety rules

</details>

---

## License

[MIT](LICENSE) © 2026 Hwanyong Yoo
