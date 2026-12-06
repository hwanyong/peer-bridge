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

function sanitizeTitleToName(title) {
  if (!title) return null;
  const trimmed = String(title).trim();
  if (!trimmed) return null;
  const cleaned = trimmed
    .replace(/^peer-bridge:/i, '')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9._-가-힣]/g, '')
    .slice(0, 40);
  return cleaned || null;
}

async function fetchSyncedTitle({ lsAddress, csrfToken, conversationId }) {
  if (!lsAddress || !csrfToken || !conversationId) return null;
  try {
    const res = await fetch(
      `http://${lsAddress}/product.v1.ConversationService/GetConversation`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrfToken,
        },
        body: JSON.stringify({ conversationId }),
        signal: AbortSignal.timeout(400),
      },
    );
    if (!res.ok) return null;
    const json = await res.json();
    const conv = json?.conversation || json;
    return sanitizeTitleToName(conv?.annotations?.title || conv?.title);
  } catch {
    return null;
  }
}

export async function runAntigravityHook(eventName, rawInput, options = {}) {
  const input = parseInput(rawInput);
  const event = eventName || input.hookEventName || '';
  const config = getConfig(options.config || {});
  const autoStartDaemon =
    options.autoStartDaemon !== undefined
      ? Boolean(options.autoStartDaemon)
      : process.env.PBRIDGE_AUTO_START !== '0';

  const conversationId = input.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || null;
  const cwd =
    input.cwd ||
    (Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : null) ||
    process.cwd();
  const lsAddress = options.lsAddress ?? process.env.ANTIGRAVITY_LS_ADDRESS ?? null;
  const csrfToken = options.csrfToken ?? process.env.ANTIGRAVITY_CSRF_TOKEN ?? null;
  const projectId = options.projectId ?? process.env.ANTIGRAVITY_PROJECT_ID ?? null;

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

  const registerOrHeartbeat = async (state, summary = undefined) => {
    if (!conversationId) return;
    try {
      await callRpc(
        'peer.heartbeat',
        {
          session_id: conversationId,
          runtime: 'agy',
          state,
          ls_address: lsAddress,
          csrf_token: csrfToken,
          project_id: projectId,
          cwd,
          pid: process.ppid,
          ...(summary ? { summary } : {}),
        },
        { config, timeoutMs: 2500 },
      );
    } catch {
      const syncedTitle = await fetchSyncedTitle({ lsAddress, csrfToken, conversationId });
      const name =
        syncedTitle ||
        process.env.PBRIDGE_PEER_NAME ||
        `agy-${String(conversationId).slice(0, 8)}`;
      await callRpc(
        'peer.register',
        {
          runtime: 'agy',
          name,
          session_id: conversationId,
          origin: 'attached',
          exec_mode: 'interactive',
          state,
          cwd,
          ls_address: lsAddress,
          csrf_token: csrfToken,
          project_id: projectId,
          pid: process.ppid,
        },
        { config, timeoutMs: 2500 },
      ).catch(() => {});
    }
  };

  if (event === 'SessionStart') {
    if (!conversationId || !(await ensureDaemonOrSkip())) return {};
    const syncedTitle = await fetchSyncedTitle({ lsAddress, csrfToken, conversationId });
    const name =
      syncedTitle ||
      process.env.PBRIDGE_PEER_NAME ||
      `agy-${String(conversationId).slice(0, 8)}`;
    await callRpc(
      'peer.register',
      {
        runtime: 'agy',
        name,
        session_id: conversationId,
        origin: 'attached',
        exec_mode: 'interactive',
        state: 'idle',
        cwd,
        ls_address: lsAddress,
        csrf_token: csrfToken,
        project_id: projectId,
        pid: process.ppid,
      },
      { config, timeoutMs: 3000 },
    ).catch(() => {});

    const polled = await callRpc(
      'message.poll',
      { session_id: conversationId, runtime: 'agy' },
      { config, timeoutMs: 2500 },
    ).catch(() => ({ count: 0, messages: [] }));

    if (polled.count > 0) {
      const joined = polled.messages.map((m) => m.formatted_xml).join('\n\n');
      return { injectSteps: [{ userMessage: joined }] };
    }
    return {};
  }

  if (event === 'PostInvocation') {
    if (!conversationId || !(await ensureDaemonOrSkip())) return {};
    await registerOrHeartbeat('busy', input.response || input.summary || undefined);
    const polled = await callRpc(
      'message.poll',
      { session_id: conversationId, runtime: 'agy' },
      { config, timeoutMs: 2500 },
    ).catch(() => ({ count: 0, messages: [] }));

    if (polled.count > 0) {
      const joined = polled.messages.map((m) => m.formatted_xml).join('\n\n');
      return {
        injectSteps: [{ userMessage: joined }],
        terminationBehavior: 'force_continue',
      };
    }
    return {};
  }

  if (event === 'Stop') {
    if (!conversationId || !(await ensureDaemonOrSkip())) {
      return { decision: 'allow' };
    }
    await registerOrHeartbeat('idle', input.response || input.summary || undefined);
    if (input.terminationReason === 'ERROR') {
      return { decision: 'allow' };
    }
    const polled = await callRpc(
      'message.poll',
      { session_id: conversationId, runtime: 'agy' },
      { config, timeoutMs: 2500 },
    ).catch(() => ({ count: 0, messages: [] }));

    if (polled.count > 0) {
      const joined = polled.messages.map((m) => m.formatted_xml).join('\n\n');
      return { decision: 'continue', reason: joined };
    }
    return { decision: 'allow' };
  }

  return {};
}
