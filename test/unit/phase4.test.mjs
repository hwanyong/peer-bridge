import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  BrokerServer,
  CodexExecWorker,
  GeminiCliWorker,
  MockStreamWorker,
  PaseoClient,
  callRpc,
  installAdapter,
  runCodexHook,
  runGeminiHook,
} from '../../src/index.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const MCP_BIN = path.join(REPO_ROOT, 'bin', 'pbridge-mcp.mjs');

function makeTempEnv(prefix = 'pbridge-p4-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const homeDir = path.join(root, 'home');
  const claudeDir = path.join(root, 'claude');
  const workDir = path.join(root, 'work');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'teams'), { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  return { root, homeDir, claudeDir, workDir };
}

function writeExecutableScript(filePath, content) {
  fs.writeFileSync(filePath, content, { mode: 0o755 });
  return filePath;
}

function noopConvApi() {
  return { isConfigured: () => false };
}

test('Task Contract: headless artifact verification, require_artifacts failure, interactive completeTask, and notify_on_finish', async () => {
  const tmp = makeTempEnv();
  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    convApiFactory: noopConvApi,
    workerFactory: ({ peer }) =>
      new MockStreamWorker({
        peerId: peer.peer_id,
        runtime: peer.runtime,
        responder: (content) => {
          if (content.includes('CREATE_ARTIFACT')) {
            const outPath = path.join(tmp.workDir, 'out', 'report.md');
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(outPath, '# Report\nAll green.\n', 'utf8');
            return 'Generated out/report.md successfully.';
          }
          return 'Finished without creating file.';
        },
      }),
  });
  await server.start();

  try {
    server.broker.registerPeer({
      runtime: 'cc',
      name: 'lead',
      session_id: 'cc-lead-1',
      origin: 'attached',
      exec_mode: 'interactive',
      cwd: tmp.workDir,
    });
    server.broker.registerPeer({
      runtime: 'agy',
      name: 'interactive-peer',
      session_id: 'agy-int-1',
      origin: 'attached',
      exec_mode: 'interactive',
      cwd: tmp.workDir,
    });
    await server.broker.spawnPeer({
      runtime: 'agy',
      name: 'builder',
      cwd: tmp.workDir,
    });

    // 1. Headless worker creates expected artifact -> completed + notify_on_finish callback to cc:lead
    const taskOk = await server.broker.delegateTask({
      to: 'agy:builder',
      from: 'cc:lead',
      title: 'Generate Report',
      prompt: 'CREATE_ARTIFACT',
      expected_artifacts: ['out/report.md'],
      require_artifacts: true,
      notify_on_finish: true,
      callback_to: 'cc:lead',
      cwd: tmp.workDir,
      wait: true,
    });
    assert.equal(taskOk.status, 'completed');
    assert.equal(taskOk.artifact_report.verified, true);
    assert.equal(taskOk.artifact_report.present.length, 1);
    assert.equal(taskOk.callback_sent, true);

    const leadInbox = server.broker.pollMessages({ target: 'cc:lead' });
    assert.equal(leadInbox.count, 1);
    assert.equal(leadInbox.messages[0].envelope.reply_expected, false);
    assert.match(leadInbox.messages[0].formatted_xml, /<task-result/);
    assert.match(leadInbox.messages[0].formatted_xml, /status="completed"/);

    // 2. Headless worker skips required artifact -> status='failed'
    const taskMissing = await server.broker.delegateTask({
      to: 'agy:builder',
      from: 'cc:lead',
      prompt: 'SKIP_FILE',
      expected_artifacts: ['out/missing.txt'],
      require_artifacts: true,
      notify_on_finish: false,
      cwd: tmp.workDir,
      wait: true,
    });
    assert.equal(taskMissing.status, 'failed');
    assert.deepEqual(taskMissing.artifact_report.missing, ['out/missing.txt']);

    // 3. Interactive peer receives <task-contract> and completes via completeTask while waiter listens
    const pendingTask = await server.broker.delegateTask({
      to: 'agy:interactive-peer',
      from: 'cc:lead',
      title: 'Manual Audit',
      prompt: 'Audit UI layout',
      callback_to: 'cc:lead',
      notify_on_finish: true,
      wait: false,
    });
    assert.equal(pendingTask.status, 'pending');

    const peerInbox = server.broker.pollMessages({ target: 'agy:interactive-peer' });
    assert.equal(peerInbox.count, 1);
    assert.match(peerInbox.messages[0].formatted_xml, /<task-contract/);
    assert.match(peerInbox.messages[0].formatted_xml, new RegExp(pendingTask.request_id));

    const waitPromise = server.broker.waitForTask({
      request_id: pendingTask.request_id,
      timeout_ms: 5000,
    });
    const completed = await server.broker.completeTask({
      request_id: pendingTask.request_id,
      status: 'completed',
      summary: 'UI audit passed.',
    });
    const waited = await waitPromise;
    assert.equal(completed.status, 'completed');
    assert.equal(waited.result_summary, 'UI audit passed.');

    const leadCallback = server.broker.pollMessages({ target: 'cc:lead' });
    assert.equal(leadCallback.count, 1);
    assert.match(leadCallback.messages[0].formatted_xml, /UI audit passed/);
  } finally {
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Collaboration Workflows: cross-review loop and fanout-join orchestration', async () => {
  const tmp = makeTempEnv();
  let authorTurns = 0;
  let reviewTurns = 0;

  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    convApiFactory: noopConvApi,
    workerFactory: ({ peer }) =>
      new MockStreamWorker({
        peerId: peer.peer_id,
        runtime: peer.runtime,
        responder: (content) => {
          if (peer.name === 'architect') {
            authorTurns++;
            if (authorTurns >= 2) {
              fs.writeFileSync(path.join(tmp.workDir, 'design.md'), '# Approved Design v2\n', 'utf8');
              return 'Updated design.md addressing all feedback (v2).';
            }
            return 'Initial draft v1 (missing design.md).';
          }
          if (peer.name === 'verifier') {
            reviewTurns++;
            if (reviewTurns === 1) {
              return 'Please write design.md before approval.\nVERDICT: CHANGES_REQUESTED';
            }
            return 'design.md verified and looks clean.\nVERDICT: APPROVED';
          }
          if (peer.name === 'synthesizer') {
            return `SYNTHESIS_OK: combined ${content.includes('alpha') && content.includes('beta') && content.includes('gamma') ? 'all-3' : 'partial'}`;
          }
          return `BRANCH_DONE(${peer.runtime}:${peer.name})`;
        },
      }),
  });
  await server.start();

  try {
    server.broker.registerPeer({
      runtime: 'cc',
      name: 'coordinator',
      session_id: 'cc-coord-1',
      origin: 'attached',
      exec_mode: 'interactive',
      cwd: tmp.workDir,
    });

    // 1. Cross-Review loop (auto-spawns cc:architect and agy:verifier, closes after completion)
    const cr = await server.broker.runWorkflow({
      template: 'cross-review',
      name: 'Design Review',
      author: { spawn: { runtime: 'cc', name: 'architect' } },
      reviewer: { spawn: { runtime: 'agy', name: 'verifier' } },
      prompt: 'Draft architecture and write design.md',
      expected_artifacts: ['design.md'],
      require_artifacts: true,
      max_rounds: 3,
      coordinator: 'cc:coordinator',
      cwd: tmp.workDir,
    });
    assert.equal(cr.status, 'completed');
    assert.equal(cr.result.approved, true);
    assert.equal(cr.result.rounds_used, 2);
    assert.equal(cr.result.artifact_report.verified, true);
    assert.equal(cr.result.closed_ephemeral_peers.length, 2);

    const coordInbox1 = server.broker.pollMessages({ target: 'cc:coordinator' });
    assert.equal(coordInbox1.count, 1);
    assert.match(coordInbox1.messages[0].formatted_xml, /template="cross-review"/);

    // 2. Fan-out / Join across heterogeneous runtimes (cc, agy, codex -> gemini synthesizer)
    const fj = await server.broker.runWorkflow({
      template: 'fanout-join',
      name: 'Parallel Audit',
      tasks: [
        { label: 'alpha', spawn: { runtime: 'cc', name: 'w-cc' }, prompt: 'Check backend' },
        { label: 'beta', spawn: { runtime: 'agy', name: 'w-agy' }, prompt: 'Check UI' },
        { label: 'gamma', spawn: { runtime: 'codex', name: 'w-codex' }, prompt: 'Check tests' },
      ],
      join_spawn: { runtime: 'gemini', name: 'synthesizer' },
      coordinator: 'cc:coordinator',
      cwd: tmp.workDir,
    });
    assert.equal(fj.status, 'completed');
    assert.equal(fj.result.succeeded, 3);
    assert.equal(fj.result.failed, 0);
    assert.match(fj.result.synthesized_output, /SYNTHESIS_OK: combined all-3/);
    assert.equal(fj.result.closed_ephemeral_peers.length, 4);

    const coordInbox2 = server.broker.pollMessages({ target: 'cc:coordinator' });
    assert.equal(coordInbox2.count, 1);
    assert.match(coordInbox2.messages[0].formatted_xml, /template="fanout-join"/);
  } finally {
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Extended Workers: CodexExecWorker, GeminiCliWorker, and PaseoAgentWorker + syncPaseoPeers + closePeer', async () => {
  const tmp = makeTempEnv();
  const nodeBin = process.execPath;

  const fakeCodex = writeExecutableScript(
    path.join(tmp.root, 'fake-codex.mjs'),
    `#!${nodeBin}
import fs from 'node:fs';
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8').trim();
const isResume = args[0] === 'exec' && args[1] === 'resume';
if (isResume && (args.includes('-C') || args.includes('-s'))) {
  process.stderr.write('unexpected flag on resume\\n');
  process.exit(2);
}
const tid = isResume ? args[args.length - 2] : 'codex-thread-001';
if (!isResume) {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: tid }));
}
console.log(JSON.stringify({ type: 'item.completed', item: { id: 'msg_1', type: 'agent_message', text: (isResume ? 'RESUMED:' : 'FIRST:') + stdin } }));
console.log(JSON.stringify({ type: 'turn.completed' }));
`,
  );

  const fakeGemini = writeExecutableScript(
    path.join(tmp.root, 'fake-gemini.mjs'),
    `#!${nodeBin}
import fs from 'node:fs';
const args = process.argv.slice(2);
const stdin = fs.readFileSync(0, 'utf8'); // Verifies stdin EOF is closed immediately!
const pIdx = args.indexOf('-p');
const rIdx = args.indexOf('-r');
const prompt = (pIdx >= 0 ? args[pIdx + 1] : '') + stdin;
const sid = rIdx >= 0 ? args[rIdx + 1] : 'gem-sess-001';
console.log(JSON.stringify({ type: 'init', session_id: sid, model: 'gemini-2.5-pro' }));
console.log(JSON.stringify({ type: 'message', role: 'assistant', content: (rIdx >= 0 ? 'GEM_RESUMED:' : 'GEM_FIRST:'), delta: true }));
console.log(JSON.stringify({ type: 'message', role: 'assistant', content: prompt.trim(), delta: true }));
console.log(JSON.stringify({ type: 'result', status: 'success' }));
`,
  );

  const paseoLog = [];
  const fakePaseoClient = new PaseoClient({
    execFn: async (_bin, args) => {
      paseoLog.push(args);
      const sub = args.find((a) => ['ls', 'run', 'send', 'stop', 'delete', 'inspect'].includes(a));
      if (sub === 'ls') {
        return {
          code: 0,
          stdout: JSON.stringify([
            { agentId: 'agent_live_1', title: 'Build Watcher', status: 'idle', cwd: tmp.workDir, provider: 'codex/gpt-5.4' },
          ]),
          stderr: '',
        };
      }
      if (sub === 'run') {
        return {
          code: 0,
          stdout: JSON.stringify({ agentId: 'agent_spawn_1', status: 'idle', response: 'PASEO_RUN_OK' }),
          stderr: '',
        };
      }
      if (sub === 'send') {
        const promptIdx = args.indexOf('--prompt');
        return {
          code: 0,
          stdout: JSON.stringify({ agentId: args[promptIdx - 1], status: 'idle', response: `PASEO_SENT:${args[promptIdx + 1]}` }),
          stderr: '',
        };
      }
      return { code: 0, stdout: JSON.stringify({ ok: true }), stderr: '' };
    },
  });

  // Direct multi-turn tests for CodexExecWorker & GeminiCliWorker
  const codexWorker = new CodexExecWorker({ peerId: 'p1', codexBin: fakeCodex, cwd: tmp.workDir });
  codexWorker.start();
  const c1 = await codexWorker.sendTurn('hello-1');
  assert.equal(c1.is_error, false);
  assert.equal(c1.session_id, 'codex-thread-001');
  assert.equal(c1.response, 'FIRST:hello-1');
  const c2 = await codexWorker.sendTurn('hello-2');
  assert.equal(c2.is_error, false);
  assert.equal(c2.response, 'RESUMED:hello-2');
  await codexWorker.stop();

  const geminiWorker = new GeminiCliWorker({ peerId: 'p2', geminiBin: fakeGemini, cwd: tmp.workDir });
  geminiWorker.start();
  const g1 = await geminiWorker.sendTurn('ping-1');
  assert.equal(g1.is_error, false);
  assert.equal(g1.session_id, 'gem-sess-001');
  assert.equal(g1.response, 'GEM_FIRST:ping-1');
  const g2 = await geminiWorker.sendTurn('ping-2');
  assert.equal(g2.is_error, false);
  assert.equal(g2.response, 'GEM_RESUMED:ping-2');
  await geminiWorker.stop();

  // Broker integration for Paseo (sync, send_agent_prompt, spawn, closePeer ownership guard)
  const server = new BrokerServer({
    config: {
      homeDir: tmp.homeDir,
      claudeDir: tmp.claudeDir,
      codexBin: fakeCodex,
      geminiBin: fakeGemini,
    },
    convApiFactory: noopConvApi,
    paseoClientFactory: () => fakePaseoClient,
  });
  await server.start();

  try {
    const synced = await server.broker.syncPaseoPeers({ cwd: tmp.workDir });
    assert.equal(synced.synced_count, 1);
    assert.equal(synced.peers[0].handle, 'paseo:Build-Watcher');

    const sentAttached = await server.broker.sendMessage({
      to: 'paseo:Build-Watcher',
      body: 'status?',
      raw_body: true,
      wait_reply: true,
    });
    assert.equal(sentAttached.ok, true);
    assert.equal(sentAttached.worker_result.response, 'PASEO_SENT:status?');
    assert.ok(paseoLog.some((a) => a.includes('send') && a.includes('--behavior') && a.includes('steer')));

    // Ownership protection blocks destructive close on synced attached Paseo agent
    await assert.rejects(
      () => server.broker.closePeer({ target: 'paseo:Build-Watcher', policy: 'delete' }),
      (err) => err.code === 'OWNERSHIP_PROTECTED',
    );

    // Spawned Paseo worker uses runAgent on turn 1 and sendAgentPrompt on turn 2, then stops on close
    const spawned = await server.broker.spawnPeer({
      runtime: 'paseo',
      name: 'ephemeral-bot',
      provider: 'codex/gpt-5.4',
      cwd: tmp.workDir,
      initial_prompt: 'boot',
    });
    assert.equal(spawned.peer.session_id, 'agent_spawn_1');
    assert.equal(spawned.initial_result.response, 'PASEO_RUN_OK');

    const followUp = await server.broker.sendMessage({
      to: 'paseo:ephemeral-bot',
      body: 'next-step',
      raw_body: true,
      wait_reply: true,
    });
    assert.equal(followUp.worker_result.response, 'PASEO_SENT:next-step');

    const closed = await server.broker.closePeer({
      target: 'paseo:ephemeral-bot',
      policy: 'archive',
    });
    assert.equal(closed.paseo_action, 'stopped');
  } finally {
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Codex/Gemini hooks, non-destructive installAdapter("all"), and Phase 4 MCP tools', async () => {
  const tmp = makeTempEnv();
  const server = new BrokerServer({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    convApiFactory: noopConvApi,
  });
  await server.start();

  try {
    // 1. Codex hooks
    await runCodexHook(
      'SessionStart',
      { session_id: 'cdx-sess-1', cwd: tmp.workDir, peer_name: 'codex-dev' },
      { config: server.config, autoStart: false },
    );
    await server.broker.sendMessage({
      to: 'codex:codex-dev',
      from: 'cc:lead',
      body: 'Check edge case',
    });
    const cdxStop = await runCodexHook(
      'Stop',
      { session_id: 'cdx-sess-1', peer_name: 'codex-dev' },
      { config: server.config, autoStart: false },
    );
    assert.equal(cdxStop.decision, 'block');
    assert.match(cdxStop.reason, /Check edge case/);

    // 2. Gemini hooks
    await runGeminiHook(
      'SessionStart',
      { session_id: 'gem-sess-hook-1', cwd: tmp.workDir, peer_name: 'gem-ui' },
      { config: server.config, autoStart: false },
    );
    await server.broker.sendMessage({
      to: 'gemini:gem-ui',
      from: 'agy:lead',
      body: 'Review CSS',
    });
    const gemAfter = await runGeminiHook(
      'AfterAgent',
      { session_id: 'gem-sess-hook-1', peer_name: 'gem-ui' },
      { config: server.config, autoStart: false },
    );
    assert.equal(gemAfter.decision, 'block');
    assert.match(gemAfter.reason, /Review CSS/);

    // 3. Non-destructive installAdapter('all') preserving existing .codex/config.toml & .gemini/settings.json
    const projectDir = path.join(tmp.root, 'sample-proj');
    fs.mkdirSync(path.join(projectDir, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, '.gemini'), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, '.codex', 'config.toml'),
      '[features]\nhooks = true\n\n[mcp_servers.existing]\ncommand = "echo"\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(projectDir, '.gemini', 'settings.json'),
      JSON.stringify({ theme: 'dark', mcpServers: { keep: { command: 'true' } } }, null, 2),
      'utf8',
    );

    const installed = installAdapter({ runtime: 'all', targetDir: projectDir, scope: 'project' });
    assert.ok(installed.agy && installed.cc && installed.codex && installed.gemini);

    const codexToml = fs.readFileSync(path.join(projectDir, '.codex', 'config.toml'), 'utf8');
    assert.match(codexToml, /\[features\]/);
    assert.match(codexToml, /\[mcp_servers\.existing\]/);
    assert.match(codexToml, /\[mcp_servers\.peer-bridge\]/);
    assert.ok(fs.existsSync(path.join(projectDir, '.codex', 'config.toml.bak')));

    const geminiSettings = JSON.parse(
      fs.readFileSync(path.join(projectDir, '.gemini', 'settings.json'), 'utf8'),
    );
    assert.equal(geminiSettings.theme, 'dark');
    assert.ok(geminiSettings.mcpServers.keep);
    assert.ok(geminiSettings.mcpServers['peer-bridge']);
    assert.ok(geminiSettings.hooks.AfterAgent);
    assert.ok(fs.existsSync(path.join(projectDir, '.gemini', 'settings.json.bak')));

    // 4. Phase 4 MCP tools (delegate_task, complete_task, get_task_status, run_workflow)
    const mcpProc = spawn(
      process.execPath,
      [MCP_BIN, '--runtime', 'cc', '--name', 'mcp-lead'],
      {
        cwd: tmp.workDir,
        env: { ...process.env, PBRIDGE_HOME: tmp.homeDir, PBRIDGE_CLAUDE_DIR: tmp.claudeDir },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    const rl = readline.createInterface({ input: mcpProc.stdout });
    const pending = new Map();
    rl.on('line', (line) => {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    });
    const sendMcp = (id, method, params = {}) =>
      new Promise((resolve) => {
        pending.set(id, resolve);
        mcpProc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    try {
      await sendMcp(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {} });
      const toolsRes = await sendMcp(2, 'tools/list', {});
      const toolNames = toolsRes.result.tools.map((t) => t.name);
      assert.ok(toolNames.includes('delegate_task'));
      assert.ok(toolNames.includes('complete_task'));
      assert.ok(toolNames.includes('get_task_status'));
      assert.ok(toolNames.includes('run_workflow'));

      const delRes = await sendMcp(3, 'tools/call', {
        name: 'delegate_task',
        arguments: {
          to: 'codex:codex-dev',
          title: 'MCP Contract Test',
          prompt: 'Verify schema',
          wait: false,
        },
      });
      const delegated = JSON.parse(delRes.result.content[0].text);
      assert.equal(delegated.status, 'pending');

      const compRes = await sendMcp(4, 'tools/call', {
        name: 'complete_task',
        arguments: {
          request_id: delegated.request_id,
          summary: 'Schema verified via MCP.',
        },
      });
      const completed = JSON.parse(compRes.result.content[0].text);
      assert.equal(completed.status, 'completed');

      const statRes = await sendMcp(5, 'tools/call', {
        name: 'get_task_status',
        arguments: { request_id: delegated.request_id },
      });
      const fetched = JSON.parse(statRes.result.content[0].text);
      assert.equal(fetched.result_summary, 'Schema verified via MCP.');
    } finally {
      rl.close();
      if (process.platform === 'win32') mcpProc.kill();
      else mcpProc.kill('SIGTERM');
    }
  } finally {
    await server.stop();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});
