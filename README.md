# peer-bridge

**English** | [한국어](README.ko.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

A **zero-dependency** local message broker (`pbridged`), multi-AI orchestrator (`cross-review` / `fanout-join`), MCP/Channel server (`pbridge-mcp`), and **zero-LLM-token standalone terminal viewer** (`pbridge tui`) that bridges **Claude Code (`cc`)**, **Google Antigravity (`agy`)**, **Codex CLI (`codex`)**, **Gemini CLI (`gemini`)**, and **Paseo (`paseo`)** sessions across projects.

---

## Standalone All-Peer Terminal Viewer (`pbridge tui`)

Monitor broker-registered, dynamically spawned, and passively discovered host AI sessions side-by-side in real time with **zero LLM token overhead** and **ownership-protected stop** (`[x]` only stops `peer-bridge`-spawned workers; external host sessions are read-only).

```text
peer-bridge v0.6.0  daemon online · 1 workflow                          [all projects · all]
1 awaiting input · 2 working · 2 completed · 1 stopped · 2 spawned

~/projects/webapp
> * [cc+]      reviewer        Working     · Tool: Read src/engine.mjs                    4s
  • [agy+]     ui-builder      Working     · Tool: Write src/renderer.mjs                 9s
  • [cc]       webapp-main     Done        · Merged layout PR and verified tests          3m

~/projects/api-server
  * [cc]       api-main        Needs input · Waiting for schema migration confirmation   12m
  • [codex]    migration-bot   Done        · Audited SQLite WAL indices                  18m
  • [gemini]   docs-helper     Stopped     · stopped                                      2h

[↑/↓,j/k] Navigate  [x] Stop spawned  [p] Project/All  [f] Runtime  [a] Active  [r] Refresh  [q] Quit
```

---

## Key Features

- **Zero External Dependencies**: Pure Node.js `>=22.13` ESM + built-in `node:sqlite` WAL storage + Unix Domain Sockets / Windows Named Pipes.
- **Single Central Daemon + Per-Project Scoping**:
  - Run one shared `pbridged` daemon (`~/.peer-bridge`) across all repositories.
  - Inside any project directory, `pbridge tui`, `pbridge peers`, `pbridge task list`, and `pbridge workflow list` automatically scope to the current Git/project root.
  - Spawn identically named workers (e.g., `cc:reviewer`) in multiple projects simultaneously with zero collisions; route locally with `cc:reviewer` or cross-project with `cc:other-project/reviewer`.
  - Press **`p`** inside `pbridge tui` (or pass `--all`) to toggle instantly between `Current Project` and `All Projects`.
- **Non-Invasive Runtime Integration**:
  - Preserves Claude Code's native `SendMessage` and `~/.claude/teams` / `~/.claude/sessions` workflows via passthrough hooks.
  - Supports real-time MCP `claude/channel` push, Antigravity hooks + `pbridge wait` reactive wakeup, and headless JSON-stream workers (`cc`, `agy`, `codex`, `gemini`, `paseo`).
- **Task Contracts & Multi-AI Orchestration**:
  - Structured `<task-contract>` delegation with expected artifact verification (`verifyArtifacts`) and automatic completion callbacks.
  - Built-in `cross-review` (iterative author/reviewer approval loop) and `fanout-join` (parallel multi-worker fan-out with synthesis).
- **Ownership Safety Guards**:
  - User-opened `origin="attached"` and passive `origin="host"` sessions cannot be destructively closed without explicit override.
  - Built-in loop guards (`max_hops`, `reply_expected=false`) prevent infinite agent reply loops.

---

## Quickstart

### Requirements
- **Node.js `>= 22.13.0`** (uses built-in `node:sqlite`)

### Install / Link CLI
```bash
git clone <your-repo-url> peer-bridge
cd peer-bridge
npm link          # exposes pbridge, pbridged, pbridge-mcp, pbridge-tui on PATH
# Or run directly without linking:
node bin/pbridge.mjs --help
```

### 1. Launch the Standalone Viewer (Works Even Without Daemon)
```bash
pbridge tui              # Scoped to current project ([p] toggles Project / All)
pbridge tui --all        # Show all projects (current project pinned on top)
pbridge tui --once       # Single non-interactive snapshot
pbridge tui --json       # Machine-readable JSON snapshot
pbridge tui --tmux-split # Open inside a tmux split pane (macOS / Linux / WSL)
```

### 2. Start the Local Broker & Collaborate Across Runtimes
```bash
# Start the single shared daemon
pbridge daemon start
pbridge daemon status

# Spawn headless workers in the current project
pbridge spawn cc --name reviewer --no-mcp --mode headless
pbridge spawn agy --name ui-builder --model flash --mode headless

# Send messages (automatically scoped to the current project)
pbridge send cc:reviewer "Review src/engine.mjs for edge cases" --wait-reply

# Cross-project messaging when needed
pbridge send cc:other-project/reviewer "Share the API schema diff"

# Delegate a structured task with artifact verification
pbridge task delegate cc:reviewer "Write unit tests" --artifact test/engine.test.mjs --require-artifacts --wait

# Run an automated cross-review workflow
pbridge workflow cross-review \
  --author agy:ui-builder \
  --reviewer cc:reviewer \
  --prompt "Implement and review the CLI renderer" \
  --rounds 2

# List peers & gracefully close spawned workers
pbridge peers            # Current project only (--all for all projects)
pbridge close cc:reviewer --archive
```

### 3. Optional Project-Scoped Runtime Adapters
`pbridge install` defaults to **`--project` scope** (non-destructive JSON/TOML merge with `.bak` backups) so global user configs stay untouched:
```bash
pbridge install cc --project /path/to/repo
pbridge install agy --project /path/to/repo
pbridge install codex --project /path/to/repo
pbridge install gemini --project /path/to/repo
pbridge install all --project /path/to/repo --dry-run
```

---

## Desktop OS Compatibility

| OS | Daemon (`pbridged`) | CLI & Headless Workers | Standalone TUI (`pbridge tui`) | Optional `tmux` Modes |
| :--- | :---: | :---: | :---: | :---: |
| **macOS** | Unix Socket (`broker.sock`) | Full | Full | Supported |
| **Linux** | Unix Socket (`broker.sock`) | Full | Full | Supported |
| **Windows 10/11** | Named Pipe (`\\.\pipe\peer-bridge-*`) | Full (`.cmd`/`.exe` aware) | Full (Windows Terminal / PS) | WSL2 only |

---

## Showcase Example

[`examples/ansi-snake/`](examples/ansi-snake/) contains a complete, zero-dependency Truecolor terminal Snake game (5 themed stages, 5 item types, portals, moving hazards, combos, directional particles, color waves, persistent high scores, and autopilot demo) built end-to-end using `peer-bridge` multi-agent orchestration.

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

---

## Testing

```bash
npm test                                # Unit & integration test suite (19 tests)
npm --prefix examples/ansi-snake test   # Showcase game test suite (9 tests)
```

---

## Architecture Docs

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — Runtime extension interfaces & delivery mechanisms
- [`docs/02-architecture.md`](docs/02-architecture.md) — Local broker, SQLite WAL state, and orchestrator design
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — Unified addressing, loop guards, and ownership safety rules

---

## License

[MIT](LICENSE) © 2026 Hwanyong Yoo
