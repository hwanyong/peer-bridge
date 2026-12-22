import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BrokerServer,
  callRpc,
  installAdapter,
  runAntigravityHook,
  runClaudeHook,
} from '../../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const MCP_BIN = path.join(REPO_ROOT, 'bin', 'pbridge-mcp.mjs');

function makeTempEnv(prefix = 'pbridge-p3-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const homeDir = path.join(root, 'home');
  const claudeDir = path.join(root, 'claude');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'teams'), { recursive: true });
  return { root, homeDir, claudeDir };
}

test('MCP server handles tools/list, tools/call, and Claude channel real-time push', async () => {
  const tmp = makeTempEnv();
  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
  });
  await server.start();

  // Register an Antigravity peer to test list_peers and send_peer_message
  server.broker.registerPeer({
    runtime: 'agy',
    name: 'ui-peer',
    session_id: 'agy-conv-mcp-1',
    origin: 'attached',
    exec_mode: 'interactive',
  });

  const child = spawn(
    process.execPath,
    [MCP_BIN, '--runtime', 'cc', '--channel', '--name', 'cc-live', '--session', 'sess-cc-1'],
    {
      env: {
        ...process.env,
        PBRIDGE_HOME: tmp.homeDir,
        PBRIDGE_CLAUDE_DIR: tmp.claudeDir,
        PBRIDGE_AUTO_START: '0',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );

  const messages = [];
  const waiters = [];
  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const obj = JSON.parse(trimmed);
    messages.push(obj);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(obj)) {
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve(obj);
      }
    }
  });

  const waitForMsg = (pred, timeoutMs = 4000) => {
    const existing = messages.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for MCP message')), timeoutMs);
      waiters.push({ pred, resolve, timer });
    });
  };

  const sendReq = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);

  try {
    // 1. Initialize & check claude/channel capability
    sendReq({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
    const initRes = await waitForMsg((m) => m.id === 1);
    assert.deepEqual(initRes.result.capabilities.experimental['claude/channel'], {});

    // 2. Notify initialized (triggers peer.register + channel.subscribe)
    sendReq({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await new Promise((r) => setTimeout(r, 150));

    // 3. tools/list returns all Phase 3 + Phase 4 tools
    sendReq({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const listToolsRes = await waitForMsg((m) => m.id === 2);
    const toolNames = listToolsRes.result.tools.map((t) => t.name).sort();
    assert.deepEqual(toolNames, [
      'close_peer',
      'complete_task',
      'delegate_task',
      'get_task_status',
      'list_peers',
      'run_workflow',
      'send_peer_message',
      'spawn_peer',
      'wait_peer_messages',
    ]);

    // 4. tools/call list_peers & send_peer_message
    sendReq({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'list_peers', arguments: {} } });
    const peersCall = await waitForMsg((m) => m.id === 3);
    const parsedPeers = JSON.parse(peersCall.result.content[0].text);
    assert.ok(parsedPeers.peers.some((p) => p.handle === 'agy:ui-peer'));
    assert.ok(parsedPeers.peers.some((p) => p.handle === 'cc:cc-live' && p.subscribed === true));

    sendReq({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'send_peer_message',
        arguments: { to: 'agy:ui-peer', message: 'Hello from MCP tool', reply_expected: false },
      },
    });
    const sendCall = await waitForMsg((m) => m.id === 4);
    const receipt = JSON.parse(sendCall.result.content[0].text);
    assert.equal(receipt.ok, true);
    assert.equal(receipt.resolved_to, 'agy:ui-peer');

    // 5. Broker push -> notifications/claude/channel emitted on stdout
    await callRpc(
      'message.send',
      { to: 'cc:cc-live', from: 'agy:ui-peer', body: 'PUSH_TOKEN_P3_881' },
      { config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir } },
    );
    const pushMsg = await waitForMsg((m) => m.method === 'notifications/claude/channel');
    assert.match(pushMsg.params.content, /<peer-message/);
    assert.match(pushMsg.params.content, /PUSH_TOKEN_P3_881/);
    assert.equal(pushMsg.params.meta.source, 'peer-bridge');
    assert.equal(pushMsg.params.meta.from, 'agy:ui-peer');
  } finally {
    if (process.platform === 'win32') child.kill();
    else child.kill('SIGTERM');
    rl.close();
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Claude Code hooks route external peers, pass through native peers, and flag collisions', async () => {
  const tmp = makeTempEnv();
  // Create two mock native Claude sessions: "native-only" and "backend" (for collision)
  fs.writeFileSync(
    path.join(tmp.claudeDir, 'sessions', 's1.json'),
    JSON.stringify({ sessionId: 'cc-native-1', name: 'native-only', pid: process.pid }),
  );
  fs.writeFileSync(
    path.join(tmp.claudeDir, 'sessions', 's2.json'),
    JSON.stringify({ sessionId: 'cc-native-2', name: 'backend', pid: process.pid }),
  );

  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    brokerOptions: { skipNativePidCheck: true },
  });
  await server.start();

  const cfg = { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir };
  server.broker.registerPeer({ runtime: 'agy', name: 'ui', session_id: 'agy-ui-1', origin: 'attached' });
  server.broker.registerPeer({ runtime: 'agy', name: 'backend', session_id: 'agy-be-1', origin: 'attached' });

  try {
    // 1. SessionStart registers cc peer
    await runClaudeHook(
      'SessionStart',
      { session_id: 'cc-hook-sess-1', cwd: tmp.root },
      { config: cfg, autoStartDaemon: false },
    );
    const listed = server.broker.listPeers({});
    assert.ok(listed.peers.some((p) => p.session_id === 'cc-hook-sess-1' && p.runtime === 'cc'));

    // 2. Explicit external agy:ui -> deny receipt + message delivered
    const explicitRes = await runClaudeHook(
      'PreToolUse',
      {
        session_id: 'cc-hook-sess-1',
        tool_name: 'SendMessage',
        tool_input: { to: 'agy:ui', message: 'Check button alignment' },
      },
      { config: cfg, autoStartDaemon: false, skipNativePidCheck: true },
    );
    assert.equal(explicitRes.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(explicitRes.hookSpecificOutput.permissionDecisionReason, /DELIVERED — NOT AN ERROR/);

    // 3. Bare external "ui" -> resolves to agy:ui and delivers
    const bareRes = await runClaudeHook(
      'PreToolUse',
      {
        session_id: 'cc-hook-sess-1',
        tool_name: 'SendMessage',
        tool_input: { recipient: 'ui', content: 'Follow-up check' },
      },
      { config: cfg, autoStartDaemon: false, skipNativePidCheck: true },
    );
    assert.equal(bareRes.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(bareRes.hookSpecificOutput.permissionDecisionReason, /agy:ui/);

    const polledUi = server.broker.pollMessages({ target: 'agy:ui' });
    assert.equal(polledUi.count, 2);

    // 4. Native Claude peer -> allow passthrough (0 broker messages)
    const nativeRes = await runClaudeHook(
      'PreToolUse',
      {
        session_id: 'cc-hook-sess-1',
        tool_name: 'SendMessage',
        tool_input: { to: 'native-only', message: 'Native message' },
      },
      { config: cfg, autoStartDaemon: false, skipNativePidCheck: true },
    );
    assert.equal(nativeRes.hookSpecificOutput.permissionDecision, 'allow');

    // 5. Collision ("backend" exists in native Claude and agy:backend) -> deny with AMBIGUOUS TARGET
    const collisionRes = await runClaudeHook(
      'PreToolUse',
      {
        session_id: 'cc-hook-sess-1',
        tool_name: 'SendMessage',
        tool_input: { to: 'backend', message: 'Which backend?' },
      },
      { config: cfg, autoStartDaemon: false, skipNativePidCheck: true },
    );
    assert.equal(collisionRes.hookSpecificOutput.permissionDecision, 'deny');
    assert.match(collisionRes.hookSpecificOutput.permissionDecisionReason, /AMBIGUOUS TARGET/);

    // 6. PostToolUse(ListAgents) appends external peer context & Stop sets idle
    const postRes = await runClaudeHook(
      'PostToolUse',
      { tool_name: 'ListAgents' },
      { config: cfg, autoStartDaemon: false },
    );
    assert.match(postRes.hookSpecificOutput.additionalContext, /agy:ui/);

    await runClaudeHook('Stop', { session_id: 'cc-hook-sess-1' }, { config: cfg, autoStartDaemon: false });
    const ccPeer = server.broker.listPeers({ runtime: 'cc' }).peers.find((p) => p.session_id === 'cc-hook-sess-1');
    assert.equal(ccPeer.state, 'idle');
  } finally {
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Antigravity hooks sync title, inject PostInvocation steps, and guard Stop on ERROR', async () => {
  const tmp = makeTempEnv();
  const convId = 'agy-hook-conv-9999';

  // Mock ConversationService/GetConversation for title sync
  const mockLs = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        conversation: {
          id: convId,
          annotations: { title: 'UI Review Worker' },
          state: { runState: 'RUN_STATE_RUNNING' },
        },
      }),
    );
  });
  await new Promise((r) => mockLs.listen(0, '127.0.0.1', r));
  const lsAddress = `127.0.0.1:${mockLs.address().port}`;

  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
  });
  await server.start();
  const cfg = { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir };

  try {
    // 1. SessionStart registers peer with synced title & LS creds
    const startRes = await runAntigravityHook(
      'SessionStart',
      { conversationId: convId, cwd: tmp.root },
      { config: cfg, autoStartDaemon: false, lsAddress, csrfToken: 'csrf-123', projectId: 'proj-1' },
    );
    assert.deepEqual(startRes, {});

    const agyPeer = server.broker.listPeers({ runtime: 'agy' }).peers[0];
    assert.equal(agyPeer.session_id, convId);
    assert.equal(agyPeer.name, 'UI-Review-Worker');

    // 2. PostInvocation drains queued message with force_continue
    await server.broker.sendMessage({
      to: 'agy:UI-Review-Worker',
      from: 'cc:coord',
      body: 'INJECT_POST_STEP_42',
    });
    const postRes = await runAntigravityHook(
      'PostInvocation',
      { conversationId: convId, cwd: tmp.root },
      { config: cfg, autoStartDaemon: false, lsAddress, csrfToken: 'csrf-123' },
    );
    assert.equal(postRes.terminationBehavior, 'force_continue');
    assert.equal(postRes.injectSteps.length, 1);
    assert.match(postRes.injectSteps[0].userMessage, /INJECT_POST_STEP_42/);

    // 3. Stop returns continue when queued, allow when empty, and skips polling on ERROR
    await server.broker.sendMessage({
      to: 'agy:UI-Review-Worker',
      from: 'cc:coord',
      body: 'STOP_CONTINUE_99',
    });
    const stopContinue = await runAntigravityHook(
      'Stop',
      { conversationId: convId, terminationReason: 'NO_TOOL_CALL' },
      { config: cfg, autoStartDaemon: false, lsAddress, csrfToken: 'csrf-123' },
    );
    assert.equal(stopContinue.decision, 'continue');
    assert.match(stopContinue.reason, /STOP_CONTINUE_99/);

    const stopEmpty = await runAntigravityHook(
      'Stop',
      { conversationId: convId, terminationReason: 'NO_TOOL_CALL' },
      { config: cfg, autoStartDaemon: false, lsAddress, csrfToken: 'csrf-123' },
    );
    assert.equal(stopEmpty.decision, 'allow');

    await server.broker.sendMessage({
      to: 'agy:UI-Review-Worker',
      from: 'cc:coord',
      body: 'KEEP_QUEUED_ON_ERROR',
    });
    const stopError = await runAntigravityHook(
      'Stop',
      { conversationId: convId, terminationReason: 'ERROR' },
      { config: cfg, autoStartDaemon: false, lsAddress, csrfToken: 'csrf-123' },
    );
    assert.equal(stopError.decision, 'allow');
    assert.equal(server.broker.pollMessages({ session_id: convId, runtime: 'agy' }).count, 1);
  } finally {
    await new Promise((r) => mockLs.close(r));
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('installAdapter writes native Antigravity plugin layout and merges Claude configs idempotently', () => {
  const tmp = makeTempEnv('pbridge-inst-');
  const projectDir = path.join(tmp.root, 'project');
  fs.mkdirSync(path.join(projectDir, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, '.mcp.json'),
    JSON.stringify({ mcpServers: { existing: { command: 'echo', args: ['hi'] } } }, null, 2),
  );
  fs.writeFileSync(
    path.join(projectDir, '.claude', 'settings.local.json'),
    JSON.stringify({ permissions: { allow: ['Bash(ls:*)'] } }, null, 2),
  );

  try {
    // Antigravity install -> plugin root layout (plugin.json, hooks.json, mcp_config.json, rules, skills)
    const agyRes = installAdapter({ runtime: 'agy', targetDir: projectDir, scope: 'project' });
    assert.equal(fs.existsSync(path.join(agyRes.plugin_dir, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(agyRes.plugin_dir, 'hooks.json')), true);
    assert.equal(fs.existsSync(path.join(agyRes.plugin_dir, 'mcp_config.json')), true);
    assert.equal(fs.existsSync(path.join(agyRes.plugin_dir, 'rules', 'AGENTS.md')), true);
    assert.equal(fs.existsSync(path.join(agyRes.plugin_dir, 'skills', 'peer-bridge', 'SKILL.md')), true);

    const agyHooks = JSON.parse(fs.readFileSync(path.join(agyRes.plugin_dir, 'hooks.json'), 'utf8'));
    assert.ok(agyHooks['peer-bridge'].SessionStart[0].command.includes(process.execPath));
    assert.ok(agyHooks['peer-bridge'].PostInvocation[0].command.includes('agy-hook.mjs'));

    // Claude install (twice to verify idempotency & preservation)
    const cc1 = installAdapter({ runtime: 'cc', targetDir: projectDir, scope: 'project' });
    assert.equal(cc1.backups.length, 2);
    installAdapter({ runtime: 'cc', targetDir: projectDir, scope: 'project' });

    const mcpJson = JSON.parse(fs.readFileSync(path.join(projectDir, '.mcp.json'), 'utf8'));
    assert.ok(mcpJson.mcpServers.existing);
    assert.equal(mcpJson.mcpServers['peer-bridge'].command, process.execPath);
    assert.ok(mcpJson.mcpServers['peer-bridge'].args.includes('--channel'));

    const settings = JSON.parse(
      fs.readFileSync(path.join(projectDir, '.claude', 'settings.local.json'), 'utf8'),
    );
    assert.deepEqual(settings.permissions.allow, ['Bash(ls:*)']);
    assert.equal(settings.hooks.PreToolUse.length, 1);
    assert.equal(settings.hooks.PreToolUse[0].matcher, 'SendMessage');
    assert.equal(settings.hooks.SessionStart.length, 1);
    assert.equal(settings.hooks.Stop.length, 1);
  } finally {
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});
