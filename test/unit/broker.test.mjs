import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  BrokerServer,
  MockStreamWorker,
  PeerBroker,
  callRpc,
  getConfig,
  subscribeChannel,
} from '../../src/index.mjs';

const execFileAsync = promisify(execFile);
const PBRIDGE_BIN = path.resolve(process.cwd(), 'bin/pbridge.mjs');

function makeTempEnv(prefix = 'pbridge-unit-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const homeDir = path.join(root, 'home');
  const claudeDir = path.join(root, 'claude');
  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'teams', 'alpha'), { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, 'sessions', 'native-1.json'),
    JSON.stringify({ pid: process.pid, sessionId: '1111aaaa-2222-3333-4444-5555bbbb6666', name: 'native-only' }),
  );
  fs.writeFileSync(
    path.join(claudeDir, 'teams', 'alpha', 'config.json'),
    JSON.stringify({ members: [{ name: 'backend', agentId: 'alpha-backend-1', status: 'active' }] }),
  );
  return { root, homeDir, claudeDir };
}

test('Unified addressing, native Claude preservation, and collision detection', async () => {
  const tmp = makeTempEnv();
  const broker = new PeerBroker({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    skipNativePidCheck: true,
  });

  try {
    const agyUi = broker.registerPeer({
      runtime: 'agy',
      name: 'ui-review',
      session_id: 'aaaa1111-bbbb-cccc-dddd-eeee22223333',
      origin: 'attached',
    }).peer;

    const agyBackend = broker.registerPeer({
      runtime: 'agy',
      name: 'backend',
      session_id: 'bbbb2222-cccc-dddd-eeee-ffff33334444',
      origin: 'attached',
    }).peer;

    // 1. Explicit runtime:name
    const r1 = broker.resolvePeer({ target: 'agy:ui-review' });
    assert.equal(r1.ok, true);
    assert.equal(r1.peer.peer_id, agyUi.peer_id);

    // 2. Bare unique external name
    const r2 = broker.resolvePeer({ target: 'ui-review' });
    assert.equal(r2.ok, true);
    assert.equal(r2.peer.peer_id, agyUi.peer_id);

    // 3. Bare 6+ char session_id prefix
    const r3 = broker.resolvePeer({ target: 'aaaa1111' });
    assert.equal(r3.ok, true);
    assert.equal(r3.peer.peer_id, agyUi.peer_id);

    // 4. Native-only Claude peer -> NATIVE_ONLY (preserves native SendMessage)
    const r4 = broker.resolvePeer({ target: 'native-only' });
    assert.equal(r4.ok, false);
    assert.equal(r4.code, 'NATIVE_ONLY');

    // 5. Collision between native Claude teammate "backend" and agy:backend
    const r5 = broker.resolvePeer({ target: 'backend' });
    assert.equal(r5.ok, false);
    assert.equal(r5.code, 'AMBIGUOUS_TARGET');
    assert.ok(r5.candidates.some((c) => c.includes('agy:backend')));
    assert.ok(r5.candidates.some((c) => c.includes('cc:backend')));

    // 6. Explicit prefix resolves collision cleanly
    const r6 = broker.resolvePeer({ target: 'agy:backend' });
    assert.equal(r6.ok, true);
    assert.equal(r6.peer.peer_id, agyBackend.peer_id);
  } finally {
    await broker.shutdown();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Loop guard (max_hops & reply_expected=false) and FIFO serialization', async () => {
  const tmp = makeTempEnv();
  const order = [];
  const broker = new PeerBroker({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    workerFactory: ({ peer }) =>
      new MockStreamWorker({
        peerId: peer.peer_id,
        runtime: peer.runtime,
        responder: async (content) => {
          const match = content.match(/SEQ_(\d+)/);
          const seq = match ? Number(match[1]) : 0;
          await new Promise((r) => setTimeout(r, seq === 1 ? 60 : 10));
          order.push(seq);
          return `ACK_${seq}`;
        },
      }),
  });

  try {
    await broker.spawnPeer({ runtime: 'agy', name: 'worker', mode: 'headless' });
    broker.registerPeer({ runtime: 'cc', name: 'alpha', origin: 'attached' });

    // FIFO concurrency test: SEQ_1 takes 60ms, SEQ_2 takes 10ms -> must still execute [1, 2, 3]
    const [s1, s2, s3] = await Promise.all([
      broker.sendMessage({ to: 'agy:worker', from: 'cc:alpha', body: 'SEQ_1', await_delivery: true }),
      broker.sendMessage({ to: 'agy:worker', from: 'cc:alpha', body: 'SEQ_2', await_delivery: true }),
      broker.sendMessage({ to: 'agy:worker', from: 'cc:alpha', body: 'SEQ_3', await_delivery: true }),
    ]);
    assert.deepEqual(order, [1, 2, 3]);
    assert.equal(s1.worker_result.response, 'ACK_1');
    assert.equal(s3.worker_result.response, 'ACK_3');

    // max_hops=2 enforcement
    const m1 = await broker.sendMessage({ to: 'agy:worker', from: 'cc:alpha', body: 'H1', max_hops: 2, await_delivery: true });
    assert.equal(m1.ok, true);
    const m2 = await broker.sendMessage({ to: 'cc:alpha', from: 'agy:worker', thread_id: m1.thread_id, body: 'H2' });
    assert.equal(m2.ok, true);
    const m3 = await broker.sendMessage({ to: 'agy:worker', from: 'cc:alpha', thread_id: m1.thread_id, body: 'H3' });
    assert.equal(m3.blocked, true);
    assert.equal(m3.code, 'LOOP_GUARD_MAX_HOPS');

    // reply_expected=false hard stop
    const f1 = await broker.sendMessage({
      to: 'agy:worker',
      from: 'cc:alpha',
      body: 'FINAL_NOTICE',
      reply_expected: false,
      await_delivery: true,
    });
    assert.equal(f1.ok, true);
    const f2 = await broker.sendMessage({
      to: 'cc:alpha',
      from: 'agy:worker',
      thread_id: f1.thread_id,
      body: 'UNWANTED_PING',
    });
    assert.equal(f2.blocked, true);
    assert.equal(f2.code, 'LOOP_GUARD_NO_REPLY');
  } finally {
    await broker.shutdown();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Ownership safety rule and Antigravity ConversationApi archive/delete', async () => {
  const tmp = makeTempEnv();
  const apiCalls = [];
  const fakeConvApi = {
    isConfigured: () => true,
    createConversation: async (args) => {
      apiCalls.push({ method: 'CreateConversation', args });
      return { conversationId: 'conv-spawned-9999' };
    },
    updateConversation: async (id, annotations) => {
      apiCalls.push({ method: 'UpdateConversation', id, annotations });
      return { ok: true };
    },
    deleteConversation: async (id) => {
      apiCalls.push({ method: 'DeleteConversation', id });
      return { ok: true };
    },
  };

  const broker = new PeerBroker({
    config: { homeDir: tmp.homeDir, claudeDir: tmp.claudeDir },
    workerFactory: ({ peer }) =>
      new MockStreamWorker({ peerId: peer.peer_id, runtime: peer.runtime, sessionId: peer.session_id }),
    convApiFactory: () => fakeConvApi,
  });

  try {
    // Attached peer protection
    broker.registerPeer({ runtime: 'agy', name: 'main-tui', origin: 'attached', session_id: 'conv-user-1' });
    await assert.rejects(
      () => broker.closePeer({ target: 'agy:main-tui', policy: 'archive' }),
      (err) => err.code === 'OWNERSHIP_PROTECTED',
    );
    await assert.rejects(
      () => broker.closePeer({ target: 'agy:main-tui', policy: 'delete' }),
      (err) => err.code === 'OWNERSHIP_PROTECTED',
    );

    // Detach is always allowed for attached peers and does not call ConvAPI
    const detached = await broker.closePeer({ target: 'agy:main-tui', policy: 'detach' });
    assert.equal(detached.action_taken, 'detached');
    assert.equal(detached.conversation_action, 'none');

    // Spawned peer archive + delete
    const spawned = await broker.spawnPeer({ runtime: 'agy', name: 'ephemeral', mode: 'headless' });
    assert.equal(spawned.peer.session_id, 'conv-spawned-9999');
    const archived = await broker.closePeer({ target: 'agy:ephemeral', policy: 'archive' });
    assert.equal(archived.action_taken, 'archived');
    assert.equal(archived.conversation_action, 'archived');
    assert.equal(apiCalls.some((c) => c.method === 'UpdateConversation' && c.annotations.archived === true), true);

    const deleted = await broker.closePeer({ target: 'agy:ephemeral', policy: 'delete' });
    assert.equal(deleted.action_taken, 'deleted');
    assert.equal(deleted.conversation_action, 'deleted');
    assert.equal(apiCalls.some((c) => c.method === 'DeleteConversation' && c.id === 'conv-spawned-9999'), true);
  } finally {
    await broker.shutdown();
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});

test('Unix socket RPC: reactive wait, channel subscribe push, and CLI lifecycle', async () => {
  const tmp = makeTempEnv();
  const config = getConfig({ homeDir: tmp.homeDir, claudeDir: tmp.claudeDir });
  const server = new BrokerServer({ config });
  await server.start();

  try {
    await callRpc('peer.register', { runtime: 'agy', name: 'tui-peer', session_id: 'sess-tui-1' }, { config });
    await callRpc('peer.register', { runtime: 'cc', name: 'cc-chan', session_id: 'sess-cc-1' }, { config });

    // Channel live push test
    const pushed = [];
    const sub = subscribeChannel({ session_id: 'sess-cc-1' }, (ev) => pushed.push(ev), { config });
    await sub.ready;
    const t0 = Date.now();
    await callRpc('message.send', { to: 'cc:cc-chan', from: 'agy:tui-peer', body: 'PING_CHANNEL' }, { config });
    await new Promise((r) => setTimeout(r, 30));
    const pushLatencyMs = Date.now() - t0;
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].envelope.body, 'PING_CHANNEL');
    assert.ok(pushLatencyMs < 500);
    sub.close();

    // Reactive wait wakeup test
    const waitPromise = callRpc('message.wait', { session_id: 'sess-tui-1', timeout_ms: 5000 }, { config });
    await new Promise((r) => setTimeout(r, 40));
    await callRpc('message.send', { to: 'agy:tui-peer', from: 'cc:cc-chan', body: 'WAKE_NOW' }, { config });
    const woke = await waitPromise;
    assert.equal(woke.woke, true);
    assert.equal(woke.messages[0].envelope.body, 'WAKE_NOW');
  } finally {
    await server.stop();
  }

  // Full CLI detached daemon lifecycle test
  const env = { ...process.env, PBRIDGE_HOME: tmp.homeDir, PBRIDGE_CLAUDE_DIR: tmp.claudeDir };
  const runCli = async (args) => {
    const { stdout } = await execFileAsync(process.execPath, [PBRIDGE_BIN, ...args], { env });
    return JSON.parse(stdout);
  };

  try {
    const started = await runCli(['daemon', 'start', '--json']);
    assert.ok(started.pid > 0);
    const status = await runCli(['daemon', 'status', '--json']);
    assert.equal(status.running, true);

    const spawned = await runCli(['spawn', 'agy', '--name', 'mock-w', '--mock', '-p', 'HELLO_MOCK', '--json']);
    assert.equal(spawned.peer.handle, 'agy:mock-w');
    assert.match(spawned.initial_result.response, /HELLO_MOCK/);

    const sent = await runCli(['send', 'agy:mock-w', 'SECOND_MSG', '--wait-reply', '--json']);
    assert.equal(sent.delivery_status, 'delivered');
    assert.match(sent.worker_result.response, /SECOND_MSG/);

    const logs = await runCli(['logs', '--tail', '10', '--json']);
    assert.ok(logs.count >= 2);

    const closed = await runCli(['close', 'agy:mock-w', '--graceful', '--json']);
    assert.equal(closed.action_taken, 'closed');

    const stopped = await runCli(['daemon', 'stop', '--json']);
    assert.equal(stopped.stopped, true);
  } finally {
    await execFileAsync(process.execPath, [PBRIDGE_BIN, 'daemon', 'stop'], { env }).catch(() => {});
    fs.rmSync(tmp.root, { recursive: true, force: true });
  }
});
