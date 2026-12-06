import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isProcessAlive } from '../config.mjs';
import { isSameProjectScope } from '../project.mjs';
import { cleanSummary, makeHandle } from '../protocol.mjs';
import { PaseoClient } from './paseo.mjs';

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function toEpochMs(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num > 1e12 ? num : num * 1000;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback;
}

function readHeadAndTail(filePath, headBytes = 2048, tailBytes = 4096) {
  let fd = null;
  try {
    const stat = fs.statSync(filePath);
    fd = fs.openSync(filePath, 'r');
    const headLen = Math.min(headBytes, stat.size);
    const headBuf = Buffer.alloc(headLen);
    if (headLen > 0) fs.readSync(fd, headBuf, 0, headLen, 0);

    const tailLen = Math.min(tailBytes, stat.size);
    const tailPos = Math.max(0, stat.size - tailLen);
    const tailBuf = Buffer.alloc(tailLen);
    if (tailLen > 0) fs.readSync(fd, tailBuf, 0, tailLen, tailPos);

    return {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      head: headBuf.toString('utf8'),
      tail: tailBuf.toString('utf8'),
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
}

function normalizeClaudeState(job, session, sessionAlive) {
  const jobState = String(job?.state || '').toLowerCase();
  if (jobState === 'blocked' || Boolean(job?.needsAsk)) {
    return 'needs_input';
  }
  if (jobState === 'working') {
    return 'working';
  }
  const sessStatus = String(session?.status || '').toLowerCase();
  if (sessionAlive && ['busy', 'running', 'shell'].includes(sessStatus) && jobState !== 'done') {
    return 'working';
  }
  if (jobState === 'done') {
    return 'done';
  }
  if (sessionAlive && ['idle', 'active', 'ready', 'waiting'].includes(sessStatus)) {
    return 'done';
  }
  if (sessionAlive) {
    return 'done';
  }
  return 'stopped';
}

function extractClaudeSummary(displayState, job, session) {
  if (displayState === 'done') {
    return cleanSummary(job?.output?.result || job?.detail || session?.summary || '');
  }
  if (displayState === 'needs_input') {
    const ask = typeof job?.needsAsk === 'string' ? job.needsAsk : job?.needsAsk?.question || '';
    return cleanSummary(job?.detail || ask || 'Awaiting input');
  }
  if (displayState === 'working') {
    const fallback = session?.status === 'shell' ? 'Running shell' : 'Working';
    return cleanSummary(job?.detail || fallback);
  }
  return cleanSummary(job?.detail || 'stopped');
}

export function scanClaudeHostPeers(claudeDir, { skipPidCheck = false, includeStopped = true } = {}) {
  const peers = [];
  if (!claudeDir || !fs.existsSync(claudeDir)) return peers;

  const sessionsByJob = new Map();
  const sessionsBySid = new Map();
  const liveSessions = [];

  const sessionsDir = path.join(claudeDir, 'sessions');
  if (fs.existsSync(sessionsDir)) {
    let files = [];
    try {
      files = fs.readdirSync(sessionsDir);
    } catch {
      files = [];
    }
    for (const file of files) {
      // Strictly ignore .key or non-JSON files
      if (!file.endsWith('.json')) continue;
      const fullPath = path.join(sessionsDir, file);
      const data = safeReadJson(fullPath);
      if (!data) continue;
      const pid = Number(data.pid);
      const alive = skipPidCheck ? true : Number.isInteger(pid) && pid > 0 && isProcessAlive(pid);
      if (!alive && !includeStopped) continue;
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {
        mtimeMs = Date.now();
      }
      const sessionId = String(data.sessionId || data.session_id || file.replace(/\.json$/, ''));
      const jobId = String(data.jobId || sessionId.slice(0, 8));
      const rec = { data, pid: Number.isInteger(pid) ? pid : null, alive, sessionId, jobId, mtimeMs };
      liveSessions.push(rec);
      sessionsByJob.set(jobId, rec);
      sessionsBySid.set(sessionId, rec);
    }
  }

  const matchedSessionIds = new Set();
  const jobsDir = path.join(claudeDir, 'jobs');
  if (fs.existsSync(jobsDir)) {
    let jobEntries = [];
    try {
      jobEntries = fs.readdirSync(jobsDir);
    } catch {
      jobEntries = [];
    }
    for (const entry of jobEntries) {
      const statePath = path.join(jobsDir, entry, 'state.json');
      if (!fs.existsSync(statePath)) continue;
      const job = safeReadJson(statePath);
      if (!job) continue;
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(statePath).mtimeMs;
      } catch {
        mtimeMs = Date.now();
      }
      const sid = String(job.sessionId || job.resumeSessionId || entry);
      const sessRec = sessionsByJob.get(entry) || sessionsBySid.get(sid) || null;
      if (sessRec) matchedSessionIds.add(sessRec.sessionId);

      const displayState = normalizeClaudeState(job, sessRec?.data || null, Boolean(sessRec?.alive));
      if (displayState === 'stopped' && !includeStopped) continue;

      const name = String(job.name || sessRec?.data?.name || entry.slice(0, 8));
      const cwd = job.cwd || sessRec?.data?.cwd || null;
      const updatedMs = Math.max(
        toEpochMs(job.updatedAt, 0),
        toEpochMs(sessRec?.data?.updatedAt, 0),
        toEpochMs(job.lastTerminalAt, 0),
        toEpochMs(sessRec?.data?.startedAt, 0),
        toEpochMs(job.createdAt, 0),
        mtimeMs,
      );

      peers.push({
        id: `host:cc:${sid}`,
        peer_id: null,
        handle: `cc:${name}`,
        runtime: 'cc',
        name,
        session_id: sid,
        job_id: entry,
        cwd,
        origin: 'host',
        exec_mode: 'background',
        state: job.state || (sessRec?.alive ? 'active' : 'stopped'),
        display_state: displayState,
        can_close: false,
        pid: sessRec?.pid ?? null,
        summary: extractClaudeSummary(displayState, job, sessRec?.data || null),
        updated_ms: updatedMs || Date.now(),
        source: 'claude-job',
      });
    }
  }

  for (const sessRec of liveSessions) {
    if (matchedSessionIds.has(sessRec.sessionId)) continue;
    const displayState = normalizeClaudeState(null, sessRec.data, sessRec.alive);
    if (displayState === 'stopped' && !includeStopped) continue;
    const name = String(sessRec.data.name || sessRec.data.agentName || sessRec.sessionId.slice(0, 8));
    const updatedMs = Math.max(
      toEpochMs(sessRec.data.updatedAt, 0),
      toEpochMs(sessRec.data.startedAt, 0),
      sessRec.mtimeMs,
    );
    peers.push({
      id: `host:cc:${sessRec.sessionId}`,
      peer_id: null,
      handle: `cc:${name}`,
      runtime: 'cc',
      name,
      session_id: sessRec.sessionId,
      job_id: sessRec.jobId,
      cwd: sessRec.data.cwd || null,
      origin: 'host',
      exec_mode: sessRec.data.kind || 'interactive',
      state: sessRec.data.status || (sessRec.alive ? 'active' : 'stopped'),
      display_state: displayState,
      can_close: false,
      pid: sessRec.pid,
      summary: extractClaudeSummary(displayState, null, sessRec.data),
      updated_ms: updatedMs || Date.now(),
      source: 'claude-session',
    });
  }

  const teamsDir = path.join(claudeDir, 'teams');
  if (fs.existsSync(teamsDir)) {
    let teamDirs = [];
    try {
      teamDirs = fs.readdirSync(teamsDir);
    } catch {
      teamDirs = [];
    }
    for (const team of teamDirs) {
      const cfgPath = path.join(teamsDir, team, 'config.json');
      const cfg = safeReadJson(cfgPath);
      if (!cfg || !Array.isArray(cfg.members)) continue;
      let mtimeMs = Date.now();
      try {
        mtimeMs = fs.statSync(cfgPath).mtimeMs;
      } catch {
        // ignore
      }
      for (const member of cfg.members) {
        if (!member?.name) continue;
        const st = String(member.status || 'active').toLowerCase();
        const displayState =
          st === 'stopped' || st === 'offline' ? 'stopped' : st === 'busy' || st === 'working' ? 'working' : 'done';
        if (displayState === 'stopped' && !includeStopped) continue;
        const sid = String(member.agentId || `${team}/${member.name}`);
        peers.push({
          id: `host:cc:team:${sid}`,
          peer_id: null,
          handle: `cc:${member.name}`,
          runtime: 'cc',
          name: String(member.name),
          session_id: sid,
          cwd: cfg.cwd || null,
          origin: 'host',
          exec_mode: 'teammate',
          state: st,
          display_state: displayState,
          can_close: false,
          pid: null,
          summary: cleanSummary(member.summary || `team: ${team}`),
          updated_ms: toEpochMs(member.updatedAt, mtimeMs),
          source: 'claude-team',
        });
      }
    }
  }

  return peers;
}

function collectJsonlFiles(dir, depth, maxDepth, out) {
  if (depth > maxDepth) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectJsonlFiles(full, depth + 1, maxDepth, out);
    } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
      try {
        const st = fs.statSync(full);
        out.push({ path: full, mtimeMs: st.mtimeMs });
      } catch {
        // ignore
      }
    }
  }
}

export function scanCodexHostPeers(
  codexDir,
  { includeStopped = true, maxFiles = 15, maxAgeDays = 14, nowMs = Date.now() } = {},
) {
  const peers = [];
  if (!codexDir) return peers;
  const sessionsDir = path.join(codexDir, 'sessions');
  if (!fs.existsSync(sessionsDir)) return peers;

  const files = [];
  collectJsonlFiles(sessionsDir, 0, 4, files);
  const cutoffMs = nowMs - maxAgeDays * 86_400_000;
  const recent = files
    .filter((f) => f.mtimeMs >= cutoffMs)
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
    .slice(0, maxFiles);

  for (const file of recent) {
    const slice = readHeadAndTail(file.path, 2048, 4096);
    if (!slice) continue;

    let sessionId = null;
    let cwd = null;
    let createdMs = slice.mtimeMs;
    const firstLine = slice.head.split(/\r?\n/).find((l) => l.trim().startsWith('{'));
    if (firstLine) {
      try {
        const meta = JSON.parse(firstLine);
        const payload = meta.payload || meta;
        sessionId = payload.session_id || payload.id || null;
        cwd = payload.cwd || null;
        createdMs = toEpochMs(payload.timestamp || meta.timestamp, slice.mtimeMs);
      } catch {
        // ignore parse errors
      }
    }
    if (!sessionId) {
      const m = path.basename(file.path).match(/([0-9a-f-]{8,})\.jsonl$/i);
      sessionId = m ? m[1] : path.basename(file.path, '.jsonl');
    }

    let lastSummary = '';
    let lastEventType = '';
    const tailLines = slice.tail.split(/\r?\n/).filter((l) => l.trim().startsWith('{'));
    for (const line of tailLines) {
      try {
        const ev = JSON.parse(line);
        const p = ev.payload || ev;
        const pType = String(p.type || ev.type || '').toLowerCase();
        if (pType) lastEventType = pType;
        if (pType === 'agent_message' && (p.message || p.text)) {
          lastSummary = cleanSummary(p.message || p.text, 120, { preferLast: true });
        } else if (ev.type === 'response_item' && p.role === 'assistant' && Array.isArray(p.content)) {
          const textPart = p.content.find((c) => c?.text || c?.output_text);
          if (textPart) {
            lastSummary = cleanSummary(textPart.text || textPart.output_text, 120, { preferLast: true });
          }
        }
      } catch {
        // partial tail line
      }
    }

    const ageMs = Math.max(0, nowMs - slice.mtimeMs);
    const isTerminal = lastEventType.includes('complete') || lastEventType.includes('abort');
    let displayState = 'stopped';
    if (ageMs < 15_000 && !isTerminal) {
      displayState = 'working';
    } else if (ageMs < 3_600_000) {
      displayState = 'done';
    }
    if (displayState === 'stopped' && !includeStopped) continue;

    const name = String(sessionId).slice(0, 8);
    peers.push({
      id: `host:codex:${sessionId}`,
      peer_id: null,
      handle: `codex:${name}`,
      runtime: 'codex',
      name,
      session_id: String(sessionId),
      cwd,
      origin: 'host',
      exec_mode: 'interactive',
      state: displayState,
      display_state: displayState,
      can_close: false,
      pid: null,
      summary: lastSummary || (displayState === 'stopped' ? 'stopped' : 'codex session'),
      updated_ms: Math.max(slice.mtimeMs, createdMs),
      source: 'codex-session',
    });
  }

  return peers;
}

function mapPaseoDisplayState(rawStatus) {
  const s = String(rawStatus || '').toLowerCase();
  if (['running', 'busy', 'starting', 'working', 'streaming'].includes(s)) return 'working';
  if (['waiting', 'input', 'blocked', 'needs_input', 'awaiting_input', 'permission'].includes(s)) {
    return 'needs_input';
  }
  if (['stopped', 'exited', 'closed', 'error', 'failed', 'offline'].includes(s)) return 'stopped';
  return 'done';
}

export async function scanPaseoHostPeers(
  config = {},
  { includeStopped = true, paseoClientFactory = null } = {},
) {
  const paseoHome = config.paseoHome || path.join(os.homedir(), '.paseo');
  const sockPath = path.join(paseoHome, 'daemon.sock');

  if (!paseoClientFactory && !config.paseoHost && !fs.existsSync(sockPath)) {
    return [];
  }

  try {
    const client = paseoClientFactory
      ? paseoClientFactory({ host: config.paseoHost, home: config.paseoHome })
      : new PaseoClient({
          paseoBin: config.paseoBin,
          host: config.paseoHost,
          home: config.paseoHome,
        });

    const agents = await Promise.race([
      client.listAgents({ includeStopped }),
      new Promise((_, reject) => setTimeout(() => reject(new Error('paseo timeout')), 1500)),
    ]);
    if (!Array.isArray(agents)) return [];

    const peers = [];
    for (const agent of agents) {
      const id = String(agent.id || agent.agentId || '').trim();
      if (!id) continue;
      const displayState = mapPaseoDisplayState(agent.status);
      if (displayState === 'stopped' && !includeStopped) continue;
      const name = String(agent.title || agent.name || id.slice(0, 8));
      peers.push({
        id: `host:paseo:${id}`,
        peer_id: null,
        handle: `paseo:${name}`,
        runtime: 'paseo',
        name,
        session_id: id,
        cwd: agent.cwd || agent.workingDirectory || null,
        origin: 'host',
        exec_mode: 'external',
        state: String(agent.status || 'idle'),
        display_state: displayState,
        can_close: false,
        pid: null,
        summary: cleanSummary(agent.summary || agent.lastMessage || agent.provider || 'paseo agent'),
        updated_ms: toEpochMs(agent.updatedAt || agent.updated_at || agent.createdAt, Date.now()),
        source: 'paseo-host',
      });
    }
    return peers;
  } catch {
    return [];
  }
}

export async function discoverHostPeers(config = {}, opts = {}) {
  const includeStopped = opts.includeStopped !== false;
  const ccPeers = scanClaudeHostPeers(config.claudeDir, {
    skipPidCheck: Boolean(opts.skipPidCheck),
    includeStopped,
  });
  const codexPeers = scanCodexHostPeers(config.codexDir, {
    includeStopped,
    nowMs: opts.nowMs || Date.now(),
  });
  const paseoPeers = await scanPaseoHostPeers(config, {
    includeStopped,
    paseoClientFactory: opts.paseoClientFactory || null,
  });
  return [...ccPeers, ...codexPeers, ...paseoPeers];
}

export function normalizeBrokerPeer(peer) {
  const meta = peer.metadata || {};
  const rawState = String(peer.state || 'idle').toLowerCase();
  let displayState = 'done';
  if (rawState === 'starting' || rawState === 'busy') {
    displayState = 'working';
  } else if (rawState === 'error') {
    displayState = 'error';
  } else if (rawState === 'blocked' || meta.needs_input === true) {
    displayState = 'needs_input';
  } else if (['archived', 'closed', 'deleted', 'detached'].includes(rawState)) {
    displayState = 'stopped';
  } else {
    displayState = 'done';
  }

  let summary = cleanSummary(meta.summary || '');
  if (rawState === 'error') {
    summary = summary ? (summary.startsWith('[error]') ? summary : `[error] ${summary}`) : '[error] worker error';
  } else if (!summary && displayState === 'stopped') {
    summary = rawState;
  }

  const canClose =
    peer.origin === 'spawned' && !['archived', 'closed', 'deleted', 'detached'].includes(rawState);

  return {
    id: peer.peer_id,
    peer_id: peer.peer_id,
    handle: peer.handle || makeHandle(peer),
    runtime: peer.runtime,
    name: peer.name,
    session_id: peer.session_id || null,
    cwd: peer.cwd || null,
    origin: peer.origin || 'attached',
    exec_mode: peer.exec_mode || 'interactive',
    state: peer.state,
    display_state: displayState,
    can_close: canClose,
    pid: peer.pid ?? null,
    summary,
    updated_ms: toEpochMs(peer.updated_at || peer.created_at, Date.now()),
    source: 'broker',
  };
}

export function computePeerCounts(peers) {
  const counts = {
    needs_input: 0,
    working: 0,
    done: 0,
    error: 0,
    stopped: 0,
    spawned: 0,
    total: peers.length,
  };
  for (const p of peers) {
    if (p.display_state === 'needs_input') counts.needs_input++;
    else if (p.display_state === 'working') counts.working++;
    else if (p.display_state === 'error') counts.error++;
    else if (p.display_state === 'done') counts.done++;
    else counts.stopped++;
    if (p.origin === 'spawned' && p.display_state !== 'stopped') counts.spawned++;
  }
  return counts;
}

export function mergeAllPeers(
  brokerPeers = [],
  hostPeers = [],
  { runtime = null, cwd = null, includeStopped = true } = {},
) {
  const normalizedBroker = brokerPeers.map(normalizeBrokerPeer);
  const bySid = new Map();
  const byShortSid = new Map();
  const byNameCwd = new Map();

  for (const bp of normalizedBroker) {
    if (bp.session_id) {
      bySid.set(`${bp.runtime}:${bp.session_id}`, bp);
      if (bp.session_id.length >= 8) {
        byShortSid.set(`${bp.runtime}:${bp.session_id.slice(0, 8)}`, bp);
      }
    }
    byNameCwd.set(`${bp.runtime}:${bp.name}:${bp.cwd || ''}`, bp);
  }

  const merged = [...normalizedBroker];
  const seenHostIds = new Set();

  for (const hp of hostPeers) {
    if (seenHostIds.has(hp.id)) continue;
    seenHostIds.add(hp.id);

    let match = null;
    if (hp.session_id) {
      match =
        bySid.get(`${hp.runtime}:${hp.session_id}`) ||
        (hp.job_id ? byShortSid.get(`${hp.runtime}:${hp.job_id}`) : null) ||
        (hp.session_id.length >= 8 ? byShortSid.get(`${hp.runtime}:${hp.session_id.slice(0, 8)}`) : null);
    }
    if (!match) {
      match = byNameCwd.get(`${hp.runtime}:${hp.name}:${hp.cwd || ''}`) || null;
    }

    if (match) {
      if (!match.summary && hp.summary) {
        match.summary = hp.summary;
      }
      if (!match.cwd && hp.cwd) {
        match.cwd = hp.cwd;
      }
      if (
        match.origin === 'attached' &&
        match.display_state === 'done' &&
        (hp.display_state === 'working' || hp.display_state === 'needs_input') &&
        hp.updated_ms >= match.updated_ms
      ) {
        match.display_state = hp.display_state;
        match.updated_ms = hp.updated_ms;
        if (hp.summary) match.summary = hp.summary;
      }
      continue;
    }

    merged.push(hp);
  }

  const runtimeFilter = runtime && runtime !== 'all' ? String(runtime).toLowerCase() : null;
  const cwdFilter = cwd ? path.resolve(cwd) : null;

  const filtered = merged.filter((p) => {
    if (runtimeFilter && p.runtime !== runtimeFilter) return false;
    if (!includeStopped && p.display_state === 'stopped') return false;
    if (cwdFilter) {
      if (!p.cwd) return false;
      const resolved = path.resolve(p.cwd);
      const exactOrSub = resolved === cwdFilter || resolved.startsWith(`${cwdFilter}${path.sep}`);
      if (!exactOrSub && !isSameProjectScope(p.cwd, cwdFilter)) return false;
    }
    return true;
  });

  return {
    peers: filtered,
    counts: computePeerCounts(filtered),
  };
}
