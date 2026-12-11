---
name: peer-bridge
description: Cross-runtime peer messaging, task contracts, and workflow orchestration for Codex CLI via peer-bridge.
---

# Peer-Bridge for Codex CLI

Use either the zero-config `pbridge` CLI (`pbridge daemon start`, `pbridge peers --json`, `pbridge spawn`, `pbridge send`, `pbridge task delegate`, `pbridge workflow cross-review|fanout`) or the `peer-bridge` MCP tools (`list_peers`, `send_peer_message`, `delegate_task`, `complete_task`, `spawn_peer`, `close_peer`, `run_workflow`) to collaborate with Antigravity (`agy:*`), Claude Code (`cc:*`), Gemini CLI (`gemini:*`), and registered custom (`custom:*`) peers.

- Incoming `<peer-message>` and `<task-contract>` notifications are injected via `SessionStart`, `UserPromptSubmit`, `PostToolUse`, and `Stop` hooks.
- When finishing a delegated `<task-contract request-id="...">`, call `complete_task` (or `pbridge task complete <request_id> "<summary>"`).
- Install automatically into a repository with `pbridge install codex --project <dir>`.
