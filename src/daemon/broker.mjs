import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url'
import { getConfig, isProcessAlive } from '../config.mjs';
import { isSameProjectScope } from '../project.mjs';
import {
  CLOSE_POLICIES,
  CODEX_PROVIDER_ID,
  codexProfileProblem,
  EFFORT_VALUE,
  EXEC_MODES,
  LINK_VERSION,
  MESSAGE_KINDS,
  ORIGINS,
  PROTOCOL_VERSION,
  RUNTIMES,
  RpcError,
  TASK_STATUSES,
  cleanSummary,
  formatPeerMessageXml,
  formatTaskCallbackXml,
  makeHandle,
  makeId,
  nowIso,
  parseAddress,
  resolveAgyModels,
  verifyArtifacts,
} from '../protocol.mjs';
import { stopCard } from '../card/service.mjs'
import { cardsDir, findCard, listCardStates, readLog, readState } from '../card/store.mjs'
import { CardWatcher } from '../card/watcher.mjs'
import { StateDB, sanitizePeerForClient } from '../storage/db.mjs';
import { ConversationApi } from '../runtime/conv-api.mjs';
import { scanNativeClaudePeers } from '../runtime/native-claude.mjs';
import { attachCardSessions, discoverHostPeers, failedCardRows, mergeAllPeers } from '../runtime/host-discovery.mjs';
import { MockStreamWorker, createHeadlessWorker } from '../runtime/workers.mjs';
import { attachOpenCommands } from '../runtime/open-command.mjs'
import { closePane, openPane } from '../runtime/panes.mjs';
import { WorkflowOrchestrator } from '../orchestrator/workflows.mjs';
import { codexSessionArgs } from '../adapters/codex/session-args.mjs'
import { createChild, describeNarrowed, readCaller, readTarget } from '../session/caller.mjs'
import { assertSessionAllowed, readAllow, readAsk } from '../session/permission.mjs'
import { assertSessionKey, cleanSessions, endSession, isSessionKey, readSession, writeSession } from '../session/store.mjs'
import { PACKAGE_VERSION } from '../version.mjs'
import { Approvals } from './approvals.mjs'
import { resolveTarget } from './resolver.mjs';

const PBRIDGE_BIN = fileURLToPath(new URL('../../bin/pbridge.mjs', import.meta.url))

// peer.spawn 의 settings: cc 를 띄울 때 `claude --settings` 로 넘기는 설정 파일의 절대 경로.
// 띄우기 전에 파일이 JSON 객체인지 확인해, 잘못된 경로는 워커 첫 턴이 아니라 spawn 에서 실패하게 한다.
function readCodexModelProvider(value, runtime) {
  if (value === undefined || value === null || value === '') return null;
  if (runtime !== 'codex') {
    throw new RpcError('INVALID_PARAMS', `"provider" is only for runtime "codex", got "${runtime}"`);
  }
  if (typeof value !== 'string' || !CODEX_PROVIDER_ID.test(value)) {
    throw new RpcError('INVALID_PARAMS', `"provider" must be a codex model provider id (letters, digits, "_" or "-"), got ${JSON.stringify(value)}`);
  }
  return value;
}

// peer.spawn 의 effort: agy · cc 는 --effort <값>, codex 는 -c model_reasoning_effort=<값> 으로 넘긴다.
// 값이 그 CLI 가 받지 않는 것이면 첫 턴에서 그 CLI 가 실패한다
const readEffort = (value) => {
  if (value == null || value == '') return null
  if (typeof value != 'string' || !EFFORT_VALUE.test(value)) {
    throw new RpcError('INVALID_PARAMS', `"effort" must be letters, digits, "_" or "-", got ${JSON.stringify(value)}`)
  }
  return value
}

// peer.spawn 의 profile: codex 워커가 모든 턴에 `codex exec -p <name>` 으로 넘기는 프로필 이름.
// 워커가 받을 env 의 CODEX_HOME 에서 파일을 찾아, 없으면 첫 턴이 아니라 spawn 에서 실패하게 한다.
function readCodexProfile(value, runtime, env) {
  if (value === undefined || value === null || value === '') return null
  if (runtime != 'codex') throw new RpcError('INVALID_PARAMS', `"profile" is only for runtime "codex", got "${runtime}"`)
  const problem = codexProfileProblem(value, env)
  if (problem) throw new RpcError('INVALID_PARAMS', problem)
  return value
}

function readClaudeSettingsPath(value, runtime) {
  if (value === undefined || value === null || value === '') return null;
  if (runtime !== 'cc') {
    throw new RpcError('INVALID_PARAMS', `"settings" is only for runtime "cc", got "${runtime}"`);
  }
  if (typeof value !== 'string' || !path.isAbsolute(value)) {
    throw new RpcError('INVALID_PARAMS', `"settings" must be an absolute path to a Claude Code settings JSON file, got ${JSON.stringify(value)}`);
  }
  // Errors name the path and an error code only: JSON.parse messages quote the start of the file.
  let text;
  try {
    text = fs.readFileSync(value, 'utf8');
  } catch (err) {
    throw new RpcError('INVALID_PARAMS', `Cannot read "settings" file ${value}: ${err.code || 'read error'}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new RpcError('INVALID_PARAMS', `"settings" file ${value} is not valid JSON`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RpcError('INVALID_PARAMS', `"settings" file ${value} must hold a JSON object`);
  }
  return value;
}

// peer.spawn 의 allowed_tools: cc 를 띄울 때 `claude --allowedTools` 로 넘기는 값의 배열.
// 값마다 claude 의 인자 하나가 되고, 그 안의 쉼표 · 공백 목록은 claude 가 나눈다.
// "-" 로 시작하는 값은 claude 가 옵션으로 읽으므로 거절한다.
function readClaudeAllowedTools(value, runtime) {
  if (value === undefined || value === null) return null;
  if (runtime !== 'cc') {
    throw new RpcError('INVALID_PARAMS', `"allowed_tools" is only for runtime "cc", got "${runtime}"`);
  }
  if (!Array.isArray(value)) {
    throw new RpcError('INVALID_PARAMS', `"allowed_tools" must be an array of Claude Code permission rules, got ${JSON.stringify(value)}`);
  }
  const rules = value.map((rule) => (typeof rule === 'string' ? rule.trim() : rule));
  for (const rule of rules) {
    if (typeof rule !== 'string' || !rule || rule.startsWith('-') || /[\u0000-\u001f\u007f]/.test(rule)) {
      throw new RpcError(
        'INVALID_PARAMS',
        `"allowed_tools" entries must be non-empty permission rules that do not start with "-" and hold no control characters, got ${JSON.stringify(rule)}`,
      );
    }
  }
  return rules.length ? rules : null;
}

// A headless worker's stderr lines kept in peer metadata.stderr_lines: the last STDERR_LINES
// distinct lines, each cut to STDERR_LINE_CHARS.
const STDERR_LINES = 5;
const STDERR_LINE_CHARS = 500;

function buildEnvelope(row, contract = null) {
  const env = {
    msg_id: row.msg_id,
    thread_id: row.thread_id,
    from: {
      id: row.from_peer_id || null,
      runtime: row.from_runtime || null,
      name: row.from_name || null,
    },
    to: row.to_raw,
    to_peer_id: row.to_peer_id,
    kind: row.kind,
    body: row.body,
    reply_expected: Boolean(row.reply_expected),
    hop_count: row.hop_count,
    max_hops: row.max_hops,
    delivery_mode: row.delivery_mode,
    status: row.status,
    created_at: row.created_at,
  };
  if (contract) {
    env.contract = contract;
  }
  return env;
}

// wait_reply 가 기다리는 최대 시간. 워커 분기의 sendTurn 기본값(180초)과 같다
const REPLY_WAIT_DEFAULT_MS = 180_000

function taskToContract(task) {
  if (!task) return null;
  return {
    request_id: task.request_id,
    title: task.title || null,
    expected_artifacts: task.expected_artifacts || [],
    acceptance_criteria: task.acceptance_criteria || [],
    require_artifacts: Boolean(task.require_artifacts),
    notify_on_finish: Boolean(task.notify_on_finish),
    callback_to: task.callback_to || null,
  };
}

const SPAWNABLE_RUNTIMES = new Set(['agy', 'cc', 'codex']);

export class PeerBroker extends EventEmitter {
  constructor(options = {}) {
    super();
    this.config = getConfig(options.config || {});
    this.db = options.db || new StateDB(this.config.dbPath);
    this.skipNativePidCheck = Boolean(options.skipNativePidCheck);
    this.workerFactory = options.workerFactory || null;
    this.convApiFactory = options.convApiFactory || ((creds) => new ConversationApi(creds));

    /** @type {Map<string, any>} */
    this.workers = new Map();
    /** @type {Map<string, Promise<any>>} */
    this.peerQueues = new Map();
    /** @type {Map<string, Set<{ resolve: Function, reject: Function, timer: any }>>} */
    this.waiters = new Map();
    /** @type {Map<string, Set<(event: any) => void>>} */
    this.channelSubscribers = new Map();
    // wait_reply 로 워커가 아닌 peer 의 답을 기다리는 send. 키는 답을 받을 peer_id 다
    /** @type {Map<string, Set<{ threadId: string, anyThread: boolean, settle: Function, timer: any }>>} */
    this.replyWaiters = new Map()
    /** @type {Set<(event: any) => void>} */
    this.monitorSubscribers = new Set();
    // 구독이 있는 동안에만 지켜본다
    this.cardWatcher = new CardWatcher({ config: this.config, onChanged: (sessionId) => this._emitMonitorEvent('card.updated', { session_id: sessionId }) })
    /** @type {Map<string, Set<{ resolve: Function, reject: Function, timer: any }>>} */
    this.taskWaiters = new Map();
    /** @type {Map<string, Set<{ resolve: Function, reject: Function, timer: any }>>} */
    this.workflowWaiters = new Map();

    this.orchestrator = new WorkflowOrchestrator(this);
    this.closed = false;
    this.startedAt = nowIso();
    this._reconcilePeersFromPreviousDaemon();
    cleanSessions(this.config)
    this.approvals = new Approvals({ broker: this, config: this.config })
  }

  // 끝난 peer 의 상태를 적고, 그 세션의 기록에도 끝난 시각을 적는다(session/store.mjs)
  _endPeer(peerId, state, extra) {
    const peer = this.db.updatePeerState(peerId, state, extra)
    endSession(this.config, peerId)
    return peer
  }

  // Rows that the previous pbridged left open. Its headless workers were its child processes and ended
  // with it; shutdown() records that, but a crash or SIGKILL skips shutdown(), so close them here.
  _reconcilePeersFromPreviousDaemon() {
    for (const peer of this.db.listPeers({ includeOffline: false })) {
      if (peer.origin !== 'spawned' || peer.exec_mode !== 'headless') continue;
      this._endPeer(peer.peer_id, 'closed', {
        metadata: { summary: 'worker ended with the previous pbridged', needs_input: false },
      });
    }
  }

  // A row's pid is the peer's own process: claude-peer and `pbridge register --pid` send it, a spawned
  // worker's row holds its child's pid, and the hooks send process.ppid, which is the CLI itself because
  // sh, bash and zsh exec a hook line of one command. A process that ends without peer.close (SIGKILL,
  // or the terminal app that ran it quitting) leaves its row in its last state, and a peer started again
  // under the same name then makes every send to that name fail with AMBIGUOUS_TARGET. A row without a
  // usable pid is left as it is. BrokerServer runs this before each request and on a timer.
  closeEndedPeers() {
    for (const peer of this.db.listPeers({ includeOffline: false })) {
      if (!Number.isInteger(peer.pid) || peer.pid <= 0 || isProcessAlive(peer.pid)) continue;
      this._endPeer(peer.peer_id, 'closed', {
        metadata: { summary: `process ${peer.pid} ended without closing the peer`, needs_input: false },
      });
      this._emitMonitorEvent('peer.closed', { peer_id: peer.peer_id });
    }
  }

  // Warnings some CLIs write only to stderr (claude ignoring an untrusted folder's permissions)
  // reach `pbridge peers --json` and the TUI through here.
  // A line already kept is not written again, so a warning each codex turn repeats costs one write.
  _recordWorkerStderr(peerId, line) {
    const cur = this.db.getPeer(peerId);
    if (!cur) return;
    const text = line.slice(0, STDERR_LINE_CHARS);
    const kept = Array.isArray(cur.metadata?.stderr_lines) ? cur.metadata.stderr_lines : [];
    if (kept.includes(text)) return;
    this.db.updatePeerState(peerId, cur.state, {
      metadata: { stderr_lines: [...kept, text].slice(-STDERR_LINES) },
    });
    this._emitMonitorEvent('peer.updated', { peer_id: peerId });
  }

  _emitMonitorEvent(event, data = {}) {
    if (!this.monitorSubscribers || this.monitorSubscribers.size === 0) return;
    const payload = { kind: 'monitor', event, ts: nowIso(), ...data };
    for (const pushFn of this.monitorSubscribers) {
      try {
        pushFn(payload);
      } catch {
        // ignore broken subscriber; cleanup happens on socket close
      }
    }
  }

  getStatus() {
    const activePeers = this.db.listPeers({ includeOffline: false });
    return {
      protocol_version: PROTOCOL_VERSION,
      version: PACKAGE_VERSION,
      link_version: LINK_VERSION,
      // PATH 와 무관하게 이 pbridge 의 명령을 실행하는 argv
      cli_argv: [this.config.nodeBin, PBRIDGE_BIN],
      pid: process.pid,
      started_at: this.startedAt,
      home_dir: this.config.homeDir,
      sock_path: this.config.sockPath,
      db_path: this.config.dbPath,
      active_peers: activePeers.length,
      managed_workers: this.workers.size,
      active_waiters: [...this.waiters.values()].reduce((acc, s) => acc + s.size, 0),
      channel_subscribers: [...this.channelSubscribers.values()].reduce((acc, s) => acc + s.size, 0),
    };
  }

  registerPeer(params = {}) {
    const runtime = String(params.runtime || '').toLowerCase();
    if (!RUNTIMES.has(runtime)) {
      throw new RpcError('INVALID_PARAMS', `Unsupported runtime "${params.runtime}"`);
    }
    const origin = params.origin || 'attached';
    if (!ORIGINS.has(origin)) {
      throw new RpcError('INVALID_PARAMS', `Invalid origin "${origin}"`);
    }
    const execMode = params.exec_mode || (origin === 'spawned' ? 'headless' : 'interactive');
    if (!EXEC_MODES.has(execMode)) {
      throw new RpcError('INVALID_PARAMS', `Invalid exec_mode "${execMode}"`);
    }

    const name =
      String(params.name || '').trim() ||
      (params.session_id ? String(params.session_id).slice(0, 8) : makeId(runtime).slice(0, 12));

    const regMeta = { ...(params.metadata || {}) };
    // spawnPeer 만 적는 값. 세션을 여는 명령의 claude --settings 가 되고, 그 파일의 훅은 명령을 실행하므로 등록하는 세션이 정하지 못하게 한다
    delete regMeta.claude_settings;
    if (params.summary !== undefined) {
      regMeta.summary = cleanSummary(params.summary);
    } else if (regMeta.summary !== undefined) {
      regMeta.summary = cleanSummary(regMeta.summary);
    }

    const peer = this.db.upsertPeer({
      peer_id: params.peer_id || null,
      runtime,
      name,
      session_id: params.session_id || null,
      origin,
      spawned_by: params.spawned_by || null,
      exec_mode: execMode,
      state: params.state || 'idle',
      cwd: params.cwd || null,
      model: params.model || null,
      pid: params.pid ?? null,
      pane_id: params.pane_id || null,
      ls_address: params.ls_address || null,
      csrf_token: params.csrf_token || null,
      project_id: params.project_id || null,
      metadata: regMeta,
    });

    this._emitMonitorEvent('peer.updated', { peer_id: peer.peer_id });
    return { peer: sanitizePeerForClient(peer) };
  }

  heartbeatPeer(params = {}) {
    const peer = this._lookupPeer(params);
    if (!peer) {
      throw new RpcError('NOT_FOUND', 'Peer not found for heartbeat');
    }
    const metaPatch = {};
    if (params.summary !== undefined) {
      metaPatch.summary = cleanSummary(params.summary, 120, { preferLast: true });
    }
    if (params.needs_input !== undefined) {
      metaPatch.needs_input = Boolean(params.needs_input);
    } else if (params.state === 'idle' || params.state === 'busy') {
      metaPatch.needs_input = false;
    }
    // A registered peer reports what serves its model turns after it changes (claude-peer's /model,
    // /effort, /baseurl). An omitted key keeps the stored value; null clears provider or effort.
    for (const key of ['provider', 'effort']) {
      if (params[key] === undefined) continue;
      if (params[key] !== null && typeof params[key] !== 'string') {
        throw new RpcError('INVALID_PARAMS', `"${key}" must be a string or null`);
      }
      metaPatch[key] = params[key] === null ? null : params[key].trim() || null;
    }
    if (params.model !== undefined && (typeof params.model !== 'string' || !params.model.trim())) {
      throw new RpcError('INVALID_PARAMS', '"model" must be a non-empty string');
    }
    const updated = this.db.updatePeerState(peer.peer_id, params.state || peer.state, {
      model: params.model !== undefined ? params.model.trim() : peer.model,
      session_id: params.session_id ?? peer.session_id,
      ls_address: params.ls_address ?? peer.ls_address,
      csrf_token: params.csrf_token ?? peer.csrf_token,
      project_id: params.project_id ?? peer.project_id,
      pid: params.pid ?? peer.pid,
      cwd: params.cwd ?? peer.cwd,
      ...(Object.keys(metaPatch).length ? { metadata: metaPatch } : {}),
    });
    this._emitMonitorEvent('peer.updated', { peer_id: updated.peer_id });
    return { peer: sanitizePeerForClient(updated) };
  }

  listPeers(params = {}) {
    const scopeCwd = params.cwd || null;
    const peers = this.db
      .listPeers({
        runtime: params.runtime || null,
        includeOffline: Boolean(params.include_offline),
      })
      .filter((p) => !scopeCwd || (p.cwd && isSameProjectScope(p.cwd, scopeCwd)))
      .map((p) => ({
        ...sanitizePeerForClient(p),
        ...this._relationsOf(p.peer_id),
        has_worker: this.workers.has(p.peer_id),
        waiting: (this.waiters.get(p.peer_id)?.size || 0) > 0,
        subscribed: (this.channelSubscribers.get(p.peer_id)?.size || 0) > 0,
      }));

    const result = { peers };
    if (params.include_native_claude) {
      result.native_claude_peers = scanNativeClaudePeers(this.config.claudeDir, {
        skipPidCheck: this.skipNativePidCheck,
      });
    }
    return result;
  }

  // 목록에 낼 조상 목록과 제한. 기록이 없는 세션(사용자가 직접 연 것)은 조상도 제한도 없다. 기록을 읽을 수 없는 세션은 모든 요청이
  // 거절되므로 allow 가 빈 배열이다
  _relationsOf(id) {
    try {
      const record = isSessionKey(id) ? readSession(this.config, id) : null
      return { parents: record?.parents ?? [], allow: record?.allow ?? null, ask: record?.ask ?? [] }
    } catch {
      return { parents: [], allow: [], ask: [] }
    }
  }

  // 요청에 적힌 세션 id 로 요청한 세션을 만든다(session/caller.mjs). id 가 없으면 null
  readCaller(id) {
    return readCaller(this.config, id, (sessionId) => {
      const peer = this.db.getPeerBySession(null, sessionId)
      return peer && makeHandle(peer)
    })
  }

  // 다른 컴퓨터의 세션이면 이름 뒤에 @<컴퓨터> 를 붙인다
  _callerHandle({ name, home }) {
    return home ? `${name}@${this.remote?.nameOf(home) ?? home}` : name
  }

  // 제한된 세션이 보내는 쪽으로 적힐 값. 다른 세션의 이름으로 지시하지 못하게 params 에 적힌 이름 대신 쓴다. 제한이 없으면 null
  limitedSender(caller) {
    if (!caller || caller.allow == null) return null
    const { runtime, query } = parseAddress(this._callerHandle(caller))
    const peer = caller.home ? null : this.db.getPeer(caller.id)
    return { id: peer?.peer_id ?? null, runtime: runtime ?? 'cli', name: query, cwd: peer?.cwd ?? null }
  }

  // 제한된 세션의 요청이면 보내는 쪽의 이름을 그 세션의 것으로 바꾼 params. 결과를 받을 쪽(callback_to · coordinator)에도 메시지가 가므로,
  // message 가 없거나 승인을 받아야 하는 세션이면 그 세션 자신으로 한다
  withLimitedSender(caller, method, params) {
    const sender = this.limitedSender(caller)
    if (!sender) return params
    const canMessage = caller.allow.includes('message')
    const { callback_to: _callback, ...uncalled } = params
    switch (method) {
      case 'peer.spawn':
        return { ...params, spawned_by: this._callerHandle(caller) }
      case 'message.send':
        return { ...params, from: sender }
      case 'task.create':
        return { ...(canMessage ? params : uncalled), from: sender }
      case 'workflow.run':
        return params.coordinator && !canMessage ? { ...params, coordinator: this._callerHandle(caller) } : params
      default:
        return params
    }
  }

  // 요청을 확인한다. 바로 실행해도 되면 null 이고, 승인이 필요하면 승인될 때 풀리는 Promise 다. ctx 는 요청한 쪽의 { signal, onWaiting } 다
  // (daemon/approvals.mjs)
  authorize(caller, method, params, ctx) {
    const capability = assertSessionAllowed(caller, method, params, () => this.readTargets(caller, method, params))
    return capability && this.waitForApproval({ caller, capability, method, params }, ctx)
  }

  // 승인한 뒤에 그 요청의 대상을 다시 찾는다. 기다리는 동안 같은 이름의 다른 세션으로 바뀌었으면 승인한 것과 다른 세션이므로 실행하지 않는다.
  // shown 은 승인하는 쪽에 보여 줄 인자다. 없으면 params 다
  async waitForApproval({ caller, capability, method, params, shown = params }, ctx) {
    const idsOf = (targets) => JSON.stringify(targets.map(({ ids }) => ids ?? null))
    const targets = this.readTargets(caller, method, params)
    await this.approvals.waitForApproval({ caller, capability, method, params: shown, peerName: targets[0]?.name, ...ctx })
    if (idsOf(this.readTargets(caller, method, params)) != idsOf(targets)) throw new RpcError('APPROVAL_TARGET_CHANGED', 'The session this request names changed while it waited for approval. Nothing ran. Send it again.')
  }

  // 이미 있는 peer 의 행을 다시 쓰는 spawn(replace · session_id)은 그 peer 의 조상과 제한도 바꾼다. 그래서 그 peer 를 중지할 수 있는
  // 세션만 할 수 있다. 바로 바꿔도 되면 null 이다. findPeer 는 그 peer 를 지금 다시 찾는 함수다
  _authorizeReplacing(caller, findPeer, ctx) {
    const peer = findPeer()
    const capability = peer && assertSessionAllowed(caller, 'peer.close', {}, () => [readTarget(this.config, [peer.peer_id, peer.session_id])])
    return capability ? this._approveReplacing({ caller, capability, peer, findPeer }, ctx) : null
  }

  // 기다리는 동안 다른 peer 로 바뀌었으면 실행하지 않는다
  async _approveReplacing({ caller, capability, peer, findPeer }, ctx) {
    await this.approvals.waitForApproval({ caller, capability, method: 'peer.close', params: { target: makeHandle(peer), reason: 'spawn replaces this peer' }, ...ctx })
    if (findPeer()?.peer_id != peer.peer_id) throw new RpcError('DUPLICATE_PEER', `${makeHandle(peer)} changed while this request waited for approval. Nothing ran. Send it again.`)
  }

  // 승인을 기다리는 카드 세션의 감독 프로세스가 부른다(card/supervisor.mjs). 승인되면 그 프로세스가 세션을 시작한다. 요청한 세션은 그 카드를
  // 띄운 세션이고, 띄울 때 card launch 가 이미 확인했다
  async waitForCardApproval({ sessionId, prompt, env_names: envNames = [], timeout_ms: timeoutMs }, { signal, onWaiting }) {
    const [caller, ...parents] = readSession(this.config, assertSessionKey(sessionId))?.parents ?? []
    if (!caller) throw new RpcError('INVALID_PARAMS', `Card session ${sessionId} does not record who started it`)
    const card = readState(cardsDir(this.config), sessionId)
    const params = {
      service: card.service,
      name: card.name,
      cwd: card.cwd,
      prompt,
      model: card.model,
      effort: card.effort,
      provider: card.provider,
      profile: card.profile,
      resume: card.resumedFrom,
      betweenTurns: card.betweenTurns,
      // 이 카드를 띄운 다른 컴퓨터에서 턴마다 실행하는 명령
      ...(card.homeBetweenTurns ? { [`betweenTurns on ${this.remote.nameOf(card.launchedBy)}`]: card.homeBetweenTurns } : {}),
      env: Object.fromEntries(envNames.map((name) => [name, null])),
    }
    await this.approvals.waitForApproval({ caller: { ...caller, parents }, capability: card.waitsFor, method: 'card.launch', params, signal, onWaiting, timeoutMs })
    return { approved: true }
  }

  // 승인을 받아야 하는 세션의 pbridge card stop. 그 밖의 card stop 은 pbridged 를 거치지 않는다(card/cli.mjs)
  async stopCard({ sessionId }) {
    const dir = cardsDir(this.config)
    const { state } = await stopCard(dir, findCard(dir, sessionId))
    return { state }
  }

  // 카드 세션의 로그를 offset(바이트)부터 읽는다. data 는 base64 이고, 다음에는 next 부터 읽는다. 등록한 컴퓨터의 요청도 이것으로 답한다
  async readCardLog({ sessionId, offset = 0 }) {
    const dir = cardsDir(this.config)
    const { data, ...rest } = await readLog(dir, findCard(dir, sessionId).sessionId, offset)
    return { data: data.toString('base64'), ...rest }
  }

  // peer 가 caller 에게 메시지를 보낸 적이 있는가. 다른 컴퓨터의 세션에게 보낸 행의 to_peer_id 는 runtime:name@<컴퓨터> 이고, 이름 앞에
  // 프로젝트가 붙을 수 있다(remote/outbound.mjs)
  _hasMessaged(peerId, caller) {
    const { runtime, query } = parseAddress(caller.name)
    const computer = caller.home && this.remote?.nameOf(caller.home)
    const isCaller = (recipient) => {
      if (!computer) return [caller.id, ...caller.previousIds].includes(recipient)
      return recipient == `${runtime}:${query}@${computer}` || (recipient.startsWith(`${runtime}:`) && recipient.endsWith(`/${query}@${computer}`))
    }
    return this.db.listRecipients(peerId).some(isCaller)
  }

  // 요청의 대상 세션(session/permission.mjs 의 assertSessionAllowed). 새 세션을 띄우는 요청과 대상이 세션이 아닌 요청은 빈 배열이다.
  // 대상을 찾지 못하면 그 요청을 실행할 때와 같은 오류다
  readTargets(caller, method, params) {
    this.closeEndedPeers()
    const targetOf = (peer) => ({
      ...readTarget(this.config, [peer.peer_id, peer.session_id]),
      hasMessagedCaller: this._hasMessaged(peer.peer_id, caller),
      name: peer.runtime && makeHandle(peer),
    })
    const recipientOf = (delivery) => {
      const { peer, match_type: matchType } = this._resolveDelivery(delivery).resolved
      return matchType == 'remote' ? { isElsewhere: true } : targetOf(peer)
    }
    switch (method) {
      case 'message.send':
      case 'task.create':
        return [recipientOf(params)]
      case 'peer.close':
        return [targetOf(this._resolveClosing(params))]
      case 'task.complete': {
        const { to_peer_id: peerId } = this.getTask(params)
        return [targetOf(this.db.getPeer(peerId) ?? { peer_id: peerId })]
      }
      case 'card.stop': {
        // stopCard 와 같이 짧은 id 도 찾는다
        const card = findCard(cardsDir(this.config), params.sessionId)
        return [{ ...readTarget(this.config, [card.sessionId]), name: `${card.service}:${card.name}` }]
      }
      case 'workflow.cancel': {
        const { started_by: startedBy } = this.getWorkflow(params).spec
        return startedBy ? [{ ids: [startedBy.id], parents: startedBy.parents }] : []
      }
      case 'workflow.run':
        return (this.orchestrator.participantAddresses(params) ?? []).map(recipientOf)
      default:
        return []
    }
  }

  // 주소를 이 컴퓨터의 peer 에서 찾고, 등록한 컴퓨터가 있으면 runtime:name@<컴퓨터> 도 본다(remote/hub.mjs)
  _resolveTarget(raw, opts) {
    const local = resolveTarget(this.db, raw, opts)
    return this.remote ? this.remote.resolveTarget(raw, local) : local
  }

  resolvePeer(params = {}) {
    const res = this._resolveTarget(params.target, {
      includeOffline: Boolean(params.include_offline),
      checkNativeClaude: params.check_native_claude !== false,
      claudeDir: this.config.claudeDir,
      skipNativePidCheck: this.skipNativePidCheck,
      cwd: params.cwd || null,
    });
    if (!res.ok) return res;
    return {
      ok: true,
      match_type: res.match_type,
      peer: sanitizePeerForClient(res.peer),
    };
  }

  _lookupPeer({ peer_id, session_id, target, runtime, cwd } = {}) {
    if (peer_id) return this.db.getPeer(peer_id);
    if (session_id) return this.db.getPeerBySession(runtime || null, session_id);
    if (target) {
      const res = resolveTarget(this.db, target, {
        includeOffline: true,
        checkNativeClaude: false,
        cwd: cwd || null,
      });
      return res.ok ? res.peer : null;
    }
    return null;
  }

  _enqueueForPeer(peerId, fn) {
    const prev = this.peerQueues.get(peerId) || Promise.resolve();
    const next = prev.then(fn, fn);
    const cleanup = next.finally(() => {
      if (this.peerQueues.get(peerId) === cleanup) {
        this.peerQueues.delete(peerId);
      }
    });
    this.peerQueues.set(peerId, cleanup);
    return next;
  }

  _resolveSender(from, cwd = null) {
    if (!from) {
      return { id: null, runtime: 'cli', name: 'user' };
    }
    if (typeof from === 'string') {
      const res = this._resolveTarget(from, {
        includeOffline: true,
        checkNativeClaude: false,
        cwd: cwd || null,
      });
      if (res.ok) {
        return { id: res.peer.peer_id, runtime: res.peer.runtime, name: res.peer.name, cwd: res.peer.cwd || null };
      }
      const idx = from.indexOf(':');
      if (idx > 0 && RUNTIMES.has(from.slice(0, idx))) {
        return { id: null, runtime: from.slice(0, idx), name: from.slice(idx + 1) };
      }
      return { id: null, runtime: 'cli', name: from };
    }
    return {
      id: from.id || from.peer_id || null,
      runtime: from.runtime || 'cli',
      name: from.name || 'external',
      cwd: from.cwd || null,
    };
  }

  // 보내는 쪽과 받는 쪽. 받는 쪽을 찾지 못하면 오류다
  _resolveDelivery(params, { checkNativeClaude = params.check_native_claude !== false } = {}) {
    const sender = this._resolveSender(params.from, params.cwd || null)
    const cwd = params.cwd || sender.cwd || (sender.id ? this.db.getPeer(sender.id)?.cwd : null) || null
    const resolved = this._resolveTarget(String(params.to || '').trim(), {
      includeOffline: false,
      checkNativeClaude,
      claudeDir: this.config.claudeDir,
      skipNativePidCheck: this.skipNativePidCheck,
      cwd,
    })
    if (resolved.ok) return { sender, cwd, resolved }
    throw new RpcError(resolved.code, resolved.message, { candidates: resolved.candidates, native_matches: resolved.native_matches })
  }

  // guard 는 broker 내부 호출만 넘긴다. RPC(message.send)는 params 하나만 넘기므로 클라이언트가 루프 가드를 끌 수 없다.
  //   skipNoReplyGuard: reply_expected=false 로 닫힌 스레드에 보내도 막지 않는다
  //   skipHopGuard: max_hops 를 넘어도 막지 않는다
  // signal 은 RPC 서버가 연결이 끊기면 abort 하는 신호다. wait_reply 의 답 대기를 그때 끝낸다
  // onWaiting 은 다른 컴퓨터에서 이 메시지가 승인을 기다리기 시작하면 불린다
  // inbound 는 등록한 컴퓨터에서 온 메시지에만 있다: 보낸 broker 가 정한 msg_id · hop_count · skip_guards(remote/origin.mjs)
  async sendMessage(params = {}, { skipNoReplyGuard = false, skipHopGuard = false, signal = null, onWaiting = null, inbound = null, caller = null } = {}) {
    const toRaw = String(params.to || '').trim();
    const body = String(params.body ?? params.message ?? '');
    if (!toRaw) throw new RpcError('INVALID_PARAMS', 'Missing "to" target');
    if (!body) throw new RpcError('INVALID_PARAMS', 'Missing "body" / "message"');

    const kind = params.kind || 'prompt';
    if (!MESSAGE_KINDS.has(kind)) {
      throw new RpcError('INVALID_PARAMS', `Invalid message kind "${kind}"`);
    }

    // 상대가 다시 연결한 뒤 같은 메시지를 다시 보냈다. 두 번 전달하지 않고 지금 상태로 답한다
    const received = inbound?.msg_id ? this.db.getMessage(inbound.msg_id) : null
    if (received) return this._describeReceived(received)

    const { sender: from, cwd: effectiveCwd, resolved } = this._resolveDelivery(params)
    let sender = from
    const target = resolved.peer;
    const isRemoteTarget = resolved.match_type == 'remote'
    if (isRemoteTarget) this.remote.assertNotRelayed(sender, target)
    const skipsNoReplyGuard = skipNoReplyGuard || Boolean(inbound?.skip_guards)
    const skipsHopGuard = skipHopGuard || Boolean(inbound?.skip_guards)
    const threadId = params.thread_id || makeId('thr');
    const existingThread = this.db.getThreadState(threadId);
    // The broker counts hops from the thread state; a sender cannot reset the count. A sender may lower
    // max_hops below the thread's (or the daemon default's) ceiling but never raise it.
    const hopCeiling = Number(existingThread?.max_hops ?? this.config.defaultMaxHops);
    const requestedMaxHops = Number(params.max_hops);
    const maxHops =
      Number.isInteger(requestedMaxHops) && requestedMaxHops > 0 ? Math.min(requestedMaxHops, hopCeiling) : hopCeiling;
    const hopCount = Math.max(existingThread ? existingThread.last_hop + 1 : 1, inbound?.hop_count ?? 1);
    const replyExpected = params.reply_expected !== false;
    const deliveryMode = params.delivery_mode || 'immediate';

    // Loop Guard checks (enforced hard in broker)
    if (kind !== 'system') {
      if (existingThread?.no_reply_from_peer && !skipsNoReplyGuard) {
        const senderKey = sender.id || `${sender.runtime}:${sender.name}`;
        if (senderKey !== existingThread.no_reply_from_peer) {
          const blockedMsg = this.db.insertMessage({
            thread_id: threadId,
            from_peer_id: sender.id,
            from_runtime: sender.runtime,
            from_name: sender.name,
            to_raw: toRaw,
            to_peer_id: target.peer_id,
            kind,
            body,
            reply_expected: replyExpected,
            hop_count: hopCount,
            max_hops: maxHops,
            delivery_mode: deliveryMode,
            status: 'blocked',
            error: 'LOOP_GUARD_NO_REPLY',
          });
          this.db.upsertThreadState({
            thread_id: threadId,
            last_hop: existingThread.last_hop,
            max_hops: maxHops,
            no_reply_from_peer: existingThread.no_reply_from_peer,
            blocked_reason: 'LOOP_GUARD_NO_REPLY',
          });
          return {
            ok: false,
            blocked: true,
            code: 'LOOP_GUARD_NO_REPLY',
            msg_id: blockedMsg.msg_id,
            thread_id: threadId,
            resolved_to: makeHandle(target),
            hop_count: hopCount,
            max_hops: maxHops,
            delivery_status: 'blocked',
            message: `Thread ${threadId} was closed with reply_expected=false; automatic reply blocked.`,
          };
        }
      }

      if (hopCount > maxHops && !skipsHopGuard) {
        const blockedMsg = this.db.insertMessage({
          thread_id: threadId,
          from_peer_id: sender.id,
          from_runtime: sender.runtime,
          from_name: sender.name,
          to_raw: toRaw,
          to_peer_id: target.peer_id,
          kind,
          body,
          reply_expected: replyExpected,
          hop_count: hopCount,
          max_hops: maxHops,
          delivery_mode: deliveryMode,
          status: 'blocked',
          error: 'LOOP_GUARD_MAX_HOPS',
        });
        this.db.upsertThreadState({
          thread_id: threadId,
          last_hop: existingThread?.last_hop || maxHops,
          max_hops: maxHops,
          no_reply_from_peer: existingThread?.no_reply_from_peer || null,
          blocked_reason: 'LOOP_GUARD_MAX_HOPS',
        });
        return {
          ok: false,
          blocked: true,
          code: 'LOOP_GUARD_MAX_HOPS',
          msg_id: blockedMsg.msg_id,
          thread_id: threadId,
          resolved_to: makeHandle(target),
          hop_count: hopCount,
          max_hops: maxHops,
          delivery_status: 'blocked',
          message: `Thread ${threadId} exceeded max_hops (${hopCount}/${maxHops}); delivery blocked by loop guard.`,
        };
      }
    }

    // wait_reply: 워커는 그 턴의 결과가 답이다(아래 워커 분기). 그 밖의 peer 는 보낸 쪽에게 오는 다음 메시지가 답이므로
    // 그것을 기다린다(등록된 보낸 쪽은 같은 thread 로 온 것만). 등록되지 않은 보낸 쪽은 받을 주소가 없어 기다리는 동안만 쓰는 cli peer 를 연다
    const worker = this.workers.get(target.peer_id);
    const waitsForReplyMessage = Boolean(params.wait_reply) && !(worker && !worker.closed)
    const mailbox = waitsForReplyMessage && !sender.id ? this._openReplyMailbox(effectiveCwd, sender.name) : null
    if (mailbox) sender = { id: mailbox.peer_id, runtime: mailbox.runtime, name: mailbox.name, cwd: mailbox.cwd }

    const senderKey = sender.id || `${sender.runtime}:${sender.name}`;
    this.db.upsertThreadState({
      thread_id: threadId,
      last_hop: hopCount,
      max_hops: maxHops,
      no_reply_from_peer: !replyExpected && kind !== 'system' ? senderKey : null,
      blocked_reason: null,
    });

    const msgRow = this.db.insertMessage({
      msg_id: inbound?.msg_id,
      thread_id: threadId,
      from_peer_id: sender.id,
      from_runtime: sender.runtime,
      from_name: sender.name,
      to_raw: toRaw,
      to_peer_id: target.peer_id,
      kind,
      body,
      reply_expected: replyExpected,
      hop_count: hopCount,
      max_hops: maxHops,
      delivery_mode: deliveryMode,
      // queued 인 원격 메시지는 다시 연결되면 보낼 답장이다(remote/computer.mjs)
      status: isRemoteTarget ? 'sending' : 'queued',
    });

    const envelope = buildEnvelope(msgRow, params.contract || null);
    const formattedXml = formatPeerMessageXml(envelope);
    const payload = { envelope, formatted_xml: formattedXml };
    const base = {
      msg_id: msgRow.msg_id,
      thread_id: threadId,
      resolved_to: makeHandle(target),
      to_peer_id: target.peer_id,
      hop_count: hopCount,
      max_hops: maxHops,
    }

    // 받는 쪽이 wait_reply 로 답을 기다리는 중이면 이 메시지가 그 답이다. 워커 턴 · channel · 큐 대신 그 대기에 넘긴다(아래 deliver)
    const replyWaiter = this._firstReplyWaiter(target.peer_id, threadId)

    if (!replyWaiter && worker && !worker.closed) {
      const deliveryPromise = this._enqueueForPeer(target.peer_id, async () => {
        try {
          this.db.updatePeerState(target.peer_id, 'busy', {
            metadata: { summary: cleanSummary(body), needs_input: false },
          });
          this._emitMonitorEvent('peer.updated', { peer_id: target.peer_id });
          const turnText = params.raw_body ? body : formatPeerMessageXml(envelope, { managedWorker: true })
          const turnRes = await worker.sendTurn(turnText, {
            timeoutMs: params.timeout_ms || 180_000,
          });
          const nextState = turnRes.is_error ? 'error' : 'idle';
          const resultSummary =
            cleanSummary(turnRes.error || turnRes.response || turnRes.text, 120, { preferLast: true }) ||
            cleanSummary(body);
          this.db.updatePeerState(target.peer_id, nextState, {
            ...(turnRes.session_id ? { session_id: turnRes.session_id } : {}),
            metadata: { summary: resultSummary, needs_input: false },
          });
          this._emitMonitorEvent('peer.updated', { peer_id: target.peer_id });
          const status = turnRes.is_error ? 'failed' : 'delivered';
          this.db.updateMessageStatus(msgRow.msg_id, status, turnRes.error || null);
          this.db.insertDelivery({
            msg_id: msgRow.msg_id,
            peer_id: target.peer_id,
            channel: 'stream-json',
            status,
            error: turnRes.error || null,
            response_excerpt: String(turnRes.response || '').slice(0, 500),
          });
          if (params.contract?.request_id) {
            await this._finalizeTaskFromWorker(params.contract.request_id, turnRes, null);
          }
          return {
            delivery_status: status,
            channel: 'stream-json',
            worker_result: turnRes,
          };
        } catch (err) {
          this.db.updatePeerState(target.peer_id, worker.closed ? 'closed' : 'error', {
            metadata: { summary: cleanSummary(err.message), needs_input: false },
          });
          this._emitMonitorEvent('peer.updated', { peer_id: target.peer_id });
          this.db.updateMessageStatus(msgRow.msg_id, 'failed', err.message);
          this.db.insertDelivery({
            msg_id: msgRow.msg_id,
            peer_id: target.peer_id,
            channel: 'stream-json',
            status: 'failed',
            error: err.message,
          });
          if (params.contract?.request_id) {
            await this._finalizeTaskFromWorker(params.contract.request_id, null, err);
          }
          return {
            delivery_status: 'failed',
            channel: 'stream-json',
            error: err.message,
          };
        }
      });

      if (params.wait_reply || params.await_delivery) {
        const out = await deliveryPromise;
        return {
          ok: out.delivery_status === 'delivered',
          msg_id: msgRow.msg_id,
          thread_id: threadId,
          resolved_to: makeHandle(target),
          to_peer_id: target.peer_id,
          target_state: this.db.getPeer(target.peer_id)?.state || target.state,
          hop_count: hopCount,
          max_hops: maxHops,
          ...out,
        };
      }

      deliveryPromise.catch(() => {});
      return {
        ok: true,
        msg_id: msgRow.msg_id,
        thread_id: threadId,
        resolved_to: makeHandle(target),
        to_peer_id: target.peer_id,
        target_state: 'busy',
        hop_count: hopCount,
        max_hops: maxHops,
        delivery_status: 'dispatched',
        channel: 'stream-json',
      };
    }

    const delivery = {
      summary: cleanSummary(`[from ${sender.runtime}:${sender.name}] ${body}`),
      replyExpected,
      base,
    }
    // 답을 기다리는 동안 다른 컴퓨터의 워커가 턴을 마치면 그 결과가 답이므로 대기를 끝낸다
    const answered = new AbortController()
    const deliver = async () => {
      if (isRemoteTarget) {
        const sent = await this.remote.deliver({
          target,
          row: msgRow,
          skipGuards: skipsNoReplyGuard && skipsHopGuard,
          waitsForTurn: Boolean(params.wait_reply || params.await_delivery),
          turnTimeoutMs: Number(params.timeout_ms) || null,
          signal,
          onWaiting,
          caller,
        })
        return { ...sent, ...base }
      }
      if (replyWaiter) return this._deliverToReplyWaiter(target, msgRow, replyWaiter, base)
      return this._deliverWithoutWorker(target, msgRow, payload, delivery)
    }
    if (!waitsForReplyMessage) return deliver()

    // 대기를 먼저 걸고 보낸다. 받는 쪽은 이 메시지를 받은 뒤에야 답할 수 있다
    // mailbox 는 이 send 하나를 위해 연 peer 라 그 peer 에게 오는 메시지는 thread 와 상관없이 이 send 의 답이다.
    // pushed XML 의 reply-to 로 답하는 agent 는 thread_id 를 넘기지 않을 수 있다
    const replyWait = this._waitReplyMessage(sender.id, threadId, {
      timeoutMs: Number(params.timeout_ms) || REPLY_WAIT_DEFAULT_MS,
      signal: signal ? AbortSignal.any([signal, answered.signal]) : answered.signal,
      anyThread: Boolean(mailbox),
    })
    try {
      const sent = await deliver()
      if (sent.worker_result || !sent.ok) return sent
      return { ...sent, ...(await replyWait) }
    } finally {
      answered.abort()
      if (mailbox) this._closeReplyMailbox(mailbox.peer_id)
    }
  }

  // 이미 받은 메시지의 지금 상태. 같은 msg_id 를 다시 받았을 때 sendMessage 가 답한다
  _describeReceived(row) {
    const target = this.db.getPeer(row.to_peer_id)
    return {
      ok: !['failed', 'blocked'].includes(row.status),
      msg_id: row.msg_id,
      thread_id: row.thread_id,
      resolved_to: target ? makeHandle(target) : row.to_raw,
      to_peer_id: row.to_peer_id,
      target_state: target?.state || 'closed',
      hop_count: row.hop_count,
      max_hops: row.max_hops,
      delivery_status: row.status,
      ...(row.error ? { error: row.error } : {}),
    }
  }

  // 답을 기다리는 send(wait_reply)에게 이 메시지를 답으로 넘긴다. 큐 · channel 에는 넣지 않는다
  _deliverToReplyWaiter(target, msgRow, replyWaiter, base) {
    this.db.updateMessageStatus(msgRow.msg_id, 'delivered')
    this.db.insertDelivery({ msg_id: msgRow.msg_id, peer_id: target.peer_id, channel: 'reply-wait', status: 'delivered' })
    replyWaiter.settle({ reply_status: 'replied', reply: buildEnvelope({ ...msgRow, status: 'delivered' }) })
    return { ok: true, ...base, target_state: target.state, delivery_status: 'delivered', channel: 'reply-wait' }
  }

  // 워커가 아닌 peer 에게 보낸다. channel 구독자(MCP push) · pbridge wait 대기자 · 큐(다음 poll · wait · hook) 순서다
  _deliverWithoutWorker(target, msgRow, payload, { summary, replyExpected, base }) {
    const markPeer = (state) => {
      this.db.updatePeerState(target.peer_id, state, {
        metadata: { summary, needs_input: Boolean(replyExpected) },
      })
      this._emitMonitorEvent('peer.updated', { peer_id: target.peer_id })
    }

    const subs = this.channelSubscribers.get(target.peer_id)
    if (subs && subs.size > 0) {
      let pushed = 0
      for (const pushFn of subs) {
        try {
          pushFn({ event: 'message', ...payload })
          pushed++
        } catch {
          // ignore broken subscriber; cleanup happens on socket close
        }
      }
      if (pushed > 0) {
        this.db.updateMessageStatus(msgRow.msg_id, 'delivered')
        this.db.insertDelivery({ msg_id: msgRow.msg_id, peer_id: target.peer_id, channel: 'channel', status: 'delivered' })
        markPeer(target.state)
        return { ok: true, ...base, target_state: target.state, delivery_status: 'delivered', channel: 'channel' }
      }
    }

    const waiterSet = this.waiters.get(target.peer_id)
    if (waiterSet && waiterSet.size > 0) {
      const [firstWaiter] = waiterSet
      waiterSet.delete(firstWaiter)
      if (waiterSet.size == 0) this.waiters.delete(target.peer_id)
      clearTimeout(firstWaiter.timer)
      this.db.updateMessageStatus(msgRow.msg_id, 'delivered')
      this.db.insertDelivery({ msg_id: msgRow.msg_id, peer_id: target.peer_id, channel: 'wait', status: 'delivered' })
      markPeer('idle')
      firstWaiter.resolve({ woke: true, reason: 'message', messages: [payload] })
      return { ok: true, ...base, target_state: 'idle', delivery_status: 'delivered', channel: 'wait' }
    }

    this.db.insertDelivery({ msg_id: msgRow.msg_id, peer_id: target.peer_id, channel: 'queue', status: 'queued' })
    markPeer(target.state)
    return { ok: true, ...base, target_state: target.state, delivery_status: 'queued', channel: 'queue' }
  }

  // 등록되지 않은 보낸 쪽(pbridge send 의 기본 cli:user, MCP 의 cc:mcp)이 wait_reply 로 답을 기다리는 동안만 쓰는 cli peer.
  // envelope.from.id 가 없으면 받는 쪽이 답을 보낼 곳이 없다(claude-peer 의 resolveReplyTarget 은 id 없는 cli 에게 답하지 않는다).
  // 이름은 원래 보낸 쪽 이름 뒤에 6자를 붙인다. 받는 쪽이 cli:<이름> 핸들로 답할 수 있게 ':' · '/' 같은 구분 문자는 '-' 로 바꾼다
  _openReplyMailbox(cwd, senderName) {
    const peer = this.db.upsertPeer({
      runtime: 'cli',
      name: `${String(senderName || 'user').replace(/[^A-Za-z0-9._-]+/g, '-')}-${makeId('w').slice(-6)}`,
      origin: 'attached',
      exec_mode: 'external',
      state: 'waiting',
      cwd: cwd || null,
      metadata: { summary: 'pbridge send --wait-reply: waiting for a reply', needs_input: false },
    })
    this._emitMonitorEvent('peer.updated', { peer_id: peer.peer_id })
    return peer
  }

  // 대기가 끝나면 닫는다. 닫힌 peer 는 resolveTarget 이 찾지 않으므로 늦게 온 답은 보낸 쪽에 NOT_FOUND 로 돌아간다
  _closeReplyMailbox(peerId) {
    if (this.closed) return
    this.db.updatePeerState(peerId, 'closed', { metadata: { summary: 'pbridge send --wait-reply ended', needs_input: false } })
    this._emitMonitorEvent('peer.updated', { peer_id: peerId })
  }

  // peerId 에게 threadId 로(anyThread 면 어느 thread 로든) 오는 다음 메시지를 기다린다.
  // 그 메시지는 sendMessage 가 _firstReplyWaiter 로 찾아 넘긴다
  _waitReplyMessage(peerId, threadId, { timeoutMs, signal, anyThread }) {
    return new Promise((resolve) => {
      let set = this.replyWaiters.get(peerId)
      if (!set) {
        set = new Set()
        this.replyWaiters.set(peerId, set)
      }
      const onAbort = () => entry.settle({ reply_status: 'aborted', reply: null })
      const entry = {
        threadId,
        anyThread,
        settle: (value) => {
          clearTimeout(entry.timer)
          signal?.removeEventListener('abort', onAbort)
          set.delete(entry)
          if (set.size == 0) this.replyWaiters.delete(peerId)
          resolve(value)
        },
        timer: setTimeout(() => entry.settle({ reply_status: 'timeout', reply: null }), timeoutMs),
      }
      set.add(entry)
      if (!signal) return
      if (signal.aborted) return onAbort()
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  _firstReplyWaiter(peerId, threadId) {
    const set = this.replyWaiters.get(peerId)
    if (!set) return null
    for (const entry of set) {
      if (entry.anyThread || entry.threadId == threadId) return entry
    }
    return null
  }

  pollMessages(params = {}) {
    const peer = this._lookupPeer(params);
    if (!peer) {
      throw new RpcError('NOT_FOUND', 'Peer not found for poll');
    }
    const rows = this.db.claimPendingMessages(peer.peer_id, params.limit || 20);
    const messages = rows.map((row) => {
      this.db.updateMessageStatus(row.msg_id, 'delivered');
      this.db.insertDelivery({
        msg_id: row.msg_id,
        peer_id: peer.peer_id,
        channel: params.channel || 'poll',
        status: 'delivered',
      });
      const taskRow = this.db.getTaskByMsgId(row.msg_id);
      const envelope = buildEnvelope({ ...row, status: 'delivered' }, taskToContract(taskRow));
      return { envelope, formatted_xml: formatPeerMessageXml(envelope) };
    });
    return {
      peer_id: peer.peer_id,
      handle: makeHandle(peer),
      count: messages.length,
      messages,
    };
  }

  waitForMessages(params = {}, signal = null) {
    let peer = this._lookupPeer(params);
    if (!peer && params.session_id && params.runtime) {
      peer = this.db.upsertPeer({
        runtime: params.runtime,
        name: params.name || String(params.session_id).slice(0, 8),
        session_id: params.session_id,
        origin: 'attached',
        exec_mode: 'interactive',
        state: 'waiting',
        cwd: params.cwd || null,
        ls_address: params.ls_address || null,
        csrf_token: params.csrf_token || null,
        project_id: params.project_id || null,
      });
    }
    if (!peer) {
      throw new RpcError('NOT_FOUND', 'Peer not found for wait');
    }

    if (params.ls_address || params.csrf_token) {
      peer = this.db.updatePeerState(peer.peer_id, peer.state, {
        ls_address: params.ls_address ?? peer.ls_address,
        csrf_token: params.csrf_token ?? peer.csrf_token,
        project_id: params.project_id ?? peer.project_id,
      });
    }

    // Immediate drain if messages are already queued
    const pending = this.db.claimPendingMessages(peer.peer_id, 20);
    if (pending.length > 0) {
      const messages = pending.map((row) => {
        this.db.updateMessageStatus(row.msg_id, 'delivered');
        this.db.insertDelivery({
          msg_id: row.msg_id,
          peer_id: peer.peer_id,
          channel: 'wait',
          status: 'delivered',
        });
        const envelope = buildEnvelope({ ...row, status: 'delivered' });
        return { envelope, formatted_xml: formatPeerMessageXml(envelope) };
      });
      return Promise.resolve({ woke: true, reason: 'queued', messages });
    }

    const timeoutMs = Number(params.timeout_ms ?? this.config.defaultWaitTimeoutMs);
    this.db.updatePeerState(peer.peer_id, 'waiting');

    return new Promise((resolve) => {
      let waiterSet = this.waiters.get(peer.peer_id);
      if (!waiterSet) {
        waiterSet = new Set();
        this.waiters.set(peer.peer_id, waiterSet);
      }

      const cleanup = () => {
        waiterSet.delete(entry);
        if (signal && onAbort) {
          signal.removeEventListener('abort', onAbort);
        }
        if (waiterSet.size === 0) {
          this.waiters.delete(peer.peer_id);
          if (!this.closed) {
            const cur = this.db.getPeer(peer.peer_id);
            if (cur && cur.state === 'waiting') {
              this.db.updatePeerState(peer.peer_id, 'idle');
            }
          }
        }
      };

      const settle = (value) => {
        clearTimeout(timer);
        cleanup();
        resolve(value);
      };

      const onAbort = () => {
        settle({ woke: false, reason: 'aborted', messages: [] });
      };

      const timer = setTimeout(() => {
        settle({ woke: false, reason: 'timeout', messages: [] });
      }, timeoutMs);

      const entry = { resolve: settle, timer };
      waiterSet.add(entry);

      if (signal) {
        if (signal.aborted) {
          onAbort();
        } else {
          signal.addEventListener('abort', onAbort, { once: true });
        }
      }
    });
  }

  subscribeChannel(params = {}, pushFn) {
    const peer = this._lookupPeer(params);
    if (!peer) {
      throw new RpcError('NOT_FOUND', 'Peer not found for channel subscription');
    }
    let set = this.channelSubscribers.get(peer.peer_id);
    if (!set) {
      set = new Set();
      this.channelSubscribers.set(peer.peer_id, set);
    }
    set.add(pushFn);

    // Immediately flush any queued messages
    const pending = this.db.claimPendingMessages(peer.peer_id, 20);
    for (const row of pending) {
      this.db.updateMessageStatus(row.msg_id, 'delivered');
      this.db.insertDelivery({
        msg_id: row.msg_id,
        peer_id: peer.peer_id,
        channel: 'channel',
        status: 'delivered',
      });
      const envelope = buildEnvelope({ ...row, status: 'delivered' });
      pushFn({ event: 'message', envelope, formatted_xml: formatPeerMessageXml(envelope) });
    }

    return {
      peer_id: peer.peer_id,
      handle: makeHandle(peer),
      unsubscribe: () => {
        set.delete(pushFn);
        if (set.size === 0) this.channelSubscribers.delete(peer.peer_id);
      },
    };
  }

  // caller 는 띄우는 세션이다(session/caller.mjs). 새 세션의 조상과 제한이 된다. signal · onWaiting 은 _approveReplacing 이 쓴다
  async spawnPeer(params = {}, { caller = null, signal = null, onWaiting = null } = {}) {
    const runtime = String(params.runtime || '').toLowerCase();
    if (!SPAWNABLE_RUNTIMES.has(runtime)) {
      throw new RpcError(
        'INVALID_PARAMS',
        `spawn supports runtime "agy", "cc", or "codex", got "${params.runtime}"`,
      );
    }
    const name = String(params.name || '').trim();
    if (!name) {
      throw new RpcError('INVALID_PARAMS', 'Missing required "name" for spawn');
    }
    const mode = params.mode || 'headless';
    if (mode !== 'headless' && mode !== 'pane') {
      throw new RpcError(
        'INVALID_PARAMS',
        `Unsupported spawn mode "${mode}" for runtime "${runtime}"`,
      );
    }

    const claudeSettings = readClaudeSettingsPath(params.settings, runtime);
    const claudeAllowedTools = readClaudeAllowedTools(params.allowed_tools, runtime);
    const codexProvider = readCodexModelProvider(params.provider, runtime);
    const codexProfile = readCodexProfile(params.profile, runtime, { ...process.env, ...(params.env || {}) })
    const effort = readEffort(params.effort)
    const allow = readAllow(params.allow)
    const ask = readAsk(params.ask)
    const cwd = params.cwd || process.cwd();
    const existing = this.db.getActivePeerByName(runtime, name, cwd);
    if (existing && !params.replace) {
      throw new RpcError(
        'DUPLICATE_PEER',
        `Active peer "${runtime}:${name}" already exists in this project (${existing.peer_id}). Choose another name or close it first.`,
      );
    }
    // 승인이 필요할 때만 기다린다. 그 밖에는 위의 이름 확인과 아래의 upsertPeer 사이에 다른 요청이 끼어들지 않는다
    const replacing = this._authorizeReplacing(
      caller,
      () => (params.session_id ? this.db.getPeerBySession(runtime, params.session_id) : this.db.getActivePeerByName(runtime, name, cwd)),
      { signal, onWaiting },
    )
    if (replacing) await replacing
    const model = params.model || (runtime === 'agy' ? 'flash' : null);
    const lsAddress = params.ls_address || process.env.ANTIGRAVITY_LS_ADDRESS || null;
    const csrfToken = params.csrf_token || process.env.ANTIGRAVITY_CSRF_TOKEN || null;
    const projectId = params.project_id || process.env.ANTIGRAVITY_PROJECT_ID || 'default-cli-project';

    let sessionId = params.session_id || null;
    let convApiUsed = false;

    // For Antigravity, pre-create a named Conversation via ConversationService when LS creds exist
    if (runtime === 'agy' && !sessionId && !params.mock && params.use_conversation_api !== false) {
      const api = this.convApiFactory({ lsAddress, csrfToken, projectId });
      if (api.isConfigured()) {
        const { apiModel } = resolveAgyModels(model);
        const created = await api.createConversation({
          title: `peer-bridge:${name}`,
          model: apiModel,
          tags: ['peer-bridge', 'spawned'],
          projectId,
        });
        sessionId =
          created.conversationId ||
          created.id ||
          created.conversation?.conversationId ||
          created.conversation?.id ||
          null;
        convApiUsed = Boolean(sessionId);
      }
    }

    let peer = this.db.upsertPeer({
      runtime,
      name,
      session_id: sessionId,
      origin: 'spawned',
      spawned_by: params.spawned_by || (caller && this._callerHandle(caller)),
      exec_mode: mode,
      state: 'starting',
      cwd,
      model,
      ls_address: lsAddress,
      csrf_token: csrfToken,
      project_id: projectId,
      metadata: {
        conv_api_created: convApiUsed,
        auto_close_on_finish: Boolean(params.auto_close_on_finish),
        tmux_socket: params.tmux_socket || null,
        claude_settings: claudeSettings,
        claude_allowed_tools: claudeAllowedTools,
        provider: codexProvider,
        codex_profile: codexProfile,
        // 요청한 effort. model 과 같이, 세션 기록이 그 턴에 쓰인 값을 알려 주면 그 값으로 바뀐다(codex model_info · cc transcript)
        effort,
      },
    });

    // 프로세스를 띄우기 전에 쓴다. 그 세션의 첫 요청부터 이 기록으로 확인한다
    const child = createChild({ id: peer.peer_id, kind: 'peer', name: makeHandle(peer), caller, allow, ask })
    writeSession(this.config, child.record)
    const notice = describeNarrowed(child, caller?.name)
    const sessionEnv = { PBRIDGE_SESSION: peer.peer_id }

    if (mode === 'headless') {
      let worker;
      if (this.workerFactory) {
        worker = this.workerFactory({ peer, params, config: this.config });
      } else if (params.mock) {
        worker = new MockStreamWorker({ peerId: peer.peer_id, runtime });
      } else {
        worker = createHeadlessWorker({
          runtime,
          config: this.config,
          peerId: peer.peer_id,
          sessionId,
          model,
          effort,
          modelProvider: codexProvider,
          profile: codexProfile,
          settingsPath: claudeSettings,
          allowedTools: claudeAllowedTools,
          permissionMode: params.permission_mode,
          noMcp: Boolean(params.no_mcp),
          sandboxMode: params.sandbox_mode || params.sandbox,
          cwd,
          env: { ...params.env, ...sessionEnv },
        });
      }

      this.workers.set(peer.peer_id, worker);
      let lastProgressEmitMs = 0;
      worker.on('progress', (text) => {
        if (this.closed) return;
        const nowMs = Date.now();
        if (nowMs - lastProgressEmitMs < 600) return;
        const clean = cleanSummary(text, 120);
        if (!clean) return;
        lastProgressEmitMs = nowMs;
        const cur = this.db.getPeer(peer.peer_id);
        if (cur && cur.state === 'busy') {
          this.db.updatePeerState(peer.peer_id, 'busy', {
            metadata: { summary: clean, needs_input: false },
          });
          this._emitMonitorEvent('peer.updated', { peer_id: peer.peer_id });
        }
      });
      worker.on('stderr', (line) => {
        if (this.closed) return;
        this._recordWorkerStderr(peer.peer_id, line);
      });
      worker.on('session_id', (sid) => {
        if (this.closed) return;
        const cur = this.db.getPeer(peer.peer_id);
        if (cur && cur.session_id !== sid) {
          this.db.updatePeerState(peer.peer_id, cur.state, { session_id: sid });
        }
      });
      // codex worker 가 턴마다 세션 파일에서 읽은 provider · model · effort. 요청한 값이 아니라 그 턴에 쓰인 값이므로
      // spawn 때 적은 값을 덮어쓴다. TUI 가 같은 세션 파일을 찾으면 같은 값이 나온다
      worker.on('model_info', ({ provider, model, effort }) => {
        if (this.closed) return
        const cur = this.db.getPeer(peer.peer_id)
        if (!cur) return
        this.db.updatePeerState(peer.peer_id, cur.state, {
          ...(model ? { model } : {}),
          metadata: { ...(provider ? { provider } : {}), ...(effort ? { effort } : {}) },
        })
        this._emitMonitorEvent('peer.updated', { peer_id: peer.peer_id })
      })
      worker.on('exit', () => {
        this.workers.delete(peer.peer_id);
        if (this.closed) return;
        const cur = this.db.getPeer(peer.peer_id);
        if (cur && !['archived', 'deleted', 'closed', 'detached'].includes(cur.state)) {
          this.db.updatePeerState(peer.peer_id, 'closed');
          this._emitMonitorEvent('peer.closed', { peer_id: peer.peer_id });
        }
        endSession(this.config, peer.peer_id)
      });

      worker.start();
      peer = this.db.updatePeerState(peer.peer_id, 'idle', {
        pid: worker.pid,
        session_id: peer.session_id || worker.sessionId,
        metadata: {
          summary: cleanSummary(params.initial_prompt) || 'Spawned worker ready',
          needs_input: false,
        },
      });
      this._emitMonitorEvent('peer.updated', { peer_id: peer.peer_id });

      let initialResult = null;
      if (params.initial_prompt) {
        const sendRes = await this.sendMessage({
          to: peer.peer_id,
          from: params.spawned_by || { runtime: 'cli', name: 'spawner' },
          body: params.initial_prompt,
          reply_expected: params.reply_expected !== false,
          raw_body: true,
          await_delivery: params.await_initial !== false,
          timeout_ms: params.timeout_ms || 180_000,
        });
        initialResult = sendRes.worker_result || sendRes;
        peer = this.db.getPeer(peer.peer_id);
      }

      return {
        peer: sanitizePeerForClient(peer),
        initial_result: initialResult,
        ...(notice ? { notice } : {}),
      };
    }

    // mode === 'pane' (tmux · Windows Terminal: runtime/panes.mjs)
    let args = [];
    let bin = this.config.claudeBin;
    if (runtime === 'agy') {
      bin = this.config.agyBin;
      // 헤드리스와 같은 CLI 모델 이름을 넘긴다. 넘기지 않으면 agy 기본 모델로 떠서 peer 에 적은 model 과 달라진다
      args = [
        ...(sessionId ? ['--conversation', sessionId] : []),
        '--model',
        resolveAgyModels(model).cliModel,
        ...(effort ? ['--effort', effort] : []),
      ];
    } else if (runtime === 'cc') {
      bin = this.config.claudeBin;
      args = [
        '--name',
        name,
        ...(model ? ['--model', model] : []),
        ...(claudeSettings ? ['--settings', claudeSettings] : []),
        ...(claudeAllowedTools ? ['--allowedTools', ...claudeAllowedTools] : []),
        ...(effort ? ['--effort', effort] : []),
      ];
    } else if (runtime === 'codex') {
      bin = this.config.codexBin;
      const session = await codexSessionArgs({ bin, session: peer.peer_id, profile: codexProfile, cwd, env: { ...process.env, ...sessionEnv } })
      if (session.problem) this._recordWorkerStderr(peer.peer_id, session.problem)
      args = [
        ...(codexProfile ? ['-p', codexProfile] : []),
        '-C',
        cwd,
        ...(model ? ['-m', model] : []),
        ...(codexProvider ? ['-c', `model_provider=${codexProvider}`] : []),
        ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []),
        ...session.args,
      ];
    }
    const { pane, metadata: paneMetadata } = await openPane({
      config: this.config,
      runtime,
      bin,
      args,
      cwd,
      name,
      tmuxSocket: params.tmux_socket || null,
      env: sessionEnv,
    });
    peer = this.db.updatePeerState(peer.peer_id, 'idle', {
      pane_id: pane.paneId,
      metadata: { ...peer.metadata, ...paneMetadata },
    });

    return { peer: sanitizePeerForClient(peer), pane, ...(notice ? { notice } : {}) };
  }

  _resolveClosing(params) {
    const targetRaw = String(params.target || params.peer_id || '').trim();
    if (!targetRaw) {
      throw new RpcError('INVALID_PARAMS', 'Missing "target" for close');
    }

    const res = resolveTarget(this.db, targetRaw, {
      includeOffline: true,
      checkNativeClaude: false,
      cwd: params.cwd || null,
    });
    if (!res.ok) {
      throw new RpcError(res.code, res.message, { candidates: res.candidates });
    }
    return res.peer
  }

  async closePeer(params = {}) {
    const peer = this._resolveClosing(params)
    const previousState = peer.state;
    const policy = params.policy || (peer.origin === 'spawned' ? 'archive' : 'graceful');
    if (!CLOSE_POLICIES.has(policy)) {
      throw new RpcError('INVALID_PARAMS', `Invalid close policy "${policy}"`);
    }
    const force = Boolean(params.force);
    const reason = params.reason || 'Closed via peer-bridge';

    // Ownership Safety Rule: never destructively close user-opened attached sessions without force=true
    if (peer.origin === 'attached' && policy !== 'detach' && !force) {
      throw new RpcError(
        'OWNERSHIP_PROTECTED',
        `Refusing to close attached session "${makeHandle(peer)}" with policy="${policy}". Use policy="detach" to unlink safely or pass force=true to override.`,
        { peer_id: peer.peer_id, handle: makeHandle(peer), origin: peer.origin },
      );
    }

    // Emit shutdown notification to waiters & channel subscribers
    const shutdownEnvelope = {
      msg_id: makeId('msg'),
      kind: 'system',
      action: 'shutdown',
      target: makeHandle(peer),
      policy,
      reason,
      created_at: nowIso(),
    };

    const waiterSet = this.waiters.get(peer.peer_id);
    if (waiterSet) {
      for (const entry of waiterSet) {
        clearTimeout(entry.timer);
        entry.resolve({ woke: true, reason: 'shutdown', system: shutdownEnvelope, messages: [] });
      }
      this.waiters.delete(peer.peer_id);
    }

    const subs = this.channelSubscribers.get(peer.peer_id);
    if (subs) {
      for (const pushFn of subs) {
        try {
          pushFn({ event: 'system', system: shutdownEnvelope });
        } catch {
          // ignore
        }
      }
      this.channelSubscribers.delete(peer.peer_id);
    }

    if (policy === 'detach') {
      const updated = this.db.updatePeerState(peer.peer_id, 'detached');
      return {
        closed_peer: sanitizePeerForClient(updated),
        previous_state: previousState,
        action_taken: 'detached',
        conversation_action: 'none',
      };
    }

    // Stop managed headless worker if running
    let workerStopped = false;
    const worker = this.workers.get(peer.peer_id);
    if (worker) {
      await worker.stop();
      this.workers.delete(peer.peer_id);
      workerStopped = true;
    }

    // Close the tmux pane or Windows Terminal tab of a spawned pane peer
    let paneClosed = false;
    if (peer.pane_id && (peer.origin === 'spawned' || force)) {
      await closePane({ config: this.config, paneId: peer.pane_id, metadata: peer.metadata });
      paneClosed = true;
    }

    // Antigravity ConversationService archive / delete
    let conversationAction = 'none';
    if (
      peer.runtime === 'agy' &&
      peer.session_id &&
      !String(peer.session_id).startsWith('mock-') &&
      (policy === 'archive' || policy === 'delete')
    ) {
      const lsAddress = params.ls_address || peer.ls_address || process.env.ANTIGRAVITY_LS_ADDRESS;
      const csrfToken = params.csrf_token || peer.csrf_token || process.env.ANTIGRAVITY_CSRF_TOKEN;
      const projectId = params.project_id || peer.project_id || process.env.ANTIGRAVITY_PROJECT_ID;
      const api = this.convApiFactory({ lsAddress, csrfToken, projectId });
      if (api.isConfigured()) {
        if (policy === 'archive') {
          await api.updateConversation(peer.session_id, { archived: true });
          conversationAction = 'archived';
        } else if (policy === 'delete') {
          await api.deleteConversation(peer.session_id, { force });
          conversationAction = 'deleted';
        }
      }
    }

    const finalState = policy === 'delete' ? 'deleted' : policy === 'archive' ? 'archived' : 'closed';
    const updated = this._endPeer(peer.peer_id, finalState, {
      metadata: { summary: cleanSummary(reason), needs_input: false },
    });
    this._emitMonitorEvent('peer.closed', { peer_id: peer.peer_id });

    return {
      closed_peer: sanitizePeerForClient(updated),
      previous_state: previousState,
      action_taken: finalState,
      worker_stopped: workerStopped,
      pane_closed: paneClosed,
      conversation_action: conversationAction,
    };
  }

  _resolveTaskWaiters(requestId, task) {
    const set = this.taskWaiters.get(requestId);
    if (!set) return;
    for (const entry of set) {
      clearTimeout(entry.timer);
      entry.resolve(task);
    }
    this.taskWaiters.delete(requestId);
  }

  _resolveWorkflowWaiters(workflowId, wf) {
    const set = this.workflowWaiters.get(workflowId);
    if (!set) return;
    for (const entry of set) {
      clearTimeout(entry.timer);
      entry.resolve(wf);
    }
    this.workflowWaiters.delete(workflowId);
  }

  async _sendTaskCallbackIfNeeded(task) {
    if (!task || !task.notify_on_finish || task.callback_sent || !task.callback_to) {
      return task;
    }
    const updated = this.db.updateTask(task.request_id, { callback_sent: true });
    try {
      await this.sendMessage({
        to: updated.callback_to,
        from: updated.to_handle || updated.to_peer_id,
        thread_id: updated.thread_id,
        kind: 'reply',
        reply_expected: false,
        body: formatTaskCallbackXml(updated),
      }, { skipNoReplyGuard: true, skipHopGuard: true });
    } catch {
      // callback peer may have gone offline; task state remains persisted
    }
    return updated;
  }

  async _finalizeTaskFromWorker(requestId, turnRes, err) {
    const existing = this.db.getTask(requestId);
    if (!existing) return null;
    if (['completed', 'failed', 'cancelled'].includes(existing.status)) {
      return existing;
    }
    const artifactReport = verifyArtifacts(existing.expected_artifacts, existing.cwd || process.cwd());
    let status = 'completed';
    let errorMsg = null;
    let summary = turnRes?.response || '';
    if (err || turnRes?.is_error) {
      status = 'failed';
      errorMsg = err?.message || turnRes?.error || 'Worker task execution failed';
    } else if (existing.require_artifacts && !artifactReport.verified) {
      status = 'failed';
      errorMsg = `Required artifacts missing: ${artifactReport.missing.join(', ')}`;
    }
    let updated = this.db.updateTask(requestId, {
      status,
      result_summary: summary,
      artifact_report: artifactReport,
      error: errorMsg,
    });
    updated = await this._sendTaskCallbackIfNeeded(updated);
    const taskSummary = cleanSummary(
      updated.result_summary || updated.error || updated.title || updated.status,
    );
    if (updated.to_peer_id) {
      const assignee = this.db.getPeer(updated.to_peer_id);
      if (assignee) {
        this.db.updatePeerState(assignee.peer_id, assignee.state, {
          metadata: { summary: taskSummary, needs_input: false },
        });
      }
    }
    this._emitMonitorEvent('task.updated', { request_id: requestId, peer_id: updated.to_peer_id });
    this._resolveTaskWaiters(requestId, updated);
    return updated;
  }

  async delegateTask(params = {}) {
    const toRaw = String(params.to || '').trim();
    const prompt = String(params.prompt ?? params.body ?? params.message ?? '').trim();
    if (!toRaw) throw new RpcError('INVALID_PARAMS', 'Missing "to" target for task delegation');
    if (!prompt) throw new RpcError('INVALID_PARAMS', 'Missing "prompt" / "body" for task delegation');

    const { sender, resolved } = this._resolveDelivery(params, { checkNativeClaude: false })
    // task 의 상태는 그 작업을 하는 컴퓨터의 데몬에 있어야 상대가 task complete 로 끝낼 수 있다
    if (resolved.match_type == 'remote') {
      const { runtime, name, remote } = resolved.peer
      const there = `${runtime}:${name.slice(0, name.lastIndexOf('@'))}`
      throw new RpcError('INVALID_PARAMS', `A task runs on the computer of its peer. Create it there: "--on ${remote}" with the address ${there}.`)
    }

    const target = resolved.peer;
    const fromHandle =
      sender.runtime && sender.name ? `${sender.runtime}:${sender.name}` : sender.name || 'cli:external';
    const requestId = params.request_id || makeId('req');
    const threadId = params.thread_id || makeId('thr');
    const callbackTo =
      params.callback_to !== undefined
        ? params.callback_to || null
        : params.notify_on_finish === false
          ? null
          : sender.id || (sender.runtime !== 'cli' ? fromHandle : null);

    const expectedArtifacts = Array.isArray(params.expected_artifacts)
      ? params.expected_artifacts.map((p) => String(p).trim()).filter(Boolean)
      : [];
    const acceptanceCriteria = Array.isArray(params.acceptance_criteria)
      ? params.acceptance_criteria.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const notifyOnFinish = params.notify_on_finish !== false;
    const requireArtifacts = Boolean(params.require_artifacts);
    const taskCwd = params.cwd || target.cwd || process.cwd();
    const hasManagedWorker = Boolean(this.workers.get(target.peer_id) && !this.workers.get(target.peer_id).closed);

    const task = this.db.insertTask({
      request_id: requestId,
      workflow_id: params.workflow_id || null,
      step_key: params.step_key || null,
      thread_id: threadId,
      from_handle: fromHandle,
      callback_to: callbackTo,
      to_peer_id: target.peer_id,
      to_handle: makeHandle(target),
      cwd: taskCwd,
      title: params.title || null,
      body: prompt,
      expected_artifacts: expectedArtifacts,
      acceptance_criteria: acceptanceCriteria,
      require_artifacts: requireArtifacts,
      notify_on_finish: notifyOnFinish,
      status: hasManagedWorker ? 'running' : 'pending',
    });

    if (params.title) {
      this.db.updatePeerState(target.peer_id, target.state, {
        metadata: { summary: cleanSummary(`Task: ${params.title}`) },
      });
    }
    this._emitMonitorEvent('task.updated', { request_id: requestId, peer_id: target.peer_id });

    const contract = taskToContract(task);
    const sendRes = await this.sendMessage({
      to: target.peer_id,
      from: params.from || fromHandle,
      thread_id: threadId,
      kind: 'prompt',
      body: prompt,
      reply_expected: true,
      max_hops: params.max_hops,
      contract,
      await_delivery: Boolean(params.wait && hasManagedWorker),
      timeout_ms: params.timeout_ms || 180_000,
    }, { skipNoReplyGuard: true });

    // A delegation is an explicit new request, so a thread closed with reply_expected=false does not block it.
    // Its hops still count: task.delegate is an RPC, and re-delegating on one thread must stay bounded.
    if (sendRes.blocked) {
      this.db.updateTask(requestId, { status: 'failed', msg_id: sendRes.msg_id, error: sendRes.code });
      this._emitMonitorEvent('task.updated', { request_id: requestId, peer_id: target.peer_id });
      throw new RpcError(sendRes.code, sendRes.message, { request_id: requestId, thread_id: threadId });
    }

    this.db.updateTask(requestId, { msg_id: sendRes.msg_id });

    if (params.wait) {
      return this.waitForTask({
        request_id: requestId,
        timeout_ms: params.timeout_ms || 180_000,
      });
    }

    return this.db.getTask(requestId);
  }

  async completeTask(params = {}) {
    const requestId = String(params.request_id || '').trim();
    if (!requestId) {
      throw new RpcError('INVALID_PARAMS', 'Missing "request_id"');
    }
    const existing = this.db.getTask(requestId);
    if (!existing) {
      throw new RpcError('NOT_FOUND', `Task "${requestId}" not found`);
    }
    const requestedStatus = String(params.status || 'completed').toLowerCase();
    if (!TASK_STATUSES.has(requestedStatus) || requestedStatus === 'pending' || requestedStatus === 'running') {
      throw new RpcError('INVALID_PARAMS', `Invalid terminal task status "${requestedStatus}"`);
    }

    const artifactReport = verifyArtifacts(existing.expected_artifacts, existing.cwd || process.cwd());
    let finalStatus = requestedStatus;
    let errorMsg = params.error || null;
    if (finalStatus === 'completed' && existing.require_artifacts && !artifactReport.verified) {
      finalStatus = 'failed';
      errorMsg = `Required artifacts missing: ${artifactReport.missing.join(', ')}`;
    }

    let updated = this.db.updateTask(requestId, {
      status: finalStatus,
      result_summary: params.summary ?? params.result_summary ?? existing.result_summary,
      artifact_report: artifactReport,
      error: errorMsg,
    });
    updated = await this._sendTaskCallbackIfNeeded(updated);
    const taskSummary = cleanSummary(
      updated.result_summary || updated.error || updated.title || updated.status,
    );
    if (updated.to_peer_id) {
      const assignee = this.db.getPeer(updated.to_peer_id);
      if (assignee) {
        this.db.updatePeerState(assignee.peer_id, assignee.state, {
          metadata: { summary: taskSummary, needs_input: false },
        });
      }
    }
    this._emitMonitorEvent('task.updated', { request_id: requestId, peer_id: updated.to_peer_id });
    this._resolveTaskWaiters(requestId, updated);
    return updated;
  }

  getTask(params = {}) {
    const requestId = String(params.request_id || '').trim();
    if (!requestId) throw new RpcError('INVALID_PARAMS', 'Missing "request_id"');
    const task = this.db.getTask(requestId);
    if (!task) throw new RpcError('NOT_FOUND', `Task "${requestId}" not found`);
    return task;
  }

  listTasks(params = {}) {
    const scopeCwd = params.cwd || null;
    let toPeerId = params.to_peer_id || null;
    if (!toPeerId && params.to) {
      const peer = this._lookupPeer({ target: params.to, cwd: scopeCwd });
      if (peer) toPeerId = peer.peer_id;
    }
    let tasks = this.db.listTasks({
      workflowId: params.workflow_id || null,
      status: params.status || null,
      toPeerId,
      limit: scopeCwd ? Math.max(Number(params.limit || 50) * 4, 200) : params.limit || 50,
    });
    if (scopeCwd) {
      tasks = tasks
        .filter((t) => {
          if (t.cwd && isSameProjectScope(t.cwd, scopeCwd)) return true;
          const peer = t.to_peer_id ? this.db.getPeer(t.to_peer_id) : null;
          return Boolean(peer?.cwd && isSameProjectScope(peer.cwd, scopeCwd));
        })
        .slice(0, params.limit || 50);
    }
    return { count: tasks.length, tasks };
  }

  waitForTask(params = {}, signal = null) {
    const requestId = String(params.request_id || '').trim();
    if (!requestId) {
      return Promise.reject(new RpcError('INVALID_PARAMS', 'Missing "request_id"'));
    }
    const existing = this.db.getTask(requestId);
    if (!existing) {
      return Promise.reject(new RpcError('NOT_FOUND', `Task "${requestId}" not found`));
    }
    if (['completed', 'failed', 'cancelled'].includes(existing.status)) {
      return Promise.resolve(existing);
    }

    const timeoutMs = Math.max(50, Number(params.timeout_ms ?? 180_000));
    return new Promise((resolve, reject) => {
      if (!this.taskWaiters.has(requestId)) {
        this.taskWaiters.set(requestId, new Set());
      }
      const set = this.taskWaiters.get(requestId);
      const cleanup = () => {
        set.delete(entry);
        if (set.size === 0) this.taskWaiters.delete(requestId);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new RpcError('TIMEOUT', `Timed out waiting for task "${requestId}" after ${timeoutMs}ms`));
      }, timeoutMs);

      const entry = {
        timer,
        resolve: (task) => {
          cleanup();
          resolve(task);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      set.add(entry);

      if (signal) {
        const onAbort = () => {
          clearTimeout(timer);
          cleanup();
          reject(new RpcError('ABORTED', 'Task wait aborted'));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  runWorkflow(params = {}, { caller = null } = {}) {
    return this.orchestrator.runWorkflow(params, { caller });
  }

  getWorkflow(params = {}) {
    const workflowId = String(params.workflow_id || '').trim();
    if (!workflowId) throw new RpcError('INVALID_PARAMS', 'Missing "workflow_id"');
    const wf = this.db.getWorkflow(workflowId);
    if (!wf) throw new RpcError('NOT_FOUND', `Workflow "${workflowId}" not found`);
    return wf;
  }

  listWorkflows(params = {}) {
    const scopeCwd = params.cwd || null;
    let workflows = this.db.listWorkflows({
      status: params.status || null,
      template: params.template || null,
      limit: scopeCwd ? Math.max(Number(params.limit || 50) * 4, 200) : params.limit || 50,
    });
    if (scopeCwd) {
      workflows = workflows
        .filter((wf) => wf.spec?.cwd && isSameProjectScope(wf.spec.cwd, scopeCwd))
        .slice(0, params.limit || 50);
    }
    return { count: workflows.length, workflows };
  }

  waitForWorkflow(params = {}, signal = null) {
    const workflowId = String(params.workflow_id || '').trim();
    if (!workflowId) {
      return Promise.reject(new RpcError('INVALID_PARAMS', 'Missing "workflow_id"'));
    }
    const existing = this.db.getWorkflow(workflowId);
    if (!existing) {
      return Promise.reject(new RpcError('NOT_FOUND', `Workflow "${workflowId}" not found`));
    }
    if (['completed', 'failed', 'cancelled'].includes(existing.status)) {
      return Promise.resolve(existing);
    }

    const timeoutMs = Math.max(50, Number(params.timeout_ms ?? 300_000));
    return new Promise((resolve, reject) => {
      if (!this.workflowWaiters.has(workflowId)) {
        this.workflowWaiters.set(workflowId, new Set());
      }
      const set = this.workflowWaiters.get(workflowId);
      const cleanup = () => {
        set.delete(entry);
        if (set.size === 0) this.workflowWaiters.delete(workflowId);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(
          new RpcError('TIMEOUT', `Timed out waiting for workflow "${workflowId}" after ${timeoutMs}ms`),
        );
      }, timeoutMs);

      const entry = {
        timer,
        resolve: (wf) => {
          cleanup();
          resolve(wf);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      set.add(entry);

      if (signal) {
        const onAbort = () => {
          clearTimeout(timer);
          cleanup();
          reject(new RpcError('ABORTED', 'Workflow wait aborted'));
        };
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  cancelWorkflow(params = {}) {
    const workflowId = String(params.workflow_id || '').trim();
    if (!workflowId) throw new RpcError('INVALID_PARAMS', 'Missing "workflow_id"');
    const existing = this.db.getWorkflow(workflowId);
    if (!existing) throw new RpcError('NOT_FOUND', `Workflow "${workflowId}" not found`);
    if (['completed', 'failed', 'cancelled'].includes(existing.status)) {
      return existing;
    }
    const reason = params.reason || 'Cancelled via workflow.cancel';
    const updated = this.db.updateWorkflow(workflowId, {
      status: 'cancelled',
      state: { ...(existing.state || {}), phase: 'cancelled' },
      error: reason,
    });
    this._emitMonitorEvent('workflow.updated', { workflow_id: workflowId, status: 'cancelled' });
    this._resolveWorkflowWaiters(workflowId, updated);
    return updated;
  }

  // 카드 세션은 파일만 읽어 빠르고, 사용자가 직접 연 세션을 찾는 것(include_host)은 몇 초가 걸릴 수 있다. include_cards 는 include_host 가
  // false 여도 카드 세션의 행을 내고, 사용자가 볼 실패한 카드(failed_cards)를 더한다
  async getMonitorSnapshot(params = {}) {
    const includeOffline = params.include_offline !== false;
    const includeHost = params.include_host !== false;
    const brokerPeers = this.listPeers({ include_offline: includeOffline }).peers;
    const cards = params.include_cards ? await listCardStates(cardsDir(this.config), { all: true }) : []
    const hostPeers = includeHost
      ? await discoverHostPeers(this.config, {
          includeStopped: includeOffline,
          skipPidCheck: this.skipNativePidCheck,
        })
      : attachCardSessions([], cards, { includeStopped: includeOffline })

    const { peers, counts } = mergeAllPeers(brokerPeers, hostPeers, {
      runtime: params.runtime || null,
      cwd: params.cwd || null,
      includeStopped: includeOffline,
      claudeDir: this.config.claudeDir,
    });
    const activeWorkflows = this.listWorkflows({
      status: 'running',
      cwd: params.cwd || null,
      limit: 50,
    }).workflows.length;

    return {
      daemon: this.getStatus(),
      active_workflows: activeWorkflows,
      counts,
      approvals: this.approvals.list(),
      peers: this._monitorRows(peers),
      ...(params.include_cards ? { failed_cards: this._monitorRows(failedCardRows(cards)) } : {}),
    };
  }

  // broker 의 행은 listPeers 가 조상과 제한을 이미 냈다. 카드 세션의 기록은 그 카드의 sessionId 로 찾는다
  _monitorRows(rows) {
    return attachOpenCommands(rows).map((row) => (row.source == 'broker' ? row : { ...row, ...this._relationsOf(row.card?.session_id) }))
  }

  async subscribeMonitor(params = {}, pushFn) {
    this.monitorSubscribers.add(pushFn);
    this.cardWatcher.start()
    const unsubscribe = () => {
      this.monitorSubscribers.delete(pushFn)
      if (this.monitorSubscribers.size == 0) this.cardWatcher.stop()
    }
    try {
      return { subscribed: true, snapshot: await this.getMonitorSnapshot(params), unsubscribe }
    } catch (err) {
      unsubscribe()
      throw err
    }
  }

  tailLogs(params = {}) {
    let peerId = params.peer_id || null;
    if (!peerId && params.peer) {
      const peer = this._lookupPeer({ target: params.peer, cwd: params.cwd || null });
      if (peer) peerId = peer.peer_id;
    }
    const entries = this.db.tailLogs({
      threadId: params.thread_id || null,
      peerId,
      limit: params.limit || 20,
    });
    return { count: entries.length, entries };
  }

  async shutdown() {
    if (this.closed) return;
    this.closed = true;
    for (const [, waiterSet] of this.waiters) {
      for (const entry of waiterSet) {
        clearTimeout(entry.timer);
        entry.resolve({ woke: false, reason: 'daemon_shutdown', messages: [] });
      }
    }
    this.waiters.clear();
    for (const [, waiterSet] of this.replyWaiters) {
      for (const entry of [...waiterSet]) entry.settle({ reply_status: 'daemon_shutdown', reply: null })
    }
    for (const [, waiterSet] of this.taskWaiters) {
      for (const entry of waiterSet) {
        clearTimeout(entry.timer);
        entry.reject(new RpcError('DAEMON_SHUTDOWN', 'Broker shutting down'));
      }
    }
    this.taskWaiters.clear();
    for (const [, waiterSet] of this.workflowWaiters) {
      for (const entry of waiterSet) {
        clearTimeout(entry.timer);
        entry.reject(new RpcError('DAEMON_SHUTDOWN', 'Broker shutting down'));
      }
    }
    this.workflowWaiters.clear();
    this.channelSubscribers.clear();
    this.monitorSubscribers.clear();
    this.cardWatcher.stop()

    // Each worker's 'exit' handler removes its entry from this.workers and then returns early because
    // this.closed is set, so take the peer ids before stopping and record here that those processes ended.
    const ownedPeerIds = [...this.workers.keys()];
    const stops = [];
    for (const worker of this.workers.values()) {
      stops.push(worker.stop().catch(() => {}));
    }
    await Promise.all(stops);
    for (const peerId of ownedPeerIds) {
      endSession(this.config, peerId)
      const peer = this.db.getPeer(peerId);
      // Same active states as StateDB.listPeers; an error row keeps its state and the error summary.
      if (!peer || !['starting', 'idle', 'busy', 'waiting'].includes(peer.state)) continue;
      this.db.updatePeerState(peerId, 'closed', {
        metadata: { summary: 'worker stopped: pbridged shut down', needs_input: false },
      });
    }
    this.workers.clear();
    this.db.close();
  }
}
