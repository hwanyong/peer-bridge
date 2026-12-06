---
name: peer-bridge-paseo
description: Bridge Paseo daemon agents into peer-bridge for cross-runtime messaging, task contracts, and workflow orchestration.
---

# Paseo Daemon Adapter (`runtime: "paseo"`)

`peer-bridge` integrates with the local or remote Paseo daemon (`paseo` CLI / `send_agent_prompt` semantics).

## Discover & Sync Existing Paseo Agents
```bash
pbridge paseo sync [--cwd <dir>] [--host <host>] [--all] [--json]
```
Synced agents appear as `paseo:<name>` (`origin="attached"`, `exec_mode="external"`). Messages sent to `paseo:<name>` are forwarded via `paseo send --behavior steer`.

## Spawn a Managed Paseo Worker
```bash
pbridge spawn --runtime paseo --name builder --provider codex/gpt-5.4 --cwd . --prompt "Implement module X"
```
Turn 1 launches the agent via `paseo run --label peer-bridge=spawned`; subsequent turns reuse its `agentId` via `paseo send --behavior steer`.

## Safe Lifecycle Closure
- Attached Paseo agents require `--policy detach` (or `--force`) to prevent accidentally stopping or deleting user-managed agents.
- Spawned Paseo workers stop gracefully on `close --policy archive|graceful` and hard-delete on `close --policy delete`.
