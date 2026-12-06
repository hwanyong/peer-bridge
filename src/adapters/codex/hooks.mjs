import {
  callRpc,
  isDaemonRunning,
  startDaemonDetached,
} from '../../client/rpc.mjs';
import { getConfig } from '../../config.mjs';

function parseInput(rawInput) {
  if (!rawInput) return {};
  if (typeof rawInput === 'object') return rawInput;
  try {
    return JSON.parse(String(rawInput));
  } catch {
    return {};
  }
}

export async function runCodexHook(eventName, rawInput, options = {}) {
  const input = parseInput(rawInput);
  const event = eventName || input.hook_event_name || input.hookEventName || '';
  const config = getConfig(options.config);
  const autoStart = options.autoStart !== false;

  const ensureDaemonOrSkip = async () => {
    if (await isDaemonRunning({ config })) return true;
    if (!autoStart) return false;
    try {
      await startDaemonDetached({ config });
      return true;
    } catch {
      return false;
    }
  };

  const sessionId =
    input.session_id ||
    input.thread_id ||
    input.sessionId ||
    process.env.CODEX_THREAD_ID ||
    process.env.CODEX_SESSION_ID ||
    null;
  const cwd = input.cwd || process.cwd();
  const peerName =
    input.peer_name ||
    process.env.PBRIDGE_PEER_NAME ||
    (sessionId ? `codex-${String(sessionId).slice(0, 8)}` : `codex-${process.pid}`);

  const pollPending = async () => {
    const polled = await callRpc(
      'message.poll',
      {
        runtime: 'codex',
        session_id: sessionId || undefined,
        target: !sessionId ? `codex:${peerName}` : undefined,
        limit: 10,
      },
      { config, timeoutMs: 2500 },
    );
    return polled?.messages || [];
  };

  if (event === 'SessionStart') {
    if (!(await ensureDaemonOrSkip())) return {};
    try {
      await callRpc(
        'peer.register',
        {
          runtime: 'codex',
          name: peerName,
          session_id: sessionId,
          origin: 'attached',
          exec_mode: 'interactive',
          state: 'idle',
          cwd,
          pid: process.ppid || process.pid,
          metadata: { source: 'codex-hook-session-start' },
        },
        { config, timeoutMs: 3000 },
      );
      const msgs = await pollPending();
      if (msgs.length > 0) {
        return {
          hookSpecificOutput: {
            hookEventName: 'SessionStart',
            additionalContext: msgs.map((m) => m.formatted_xml || m.formatted).join('\n\n'),
          },
        };
      }
    } catch {
      return {};
    }
    return {};
  }

  if (event === 'UserPromptSubmit' || event === 'PostToolUse') {
    if (!(await ensureDaemonOrSkip())) return {};
    try {
      const msgs = await pollPending();
      if (msgs.length > 0) {
        return {
          hookSpecificOutput: {
            hookEventName: event,
            additionalContext: msgs.map((m) => m.formatted_xml || m.formatted).join('\n\n'),
          },
        };
      }
    } catch {
      return {};
    }
    return {};
  }

  if (event === 'Stop') {
    if (!(await isDaemonRunning({ config }))) return {};
    try {
      await callRpc(
        'peer.heartbeat',
        {
          runtime: 'codex',
          session_id: sessionId || undefined,
          target: !sessionId ? `codex:${peerName}` : undefined,
          state: 'idle',
          ...(input.last_assistant_message ? { summary: input.last_assistant_message } : {}),
        },
        { config, timeoutMs: 2500 },
      );
      if (input.stop_hook_active) return {};
      const msgs = await pollPending();
      if (msgs.length > 0) {
        return {
          decision: 'block',
          reason: `[peer-bridge incoming peer message]\n${msgs.map((m) => m.formatted_xml || m.formatted).join('\n\n')}`,
        };
      }
    } catch {
      return {};
    }
    return {};
  }

  return {};
}
