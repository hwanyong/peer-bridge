import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PBRIDGE_BIN = path.resolve(process.cwd(), 'bin/pbridge.mjs');

test('Live E2E: detached pbridged + real agy & cc headless workers + cross-runtime messaging + cleanup', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pbridge-e2e-'));
  const homeDir = path.join(root, 'home');
  const claudeDir = path.join(root, 'claude');
  fs.mkdirSync(claudeDir, { recursive: true });

  const env = {
    ...process.env,
    PBRIDGE_HOME: homeDir,
    PBRIDGE_CLAUDE_DIR: claudeDir,
  };

  const cli = async (args) => {
    const { stdout } = await execFileAsync(process.execPath, [PBRIDGE_BIN, ...args], {
      env,
      timeout: 180_000,
    });
    return JSON.parse(stdout);
  };

  let agyConvId = null;

  try {
    // 1. Start real detached pbridged
    const started = await cli(['daemon', 'start', '--json']);
    assert.ok(started.pid > 0);

    // 2. Spawn real Antigravity headless worker (bound via ConversationService/CreateConversation)
    const agySpawn = await cli([
      'spawn',
      'agy',
      '--name',
      'e2e-agy',
      '--model',
      'flash',
      '-p',
      'Remember secret token PB_E2E_771. Reply ONLY with READY_AGY.',
      '--json',
    ]);
    assert.equal(agySpawn.peer.handle, 'agy:e2e-agy');
    assert.equal(agySpawn.peer.origin, 'spawned');
    assert.ok(agySpawn.peer.session_id, 'Antigravity conversation_id should be bound');
    agyConvId = agySpawn.peer.session_id;
    assert.match(agySpawn.initial_result.response, /READY_AGY/);

    // 3. Spawn real Claude Code headless worker (Haiku for speed)
    const ccSpawn = await cli([
      'spawn',
      'cc',
      '--name',
      'e2e-cc',
      '--model',
      'haiku',
      '-p',
      'Reply ONLY with READY_CC.',
      '--json',
    ]);
    assert.equal(ccSpawn.peer.handle, 'cc:e2e-cc');
    assert.equal(ccSpawn.peer.origin, 'spawned');
    assert.ok(ccSpawn.peer.session_id, 'Claude Code session_id should be captured');
    assert.match(ccSpawn.initial_result.response, /READY_CC/);

    // 4. Cross-runtime message: cc:e2e-cc -> agy:e2e-agy (verifies warm turn memory & XML framing)
    const toAgy = await cli([
      'send',
      'agy:e2e-agy',
      'What is the secret token you remembered? Reply ONLY with the token.',
      '--from',
      'cc:e2e-cc',
      '--wait-reply',
      '--json',
    ]);
    assert.equal(toAgy.delivery_status, 'delivered');
    assert.match(toAgy.worker_result.response, /PB_E2E_771/);

    // 5. Cross-runtime reply on same thread: agy:e2e-agy -> cc:e2e-cc with --no-reply
    const toCc = await cli([
      'send',
      'cc:e2e-cc',
      `Received token ${toAgy.worker_result.response.trim()}. Confirm by replying ONLY with CONFIRMED_PB_E2E_771.`,
      '--from',
      'agy:e2e-agy',
      '--thread',
      toAgy.thread_id,
      '--no-reply',
      '--wait-reply',
      '--json',
    ]);
    assert.equal(toCc.delivery_status, 'delivered');
    assert.equal(toCc.hop_count, 2);
    assert.match(toCc.worker_result.response, /CONFIRMED_PB_E2E_771/);

    // 6. Verify audit logs & peer list
    const peers = await cli(['peers', '--json']);
    assert.equal(peers.peers.length, 2);
    const logs = await cli(['logs', '--thread', toAgy.thread_id, '--json']);
    assert.equal(logs.count, 2);

    // 7. Close both workers cleanly (archive then delete agy conv so zero leftover test convs remain)
    const agyArchived = await cli(['close', 'agy:e2e-agy', '--archive', '--json']);
    assert.equal(agyArchived.action_taken, 'archived');
    if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
      assert.equal(agyArchived.conversation_action, 'archived');
      const agyDeleted = await cli(['close', 'agy:e2e-agy', '--delete', '--json']);
      assert.equal(agyDeleted.conversation_action, 'deleted');
    }

    const ccClosed = await cli(['close', 'cc:e2e-cc', '--graceful', '--json']);
    assert.equal(ccClosed.action_taken, 'closed');
  } finally {
    await execFileAsync(process.execPath, [PBRIDGE_BIN, 'daemon', 'stop'], { env }).catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
  }
});
