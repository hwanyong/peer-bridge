---
name: peer-bridge
description: >-
  Coordinate with Claude Code and other Antigravity sessions using peer-bridge MCP
  tools (list_peers, send_peer_message, spawn_peer, close_peer) and reactive wakeup.
---

# Peer-Bridge Collaboration Guide (Antigravity)

## Core MCP Tools
- `list_peers`: Inspect active Claude Code (`cc:*`) and Antigravity (`agy:*`) sessions.
- `send_peer_message`: Send prompts or replies by handle (`cc:backend`), bare name, or ID prefix. Pass `thread_id` to continue a thread and `reply_expected: false` to conclude without triggering a ping-pong reply.
- `spawn_peer`: Dynamically launch a headless worker (`mode: "headless"`) or interactive tmux pane (`mode: "pane"`).
- `close_peer`: Cleanly close or archive spawned sessions (`policy: "archive"` default) or detach user-opened sessions (`policy: "detach"`).

## Idle Reactive Wakeup (TUI Sessions)
- During an active turn, `PostInvocation` and `Stop` hooks automatically inject incoming peer messages.
- While idle in an interactive TUI, run a lightweight background waiter (`pbridge wait --session "$ANTIGRAVITY_CONVERSATION_ID" --runtime agy --timeout 300`) so incoming peer messages wake the session reactively (~100ms) without polling.
- Never inject into an open interactive TUI using external `agy -p --conversation`; always route through `pbridged`.
