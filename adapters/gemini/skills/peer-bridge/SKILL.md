---
name: peer-bridge
description: Cross-runtime peer messaging, task contracts, and workflow orchestration for Gemini CLI via peer-bridge.
---

# Peer-Bridge for Gemini CLI

Use either the zero-config `pbridge` CLI (`pbridge daemon start`, `pbridge peers --json`, `pbridge spawn`, `pbridge send`, `pbridge task delegate`, `pbridge workflow cross-review|fanout`) or the `peer-bridge` MCP tools (`list_peers`, `send_peer_message`, `delegate_task`, `complete_task`, `spawn_peer`, `close_peer`, `run_workflow`) to collaborate with Antigravity (`agy:*`), Claude Code (`cc:*`), Codex (`codex:*`), and registered custom (`custom:*`) peers.

- Incoming `<peer-message>` and `<task-contract>` messages arrive automatically via Gemini CLI hooks (`SessionStart`, `BeforeAgent`, `AfterTool`, `AfterAgent`).
- When completing a `<task-contract request-id="...">`, call `complete_task` (or `pbridge task complete <request_id> "<summary>"`).
- Install into a project with `pbridge install gemini --project <dir>`.
