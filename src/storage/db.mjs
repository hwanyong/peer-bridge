import { DatabaseSync } from 'node:sqlite';
import { ensureHomeDir } from '../config.mjs';
import { isSameProjectScope } from '../project.mjs';
import { makeHandle, makeId, nowIso } from '../protocol.mjs';
import fs from 'node:fs'
import path from 'node:path';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS peers (
  peer_id TEXT PRIMARY KEY,
  runtime TEXT NOT NULL,
  name TEXT NOT NULL,
  session_id TEXT,
  origin TEXT NOT NULL,
  spawned_by TEXT,
  exec_mode TEXT NOT NULL,
  state TEXT NOT NULL,
  cwd TEXT,
  model TEXT,
  pid INTEGER,
  pane_id TEXT,
  ls_address TEXT,
  csrf_token TEXT,
  project_id TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  closed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_peers_runtime_name ON peers(runtime, name);
CREATE INDEX IF NOT EXISTS idx_peers_session_id ON peers(session_id);
CREATE INDEX IF NOT EXISTS idx_peers_state ON peers(state);

CREATE TABLE IF NOT EXISTS messages (
  msg_id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL,
  from_peer_id TEXT,
  from_runtime TEXT,
  from_name TEXT,
  to_raw TEXT NOT NULL,
  to_peer_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  reply_expected INTEGER NOT NULL,
  hop_count INTEGER NOT NULL,
  max_hops INTEGER NOT NULL,
  delivery_mode TEXT NOT NULL,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_senders (
  msg_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  FOREIGN KEY (msg_id) REFERENCES messages(msg_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_to ON messages(to_peer_id, status, created_at);

CREATE TABLE IF NOT EXISTS deliveries (
  delivery_id TEXT PRIMARY KEY,
  msg_id TEXT NOT NULL,
  peer_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  error TEXT,
  response_excerpt TEXT,
  created_at TEXT NOT NULL,
  delivered_at TEXT,
  FOREIGN KEY (msg_id) REFERENCES messages(msg_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_deliveries_peer_status ON deliveries(peer_id, status);
CREATE INDEX IF NOT EXISTS idx_deliveries_msg ON deliveries(msg_id);

CREATE TABLE IF NOT EXISTS thread_state (
  thread_id TEXT PRIMARY KEY,
  last_hop INTEGER NOT NULL,
  max_hops INTEGER NOT NULL,
  no_reply_from_peer TEXT,
  blocked_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  request_id TEXT PRIMARY KEY,
  workflow_id TEXT,
  step_key TEXT,
  thread_id TEXT NOT NULL,
  msg_id TEXT,
  from_handle TEXT,
  callback_to TEXT,
  to_peer_id TEXT NOT NULL,
  to_handle TEXT NOT NULL,
  cwd TEXT,
  title TEXT,
  body TEXT NOT NULL,
  expected_artifacts_json TEXT,
  acceptance_criteria_json TEXT,
  require_artifacts INTEGER NOT NULL DEFAULT 0,
  notify_on_finish INTEGER NOT NULL DEFAULT 1,
  callback_sent INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  result_summary TEXT,
  artifact_report_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_workflow ON tasks(workflow_id);
CREATE INDEX IF NOT EXISTS idx_tasks_to_status ON tasks(to_peer_id, status);

CREATE TABLE IF NOT EXISTS workflows (
  workflow_id TEXT PRIMARY KEY,
  template TEXT NOT NULL,
  name TEXT,
  status TEXT NOT NULL,
  coordinator_handle TEXT,
  spec_json TEXT NOT NULL,
  state_json TEXT NOT NULL,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflows_status ON workflows(status, created_at);
`;

// 등록한 세션의 handle. pbridged 를 거치지 않는 card launch 가 자기를 실행한 세션의 이름을 읽는다. 파일을 만들거나 고치지 않고,
// 읽지 못하면 null 이다
export const readSessionHandle = (dbPath, sessionId) => {
  if (!fs.existsSync(dbPath)) return null
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    const row = db.prepare('SELECT runtime, name FROM peers WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1').get(sessionId)
    db.close()
    return row ? makeHandle(row) : null
  } catch {
    return null
  }
}

function parseJsonSafe(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function deserializeTask(row) {
  if (!row) return null;
  return {
    request_id: row.request_id,
    workflow_id: row.workflow_id || null,
    step_key: row.step_key || null,
    thread_id: row.thread_id,
    msg_id: row.msg_id || null,
    from_handle: row.from_handle || null,
    callback_to: row.callback_to || null,
    to_peer_id: row.to_peer_id,
    to_handle: row.to_handle,
    cwd: row.cwd || null,
    title: row.title || null,
    body: row.body,
    expected_artifacts: parseJsonSafe(row.expected_artifacts_json, []),
    acceptance_criteria: parseJsonSafe(row.acceptance_criteria_json, []),
    require_artifacts: Boolean(row.require_artifacts),
    notify_on_finish: Boolean(row.notify_on_finish),
    callback_sent: Boolean(row.callback_sent),
    status: row.status,
    result_summary: row.result_summary || null,
    artifact_report: parseJsonSafe(row.artifact_report_json, null),
    error: row.error || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at || null,
  };
}

function deserializeWorkflow(row) {
  if (!row) return null;
  return {
    workflow_id: row.workflow_id,
    template: row.template,
    name: row.name || null,
    status: row.status,
    coordinator_handle: row.coordinator_handle || null,
    spec: parseJsonSafe(row.spec_json, {}),
    state: parseJsonSafe(row.state_json, {}),
    result: parseJsonSafe(row.result_json, null),
    error: row.error || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at || null,
  };
}

function deserializePeer(row) {
  if (!row) return null;
  let metadata = {};
  if (row.metadata_json) {
    try {
      metadata = JSON.parse(row.metadata_json);
    } catch {
      metadata = {};
    }
  }
  const peer = {
    peer_id: row.peer_id,
    handle: makeHandle(row),
    runtime: row.runtime,
    name: row.name,
    session_id: row.session_id || null,
    origin: row.origin,
    spawned_by: row.spawned_by || null,
    exec_mode: row.exec_mode,
    state: row.state,
    cwd: row.cwd || null,
    model: row.model || null,
    pid: row.pid ?? null,
    pane_id: row.pane_id || null,
    ls_address: row.ls_address || null,
    csrf_token: row.csrf_token || null,
    project_id: row.project_id || null,
    metadata,
    created_at: row.created_at,
    updated_at: row.updated_at,
    closed_at: row.closed_at || null,
  };
  return peer;
}

export function sanitizePeerForClient(peer) {
  if (!peer) return null;
  const { csrf_token: _secret, ...pub } = peer;
  return { ...pub, has_ls_credentials: Boolean(peer.ls_address && peer.csrf_token) };
}

export class StateDB {
  constructor(dbPath) {
    ensureHomeDir(path.dirname(dbPath));
    this.dbPath = dbPath;
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA_SQL);
  }

  close() {
    this.db.close();
  }

  upsertPeer(input) {
    const ts = nowIso();
    let existing = null;
    if (input.peer_id) {
      existing = this.getPeer(input.peer_id);
    } else if (input.session_id) {
      existing = this.getPeerBySession(input.runtime, input.session_id);
    } else if (input.runtime && input.name) {
      existing = this.getActivePeerByName(input.runtime, input.name, input.cwd || null);
    }

    const peerId = existing?.peer_id || input.peer_id || makeId('peer');
    const createdAt = existing?.created_at || ts;
    const mergedMeta = { ...(existing?.metadata || {}), ...(input.metadata || {}) };

    const row = {
      peer_id: peerId,
      runtime: input.runtime || existing?.runtime,
      name: input.name || existing?.name || peerId.slice(0, 12),
      session_id: input.session_id ?? existing?.session_id ?? null,
      origin: input.origin || existing?.origin || 'attached',
      spawned_by: input.spawned_by ?? existing?.spawned_by ?? null,
      exec_mode: input.exec_mode || existing?.exec_mode || 'interactive',
      state: input.state || existing?.state || 'idle',
      cwd: input.cwd ?? existing?.cwd ?? null,
      model: input.model ?? existing?.model ?? null,
      pid: input.pid ?? existing?.pid ?? null,
      pane_id: input.pane_id ?? existing?.pane_id ?? null,
      ls_address: input.ls_address ?? existing?.ls_address ?? null,
      csrf_token: input.csrf_token ?? existing?.csrf_token ?? null,
      project_id: input.project_id ?? existing?.project_id ?? null,
      metadata_json: JSON.stringify(mergedMeta),
      created_at: createdAt,
      updated_at: ts,
      closed_at: input.closed_at ?? (['archived', 'closed', 'deleted', 'detached'].includes(input.state) ? ts : null),
    };

    const stmt = this.db.prepare(`
      INSERT INTO peers (
        peer_id, runtime, name, session_id, origin, spawned_by, exec_mode, state,
        cwd, model, pid, pane_id, ls_address, csrf_token, project_id, metadata_json,
        created_at, updated_at, closed_at
      ) VALUES (
        $peer_id, $runtime, $name, $session_id, $origin, $spawned_by, $exec_mode, $state,
        $cwd, $model, $pid, $pane_id, $ls_address, $csrf_token, $project_id, $metadata_json,
        $created_at, $updated_at, $closed_at
      )
      ON CONFLICT(peer_id) DO UPDATE SET
        runtime = excluded.runtime,
        name = excluded.name,
        session_id = excluded.session_id,
        origin = excluded.origin,
        spawned_by = excluded.spawned_by,
        exec_mode = excluded.exec_mode,
        state = excluded.state,
        cwd = excluded.cwd,
        model = excluded.model,
        pid = excluded.pid,
        pane_id = excluded.pane_id,
        ls_address = excluded.ls_address,
        csrf_token = excluded.csrf_token,
        project_id = excluded.project_id,
        metadata_json = excluded.metadata_json,
        updated_at = excluded.updated_at,
        closed_at = excluded.closed_at
    `);
    stmt.run(row);
    return this.getPeer(peerId);
  }

  getPeer(peerId) {
    const row = this.db.prepare('SELECT * FROM peers WHERE peer_id = ?').get(peerId);
    return deserializePeer(row);
  }

  getPeerBySession(runtime, sessionId) {
    if (!sessionId) return null;
    const row = runtime
      ? this.db
          .prepare('SELECT * FROM peers WHERE runtime = ? AND session_id = ? ORDER BY updated_at DESC LIMIT 1')
          .get(runtime, sessionId)
      : this.db
          .prepare('SELECT * FROM peers WHERE session_id = ? ORDER BY updated_at DESC LIMIT 1')
          .get(sessionId);
    return deserializePeer(row);
  }

  getActivePeersByName(runtime, name) {
    const rows = this.db
      .prepare(
        `SELECT * FROM peers
         WHERE runtime = ? AND name = ? AND state NOT IN ('archived', 'closed', 'deleted', 'detached')
         ORDER BY updated_at DESC`,
      )
      .all(runtime, name);
    return rows.map(deserializePeer);
  }

  getActivePeerByName(runtime, name, cwd = null) {
    const peers = this.getActivePeersByName(runtime, name);
    if (peers.length === 0) return null;
    if (!cwd) return peers[0];
    return peers.find((p) => p.cwd && isSameProjectScope(p.cwd, cwd)) || null;
  }

  listPeers({ runtime = null, includeOffline = false } = {}) {
    const clauses = [];
    const params = [];
    if (runtime && runtime !== 'all') {
      clauses.push('runtime = ?');
      params.push(runtime);
    }
    if (!includeOffline) {
      clauses.push(`state IN ('starting', 'idle', 'busy', 'waiting')`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM peers ${where} ORDER BY created_at ASC`)
      .all(...params);
    return rows.map(deserializePeer);
  }

  updatePeerState(peerId, state, extra = {}) {
    const existing = this.getPeer(peerId);
    if (!existing) return null;
    return this.upsertPeer({ ...existing, ...extra, peer_id: peerId, state });
  }

  getThreadState(threadId) {
    return this.db.prepare('SELECT * FROM thread_state WHERE thread_id = ?').get(threadId) || null;
  }

  upsertThreadState({ thread_id, last_hop, max_hops, no_reply_from_peer = null, blocked_reason = null }) {
    const ts = nowIso();
    this.db
      .prepare(`
        INSERT INTO thread_state (thread_id, last_hop, max_hops, no_reply_from_peer, blocked_reason, updated_at)
        VALUES ($thread_id, $last_hop, $max_hops, $no_reply_from_peer, $blocked_reason, $updated_at)
        ON CONFLICT(thread_id) DO UPDATE SET
          last_hop = excluded.last_hop,
          max_hops = excluded.max_hops,
          no_reply_from_peer = excluded.no_reply_from_peer,
          blocked_reason = excluded.blocked_reason,
          updated_at = excluded.updated_at
      `)
      .run({ thread_id, last_hop, max_hops, no_reply_from_peer, blocked_reason, updated_at: ts });
    return this.getThreadState(thread_id);
  }

  insertMessage(msg) {
    const ts = msg.created_at || nowIso();
    const record = {
      msg_id: msg.msg_id || makeId('msg'),
      thread_id: msg.thread_id || makeId('thr'),
      from_peer_id: msg.from_peer_id || null,
      from_runtime: msg.from_runtime || null,
      from_name: msg.from_name || null,
      to_raw: msg.to_raw,
      to_peer_id: msg.to_peer_id,
      kind: msg.kind || 'prompt',
      body: msg.body,
      reply_expected: msg.reply_expected ? 1 : 0,
      hop_count: msg.hop_count,
      max_hops: msg.max_hops,
      delivery_mode: msg.delivery_mode || 'immediate',
      status: msg.status || 'queued',
      error: msg.error || null,
      created_at: ts,
    };
    this.db
      .prepare(`
        INSERT INTO messages (
          msg_id, thread_id, from_peer_id, from_runtime, from_name,
          to_raw, to_peer_id, kind, body, reply_expected, hop_count, max_hops,
          delivery_mode, status, error, created_at
        ) VALUES (
          $msg_id, $thread_id, $from_peer_id, $from_runtime, $from_name,
          $to_raw, $to_peer_id, $kind, $body, $reply_expected, $hop_count, $max_hops,
          $delivery_mode, $status, $error, $created_at
        )
      `)
      .run(record);
    return { ...record, reply_expected: Boolean(record.reply_expected) };
  }

  getMessage(msgId) {
    const row = this.db.prepare('SELECT * FROM messages WHERE msg_id = ?').get(msgId)
    return row ? { ...row, reply_expected: Boolean(row.reply_expected) } : null
  }

  // runtime · name 이 보낸 메시지가 있는가. threadId 를 주면 그 스레드에서, toPeerId 를 주면 그 peer 에게 since 뒤로
  // 답을 바라고(reply_expected) 보낸 것에서 찾는다
  hasMessageFrom({ runtime, name, threadId = null, toPeerId = null, since = '' }) {
    if (threadId) {
      return Boolean(
        this.db
          .prepare('SELECT 1 FROM messages WHERE thread_id = ? AND from_runtime = ? AND from_name = ? LIMIT 1')
          .get(threadId, runtime, name),
      )
    }
    if (!toPeerId) return false
    return Boolean(
      this.db
        .prepare(
          'SELECT 1 FROM messages WHERE to_peer_id = ? AND from_runtime = ? AND from_name = ? AND reply_expected = 1 AND created_at > ? LIMIT 1',
        )
        .get(toPeerId, runtime, name, since),
    )
  }

  // 그 peer 가 보낸 메시지를 받은 쪽의 to_peer_id. 루프 가드가 막은 메시지는 넣지 않는다
  listRecipients(peerId) {
    return this.db
      .prepare("SELECT DISTINCT to_peer_id FROM messages WHERE from_peer_id = ? AND status != 'blocked'")
      .all(peerId)
      .map((row) => row.to_peer_id)
  }

  // 등록한 컴퓨터로 보낼 메시지 가운데 그 상태인 것을 오래된 순서로 낸다. 그 메시지의 to_peer_id 는 runtime:name@컴퓨터 다.
  // 컴퓨터 이름에는 LIKE 의 와일드카드 글자(% · _)가 들어갈 수 없다(remote/registry.mjs 의 REMOTE_NAME)
  listRemoteMessages(remoteName, status) {
    return this.db
      .prepare('SELECT * FROM messages WHERE status = ? AND to_peer_id LIKE ? ORDER BY created_at ASC, rowid ASC')
      .all(status, `%:%@${remoteName}`)
      .map((row) => ({ ...row, reply_expected: Boolean(row.reply_expected) }))
  }

  // 보관한 답장을 보낸 세션(session/caller.mjs). 다시 연결해 보낼 때 그 세션의 caller 를 함께 보낸다
  insertMessageSender(msgId, sessionId) {
    this.db.prepare('INSERT OR REPLACE INTO message_senders (msg_id, session_id) VALUES (?, ?)').run(msgId, sessionId)
  }

  getMessageSender(msgId) {
    return this.db.prepare('SELECT session_id FROM message_senders WHERE msg_id = ?').get(msgId)?.session_id ?? null
  }

  updateMessageStatus(msgId, status, error = null) {
    this.db
      .prepare('UPDATE messages SET status = ?, error = ? WHERE msg_id = ?')
      .run(status, error, msgId);
  }

  insertDelivery({ msg_id, peer_id, channel, status = 'queued', attempt = 1, error = null, response_excerpt = null }) {
    const ts = nowIso();
    const delivery_id = makeId('dlv');
    const delivered_at = status === 'delivered' ? ts : null;
    this.db
      .prepare(`
        INSERT INTO deliveries (
          delivery_id, msg_id, peer_id, channel, status, attempt, error, response_excerpt, created_at, delivered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(delivery_id, msg_id, peer_id, channel, status, attempt, error, response_excerpt, ts, delivered_at);
    return { delivery_id, msg_id, peer_id, channel, status, attempt, error, response_excerpt, created_at: ts, delivered_at };
  }

  claimPendingMessages(peerId, limit = 20) {
    const rows = this.db
      .prepare(`
        SELECT * FROM messages
        WHERE to_peer_id = ? AND status = 'queued'
        ORDER BY created_at ASC
        LIMIT ?
      `)
      .all(peerId, limit);
    return rows.map((r) => ({ ...r, reply_expected: Boolean(r.reply_expected) }));
  }

  tailLogs({ threadId = null, peerId = null, limit = 20 } = {}) {
    const clauses = [];
    const params = [];
    if (threadId) {
      clauses.push('m.thread_id = ?');
      params.push(threadId);
    }
    if (peerId) {
      clauses.push('(m.to_peer_id = ? OR m.from_peer_id = ?)');
      params.push(peerId, peerId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.max(1, Math.min(200, Number(limit) || 20)));
    const rows = this.db
      .prepare(`
        SELECT
          m.*,
          (SELECT d.channel FROM deliveries d WHERE d.msg_id = m.msg_id ORDER BY d.created_at DESC LIMIT 1) AS last_channel,
          (SELECT d.status FROM deliveries d WHERE d.msg_id = m.msg_id ORDER BY d.created_at DESC LIMIT 1) AS last_delivery_status,
          (SELECT d.delivered_at FROM deliveries d WHERE d.msg_id = m.msg_id ORDER BY d.created_at DESC LIMIT 1) AS delivered_at
        FROM messages m
        ${where}
        ORDER BY m.created_at DESC
        LIMIT ?
      `)
      .all(...params);
    return rows.reverse().map((r) => ({ ...r, reply_expected: Boolean(r.reply_expected) }));
  }

  insertTask(task) {
    const now = nowIso();
    const requestId = task.request_id || makeId('req');
    this.db
      .prepare(`
        INSERT INTO tasks (
          request_id, workflow_id, step_key, thread_id, msg_id,
          from_handle, callback_to, to_peer_id, to_handle, cwd,
          title, body, expected_artifacts_json, acceptance_criteria_json,
          require_artifacts, notify_on_finish, callback_sent,
          status, result_summary, artifact_report_json, error,
          created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        requestId,
        task.workflow_id || null,
        task.step_key || null,
        task.thread_id,
        task.msg_id || null,
        task.from_handle || null,
        task.callback_to || null,
        task.to_peer_id,
        task.to_handle,
        task.cwd || null,
        task.title || null,
        task.body,
        JSON.stringify(task.expected_artifacts || []),
        JSON.stringify(task.acceptance_criteria || []),
        task.require_artifacts ? 1 : 0,
        task.notify_on_finish === false ? 0 : 1,
        task.callback_sent ? 1 : 0,
        task.status || 'pending',
        task.result_summary || null,
        task.artifact_report ? JSON.stringify(task.artifact_report) : null,
        task.error || null,
        now,
        now,
        task.completed_at || null,
      );
    return this.getTask(requestId);
  }

  getTask(requestId) {
    const row = this.db.prepare('SELECT * FROM tasks WHERE request_id = ?').get(requestId);
    return deserializeTask(row);
  }

  getTaskByMsgId(msgId) {
    if (!msgId) return null;
    const row = this.db.prepare('SELECT * FROM tasks WHERE msg_id = ?').get(msgId);
    return deserializeTask(row);
  }

  updateTask(requestId, patch = {}) {
    const existing = this.getTask(requestId);
    if (!existing) return null;
    const now = nowIso();
    const nextStatus = patch.status ?? existing.status;
    const isTerminal = ['completed', 'failed', 'cancelled'].includes(nextStatus);
    const completedAt =
      patch.completed_at !== undefined
        ? patch.completed_at
        : isTerminal && !existing.completed_at
          ? now
          : existing.completed_at;
    this.db
      .prepare(`
        UPDATE tasks SET
          msg_id = ?,
          status = ?,
          result_summary = ?,
          artifact_report_json = ?,
          error = ?,
          callback_sent = ?,
          updated_at = ?,
          completed_at = ?
        WHERE request_id = ?
      `)
      .run(
        patch.msg_id !== undefined ? patch.msg_id : existing.msg_id,
        nextStatus,
        patch.result_summary !== undefined ? patch.result_summary : existing.result_summary,
        patch.artifact_report !== undefined
          ? patch.artifact_report
            ? JSON.stringify(patch.artifact_report)
            : null
          : existing.artifact_report
            ? JSON.stringify(existing.artifact_report)
            : null,
        patch.error !== undefined ? patch.error : existing.error,
        patch.callback_sent !== undefined ? (patch.callback_sent ? 1 : 0) : existing.callback_sent ? 1 : 0,
        now,
        completedAt,
        requestId,
      );
    return this.getTask(requestId);
  }

  listTasks({ workflowId = null, status = null, toPeerId = null, limit = 50 } = {}) {
    const clauses = [];
    const params = [];
    if (workflowId) {
      clauses.push('workflow_id = ?');
      params.push(workflowId);
    }
    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }
    if (toPeerId) {
      clauses.push('to_peer_id = ?');
      params.push(toPeerId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.max(1, Math.min(200, Number(limit) || 50)));
    const rows = this.db
      .prepare(`SELECT * FROM tasks ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map(deserializeTask);
  }

  insertWorkflow(wf) {
    const now = nowIso();
    const workflowId = wf.workflow_id || makeId('wf');
    this.db
      .prepare(`
        INSERT INTO workflows (
          workflow_id, template, name, status, coordinator_handle,
          spec_json, state_json, result_json, error,
          created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        workflowId,
        wf.template,
        wf.name || null,
        wf.status || 'running',
        wf.coordinator_handle || null,
        JSON.stringify(wf.spec || {}),
        JSON.stringify(wf.state || {}),
        wf.result ? JSON.stringify(wf.result) : null,
        wf.error || null,
        now,
        now,
        wf.completed_at || null,
      );
    return this.getWorkflow(workflowId);
  }

  getWorkflow(workflowId) {
    const row = this.db.prepare('SELECT * FROM workflows WHERE workflow_id = ?').get(workflowId);
    return deserializeWorkflow(row);
  }

  updateWorkflow(workflowId, patch = {}) {
    const existing = this.getWorkflow(workflowId);
    if (!existing) return null;
    const now = nowIso();
    const nextStatus = patch.status ?? existing.status;
    const isTerminal = ['completed', 'failed', 'cancelled'].includes(nextStatus);
    const completedAt =
      patch.completed_at !== undefined
        ? patch.completed_at
        : isTerminal && !existing.completed_at
          ? now
          : existing.completed_at;
    this.db
      .prepare(`
        UPDATE workflows SET
          status = ?,
          state_json = ?,
          result_json = ?,
          error = ?,
          updated_at = ?,
          completed_at = ?
        WHERE workflow_id = ?
      `)
      .run(
        nextStatus,
        JSON.stringify(patch.state !== undefined ? patch.state : existing.state),
        patch.result !== undefined
          ? patch.result
            ? JSON.stringify(patch.result)
            : null
          : existing.result
            ? JSON.stringify(existing.result)
            : null,
        patch.error !== undefined ? patch.error : existing.error,
        now,
        completedAt,
        workflowId,
      );
    return this.getWorkflow(workflowId);
  }

  listWorkflows({ status = null, template = null, limit = 50 } = {}) {
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push('status = ?');
      params.push(status);
    }
    if (template) {
      clauses.push('template = ?');
      params.push(template);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.max(1, Math.min(200, Number(limit) || 50)));
    const rows = this.db
      .prepare(`SELECT * FROM workflows ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...params);
    return rows.map(deserializeWorkflow);
  }
}
