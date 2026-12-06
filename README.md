# peer-bridge (`pbridge`)

**English** | [한국어](README.ko.md)

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**`peer-bridge` (`pbridge`)** is an open-source, zero-dependency **local message broker, Model Context Protocol (MCP) server, multi-agent workflow orchestrator, and zero-LLM-token terminal UI (`TUI`) monitor** that connects **Claude Code**, **Google Antigravity**, **OpenAI Codex CLI**, **Google Gemini CLI**, and **Paseo** coding agents on **macOS, Linux, and Windows**.

Instead of locking multi-agent collaboration inside a single vendor CLI or polling brittle JSON drop files, `peer-bridge` runs one lightweight local daemon (`pbridged`) backed by Node.js built-in `node:sqlite` WAL storage so heterogeneous AI sessions can message each other, verify file artifacts, run automated `cross-review` / `fanout-join` workflows, and be monitored side-by-side without spending extra LLM tokens.

---

## Install in 10 Seconds (npm)

Requires **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`, zero external npm packages).

```bash
# Install globally from npm
npm install -g peer-bridge

# Launch the zero-token multi-runtime terminal monitor immediately (no daemon required)
pbridge tui

# Or try once with zero installation
npx -p peer-bridge pbridge-tui
```

<details>
<summary>Install from source (contributors / local development)</summary>

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge
npm link
npm test
```

</details>

---

## Visual Walkthrough: How `peer-bridge` Works in Action

### 1. Monitor Every AI Agent Across All Projects (`pbridge tui --all`)

`pbridge tui` merges **broker-spawned workers** (`[cc+]`, `[agy+]`, `[codex+]`, `[gemini+]`), **attached interactive sessions**, and **passively discovered host sessions** (`~/.claude`, `~/.codex`, `~/.paseo`) into one CJK-aligned terminal dashboard. Monitoring uses **0 LLM tokens** (local IPC + read-only filesystem metadata only), and `[x]` only terminates `peer-bridge`-spawned workers while protecting your live interactive sessions.

![pbridge tui --all multi-runtime terminal monitor](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

### 2. Single Central Daemon, Per-Project Isolation (`[p]` Toggle)

Run **one** central `pbridged` daemon (`~/.peer-bridge`) across your machine while keeping every repository isolated. Launching `pbridge tui` or `pbridge peers` inside a Git repository automatically scopes the view and peer names (`cc:reviewer`) to that project; press **`p`** inside the viewer (or pass `--all`) to toggle between **Current Project** and **All Projects**.

![pbridge tui per-project scoped view](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/02-tui-project-scope.png)

### 3. Live Multi-Agent Orchestration (`spawn` → `task delegate` → `cross-review`)

Spawn heterogeneous agents (for example, an **Antigravity** author paired with a **Claude Code** reviewer), delegate structured `<task-contract>` tasks with automated disk artifact verification (`--require-artifacts`), and run an iterative `cross-review` approval loop from a single CLI or MCP call:

![Live peer-bridge spawn, task delegate, and cross-review execution](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/03-live-workflow-walkthrough.png)

```mermaid
sequenceDiagram
    autonumber
    participant Coord as Coordinator (CLI / MCP)
    participant Broker as pbridged (SQLite WAL)
    participant Author as agy:ui-author (Headless)
    participant Reviewer as cc:code-reviewer (Headless)
    participant TUI as pbridge tui (0 LLM Tokens)

    Coord->>Broker: workflow.run (cross-review, max_rounds=2)
    Broker->>TUI: monitor.push (peer.updated: Working)
    Broker->>Author: <task-contract> Implement src/widget.mjs
    Author-->>Broker: Summary + writes src/widget.mjs
    Broker->>Broker: verifyArtifacts(["src/widget.mjs"]) ✔
    Broker->>Reviewer: <task-contract> Review src/widget.mjs
    Reviewer-->>Broker: VERDICT: APPROVED
    Broker->>TUI: monitor.push (Done · approved=true)
    Broker-->>Coord: { status: "completed", rounds: 1, approved: true }
```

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
    subgraph Clients["AI Coding Agents & Clients"]
        CC["Claude Code (cc)<br/>MCP claude/channel + Hooks"]
        AGY["Antigravity (agy)<br/>MCP + Hooks + pbridge wait"]
        CDX["Codex CLI (codex)<br/>MCP + exec JSON Worker"]
        GEM["Gemini CLI (gemini)<br/>MCP + stream-json Worker"]
        PAS["Paseo (paseo)<br/>External Agent Bridge"]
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
| **Cross-Vendor Collaboration** (`cc` ↔ `agy` ↔ `codex` ↔ `gemini` ↔ `paseo`) | **Yes (5 runtimes)** | Single vendor only | Manual glue per CLI | API-only (no local CLI sessions) |
| **Monitoring LLM Token Cost** | **0 tokens** (local IPC + FS) | Uses host model context | Poll-based / manual | Extra telemetry / orchestration |
| **Runtime Dependencies** | **0 npm packages** (`node:sqlite`) | Built into CLI | Fragile shell tooling | Heavy Python/JS dependency trees |
| **Multi-Project Isolation on 1 Daemon** | **Automatic Git-root scoping** | Per-window only | Manual path flags | Separate deployments |
| **Artifact Verification & Cross-Review** | **Built-in (`verifyArtifacts`, `cross-review`, `fanout-join`)** | Manual prompting | None | Custom code required |
| **Native Session Safety Guards** | **Passthrough native `SendMessage`, blocks closing user sessions** | Native only | Easy to kill wrong PID | N/A |

---

## Quickstart Guide

### 1. Start the Local Broker & Collaborate
```bash
# Start the shared local daemon
pbridge daemon start
pbridge daemon status

# Spawn headless workers scoped to the current repository
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless

# Send messages (automatically routed within the current project)
pbridge send cc:code-reviewer "Audit src/engine.mjs for edge cases" --wait-reply

# Cross-project messaging when needed
pbridge send cc:other-project/code-reviewer "Share the updated API contract"

# Delegate a structured task with automatic artifact verification
pbridge task delegate agy:ui-author "Create src/widget.mjs" \
  --artifact src/widget.mjs --require-artifacts --wait

# Run an automated author/reviewer cross-review workflow
pbridge workflow cross-review \
  --author agy:ui-author \
  --reviewer cc:code-reviewer \
  --prompt "Implement and review src/widget.mjs" \
  --rounds 2

# Parallel fan-out across multiple agents with optional join synthesizer
pbridge workflow fanout \
  --workers agy:ui-author,codex:perf-auditor \
  --prompt "Analyze performance bottlenecks" \
  --join cc:code-reviewer

# List peers in the current project (--all for all projects) and close spawned peers
pbridge peers
pbridge close agy:ui-author --archive
```

### 2. Optional Project-Scoped Runtime Adapters
`pbridge install` defaults to **`--project` scope** (non-destructive JSON/TOML merge with `.bak` backups), keeping global user configurations untouched:
```bash
pbridge install cc --project /path/to/repo
pbridge install agy --project /path/to/repo
pbridge install codex --project /path/to/repo
pbridge install gemini --project /path/to/repo
pbridge install all --project /path/to/repo --dry-run
```

### 3. Exposed MCP Tools (`pbridge-mcp`, 9 Tools)
When attached via MCP, any compatible AI coding agent gets direct access to:
`list_peers`, `send_peer_message`, `wait_peer_messages`, `spawn_peer`, `close_peer`, `delegate_task`, `complete_task`, `get_task_status`, and `run_workflow`.

---

## Desktop OS Compatibility

| Operating System | IPC Transport (`pbridged`) | CLI & Headless Workers | Standalone Viewer (`pbridge tui`) | Optional `tmux` Modes |
| :--- | :--- | :---: | :---: | :---: |
| **macOS** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | Full | Full | Supported (`--tmux-split`, `--tmux-popup`) |
| **Linux** | Unix Domain Socket (`~/.peer-bridge/broker.sock`) | Full | Full | Supported (`--tmux-split`, `--tmux-popup`) |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`) | Full (`.cmd`/`.exe`/`.mjs` aware) | Full (Windows Terminal / PowerShell) | WSL2 only |

---

## Frequently Asked Questions (FAQ)

### How do I make Claude Code, Antigravity, Codex CLI, and Gemini CLI collaborate on the same project?
Install `peer-bridge` globally (`npm install -g peer-bridge`), start the local broker (`pbridge daemon start`), and either spawn workers from the CLI (`pbridge spawn cc|agy|codex|gemini --name <role>`) or register project-scoped MCP/hook adapters (`pbridge install all --project .`). All connected runtimes share one SQLite-backed message bus and task contract engine.

### Does the `pbridge tui` terminal viewer consume extra LLM API tokens?
No. `pbridge tui` consumes **zero LLM tokens**. It subscribes to lightweight local IPC state events from `pbridged` and reads passive host session metadata files (`~/.claude/jobs/*/state.json`, `~/.claude/sessions/*.json`, `~/.codex/sessions/**/*.jsonl`) directly via `node:fs`.

### Will installing `peer-bridge` break Claude Code's native `SendMessage` or `/agents`?
No. The Claude Code `PreToolUse(SendMessage)` hook explicitly passes through (`allow`) all native Claude Code peers and team members found in `~/.claude/sessions` and `~/.claude/teams`. `peer-bridge` only routes messages addressed to external/broker-registered peers and defaults adapter installation to `--project` scope so global `~/.claude/settings.json` stays untouched unless you opt in.

### Can one `pbridged` daemon manage multiple projects without name collisions?
Yes. `pbridged` scopes active peer uniqueness and routing by Git/project root (`cwd`). You can run `cc:reviewer` in `project-a` and `cc:reviewer` in `project-b` simultaneously on one daemon without collisions. Commands run inside `project-a` resolve `cc:reviewer` to `project-a`, while cross-project messages use `<runtime>:<project>/<name>` (e.g., `cc:project-b/reviewer`).

### Does `peer-bridge` work natively on Windows, macOS, and Linux?
Yes. The core daemon (`pbridged`), CLI (`pbridge`), headless workers, MCP server (`pbridge-mcp`), and standalone TUI viewer (`pbridge tui`) run natively on macOS, Linux, and Windows 10/11 (Node.js `>= 22.13.0`). On Windows, `peer-bridge` automatically switches from Unix domain sockets to deterministic Windows Named Pipes (`\\.\pipe\peer-bridge-*`) and handles `.cmd`/`.exe` binary resolution. Only optional `tmux` pane flags (`--mode pane`, `--tmux-split`, `--tmux-popup`) require macOS, Linux, or WSL2.

---

## Testing & Architecture Docs

```bash
npm test                                # Core unit & integration test suite (19 tests)
npm --prefix examples/ansi-snake test   # Showcase game test suite (9 tests)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — Runtime extension interfaces & delivery mechanisms
- [`docs/02-architecture.md`](docs/02-architecture.md) — Local broker, SQLite WAL state, and orchestrator design
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — Unified addressing, loop guards, and ownership safety rules

---

## License

[MIT](LICENSE) © 2026 Hwanyong Yoo
