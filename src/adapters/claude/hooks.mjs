import {
  callRpc,
  isDaemonRunning,
  startDaemonDetached,
} from '../../client/rpc.mjs';
import { getConfig } from '../../config.mjs';
import { parseAddress } from '../../protocol.mjs';
import {
  matchNativeClaudePeers,
  scanNativeClaudePeers,
} from '../../runtime/native-claude.mjs';

function parseInput(rawInput) {
  if (!rawInput) return {};
  if (typeof rawInput === 'object') return rawInput;
  try {
    return JSON.parse(String(rawInput));
  } catch {
    return {};
  }
}

function allowPreToolUse(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'allow',
      ...(reason ? { permissionDecisionReason: reason } : {}),
    },
  };
}

function denyPreToolUse(reason, additionalContext) {
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
      ...(additionalContext !== undefined ? { additionalContext } : {}),
    },
  };
}

// 승인이 필요한 메시지는 이 훅이 기다리지 않는다(Claude Code 가 훅을 20초에 끝낸다). pbridge send 는 기다린다
const notSent = (target, { code, message }) =>
  denyPreToolUse(`[peer-bridge NOT SENT] Message to "${target}" failed: ${message}${code == 'SESSION_APPROVAL_NEEDED' ? ' Send it with "pbridge send" in a shell, which waits for the approval.' : ''}`)

// 다른 컴퓨터의 peer 에게 보낸다. 네이티브 SendMessage 로는 보낼 수 없는 주소라, 실패해도 allow 로 넘기지 않고 이유를 낸다.
// 20초는 broker 가 연결하고 응답을 받는 시간(remote/computer.mjs 의 SEND_TIMEOUT_MS)보다 길다
const sendToRemote = async (message, { config, target }) => {
  try {
    const receipt = await callRpc('message.send', message, { config, timeoutMs: 20_000, canWait: false })
    const details = JSON.stringify({ peer_bridge_delivery: receipt })
    if (!receipt.ok) return denyPreToolUse(`[peer-bridge NOT CONFIRMED] Message to "${target}": ${receipt.message || receipt.error || receipt.delivery_status}`, details)
    const state = receipt.channel == 'remote-queue' ? `is not connected; the reply is kept and sent when it connects, until ${receipt.expires_at}` : 'received it'
    return denyPreToolUse(
      `[peer-bridge SENT, NOT AN ERROR] Message to "${target}" went through peer-bridge and that computer ${state} (msg_id=${receipt.msg_id}, status=${receipt.delivery_status}). Native SendMessage was intentionally skipped. Do NOT retry SendMessage or report an error.`,
      details,
    )
  } catch (err) {
    return notSent(target, err)
  }
}

export async function runClaudeHook(eventName, rawInput, options = {}) {
  const input = parseInput(rawInput);
  const event = eventName || input.hook_event_name || '';
  const config = getConfig(options.config || {});
  const autoStartDaemon =
    options.autoStartDaemon !== undefined
      ? Boolean(options.autoStartDaemon)
      : process.env.PBRIDGE_AUTO_START !== '0';

  const ensureDaemonOrSkip = async () => {
    if (await isDaemonRunning({ config })) return true;
    if (!autoStartDaemon) return false;
    try {
      await startDaemonDetached({ config });
      return true;
    } catch {
      return false;
    }
  };

  if (event === 'SessionStart') {
    if (!(await ensureDaemonOrSkip())) return {};
    const sessionId = input.session_id || null;
    const name =
      process.env.PBRIDGE_PEER_NAME ||
      (sessionId ? `cc-${String(sessionId).slice(0, 8)}` : 'claude');
    await callRpc(
      'peer.register',
      {
        runtime: 'cc',
        name,
        session_id: sessionId,
        origin: 'attached',
        exec_mode: 'interactive',
        state: 'idle',
        cwd: input.cwd || process.cwd(),
        pid: process.ppid,
      },
      { config, timeoutMs: 3000 },
    ).catch(() => {});
    return {};
  }

  if (event === 'PreToolUse') {
    if (input.tool_name && input.tool_name !== 'SendMessage') {
      return {};
    }
    const ti = input.tool_input || {};
    const target = String(ti.to ?? ti.recipient ?? '').trim();
    const body = String(ti.message ?? ti.content ?? '').trim();
    if (!target || !body) {
      return allowPreToolUse();
    }

    if (!(await ensureDaemonOrSkip())) {
      return allowPreToolUse('peer-bridge daemon unreachable; falling back to native SendMessage.');
    }

    let res;
    try {
      res = await callRpc(
        'peer.resolve',
        { target, check_native_claude: true },
        { config, timeoutMs: 3000 },
      );
    } catch {
      return allowPreToolUse('peer-bridge resolve failed; falling back to native SendMessage.');
    }

    if (!res.ok && res.code === 'AMBIGUOUS_TARGET') {
      return denyPreToolUse(`[peer-bridge AMBIGUOUS TARGET] ${res.message}`);
    }

    if (!res.ok && res.code === 'NATIVE_ONLY') {
      return allowPreToolUse(res.message);
    }

    if (res.ok) {
      // Preserve native Claude SendMessage for unprefixed attached cc teammates present in ~/.claude
      if (
        !target.includes(':') &&
        res.peer?.runtime === 'cc' &&
        res.peer?.origin === 'attached'
      ) {
        const nativePeers = scanNativeClaudePeers(config.claudeDir, {
          skipPidCheck: Boolean(options.skipNativePidCheck),
        });
        if (matchNativeClaudePeers(nativePeers, target).length > 0) {
          return allowPreToolUse(
            `Native Claude peer "${target}" matched; allowing native SendMessage.`,
          );
        }
      }

      const message = {
        to: res.peer.handle,
        from: input.session_id || 'cc:session',
        body,
        thread_id: ti.thread_id || undefined,
        reply_expected:
          ti.reply_expected !== undefined ? Boolean(ti.reply_expected) : true,
      }
      if (res.match_type == 'remote') return sendToRemote(message, { config, target })
      const receipt = await callRpc('message.send', message, { config, timeoutMs: 10_000, canWait: false }).catch((err) => {
        if (err.code == 'SESSION_APPROVAL_NEEDED') return { refused: notSent(target, err) }
        throw err
      })
      if (receipt.refused) return receipt.refused

      return denyPreToolUse(
        `[peer-bridge DELIVERED — NOT AN ERROR] Message to "${target}" resolved to "${res.peer.handle}" and delivered via peer-bridge (msg_id=${receipt.msg_id}, status=${receipt.delivery_status}). Native SendMessage was intentionally skipped. Do NOT retry SendMessage or report an error.`,
        JSON.stringify({ peer_bridge_delivery: receipt }),
      );
    }

    // NOT_FOUND
    const parsed = parseAddress(target);
    if (parsed.runtime && parsed.runtime !== 'cc') {
      return denyPreToolUse(`[peer-bridge PEER NOT FOUND] ${res.message}`);
    }
    return allowPreToolUse();
  }

  if (event === 'PostToolUse') {
    if (input.tool_name && input.tool_name !== 'ListAgents' && input.tool_name !== 'TeamStatus') {
      return {};
    }
    if (!(await ensureDaemonOrSkip())) return {};
    try {
      const listed = await callRpc('peer.list', { include_offline: false }, { config, timeoutMs: 2500 });
      const external = (listed.peers || []).filter((p) => p.runtime !== 'cc' || p.origin === 'spawned');
      if (!external.length) return {};
      const summary = external
        .map((p) => `${p.handle} (${p.state}, ${p.exec_mode})`)
        .join(', ');
      return {
        hookSpecificOutput: {
          hookEventName: 'PostToolUse',
          additionalContext: `Active peer-bridge peers: ${summary}`,
        },
      };
    } catch {
      return {};
    }
  }

  if (event === 'Stop') {
    if (!input.session_id || !(await ensureDaemonOrSkip())) return {};
    await callRpc(
      'peer.heartbeat',
      {
        session_id: input.session_id,
        runtime: 'cc',
        state: 'idle',
        ...(input.last_assistant_message ? { summary: input.last_assistant_message } : {}),
      },
      { config, timeoutMs: 2000 },
    ).catch(() => {});
    return {};
  }

  return {};
}
