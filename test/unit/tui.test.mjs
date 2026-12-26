import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { BrokerServer } from '../../src/daemon/server.mjs';
import { callRpc, subscribeMonitor } from '../../src/client/rpc.mjs';
import { defaultSockPath, getConfig, isNamedPipePath, resolveRuntimeBin } from '../../src/config.mjs';
import { findProjectRoot, isSameProjectScope } from '../../src/project.mjs';
import { PACKAGE_VERSION } from '../../src/version.mjs';
import {
  MANAGED_SKILL_MARKER,
  getGlobalSkillsStatus,
  installGlobalSkills,
  uninstallGlobalSkills,
} from '../../src/skills.mjs';
import {
  discoverHostPeers,
  mergeAllPeers,
  scanAntigravityHostPeers,
  scanClaudeHostPeers,
  scanCodexHostPeers,
} from '../../src/runtime/host-discovery.mjs';
import { formatRelativeAge, renderFrame, stripAnsi, visualWidth } from '../../src/tui/render.mjs';
import { buildOpenSessionCommand } from '../../src/runtime/open-command.mjs'
import {
  collectMonitorSnapshot,
  copyTextToClipboard,
  deletePeerFromTui,
} from '../../src/tui/viewer.mjs';
import { runCli } from '../../src/cli/main.mjs';

const noopConvApi = () => ({ isConfigured: () => false });

function createIsolatedFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbridge-tui-test-'));
  const homeDir = path.join(root, 'home');
  const claudeDir = path.join(root, 'claude');
  const codexDir = path.join(root, 'codex');
  const projA = path.join(root, 'proj-alpha');
  const projB = path.join(root, 'proj-beta');

  fs.mkdirSync(path.join(claudeDir, 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'jobs', 'job11111'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'jobs', 'job22222'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'jobs', 'job33333'), { recursive: true });
  fs.mkdirSync(path.join(claudeDir, 'jobs', 'job44444'), { recursive: true });
  fs.mkdirSync(path.join(codexDir, 'sessions', '2026', '12', '05'), { recursive: true });
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });

  const now = Date.now();

  // Sensitive .key file must never be read or cause errors
  fs.writeFileSync(path.join(claudeDir, 'sessions', '12345.secret.key'), 'NOT_JSON_KEY_DATA');

  // 1. Live Claude session paired with working job
  fs.writeFileSync(
    path.join(claudeDir, 'sessions', '12345.json'),
    JSON.stringify({
      pid: 12345,
      sessionId: 'job11111-0000-4000-8000-000000000001',
      jobId: 'job11111',
      name: 'webapp-main',
      cwd: projA,
      status: 'shell',
      startedAt: now - 120_000,
      updatedAt: now - 15_000,
    }),
  );
  fs.writeFileSync(
    path.join(claudeDir, 'jobs', 'job11111', 'state.json'),
    JSON.stringify({
      state: 'working',
      detail: 'k632 fix coded; running mobile build',
      name: 'webapp-main',
      sessionId: 'job11111-0000-4000-8000-000000000001',
      cwd: projA,
      updatedAt: now - 12_000,
    }),
  );

  // 2. Blocked (Needs input) Claude job with Korean summary
  fs.writeFileSync(
    path.join(claudeDir, 'jobs', 'job22222', 'state.json'),
    JSON.stringify({
      state: 'blocked',
      detail: '보존 모드 재정립에 어긋남 표시 1~4번 범위 결정 대기',
      name: 'api-server',
      sessionId: 'job22222-0000-4000-8000-000000000002',
      cwd: projB,
      updatedAt: now - 600_000,
    }),
  );

  // 3. Done Claude job with output.result
  fs.writeFileSync(
    path.join(claudeDir, 'jobs', 'job33333', 'state.json'),
    JSON.stringify({
      state: 'done',
      detail: 'ignored when output.result exists',
      output: { result: 'Server reports waiting-state config keys verified' },
      name: 'k1527',
      sessionId: 'job33333-0000-4000-8000-000000000003',
      cwd: projB,
      updatedAt: now - 3_600_000,
    }),
  );

  // 4. Stopped Claude job
  fs.writeFileSync(
    path.join(claudeDir, 'jobs', 'job44444', 'state.json'),
    JSON.stringify({
      state: 'stopped',
      detail: 'stopped',
      name: 'k1488',
      sessionId: 'job44444-0000-4000-8000-000000000004',
      cwd: projA,
      updatedAt: now - 18_000_000,
    }),
  );

  // 5. Codex rollout JSONL file
  const codexRollout = path.join(
    codexDir,
    'sessions',
    '2026',
    '12',
    '05',
    'rollout-2026-12-05T10-00-00-cdx99999-1111-2222-3333-444444444444.jsonl',
  );
  fs.writeFileSync(
    codexRollout,
    [
      JSON.stringify({
        timestamp: new Date(now - 300_000).toISOString(),
        type: 'session_meta',
        payload: {
          session_id: 'cdx99999-1111-2222-3333-444444444444',
          cwd: projA,
          timestamp: new Date(now - 300_000).toISOString(),
        },
      }),
      JSON.stringify({
        timestamp: new Date(now - 60_000).toISOString(),
        type: 'event_msg',
        payload: {
          type: 'agent_message',
          message: '검수 사본 main 빌드 및 3기기 설치 점검 완료',
        },
      }),
      JSON.stringify({
        timestamp: new Date(now - 55_000).toISOString(),
        type: 'event_msg',
        payload: { type: 'turn_complete' },
      }),
    ].join('\n') + '\n',
  );

  // 이 기계의 claude-peer 카드 세션(claude-peer cards --json)이 섞이지 않게 없는 실행 파일을 준다
  const claudePeerBin = path.join(root, 'bin', 'claude-peer');
  const config = getConfig({ homeDir, claudeDir, codexDir, claudePeerBin });
  return { root, config, projA, projB, now };
}

test('Host discovery + Broker merge + Live monitor.subscribe push', async (t) => {
  const { root, config, projA, projB } = createIsolatedFixture();
  const server = new BrokerServer({
    config,
    skipNativePidCheck: true,
    convApiFactory: noopConvApi,
  });
  await server.start();
  t.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Verify passive scanners directly
  const ccPeers = await scanClaudeHostPeers(config.claudeDir, { skipPidCheck: true });
  assert.equal(ccPeers.length, 4);
  const blocked = ccPeers.find((p) => p.name === 'api-server');
  assert.equal(blocked.display_state, 'needs_input');
  assert.match(blocked.summary, /보존 모드 재정립/);
  const doneJob = ccPeers.find((p) => p.name === 'k1527');
  assert.equal(doneJob.display_state, 'done');
  assert.match(doneJob.summary, /waiting-state config keys/);

  const codexPeers = scanCodexHostPeers(config.codexDir);
  assert.equal(codexPeers.length, 1);
  assert.equal(codexPeers[0].runtime, 'codex');
  assert.match(codexPeers[0].summary, /검수 사본/);

  // Register attached agy peer + duplicate attached cc peer matching k1527 + spawn mock codex worker
  await callRpc(
    'peer.register',
    {
      runtime: 'agy',
      name: 'arch-review',
      session_id: 'agy-conv-1',
      origin: 'attached',
      cwd: projA,
      summary: '설계 검토 대기',
    },
    { config },
  );
  await callRpc(
    'peer.register',
    {
      runtime: 'cc',
      name: 'k1527',
      session_id: 'job33333-0000-4000-8000-000000000003',
      origin: 'attached',
      cwd: projB,
    },
    { config },
  );
  const spawned = await callRpc(
    'peer.spawn',
    {
      runtime: 'codex',
      name: 'sec-audit',
      cwd: projA,
      mock: true,
      initial_prompt: 'Inspect broker concurrency',
    },
    { config },
  );

  // Subscribe to live monitor push
  const pushedEvents = [];
  const sub = subscribeMonitor(
    { include_offline: true, include_host: true },
    (ev) => pushedEvents.push(ev),
    { config },
  );
  t.after(() => sub.close());
  const subRes = await sub.ready;
  assert.equal(subRes.subscribed, true);

  const snap = subRes.snapshot;
  // 4 cc host (1 deduped with attached cc:k1527) + 1 codex host + 1 agy attached + 1 codex spawned = 7 peers
  assert.equal(snap.peers.length, 7);
  assert.equal(snap.counts.total, 7);
  assert.equal(snap.counts.needs_input, 1);
  assert.equal(snap.counts.working, 1);
  assert.equal(snap.counts.spawned, 1);
  assert.equal(snap.counts.stopped, 1);

  // Deduplicated k1527 keeps broker attached identity and inherits host output.result summary
  const mergedK1527 = snap.peers.find((p) => p.name === 'k1527');
  assert.equal(mergedK1527.origin, 'attached');
  assert.equal(mergedK1527.can_close, false);
  assert.match(mergedK1527.summary, /waiting-state config keys/);

  // Only spawned peer has can_close === true
  const spawnedRow = snap.peers.find((p) => p.peer_id === spawned.peer.peer_id);
  assert.equal(spawnedRow.origin, 'spawned');
  assert.equal(spawnedRow.can_close, true);
  assert.ok(spawnedRow.summary.length > 0);
  for (const p of snap.peers) {
    if (p.peer_id !== spawned.peer.peer_id) {
      assert.equal(p.can_close, false, `non-spawned peer ${p.handle} must not be closable`);
    }
  }

  // Trigger a live update and verify push arrives
  await callRpc(
    'peer.heartbeat',
    {
      peer_id: spawned.peer.peer_id,
      state: 'idle',
      summary: '보안 감사 완료 — 이슈 없음',
    },
    { config },
  );
  await new Promise((r) => setTimeout(r, 80));
  assert.ok(
    pushedEvents.some((ev) => ev.kind === 'monitor' && ev.event === 'peer.updated'),
    'expected monitor push event on peer.heartbeat',
  );
});

test('CJK East Asian Width alignment & renderFrame layout', () => {
  const now = Date.now();
  // 홈 · 작업 폴더는 이 시험을 돌리는 OS 의 경로로 만든다. renderFrame 은 그 OS 의 path 로 홈을 줄인다
  const homeDir = path.resolve('/home/alice');
  const apiServer = path.join(homeDir, 'projects', 'api-server');
  const peers = [
    {
      id: 'p1',
      peer_id: 'p1',
      handle: 'cc:api-server',
      runtime: 'cc',
      name: 'api-server',
      cwd: apiServer,
      origin: 'host',
      display_state: 'needs_input',
      can_close: false,
      summary: '「보존 모드 재정립」에 어긋남 표시 1~4번 범위를 모두 검토하고 결정 대기 중입니다',
      updated_ms: now - 15 * 86_400_000,
    },
    {
      id: 'p2',
      peer_id: 'p2',
      handle: 'codex:sec-audit',
      runtime: 'codex',
      name: 'sec-audit',
      cwd: apiServer,
      origin: 'spawned',
      display_state: 'working',
      can_close: true,
      summary: '검수 사본 main 9e85a068 빌드 및 3기기 설치 상태 확인 중',
      updated_ms: now - 13_000,
    },
    {
      id: 'p3',
      peer_id: 'p3',
      handle: 'agy:k1527',
      runtime: 'agy',
      name: 'k1527',
      cwd: apiServer,
      origin: 'attached',
      display_state: 'done',
      can_close: false,
      summary: 'Server reports waiting-state config keys; all green',
      updated_ms: now - 3_600_000,
    },
  ];

  const width = 90;
  const frame = renderFrame(
    {
      daemon: { pid: 999 },
      activeWorkflows: 1,
      counts: { needs_input: 1, working: 1, done: 1, stopped: 0, spawned: 1, total: 3 },
      peers,
      selectedIndex: 1,
      runtimeFilter: 'all',
    },
    { width, height: 24, color: true, nowMs: now, homeDir },
  );

  assert.equal(frame.flatRows.length, 3);
  const plainLines = frame.lines.map(stripAnsi);
  assert.ok(plainLines.some((l) => l.includes(path.join('~', 'projects', 'api-server'))));
  assert.ok(plainLines.some((l) => l.includes('[codex+]')));

  // Every peer row (starting with '> ' or '  ') must align exactly at width 90 with age flush-right
  const peerLines = plainLines.filter((l) => /^[> ] [*•] \[/.test(l));
  assert.equal(peerLines.length, 3);
  for (const line of peerLines) {
    assert.equal(visualWidth(line), width, `row visual width mismatch: "${line}"`);
    assert.match(line, /\s+\d+[smhd]$/);
  }
});

test('Ownership protection + CLI tui --once / agents --json + spawned close', async (t) => {
  const { root, config, projA } = createIsolatedFixture();
  const server = new BrokerServer({
    config,
    skipNativePidCheck: true,
    convApiFactory: noopConvApi,
  });
  await server.start();
  t.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const attached = await callRpc(
    'peer.register',
    { runtime: 'agy', name: 'my-live-session', origin: 'attached', cwd: projA },
    { config },
  );
  const spawned = await callRpc(
    'peer.spawn',
    { runtime: 'codex', name: 'temp-worker', cwd: projA, mock: true },
    { config },
  );

  // Attached peer cannot be closed destructively without force
  await assert.rejects(
    callRpc('peer.close', { peer_id: attached.peer.peer_id, policy: 'archive' }, { config }),
    (err) => err.code === 'OWNERSHIP_PROTECTED',
  );

  // CLI: pbridge agents --json & pbridge tui --once against isolated env
  const prevHome = process.env.PBRIDGE_HOME;
  const prevClaude = process.env.PBRIDGE_CLAUDE_DIR;
  const prevCodex = process.env.PBRIDGE_CODEX_DIR;
  const prevClaudePeer = process.env.PBRIDGE_CLAUDE_PEER_BIN;
  process.env.PBRIDGE_HOME = config.homeDir;
  process.env.PBRIDGE_CLAUDE_DIR = config.claudeDir;
  process.env.PBRIDGE_CODEX_DIR = config.codexDir;
  process.env.PBRIDGE_CLAUDE_PEER_BIN = config.claudePeerBin;
  t.after(() => {
    if (prevHome === undefined) delete process.env.PBRIDGE_HOME;
    else process.env.PBRIDGE_HOME = prevHome;
    if (prevClaude === undefined) delete process.env.PBRIDGE_CLAUDE_DIR;
    else process.env.PBRIDGE_CLAUDE_DIR = prevClaude;
    if (prevCodex === undefined) delete process.env.PBRIDGE_CODEX_DIR;
    else process.env.PBRIDGE_CODEX_DIR = prevCodex;
    if (prevClaudePeer === undefined) delete process.env.PBRIDGE_CLAUDE_PEER_BIN;
    else process.env.PBRIDGE_CLAUDE_PEER_BIN = prevClaudePeer;
  });

  let captured = '';
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    captured += String(chunk);
    return true;
  };
  try {
    const codeJson = await runCli(['agents', '--all', '--json']);
    assert.equal(codeJson, 0);
    const parsed = JSON.parse(captured);
    assert.ok(parsed.peers.some((p) => p.handle === 'codex:temp-worker' && p.can_close === true));
    assert.ok(parsed.peers.some((p) => p.handle === 'agy:my-live-session' && p.can_close === false));

    captured = '';
    const codeOnce = await runCli(['tui', '--all', '--once', '--width', '96']);
    assert.equal(codeOnce, 0);
    assert.ok(captured.includes(`peer-bridge v${PACKAGE_VERSION}`));
    assert.match(captured, /\[codex\+\]/);
    assert.match(captured, /\[x\] Delete/);
  } finally {
    process.stdout.write = origWrite;
  }

  // Closing the spawned peer succeeds and marks can_close=false in next snapshot
  const closed = await callRpc(
    'peer.close',
    { peer_id: spawned.peer.peer_id, policy: 'archive', reason: 'Closed via pbridge tui' },
    { config },
  );
  assert.equal(closed.action_taken, 'archived');

  const snapAfter = await callRpc('monitor.snapshot', { include_offline: true, include_host: false }, { config });
  const closedRow = snapAfter.peers.find((p) => p.peer_id === spawned.peer.peer_id);
  assert.equal(closedRow.display_state, 'stopped');
  assert.equal(closedRow.can_close, false);

  // Verify standalone discoverHostPeers helper works without a daemon
  const hostOnly = await discoverHostPeers(config, { skipPidCheck: true });
  assert.equal(hostOnly.length, 5);
  const { counts } = mergeAllPeers([], hostOnly);
  assert.equal(counts.total, 5);
});

test('Error display state, full-row selection highlight, compact mode, and workflow.cancel', async (t) => {
  const { root, config, projA } = createIsolatedFixture();
  const server = new BrokerServer({
    config,
    skipNativePidCheck: true,
    convApiFactory: noopConvApi,
  });
  await server.start();
  t.after(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const errPeer = await callRpc(
    'peer.register',
    { runtime: 'codex', name: 'broken', origin: 'spawned', state: 'error', cwd: projA, summary: 'network unreachable' },
    { config },
  );
  const snap = await callRpc('monitor.snapshot', { include_offline: true, include_host: false }, { config });
  assert.equal(snap.counts.error, 1);
  assert.equal(snap.counts.spawned, 1);
  const row = snap.peers.find((p) => p.peer_id === errPeer.peer.peer_id);
  assert.equal(row.display_state, 'error');
  assert.equal(row.can_close, true);

  const frame = renderFrame(
    { daemon: snap.daemon, activeWorkflows: 2, counts: snap.counts, peers: snap.peers, selectedIndex: 0 },
    { width: 96, height: 24, color: true, compact: true },
  );
  assert.ok(frame.lines.length < 12, 'compact mode should avoid excess blank padding');
  assert.match(stripAnsi(frame.lines[0]), /2 workflows/);
  assert.match(stripAnsi(frame.lines[1]), /1 error/);
  const selectedRaw = frame.lines.find((l) => stripAnsi(l).startsWith('> '));
  assert.ok(selectedRaw.includes('\x1b[0m\x1b[48;5;238m'), 'selection highlight must span inner ANSI resets');

  // Verify async fanout validation failure transitions cleanly to failed (never zombie running)
  const badWf = await callRpc('workflow.run', { template: 'fanout-join', async: true }, { config });
  await new Promise((r) => setTimeout(r, 80));
  const badStatus = await callRpc('workflow.get', { workflow_id: badWf.workflow_id }, { config });
  assert.equal(badStatus.status, 'failed');

  // Verify workflow.cancel cleanly cancels an active workflow
  const wf = server.broker.db.insertWorkflow({
    template: 'fanout-join',
    name: 'cancel-me',
    status: 'running',
    spec: {},
    state: { phase: 'fanout' },
  });
  const cancelled = await callRpc('workflow.cancel', { workflow_id: wf.workflow_id }, { config });
  assert.equal(cancelled.status, 'cancelled');
});

test('Single daemon multi-project isolation, scoped routing, cross-project addressing, and per-project TUI', async (t) => {
  const { root, config, projA, projB } = createIsolatedFixture();
  // Create .git marker in projA and a nested package dir to test Git-root project scoping
  fs.mkdirSync(path.join(projA, '.git'), { recursive: true });
  const projASub = path.join(projA, 'packages', 'sub');
  fs.mkdirSync(projASub, { recursive: true });
  fs.mkdirSync(path.join(projB, '.git'), { recursive: true });

  assert.equal(findProjectRoot(projASub), fs.realpathSync.native(projA));
  assert.equal(isSameProjectScope(projASub, projA), true);
  assert.equal(isSameProjectScope(projA, projB), false);

  const server = new BrokerServer({
    config,
    skipNativePidCheck: true,
    convApiFactory: noopConvApi,
  });
  await server.start();

  const origHome = process.env.PBRIDGE_HOME;
  const origClaude = process.env.PBRIDGE_CLAUDE_DIR;
  const origCodex = process.env.PBRIDGE_CODEX_DIR;
  process.env.PBRIDGE_HOME = config.homeDir;
  process.env.PBRIDGE_CLAUDE_DIR = config.claudeDir;
  process.env.PBRIDGE_CODEX_DIR = config.codexDir;

  t.after(async () => {
    if (origHome === undefined) delete process.env.PBRIDGE_HOME;
    else process.env.PBRIDGE_HOME = origHome;
    if (origClaude === undefined) delete process.env.PBRIDGE_CLAUDE_DIR;
    else process.env.PBRIDGE_CLAUDE_DIR = origClaude;
    if (origCodex === undefined) delete process.env.PBRIDGE_CODEX_DIR;
    else process.env.PBRIDGE_CODEX_DIR = origCodex;
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
  });

  // Spawn same runtime+name ("cc:reviewer") in TWO different projects on ONE daemon
  const revA = await callRpc(
    'peer.spawn',
    { runtime: 'cc', name: 'reviewer', cwd: projA, mock: true },
    { config },
  );
  const revB = await callRpc(
    'peer.spawn',
    { runtime: 'cc', name: 'reviewer', cwd: projB, mock: true },
    { config },
  );
  assert.notEqual(revA.peer.peer_id, revB.peer.peer_id);

  // Spawning duplicate cc:reviewer within the SAME project (even from subdir) rejects with DUPLICATE_PEER
  await assert.rejects(
    () => callRpc('peer.spawn', { runtime: 'cc', name: 'reviewer', cwd: projASub, mock: true }, { config }),
    (err) => err.code === 'DUPLICATE_PEER',
  );

  // Also spawn a subdir peer in projA to verify Git-root grouping in peer.list
  const subWorker = await callRpc(
    'peer.spawn',
    { runtime: 'agy', name: 'sub-worker', cwd: projASub, mock: true },
    { config },
  );

  // Scoped routing: cc:reviewer from projA hits revA; from projB hits revB
  const sendA = await callRpc(
    'message.send',
    { to: 'cc:reviewer', body: 'PING_A', cwd: projASub, wait_reply: true },
    { config },
  );
  assert.equal(sendA.to_peer_id, revA.peer.peer_id);

  const sendB = await callRpc(
    'message.send',
    { to: 'cc:reviewer', body: 'PING_B', cwd: projB, wait_reply: true },
    { config },
  );
  assert.equal(sendB.to_peer_id, revB.peer.peer_id);

  // Cross-project explicit addressing (<runtime>:<project>/<name>) from projA reaches projB
  const cross = await callRpc(
    'message.send',
    { to: 'cc:proj-beta/reviewer', body: 'CROSS_TO_B', cwd: projA, wait_reply: true },
    { config },
  );
  assert.equal(cross.to_peer_id, revB.peer.peer_id);

  // Scoped peer.list returns only projA peers (including subdir peer)
  const listA = await callRpc('peer.list', { cwd: projA }, { config });
  assert.ok(listA.peers.some((p) => p.peer_id === revA.peer.peer_id));
  assert.ok(listA.peers.some((p) => p.peer_id === subWorker.peer.peer_id));
  assert.ok(!listA.peers.some((p) => p.peer_id === revB.peer.peer_id));

  // Per-project TUI renders only projA peers and project tag; --all pins projA group on top
  let captured = '';
  const origWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    captured += String(chunk);
    return true;
  };
  try {
    const codeProj = await runCli(['tui', '--cwd', projA, '--once', '--width', '104']);
    assert.equal(codeProj, 0);
    const plainProj = stripAnsi(captured);
    assert.match(plainProj, /\[project: proj-alpha/);
    assert.match(plainProj, /webapp-main/);
    assert.ok(!plainProj.includes('api-server'), 'projB peer must be excluded in projA viewer');
    assert.match(plainProj, /\[p\] Project\/All/);
  } finally {
    process.stdout.write = origWrite;
  }

  // Verify priority ordering in all-projects view puts current project group first
  const allSnap = await callRpc('monitor.snapshot', { include_offline: true, include_host: true }, { config });
  const allFrame = renderFrame(
    {
      daemon: allSnap.daemon,
      activeWorkflows: allSnap.active_workflows,
      counts: allSnap.counts,
      peers: allSnap.peers,
      scopeMode: 'all',
      projectCwd: projB,
      selectedIndex: 0,
    },
    { width: 104, height: 30, color: false, compact: true },
  );
  assert.match(allFrame.lines[0], /\[all projects/);
  assert.equal(allFrame.flatRows[0].cwd && isSameProjectScope(allFrame.flatRows[0].cwd, projB), true);
});

test('Cross-platform Desktop OS config: Windows Named Pipes, POSIX sockets, and dynamic binary resolution', (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pbridge-os-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  // Windows Named Pipe generation (deterministic per homeDir)
  const winCfg = getConfig({ homeDir: 'C:\\Users\\dev\\.peer-bridge', platform: 'win32' });
  assert.match(winCfg.sockPath, /^\\\\\.\\pipe\\peer-bridge-[0-9a-f]{12}$/);
  assert.equal(isNamedPipePath(winCfg.sockPath), true);
  assert.equal(
    defaultSockPath('C:\\Users\\dev\\.peer-bridge', 'win32'),
    defaultSockPath('c:\\users\\dev\\.peer-bridge', 'win32'),
  );

  // Linux / POSIX Unix domain socket
  const linuxCfg = getConfig({ homeDir: '/tmp/pb-linux', platform: 'linux' });
  assert.equal(linuxCfg.sockPath, '/tmp/pb-linux/broker.sock');
  assert.equal(isNamedPipePath(linuxCfg.sockPath), false);

  // Dynamic binary resolution on mock Windows & Linux PATH directories (no hardcoded user paths)
  const winBinDir = path.join(tmpDir, 'win-bin');
  const linuxBinDir = path.join(tmpDir, 'linux-bin');
  fs.mkdirSync(winBinDir, { recursive: true });
  fs.mkdirSync(linuxBinDir, { recursive: true });
  const fakeClaudeCmd = path.join(winBinDir, 'claude.cmd');
  const fakeCodexBin = path.join(linuxBinDir, 'codex');
  fs.writeFileSync(fakeClaudeCmd, '@echo off\r\n');
  fs.writeFileSync(fakeCodexBin, '#!/bin/sh\n');

  const resolvedWin = resolveRuntimeBin('claude', {
    platform: 'win32',
    envPath: winBinDir,
    homeDir: tmpDir,
  });
  assert.equal(resolvedWin, fakeClaudeCmd);

  // linux 의 PATH 구분자는 `:` 다. Windows 의 임시 폴더(C:\...)는 드라이브 문자의 `:` 때문에 linux PATH 에
  // 한 항목으로 적을 수 없으므로, 이 단언은 Windows 가 아닌 OS 에서만 확인한다
  if (process.platform != 'win32') {
    const resolvedLinux = resolveRuntimeBin('codex', {
      platform: 'linux',
      envPath: linuxBinDir,
      homeDir: tmpDir,
    });
    assert.equal(resolvedLinux, fakeCodexBin);
  }

  // Missing binary falls back to bare command name (never hardcoded user home paths)
  const fallbackBin = resolveRuntimeBin('nonexistent-tool-xyz', {
    platform: 'linux',
    envPath: '',
    homeDir: tmpDir,
  });
  assert.equal(fallbackBin, 'nonexistent-tool-xyz');
});

test('Global skill installer: install, custom-skill protection, status, and uninstall', (t) => {
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pbridge-skills-test-'));
  t.after(() => fs.rmSync(fakeHome, { recursive: true, force: true }));

  // Simulate a machine that has ~/.claude and ~/.codex
  fs.mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(fakeHome, '.codex'), { recursive: true });

  // Place a custom user-authored skill in ~/.codex/skills/peer-bridge/SKILL.md (no managed marker)
  const customCodexSkill = path.join(fakeHome, '.codex', 'skills', 'peer-bridge', 'SKILL.md');
  fs.mkdirSync(path.dirname(customCodexSkill), { recursive: true });
  fs.writeFileSync(customCodexSkill, '# Custom User Skill\nDo not overwrite!\n', 'utf8');

  const res = installGlobalSkills({ homeDir: fakeHome });
  assert.equal(res.installed.length, 2); // .agents and .claude
  assert.ok(res.installed.some((p) => p.includes(path.join('.agents', 'skills', 'peer-bridge', 'SKILL.md'))));
  assert.ok(res.installed.some((p) => p.includes(path.join('.claude', 'skills', 'peer-bridge', 'SKILL.md'))));
  assert.equal(res.skipped.length, 1);
  assert.equal(res.skipped[0].reason, 'custom_user_skill');
  assert.equal(fs.readFileSync(customCodexSkill, 'utf8'), '# Custom User Skill\nDo not overwrite!\n');

  const agentsSkill = path.join(fakeHome, '.agents', 'skills', 'peer-bridge', 'SKILL.md');
  assert.ok(fs.readFileSync(agentsSkill, 'utf8').includes(MANAGED_SKILL_MARKER));

  const status = getGlobalSkillsStatus({ homeDir: fakeHome });
  const agentsEntry = status.skills.find((s) => s.runtime === 'agents');
  const codexEntry = status.skills.find((s) => s.runtime === 'codex');
  assert.equal(agentsEntry.installed, true);
  assert.equal(agentsEntry.managed, true);
  assert.equal(codexEntry.installed, true);
  assert.equal(codexEntry.managed, false);

  // Uninstall removes ONLY managed copies and preserves the custom user skill
  const removed = uninstallGlobalSkills({ homeDir: fakeHome });
  assert.equal(removed.removed.length, 2);
  assert.equal(fs.existsSync(agentsSkill), false);
  assert.equal(fs.existsSync(customCodexSkill), true);
});

test('Antigravity host discovery, Claude teams dedup/liveness, and open-session command clipboard copy', async (t) => {
  const { root, config, projA, projB, now } = createIsolatedFixture();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  // 1. Set up isolated Antigravity CLI conversation_summaries.db + presence locks
  const geminiDir = path.join(root, '.gemini');
  const agyCliDir = path.join(geminiDir, 'antigravity-cli');
  const agyPresenceDir = path.join(agyCliDir, 'presence');
  fs.mkdirSync(agyPresenceDir, { recursive: true });

  const dbPath = path.join(agyCliDir, 'conversation_summaries.db');
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE conversation_summaries (
      conversation_id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT "",
      preview TEXT NOT NULL DEFAULT "",
      status TEXT NOT NULL DEFAULT "",
      not_fully_idle NUMERIC NOT NULL DEFAULT 0,
      killed NUMERIC NOT NULL DEFAULT 0,
      workspace_uris TEXT NOT NULL DEFAULT "",
      last_modified_time TEXT NOT NULL DEFAULT "",
      last_user_input_time TEXT NOT NULL DEFAULT "",
      agent_name TEXT NOT NULL DEFAULT "",
      parent_conversation_id TEXT NOT NULL DEFAULT ""
    );
  `);

  const insert = db.prepare(`
    INSERT INTO conversation_summaries (
      conversation_id, title, preview, status, not_fully_idle, killed,
      workspace_uris, last_modified_time, last_user_input_time,
      agent_name, parent_conversation_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const uriA = JSON.stringify([pathToFileURL(projA).href]);
  const uriB = JSON.stringify([pathToFileURL(projB).href]);
  const recentIso = new Date(now - 5_000).toISOString();
  const oldIso = new Date(now - 7_200_000).toISOString();

  // Active running conversation with presence lock
  insert.run(
    '7f4bac68-a5c8-4cca-88ed-66ace988d633',
    '독립뷰어 개선 작업',
    '독립뷰어 개선 작업',
    'CASCADE_RUN_STATUS_RUNNING',
    1,
    0,
    uriA,
    recentIso,
    recentIso,
    '',
    '',
  );
  fs.writeFileSync(path.join(agyPresenceDir, '7f4bac68-a5c8-4cca-88ed-66ace988d633.lock'), '');

  // Open idle conversation with presence lock
  insert.run(
    'a8501e92-6b58-48a6-970e-ffc7ac0e72a9',
    '열려있는 대기 세션',
    '열려있는 대기 세션',
    'CASCADE_RUN_STATUS_IDLE',
    0,
    0,
    uriB,
    recentIso,
    recentIso,
    '',
    '',
  );
  fs.writeFileSync(path.join(agyPresenceDir, 'a8501e92-6b58-48a6-970e-ffc7ac0e72a9.lock'), '');

  // Closed historical conversation (no presence lock)
  insert.run(
    '2b084089-9563-4970-8af2-d92a6890e3fd',
    '종료된 과거 세션',
    '종료된 과거 세션',
    'CASCADE_RUN_STATUS_IDLE',
    0,
    0,
    uriA,
    oldIso,
    oldIso,
    '',
    '',
  );

  // Subagent child conversation (should be filtered out)
  insert.run(
    'da66102a-0000-4000-8000-000000000099',
    'Subagent Research',
    'Subagent Research',
    'CASCADE_RUN_STATUS_IDLE',
    0,
    0,
    uriA,
    recentIso,
    recentIso,
    'research',
    '7f4bac68-a5c8-4cca-88ed-66ace988d633',
  );
  db.close();

  const agyAll = scanAntigravityHostPeers(geminiDir, { skipPidCheck: true, includeStopped: true, nowMs: now });
  assert.equal(agyAll.length, 3);
  const agyWorking = agyAll.find((p) => p.session_id === '7f4bac68-a5c8-4cca-88ed-66ace988d633');
  assert.equal(agyWorking.runtime, 'agy');
  assert.equal(agyWorking.display_state, 'working');
  assert.equal(agyWorking.cwd, projA);
  assert.equal(agyWorking.summary, '독립뷰어 개선 작업');
  assert.equal(agyWorking.can_close, false);

  const agyIdle = agyAll.find((p) => p.session_id === 'a8501e92-6b58-48a6-970e-ffc7ac0e72a9');
  assert.equal(agyIdle.display_state, 'done');
  assert.equal(agyIdle.cwd, projB);

  const agyStopped = agyAll.find((p) => p.session_id === '2b084089-9563-4970-8af2-d92a6890e3fd');
  assert.equal(agyStopped.display_state, 'stopped');

  const agyActiveOnly = scanAntigravityHostPeers(geminiDir, {
    skipPidCheck: true,
    includeStopped: false,
    nowMs: now,
  });
  assert.equal(agyActiveOnly.length, 2);
  assert.ok(!agyActiveOnly.some((p) => p.session_id === '2b084089-9563-4970-8af2-d92a6890e3fd'));

  // 2. Verify Claude teams deduplication (active lead) and stale liveness + member.cwd + leadSessionId
  const dupTeamDir = path.join(config.claudeDir, 'teams', 'session-job11111');
  fs.mkdirSync(dupTeamDir, { recursive: true });
  fs.writeFileSync(
    path.join(dupTeamDir, 'config.json'),
    JSON.stringify({
      name: 'session-job11111',
      leadAgentId: 'team-lead@session-job11111',
      leadSessionId: 'job11111-0000-4000-8000-000000000001',
      leadProcess: { pid: 12345 },
      members: [
        {
          agentId: 'team-lead@session-job11111',
          name: 'team-lead',
          agentType: 'team-lead',
          cwd: projA,
        },
      ],
    }),
  );

  const staleTeamDir = path.join(config.claudeDir, 'teams', 'session-dead9999');
  fs.mkdirSync(staleTeamDir, { recursive: true });
  fs.writeFileSync(
    path.join(staleTeamDir, 'config.json'),
    JSON.stringify({
      name: 'session-dead9999',
      leadAgentId: 'team-lead@session-dead9999',
      leadSessionId: 'dead9999-0000-4000-8000-000000000099',
      leadProcess: { pid: 999999 },
      members: [
        {
          agentId: 'team-lead@session-dead9999',
          name: 'team-lead',
          agentType: 'team-lead',
          cwd: projB,
        },
      ],
    }),
  );

  const ccPeersReal = await scanClaudeHostPeers(config.claudeDir, { skipPidCheck: false, includeStopped: true });
  assert.ok(
    !ccPeersReal.some((p) => p.session_id === 'team-lead@session-job11111'),
    'active lead already emitted from jobs/sessions must not be duplicated as team-lead',
  );
  assert.ok(
    !ccPeersReal.some((p) => p.session_id === 'team-lead@session-dead9999'),
    'exited auto-created session-* team stub must be completely omitted even with includeStopped=true',
  );

  // Verify stopped Claude job with stale needsAsk is classified as stopped (never needs_input)
  const staleAskJobDir = path.join(config.claudeDir, 'jobs', 'job55555');
  fs.mkdirSync(staleAskJobDir, { recursive: true });
  fs.writeFileSync(
    path.join(staleAskJobDir, 'state.json'),
    JSON.stringify({
      state: 'stopped',
      detail: 'stopped',
      name: 'k1538',
      needsAsk: { id: 'ask-1', text: 'stale question' },
      sessionId: 'job55555-0000-4000-8000-000000000005',
      cwd: projB,
      updatedAt: now - 86_400_000,
    }),
  );
  const ccWithStaleAsk = await scanClaudeHostPeers(config.claudeDir, { skipPidCheck: false, includeStopped: true });
  const k1538 = ccWithStaleAsk.find((p) => p.name === 'k1538');
  assert.ok(k1538);
  assert.equal(k1538.display_state, 'stopped');

  // Verify missing transcript & deleted cwd ghost filtering when ~/.claude/projects exists
  const projTranscriptsDir = path.join(config.claudeDir, 'projects', '-proj');
  fs.mkdirSync(projTranscriptsDir, { recursive: true });
  fs.writeFileSync(path.join(projTranscriptsDir, 'job55555-0000-4000-8000-000000000005.jsonl'), '{}\n');
  const purgedJobDir = path.join(config.claudeDir, 'jobs', 'job66666');
  fs.mkdirSync(purgedJobDir, { recursive: true });
  fs.writeFileSync(
    path.join(purgedJobDir, 'state.json'),
    JSON.stringify({
      state: 'stopped',
      detail: 'stopped',
      name: 'purged-job',
      sessionId: 'job66666-0000-4000-8000-000000000006',
      cwd: projB,
      updatedAt: now - 86_400_000,
    }),
  );
  const deletedCwdJobDir = path.join(config.claudeDir, 'jobs', 'job77777');
  fs.mkdirSync(deletedCwdJobDir, { recursive: true });
  fs.writeFileSync(
    path.join(deletedCwdJobDir, 'state.json'),
    JSON.stringify({
      state: 'stopped',
      detail: 'stopped',
      name: 'gone-dir-job',
      sessionId: 'job77777-0000-4000-8000-000000000007',
      cwd: path.join(root, 'deleted-worktree'),
      updatedAt: now - 86_400_000,
    }),
  );
  fs.writeFileSync(path.join(projTranscriptsDir, 'job77777-0000-4000-8000-000000000007.jsonl'), '{}\n');

  const ccFiltered = await scanClaudeHostPeers(config.claudeDir, { skipPidCheck: false, includeStopped: true });
  assert.ok(ccFiltered.some((p) => p.name === 'k1538'), 'stopped job with valid transcript and cwd stays');
  assert.ok(!ccFiltered.some((p) => p.name === 'purged-job'), 'stopped job without transcript must be omitted');
  assert.ok(!ccFiltered.some((p) => p.name === 'gone-dir-job'), 'stopped job with deleted cwd must be omitted');

  // 3. Verify buildOpenSessionCommand across runtimes, paths with spaces, tmux pane, and Windows
  // darwin 용 명령은 POSIX 경로로 확인한다. projA 는 이 시험을 돌리는 OS 의 임시 폴더라, Windows 에서는 `\` · `~` 가 들어가 POSIX 규칙대로 따옴표가 붙는다
  const macCwd = '/Users/dev/proj-alpha';
  assert.equal(
    buildOpenSessionCommand(
      { runtime: 'cc', source: 'claude-job', exec_mode: 'background', job_id: '00ff5a00', cwd: macCwd },
      { platform: 'darwin' },
    ),
    `cd ${macCwd} && claude attach 00ff5a00`,
  );
  assert.equal(
    buildOpenSessionCommand(
      {
        runtime: 'cc',
        source: 'claude-team',
        session_id: 'team-lead@session-dead9999',
        resume_session_id: 'dead9999-0000-4000-8000-000000000099',
        cwd: '/Users/u/Library/Application Support/vmq',
      },
      { platform: 'darwin' },
    ),
    `cd '/Users/u/Library/Application Support/vmq' && claude --resume dead9999-0000-4000-8000-000000000099`,
  );
  assert.equal(
    buildOpenSessionCommand({ ...agyWorking, cwd: macCwd }, { platform: 'darwin' }),
    `cd ${macCwd} && agy --resume 7f4bac68-a5c8-4cca-88ed-66ace988d633`,
  );
  assert.equal(
    buildOpenSessionCommand(
      { runtime: 'codex', session_id: 'cdx99999-1111', cwd: macCwd },
      { platform: 'darwin' },
    ),
    `cd ${macCwd} && codex resume cdx99999-1111`,
  );
  assert.equal(
    buildOpenSessionCommand(
      {
        runtime: 'cc',
        name: 'worker',
        exec_mode: 'pane',
        display_state: 'working',
        tmux_session: 'pbridge',
      },
      { platform: 'darwin' },
    ),
    'tmux attach -t pbridge:cc-worker',
  );
  assert.equal(
    buildOpenSessionCommand(
      { runtime: 'agy', session_id: 'conv-win-1', cwd: 'C:\\My Proj' },
      { platform: 'win32' },
    ),
    'cd /d "C:\\My Proj" && agy --resume conv-win-1',
  );

  // 4. Verify copyTextToClipboard with custom writer & collectMonitorSnapshot open_command exposure
  let copiedText = null;
  const copyRes = copyTextToClipboard('cd /tmp && agy --resume test-id', {
    clipboardWriter: (t) => {
      copiedText = t;
    },
  });
  assert.equal(copyRes.ok, true);
  assert.equal(copiedText, 'cd /tmp && agy --resume test-id');

  const cfgWithGemini = getConfig({
    homeDir: config.homeDir,
    claudeDir: config.claudeDir,
    codexDir: config.codexDir,
    geminiDir,
    claudePeerBin: config.claudePeerBin,
  });
  const snap = await collectMonitorSnapshot(cfgWithGemini, {
    noDaemon: true,
    skipPidCheck: true,
    hideStopped: false,
  });
  const snapAgy = snap.peers.find((p) => p.session_id === '7f4bac68-a5c8-4cca-88ed-66ace988d633');
  assert.ok(snapAgy, 'collectMonitorSnapshot must include discovered agy host peer');
  // 스냅숏은 이 시험을 돌리는 OS 의 규칙으로 명령을 만든다(viewer.mjs 의 buildOpenSessionCommand 기본값). 따옴표 규칙 자체는 위 3번에서 확인했다
  assert.equal(snapAgy.open_command, buildOpenSessionCommand(agyWorking));
  assert.match(snapAgy.open_command, /&& agy --resume 7f4bac68-a5c8-4cca-88ed-66ace988d633$/);

  // 5. Verify sentinel "0001-01-01" / peer-bridge:worker filtering & renderFrame no-overflow guarantee
  assert.equal(formatRelativeAge(0, now), '-');
  assert.equal(formatRelativeAge(978307200000, now), '-');
  assert.equal(formatRelativeAge(now - 900 * 86_400_000, now), '2y');

  const db2 = new DatabaseSync(dbPath);
  db2
    .prepare(
      `INSERT INTO conversation_summaries (
        conversation_id, title, preview, status, not_fully_idle, killed,
        workspace_uris, last_modified_time, last_user_input_time,
        agent_name, parent_conversation_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      '05df901c-681f-4790-8592-f1ca6013d5a5',
      'peer-bridge:worker',
      'peer-bridge:worker',
      'CASCADE_RUN_STATUS_IDLE',
      0,
      0,
      '',
      '0001-01-01 00:00:00+00:00',
      '0001-01-01 00:00:00+00:00',
      '',
      '',
    );
  db2.close();
  const agyAfterSentinel = scanAntigravityHostPeers(geminiDir, {
    skipPidCheck: true,
    includeStopped: true,
    nowMs: now,
  });
  assert.ok(
    !agyAfterSentinel.some((p) => p.session_id === '05df901c-681f-4790-8592-f1ca6013d5a5'),
    'stopped peer-bridge:* ephemeral worker conversations must be filtered out',
  );

  const wideFrame = renderFrame(
    {
      daemon: null,
      activeWorkflows: 0,
      counts: snap.counts,
      peers: snap.peers,
      scopeMode: 'all',
    },
    { width: 90, height: 30, color: false },
  );
  for (const line of wideFrame.lines) {
    assert.ok(visualWidth(stripAnsi(line)) <= 90, `line overflowed 90 cols: ${line}`);
  }

  // 6. Verify deletePeerFromTui deletes host Claude, Antigravity, Codex, and broker peers permanently
  await deletePeerFromTui(snapAgy, { config: cfgWithGemini });
  const afterAgyDel = scanAntigravityHostPeers(geminiDir, {
    skipPidCheck: true,
    includeStopped: true,
    nowMs: now,
  });
  assert.ok(!afterAgyDel.some((p) => p.session_id === snapAgy.session_id), 'agy host peer must be deleted');

  const ccToDelete = snap.peers.find((p) => p.name === 'k1538');
  assert.ok(ccToDelete);
  await deletePeerFromTui(ccToDelete, { config: cfgWithGemini });
  const afterCcDel = await scanClaudeHostPeers(config.claudeDir, { skipPidCheck: false, includeStopped: true });
  assert.ok(!afterCcDel.some((p) => p.name === 'k1538'), 'claude host job must be deleted');

  const codexToDelete = snap.peers.find((p) => p.runtime === 'codex');
  assert.ok(codexToDelete);
  await deletePeerFromTui(codexToDelete, { config: cfgWithGemini });
  const afterCodexDel = scanCodexHostPeers(config.codexDir, { includeStopped: true, nowMs: now });
  assert.equal(afterCodexDel.length, 0, 'codex host rollout must be deleted');

  // Verify spawned broker peer deletion via daemon removes it from collectMonitorSnapshot even with hideStopped=false
  const brokerSrv = new BrokerServer({
    config: cfgWithGemini,
    skipNativePidCheck: true,
    convApiFactory: noopConvApi,
  });
  await brokerSrv.start();
  try {
    const spawned = await callRpc(
      'peer.spawn',
      { runtime: 'codex', name: 'del-worker', mode: 'headless', cwd: projA, mock: true },
      { config: cfgWithGemini },
    );
    const snapBefore = await collectMonitorSnapshot(cfgWithGemini, { hideStopped: false });
    const spawnedRow = snapBefore.peers.find((p) => p.peer_id === spawned.peer.peer_id);
    assert.ok(spawnedRow);
    await deletePeerFromTui(spawnedRow, { config: cfgWithGemini });
    const snapAfter = await collectMonitorSnapshot(cfgWithGemini, { hideStopped: false });
    assert.ok(
      !snapAfter.peers.some((p) => p.peer_id === spawned.peer.peer_id),
      'deleted broker peer must disappear even when hideStopped=false',
    );
  } finally {
    await brokerSrv.stop();
  }
});
