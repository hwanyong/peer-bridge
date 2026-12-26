import readline from 'node:readline';
import {
  callRpc,
  isDaemonRunning,
  reportWaiting,
  startDaemonDetached,
  subscribeChannel,
} from '../client/rpc.mjs';
import { getConfig } from '../config.mjs';
import { CAPABILITIES } from '../session/permission.mjs'
import { PACKAGE_VERSION } from '../version.mjs'

// channel 구독이 끊긴 뒤 pbridged 가 다시 떴는지 보는 간격. pbridge tui 가 monitor 구독을 다시 붙이는 간격(src/tui/viewer.mjs)과 같다
const CHANNEL_RETRY_MS = 2500

const MCP_TOOLS = [
  {
    name: 'list_peers',
    description:
      'List active AI peer sessions registered with peer-bridge (Claude Code, Antigravity, Codex, and tools registered as custom peers).',
    inputSchema: {
      type: 'object',
      properties: {
        runtime: {
          type: 'string',
          enum: ['all', 'cc', 'agy', 'codex', 'custom'],
          description: 'Filter by runtime ("all" returns every runtime).',
        },
        include_offline: {
          type: 'boolean',
          description: 'Include closed/detached/archived peers.',
        },
        include_native_claude: {
          type: 'boolean',
          description: 'Also scan native ~/.claude sessions and teams.',
        },
      },
    },
  },
  {
    name: 'send_peer_message',
    description:
      'Send a prompt or reply to another AI peer session by name, short ID, or <runtime>:<name> handle.',
    inputSchema: {
      type: 'object',
      properties: {
        to: {
          type: 'string',
          description: 'Target peer handle, name, or ID prefix (e.g. "agy:ui-review", "backend"). A peer on a registered computer is "<runtime>:<name>@<computer>", as in the reply-to of its messages.',
        },
        message: {
          type: 'string',
          description: 'Message content to deliver to the target peer.',
        },
        from: {
          type: 'string',
          description: 'Optional sender handle override.',
        },
        thread_id: {
          type: 'string',
          description: 'Existing thread ID to continue a conversation. When you answer a <peer-message>, pass its thread-id here so a sender waiting with wait_reply receives your answer.',
        },
        reply_expected: {
          type: 'boolean',
          description: 'Set false for final notifications/acks to prevent ping-pong loops.',
        },
        max_hops: {
          type: 'number',
          description: 'Lower the hop limit for this thread. Cannot exceed the thread limit or the daemon default (6).',
        },
        wait_reply: {
          type: 'boolean',
          description: 'Wait for the reply: a managed headless worker returns its turn result; any other peer\'s next message to you on this thread is returned as reply (up to 180 s, reply_status timeout otherwise).',
        },
      },
      required: ['to', 'message'],
    },
  },
  {
    name: 'spawn_peer',
    description:
      'Dynamically spawn a new Antigravity, Claude Code, or Codex peer session.',
    inputSchema: {
      type: 'object',
      properties: {
        runtime: {
          type: 'string',
          enum: ['agy', 'cc', 'codex'],
          description: 'Runtime to spawn.',
        },
        name: {
          type: 'string',
          description: 'Human-readable peer name (e.g. "e2e-verifier").',
        },
        cwd: {
          type: 'string',
          description: 'Working directory for the spawned session.',
        },
        model: {
          type: 'string',
          description: 'Model alias or full model ID.',
        },
        effort: {
          type: 'string',
          description: 'Reasoning effort, passed as `--effort <value>` to agy and claude and as `-c model_reasoning_effort=<value>` to codex. Each CLI checks the value (agy: none|low|medium|high|xhigh|max).',
        },
        provider: {
          type: 'string',
          description: 'runtime "codex" only: id of a model provider defined in ~/.codex/config.toml ([model_providers.<id>]) or built into Codex, passed as `codex exec -c model_provider=<id>` on every turn.',
        },
        profile: {
          type: 'string',
          description: 'runtime "codex" only: name of a Codex profile file $CODEX_HOME/<name>.config.toml (for example one claude-switch writes), passed as `codex exec -p <name>` on every turn. Use it when the provider table lives only in that file.',
        },
        initial_prompt: {
          type: 'string',
          description: 'Optional initial prompt sent immediately after spawn.',
        },
        mode: {
          type: 'string',
          enum: ['headless', 'pane'],
          description: 'Execution mode (default "headless").',
        },
        auto_close_on_finish: {
          type: 'boolean',
          description: 'Automatically close the worker after completing its task.',
        },
        allow: {
          type: 'array',
          items: { type: 'string', enum: CAPABILITIES },
          description: 'Only when the user asked to limit this session: what it, and the sessions it starts, may do through peer-bridge. [] allows only reports and questions to the sessions above it. Omit it to give the new session what you may do.',
        },
        ask: {
          type: 'array',
          items: { type: 'string', enum: CAPABILITIES },
          description: 'Only when the user asked for approval: what this session, and the sessions it starts, may do only after the user or a session above it approves each request.',
        },
      },
      required: ['runtime', 'name'],
    },
  },
  {
    name: 'close_peer',
    description:
      'Close, archive, detach, or delete a peer session (ownership safety protects attached user sessions).',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Target peer handle, name, or ID prefix.',
        },
        policy: {
          type: 'string',
          enum: ['graceful', 'archive', 'delete', 'detach'],
          description: 'Close policy (default "archive" for spawned, "detach" for attached).',
        },
        force: {
          type: 'boolean',
          description: 'Override ownership protection for attached sessions.',
        },
        reason: {
          type: 'string',
          description: 'Optional closure reason.',
        },
      },
      required: ['target'],
    },
  },
  {
    name: 'wait_peer_messages',
    description:
      'Block until an incoming peer message arrives for the specified session or timeout expires.',
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          description: 'Registered peer handle or name.',
        },
        session_id: {
          type: 'string',
          description: 'Session or conversation ID to wait on.',
        },
        timeout_ms: {
          type: 'number',
          description: 'Maximum wait time in milliseconds (default 30000).',
        },
      },
    },
  },
  {
    name: 'delegate_task',
    description:
      'Delegate a structured Task Contract (request_id, expected_artifacts, notify_on_finish callback) to a peer session.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Target peer handle, name, or ID prefix.' },
        prompt: { type: 'string', description: 'Detailed task instructions.' },
        title: { type: 'string', description: 'Short task title.' },
        request_id: { type: 'string', description: 'Optional caller-specified request ID.' },
        expected_artifacts: {
          type: 'array',
          items: { type: 'string' },
          description: 'Expected output file paths (relative to cwd or absolute).',
        },
        acceptance_criteria: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional acceptance criteria checklist.',
        },
        require_artifacts: {
          type: 'boolean',
          description: 'Fail task automatically if expected_artifacts are missing on completion.',
        },
        notify_on_finish: {
          type: 'boolean',
          description: 'Send completion callback to callback_to when task finishes (default true).',
        },
        callback_to: {
          type: 'string',
          description: 'Peer handle to receive the completion callback (defaults to sender).',
        },
        cwd: { type: 'string', description: 'Base working directory for artifact verification.' },
        wait: { type: 'boolean', description: 'Wait synchronously for task completion.' },
        timeout_ms: { type: 'number', description: 'Timeout in milliseconds (default 180000).' },
      },
      required: ['to', 'prompt'],
    },
  },
  {
    name: 'complete_task',
    description:
      'Mark a delegated Task Contract (request_id) completed, failed, or cancelled, verifying expected artifacts and firing notify_on_finish callback.',
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: 'Task Contract request_id.' },
        status: {
          type: 'string',
          enum: ['completed', 'failed', 'cancelled'],
          description: 'Terminal status (default "completed").',
        },
        summary: { type: 'string', description: 'Summary of results produced.' },
        error: { type: 'string', description: 'Error reason when status is "failed".' },
      },
      required: ['request_id'],
    },
  },
  {
    name: 'get_task_status',
    description:
      'Retrieve one Task Contract by request_id or list tasks filtered by workflow_id/status.',
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: 'Specific task request_id.' },
        workflow_id: { type: 'string', description: 'Filter tasks belonging to a workflow.' },
        status: { type: 'string', description: 'Filter by task status.' },
        limit: { type: 'number', description: 'Maximum rows when listing.' },
      },
    },
  },
  {
    name: 'run_workflow',
    description:
      'Execute or inspect a multi-AI collaboration workflow template ("cross-review" or "fanout-join").',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['run', 'status', 'list', 'wait'],
          description: 'Workflow operation (default "run").',
        },
        workflow_id: { type: 'string', description: 'Workflow ID for status/wait.' },
        template: {
          type: 'string',
          enum: ['cross-review', 'fanout-join'],
          description: 'Collaboration workflow template.',
        },
        name: { type: 'string', description: 'Optional human-readable workflow name.' },
        author: { description: 'Author peer handle or { spawn: {...} } (cross-review).' },
        reviewer: { description: 'Reviewer peer handle or { spawn: {...} } (cross-review).' },
        prompt: { type: 'string', description: 'Primary task prompt (cross-review).' },
        max_rounds: { type: 'number', description: 'Maximum review rounds (default 2, max 5).' },
        expected_artifacts: { type: 'array', items: { type: 'string' } },
        require_artifacts: { type: 'boolean' },
        tasks: {
          type: 'array',
          description: 'Parallel branch specs for fanout-join.',
        },
        join_to: { description: 'Optional synthesis peer handle for fanout-join.' },
        join_spawn: { type: 'object', description: 'Optional spawn spec for join synthesizer.' },
        join_prompt: { type: 'string', description: 'Custom synthesis prompt.' },
        coordinator: { type: 'string', description: 'Peer handle to notify on workflow completion.' },
        notify_on_finish: { type: 'boolean' },
        auto_close: { type: 'boolean' },
        async: { type: 'boolean', description: 'Run asynchronously in background.' },
        cwd: { type: 'string' },
        timeout_ms: { type: 'number' },
      },
    },
  },
];

function escapeXmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function startMcpServer(options = {}) {
  const runtime = options.runtime || 'agy';
  const enableChannel = Boolean(options.enableChannel);
  const peerName = options.peerName || null;
  const sessionId = options.sessionId || null;
  const cwd = options.cwd || process.cwd();
  const autoStartDaemon =
    options.autoStartDaemon !== undefined
      ? Boolean(options.autoStartDaemon)
      : process.env.PBRIDGE_AUTO_START !== '0';
  const config = getConfig(options.config || {});
  const inputStream = options.input || process.stdin;
  const outputStream = options.output || process.stdout;

  let registeredPeer = null;
  let channelSub = null;
  let channelRetryTimer = null;
  let closed = false;

  const sendJsonRpc = (obj) => {
    if (closed || outputStream.destroyed) return;
    outputStream.write(`${JSON.stringify(obj)}\n`);
  };

  const ensureDaemon = async () => {
    if (await isDaemonRunning({ config })) return;
    if (autoStartDaemon) {
      await startDaemonDetached({ config });
    }
  };

  // 이 세션을 cc 피어로 등록하고 channel 을 구독한다. 구독이 끊기면 scheduleChannelRetry 가 다시 부른다
  const subscribePeerChannel = async () => {
    const resolvedSessionId =
      sessionId || process.env.CLAUDE_SESSION_ID || `cc-mcp-${process.ppid}`;
    const resolvedName =
      peerName ||
      process.env.PBRIDGE_PEER_NAME ||
      (sessionId ? `cc-${String(sessionId).slice(0, 8)}` : `cc-${process.ppid}`);

    const reg = await callRpc(
      'peer.register',
      {
        runtime: 'cc',
        name: resolvedName,
        session_id: resolvedSessionId,
        origin: 'attached',
        exec_mode: 'interactive',
        state: 'idle',
        cwd,
        pid: process.ppid,
      },
      { config },
    );
    if (closed) return
    registeredPeer = reg.peer;

    const sub = subscribeChannel(
      { peer_id: registeredPeer.peer_id },
      (ev) => {
        if (!ev) return;
        if (ev.event === 'message') {
          const from = ev.envelope?.from
            ? `${ev.envelope.from.runtime}:${ev.envelope.from.name}`
            : 'peer';
          sendJsonRpc({
            jsonrpc: '2.0',
            method: 'notifications/claude/channel',
            params: {
              content: ev.formatted_xml || ev.envelope?.body || '',
              meta: {
                source: 'peer-bridge',
                msg_id: ev.envelope?.msg_id || '',
                thread_id: ev.envelope?.thread_id || '',
                from,
              },
            },
          });
        } else if (ev.event === 'system') {
          const action = ev.system?.action || 'notice';
          const reason = ev.system?.reason || '';
          sendJsonRpc({
            jsonrpc: '2.0',
            method: 'notifications/claude/channel',
            params: {
              content: `<peer-system action="${escapeXmlAttr(action)}">${reason}</peer-system>`,
              meta: {
                source: 'peer-bridge',
                kind: 'system',
                action,
              },
            },
          });
        }
      },
      {
        config,
        onDisconnect: () => {
          if (channelSub === sub) channelSub = null
          scheduleChannelRetry()
        },
      },
    )
    channelSub = sub
    try {
      await sub.ready
    } catch (err) {
      if (channelSub === sub) channelSub = null
      throw err
    }
  }

  // pbridged 가 멈추거나 다시 시작하면 channel 구독 연결이 닫힌다. CHANNEL_RETRY_MS 마다 pbridged 가 떠 있는지 보고,
  // 떠 있으면 다시 등록 · 구독한다. 이때는 pbridged 를 띄우지 않는다. 사용자가 일부러 멈춘 pbridged 를
  // 연결된 세션마다 다시 띄우게 되기 때문이다
  const scheduleChannelRetry = () => {
    if (closed || channelSub || channelRetryTimer) return
    channelRetryTimer = setTimeout(async () => {
      channelRetryTimer = null
      if (closed || channelSub) return
      if (!(await isDaemonRunning({ config }))) return scheduleChannelRetry()
      try {
        await subscribePeerChannel()
      } catch (err) {
        process.stderr.write(`peer-bridge MCP channel reconnect warning: ${err.message}\n`)
        scheduleChannelRetry()
      }
    }, CHANNEL_RETRY_MS)
    channelRetryTimer.unref?.()
  }

  const setupChannelIfEnabled = async () => {
    if (!enableChannel || channelSub || closed) return
    await ensureDaemon()
    await subscribePeerChannel()
  }

  // 승인을 기다리는 도구 호출. MCP 요청 id → 그 요청을 거두는 함수. 클라이언트가 제한 시간이 지나 호출을 취소하면(notifications/cancelled)
  // 승인 요청도 거둔다. 거두지 않으면 AI 가 실패로 본 요청이 나중에 승인되어 실행된다
  const waitingCalls = new Map()

  const handleToolCall = async (name, args = {}, requestId = null) => {
    const onWaiting = (approval, withdraw) => {
      waitingCalls.set(requestId, withdraw)
      reportWaiting(approval)
    }
    const call = (method, params, options) => callRpc(method, params, { ...options, onWaiting })
    await ensureDaemon();
    const defaultFrom =
      registeredPeer?.handle ||
      (sessionId ? `${runtime}:${sessionId}` : null) ||
      `${runtime}:mcp`;

    switch (name) {
      case 'list_peers': {
        const rt = args.runtime && args.runtime !== 'all' ? args.runtime : null;
        return call(
          'peer.list',
          {
            runtime: rt,
            include_offline: Boolean(args.include_offline),
            include_native_claude: Boolean(args.include_native_claude),
          },
          { config },
        );
      }
      case 'send_peer_message': {
        return call(
          'message.send',
          {
            to: args.to,
            body: args.message,
            from: args.from || defaultFrom,
            thread_id: args.thread_id || undefined,
            reply_expected:
              args.reply_expected !== undefined ? Boolean(args.reply_expected) : true,
            max_hops: args.max_hops !== undefined ? Number(args.max_hops) : undefined,
            wait_reply: Boolean(args.wait_reply),
          },
          // wait_reply 는 broker 가 최대 180초 기다린다. 기본 60초로는 그 전에 이 호출이 끊기므로 CLI 의 send 와 같은 240초를 쓴다
          { config, timeoutMs: args.wait_reply ? 240_000 : undefined },
        );
      }
      case 'spawn_peer': {
        return call(
          'peer.spawn',
          {
            runtime: args.runtime,
            name: args.name,
            cwd: args.cwd || cwd,
            model: args.model || undefined,
            effort: args.effort || undefined,
            provider: args.provider || undefined,
            profile: args.profile || undefined,
            initial_prompt: args.initial_prompt || undefined,
            mode: args.mode || 'headless',
            auto_close_on_finish: Boolean(args.auto_close_on_finish),
            allow: args.allow,
            ask: args.ask,
            spawned_by: registeredPeer?.handle || defaultFrom,
          },
          { config },
        );
      }
      case 'close_peer': {
        return call(
          'peer.close',
          {
            target: args.target,
            policy: args.policy || undefined,
            force: Boolean(args.force),
            reason: args.reason || undefined,
          },
          { config },
        );
      }
      case 'wait_peer_messages': {
        const timeoutMs = Number(args.timeout_ms ?? 30_000);
        return call(
          'message.wait',
          {
            target: args.target || (!args.session_id ? registeredPeer?.handle : undefined),
            session_id: args.session_id || undefined,
            runtime,
            timeout_ms: timeoutMs,
          },
          { config, timeoutMs: timeoutMs + 5_000 },
        );
      }
      case 'delegate_task': {
        const timeoutMs = Number(args.timeout_ms ?? 180_000);
        return call(
          'task.create',
          {
            to: args.to,
            from: args.from || defaultFrom,
            prompt: args.prompt,
            title: args.title || undefined,
            request_id: args.request_id || undefined,
            expected_artifacts: args.expected_artifacts || [],
            acceptance_criteria: args.acceptance_criteria || [],
            require_artifacts: Boolean(args.require_artifacts),
            notify_on_finish: args.notify_on_finish !== false,
            callback_to: args.callback_to || registeredPeer?.handle || defaultFrom,
            cwd: args.cwd || cwd,
            wait: Boolean(args.wait),
            timeout_ms: timeoutMs,
          },
          { config, timeoutMs: args.wait ? timeoutMs + 5_000 : 30_000 },
        );
      }
      case 'complete_task': {
        return call(
          'task.complete',
          {
            request_id: args.request_id,
            status: args.status || 'completed',
            summary: args.summary || undefined,
            error: args.error || undefined,
          },
          { config },
        );
      }
      case 'get_task_status': {
        if (args.request_id) {
          return call('task.get', { request_id: args.request_id }, { config });
        }
        return call(
          'task.list',
          {
            workflow_id: args.workflow_id || undefined,
            status: args.status || undefined,
            limit: args.limit || 50,
          },
          { config },
        );
      }
      case 'run_workflow': {
        const action = args.action || 'run';
        if (action === 'status') {
          return call('workflow.get', { workflow_id: args.workflow_id }, { config });
        }
        if (action === 'list') {
          return call('workflow.list', { template: args.template || undefined }, { config });
        }
        if (action === 'wait') {
          const timeoutMs = Number(args.timeout_ms ?? 300_000);
          return call(
            'workflow.wait',
            { workflow_id: args.workflow_id, timeout_ms: timeoutMs },
            { config, timeoutMs: timeoutMs + 5_000 },
          );
        }
        const timeoutMs = Number(args.timeout_ms ?? 300_000);
        return call(
          'workflow.run',
          {
            ...args,
            cwd: args.cwd || cwd,
            coordinator: args.coordinator || registeredPeer?.handle || undefined,
          },
          { config, timeoutMs: args.async ? 30_000 : timeoutMs + 10_000 },
        );
      }
      default:
        throw new Error(`Unknown MCP tool: ${name}`);
    }
  };

  const cleanup = () => {
    if (closed) return;
    closed = true;
    try {
      channelSub?.close();
    } catch {
      // ignore
    }
    channelSub = null;
    clearTimeout(channelRetryTimer)
    channelRetryTimer = null
    try {
      rl.close();
    } catch {
      // ignore
    }
  };

  const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (msg.method === 'initialize') {
      const capabilities = { tools: {} };
      if (enableChannel) {
        capabilities.experimental = { 'claude/channel': {} };
      }
      sendJsonRpc({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion: msg.params?.protocolVersion || '2024-11-05',
          capabilities,
          serverInfo: { name: 'peer-bridge', version: PACKAGE_VERSION },
          instructions:
            'Use peer-bridge tools (list_peers, send_peer_message, spawn_peer, close_peer) to collaborate with external AI peer sessions. When receiving <peer-message reply-expected="false">, do not send a follow-up reply.',
        },
      });
      return;
    }

    if (msg.method === 'notifications/initialized') {
      try {
        await setupChannelIfEnabled();
      } catch (err) {
        process.stderr.write(`peer-bridge MCP channel init warning: ${err.message}\n`);
        // 처음 구독에 실패해도(pbridged 가 아직 없다) 뜨는 대로 붙는다
        if (enableChannel) scheduleChannelRetry()
      }
      return;
    }

    if (msg.method === 'ping') {
      sendJsonRpc({ jsonrpc: '2.0', id: msg.id, result: {} });
      return;
    }

    if (msg.method === 'tools/list') {
      sendJsonRpc({
        jsonrpc: '2.0',
        id: msg.id,
        result: { tools: MCP_TOOLS },
      });
      return;
    }

    if (msg.method == 'notifications/cancelled') return waitingCalls.get(msg.params?.requestId)?.()
    if (msg.method === 'tools/call') {
      const toolName = msg.params?.name;
      const toolArgs = msg.params?.arguments || {};
      try {
        const result = await handleToolCall(toolName, toolArgs, msg.id);
        sendJsonRpc({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
          },
        });
      } catch (err) {
        sendJsonRpc({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `[${err.code || 'ERROR'}] ${err.message}` }],
          },
        });
      } finally {
        waitingCalls.delete(msg.id)
      }
      return;
    }

    if (msg.id !== undefined) {
      sendJsonRpc({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
    }
  });

  rl.on('close', cleanup);

  if (options.attachSignals !== false) {
    process.on('SIGINT', () => {
      cleanup();
      process.exit(0);
    });
    process.on('SIGTERM', () => {
      cleanup();
      process.exit(0);
    });
  }

  return {
    close: cleanup,
    getRegisteredPeer: () => registeredPeer,
  };
}
