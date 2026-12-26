import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util'
import { cardsDir, isRunningState, isWaitingForApproval, listCardStates } from '../card/store.mjs'
import { isProcessAlive } from '../config.mjs';
import { isSameProjectScope } from '../project.mjs';
import { readLockedFiles, readLockedFilesAsync } from './file-access.mjs'
import { readCommandLines } from './processes.mjs'
import { cleanSummary, makeHandle } from '../protocol.mjs';
import { resolveSpawnTarget } from './spawn-target.mjs'

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

const MIN_VALID_EPOCH_MS = 978393600000; // 2001-01-02T00:00:00Z (rejects epoch 0 & V8 "0001-01-01" -> 2001-01-01)

function toEpochMs(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    return ms >= MIN_VALID_EPOCH_MS ? ms : fallback;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('0001-') || trimmed.startsWith('1970-01-01')) {
      return fallback;
    }
    const num = Number(trimmed);
    if (Number.isFinite(num) && num > 0) {
      const ms = num > 1e12 ? num : num * 1000;
      return ms >= MIN_VALID_EPOCH_MS ? ms : fallback;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed >= MIN_VALID_EPOCH_MS) return parsed;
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

// Reads the first line of a file without loading the whole file. Codex session files start with a
// session_meta line that measured ~22.5 KB on codex-cli 0.174 (2026-12-10), so a fixed 2 KB head
// truncates it. maxBytes caps the read for files that have no newline.
function readFirstLine(filePath, maxBytes = 1_048_576) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const chunk = Buffer.alloc(65_536);
    const parts = [];
    let total = 0;
    while (total < maxBytes) {
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, maxBytes - total), total);
      if (n <= 0) break;
      const nl = chunk.subarray(0, n).indexOf(0x0a);
      if (nl !== -1) {
        parts.push(Buffer.from(chunk.subarray(0, nl)));
        return Buffer.concat(parts).toString('utf8');
      }
      parts.push(Buffer.from(chunk.subarray(0, n)));
      total += n;
    }
    return Buffer.concat(parts).toString('utf8');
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

// File name endings of one agy conversation in <app dir>/conversations.
export const AGY_CONVERSATION_EXTS = ['.pb', '.db', '.db-shm', '.db-wal'];

const CODEX_FILE_UUID = /-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

// Session id, cwd, start time and model_provider of one Codex session file. The id comes from the session_meta line;
// if that line cannot be parsed, the UUID at the end of the file name (rollout-<time>-<uuid>.jsonl).
export function readCodexSessionMeta(filePath) {
  let sessionId = null;
  let cwd = null;
  let timestamp = null;
  let modelProvider = null;
  const line = readFirstLine(filePath);
  if (line) {
    try {
      const meta = JSON.parse(line);
      const payload = meta.payload || meta;
      sessionId = payload.session_id || payload.id || null;
      cwd = payload.cwd || null;
      modelProvider = payload.model_provider || null;
      timestamp = payload.timestamp || meta.timestamp || null;
    } catch {
      // fall back to the file name below
    }
  }
  if (!sessionId) {
    const m = path.basename(filePath).match(CODEX_FILE_UUID);
    sessionId = m ? m[1] : null;
  }
  return { sessionId, cwd, timestamp, modelProvider };
}

// Codex 의 세션 파일 { path, mtimeMs }. 최근에 쓴 것부터
export const listCodexSessionFiles = (codexDir) => {
  const files = []
  collectJsonlFiles(path.join(codexDir, 'sessions'), 0, 4, files)
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs)
}

// Codex session files whose session id equals sessionId exactly, the most recently written first.
export function findCodexSessionFiles(codexDir, sessionId) {
  if (!codexDir || !sessionId) return [];
  return listCodexSessionFiles(codexDir)
    .filter((f) => readCodexSessionMeta(f.path).sessionId === sessionId)
    .map((f) => f.path);
}

// 세션 파일 하나가 기록한 provider · model · effort: 첫 줄 session_meta.model_provider 와 마지막 turn_context 의
// model · effort 다. 기록이 없는 값은 null 이다. TUI 의 codex 행과 broker 의 codex headless worker 가 같이 쓴다
export const readCodexSessionModel = (filePath) => {
  const turn = findLastJsonLine(filePath, '"type":"turn_context"')?.payload || {}
  return { provider: readCodexSessionMeta(filePath).modelProvider, model: turn.model || null, effort: turn.effort || null }
}

function normalizeClaudeState(job, session, sessionAlive, { skipPidCheck = false } = {}) {
  const jobState = String(job?.state || '').toLowerCase();
  if (['stopped', 'exited', 'killed', 'cancelled', 'canceled'].includes(jobState)) {
    return 'stopped';
  }
  if (jobState === 'failed' || jobState === 'error') {
    return sessionAlive || skipPidCheck ? 'error' : 'stopped';
  }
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
    return skipPidCheck || sessionAlive ? 'done' : 'stopped';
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
  if (String(job?.state || '').toLowerCase() === 'done') {
    return cleanSummary(job?.output?.result || job?.detail || 'completed');
  }
  return cleanSummary(job?.detail || 'stopped');
}

// Each row's provider · model · effort: what served the session's model turns.
// Read from the files each CLI writes, so a row shows the value that was used, not the one requested.
//   cc     the last "api-request" line of the transcript: params.model, params.output_config.effort
//          (Claude Code 2.1.341 writes it before every API call); provider from claudeProviderName
//   codex  session_meta.model_provider, and the last turn_context line: model, effort (readCodexSessionModel).
//          A headless codex worker also stores them on its broker row after each turn (CodexExecWorker
//          "model_info"), so the row keeps them when PBRIDGE_CODEX_DIR does not list that session
// A value nothing records is null, which the TUI shows as "-".

// Results of findLastJsonLine, keyed by file and needle. An entry is reused while the file's size and
// mtime are unchanged, so a TUI refresh re-reads only the files that grew.
const lastJsonLineCache = new Map();

// The last line of filePath that contains needle, parsed as JSON. Reads backwards from the end,
// 256 KiB first and 4x more each round, up to maxBytes; null when no such line is found.
export function findLastJsonLine(filePath, needle, maxBytes = 4_194_304) {
  if (!filePath) return null;
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  const key = `${filePath}\u0000${needle}`;
  const cached = lastJsonLineCache.get(key);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.value;
  const value = scanTailForJsonLine(filePath, stat.size, needle, maxBytes);
  lastJsonLineCache.set(key, { size: stat.size, mtimeMs: stat.mtimeMs, value });
  return value;
}

function scanTailForJsonLine(filePath, size, needle, maxBytes) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    for (let span = 262_144; ; span *= 4) {
      const len = Math.min(span, size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8').split('\n');
      if (len < size) lines.shift(); // the first line of a tail read may be cut
      for (let i = lines.length - 1; i >= 0; i--) {
        if (!lines[i].includes(needle)) continue;
        try {
          return JSON.parse(lines[i]);
        } catch {
          // a line still being written
        }
      }
      if (len >= size || len >= maxBytes) return null;
    }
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

// Model and effort of the last API request in a Claude Code transcript. Transcripts written before
// "api-request" lines existed give the model of the last assistant message and no effort.
function readClaudeRequestModel(transcriptPath) {
  const req = findLastJsonLine(transcriptPath, '"type":"api-request"');
  if (req?.params?.model) {
    return { model: String(req.params.model), effort: req.params.output_config?.effort ?? null };
  }
  const msg = findLastJsonLine(transcriptPath, '"type":"assistant"');
  return { model: msg?.message?.model ? String(msg.message.model) : null, effort: null };
}

// cc provider name: the file name of the --settings profile without .json (the profile
// ~/.claude/profiles/strata.json gives "strata"); without a profile, "anthropic" for a claude-* model.
// Anything else is unknown and gives null. ANTHROPIC_BASE_URL set outside a profile is not seen.
export function claudeProviderName(settingsPath, model) {
  const settings = typeof settingsPath === 'string' ? settingsPath.trim() : '';
  if (settings && !settings.startsWith('{')) return path.basename(settings).replace(/\.json$/i, '');
  if (/^claude-/.test(String(model || ''))) return 'anthropic';
  return null;
}

// Path of a Claude Code transcript from its cwd: ~/.claude/projects/<cwd with every character other
// than A-Z a-z 0-9 replaced by "-">/<session id>.jsonl. null when that file does not exist.
function claudeTranscriptPath(claudeDir, cwd, sessionId) {
  if (!claudeDir || !cwd || !sessionId) return null;
  const file = path.join(claudeDir, 'projects', String(cwd).replace(/[^A-Za-z0-9]/g, '-'), `${sessionId}.jsonl`);
  return fs.existsSync(file) ? file : null;
}

// Command line of each live claude session, read once per session file. A process keeps its argv,
// and on Windows one read starts PowerShell (about a second), so pbridge tui does not read it on every
// refresh. The key holds startedAt so a pid reused by a later session is read again.
const claudeCommandCache = new Map();
function readClaudeCommands(records) {
  const keyOf = (r) => `${r.pid}:${r.data.startedAt ?? r.mtimeMs}`;
  const live = records.filter((r) => r.alive && r.pid);
  const missing = live.filter((r) => !claudeCommandCache.has(keyOf(r)));
  const read = readCommandLines(missing.map((r) => r.pid));
  // A failed read (null) is not cached, so the next refresh reads again
  if (read) for (const r of missing) claudeCommandCache.set(keyOf(r), read.get(r.pid) ?? null);
  const liveKeys = new Set(live.map(keyOf));
  for (const key of claudeCommandCache.keys()) if (!liveKeys.has(key)) claudeCommandCache.delete(key);
  return new Map(live.map((r) => [r.pid, claudeCommandCache.get(keyOf(r)) ?? null]));
}

// The value of --settings in a claude command line. A path with spaces is cut at the first space.
function claudeSettingsArg(command) {
  const m = String(command || '').match(/(?:^|\s)--settings(?:=|\s+)(\S+)/);
  return m ? m[1].replace(/^['"]|['"]$/g, '') : null;
}

// Session id → transcript path for every ~/.claude/projects/*/<session id>.jsonl.
function collectClaudeTranscripts(claudeDir) {
  const projectsDir = path.join(claudeDir, 'projects');
  if (!fs.existsSync(projectsDir)) return null;
  const transcripts = new Map();
  let projDirs = [];
  try {
    projDirs = fs.readdirSync(projectsDir);
  } catch {
    return null;
  }
  for (const dirName of projDirs) {
    const sub = path.join(projectsDir, dirName);
    let files = [];
    try {
      files = fs.readdirSync(sub);
    } catch {
      continue;
    }
    for (const file of files) {
      if (file.endsWith('.jsonl')) {
        transcripts.set(file.slice(0, -6), path.join(sub, file));
      }
    }
  }
  return transcripts;
}

export function scanClaudeHostPeers(claudeDir, { skipPidCheck = false, includeStopped = true } = {}) {
  const peers = [];
  if (!claudeDir || !fs.existsSync(claudeDir)) return peers;

  const transcripts = collectClaudeTranscripts(claudeDir);
  const sessionsByJob = new Map();
  const sessionsBySid = new Map();
  const liveSessions = [];
  const emittedSessionIds = new Set();

  const sessionsDir = path.join(claudeDir, 'sessions');
  const hasSessionsDir = fs.existsSync(sessionsDir);
  if (hasSessionsDir) {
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

  // provider · model · effort of a cc row. The --settings profile comes from the argv of a running
  // claude process, so a row whose process has exited shows the provider only for claude-* models.
  const commands = readClaudeCommands(liveSessions);
  const modelFields = (sid, pid) => {
    const { model, effort } = readClaudeRequestModel(transcripts?.get(sid) || null);
    return { provider: claudeProviderName(claudeSettingsArg(commands.get(pid)), model), model, effort };
  };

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
      emittedSessionIds.add(sid);

      const displayState = normalizeClaudeState(job, sessRec?.data || null, Boolean(sessRec?.alive), {
        skipPidCheck,
      });
      if (displayState === 'stopped' && !includeStopped) continue;

      const name = String(job.name || sessRec?.data?.name || entry.slice(0, 8));
      const cwd = job.cwd || sessRec?.data?.cwd || null;
      if (displayState === 'stopped') {
        if (cwd && !fs.existsSync(cwd)) continue;
        if (transcripts && !transcripts.has(sid)) continue;
      }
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
        ...modelFields(sid, sessRec?.pid ?? null),
        summary: extractClaudeSummary(displayState, job, sessRec?.data || null),
        updated_ms: updatedMs || Date.now(),
        source: 'claude-job',
      });
    }
  }

  for (const sessRec of liveSessions) {
    if (matchedSessionIds.has(sessRec.sessionId)) continue;
    emittedSessionIds.add(sessRec.sessionId);
    const displayState = normalizeClaudeState(null, sessRec.data, sessRec.alive, { skipPidCheck });
    if (displayState === 'stopped' && !includeStopped) continue;
    if (displayState === 'stopped') {
      if (sessRec.data.cwd && !fs.existsSync(sessRec.data.cwd)) continue;
      if (transcripts && !transcripts.has(sessRec.sessionId)) continue;
    }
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
      ...modelFields(sessRec.sessionId, sessRec.pid),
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
      const leadSid = cfg.leadSessionId ? String(cfg.leadSessionId) : null;
      const leadSessRec = leadSid ? sessionsBySid.get(leadSid) : null;
      for (const member of cfg.members) {
        if (!member?.name) continue;
        const isLeadMember =
          Boolean(cfg.leadAgentId && member.agentId === cfg.leadAgentId) ||
          member.agentType === 'team-lead' ||
          (team.startsWith('session-') && member.name === 'team-lead');
        if (isLeadMember && leadSid && emittedSessionIds.has(leadSid)) {
          continue;
        }
        const st = String(member.status || 'active').toLowerCase();
        let displayState =
          st === 'stopped' || st === 'offline'
            ? 'stopped'
            : st === 'busy' || st === 'working'
              ? 'working'
              : 'done';
        if (
          !skipPidCheck &&
          displayState !== 'stopped' &&
          (leadSid || cfg.leadProcess?.pid || member.pid)
        ) {
          let alive = false;
          if (leadSessRec) {
            alive = Boolean(leadSessRec.alive);
          } else if (leadSid && hasSessionsDir) {
            alive = false;
          } else {
            const checkPid = Number(member.pid ?? cfg.leadProcess?.pid);
            alive = Number.isInteger(checkPid) && checkPid > 0 && isProcessAlive(checkPid);
          }
          if (!alive) {
            displayState = 'stopped';
          }
        }
        if (team.startsWith('session-') && isLeadMember && displayState === 'stopped') {
          continue;
        }
        if (displayState === 'stopped' && !includeStopped) continue;
        const resolvedCwd = member.cwd || cfg.cwd || null;
        if (displayState === 'stopped') {
          if (resolvedCwd && !fs.existsSync(resolvedCwd)) continue;
          if (leadSid && transcripts && !transcripts.has(leadSid)) continue;
        }
        const sid = String(member.agentId || `${team}/${member.name}`);
        const memberPid = Number(member.pid);
        const leadPid = Number(cfg.leadProcess?.pid);
        const resolvedPid = Number.isInteger(memberPid) && memberPid > 0
          ? memberPid
          : isLeadMember && Number.isInteger(leadPid) && leadPid > 0
            ? leadPid
            : null;
        peers.push({
          id: `host:cc:team:${sid}`,
          peer_id: null,
          handle: `cc:${member.name}`,
          runtime: 'cc',
          name: String(member.name),
          session_id: sid,
          resume_session_id: isLeadMember && leadSid ? leadSid : null,
          cwd: resolvedCwd,
          origin: 'host',
          exec_mode: 'teammate',
          state: displayState === 'stopped' ? 'stopped' : st,
          display_state: displayState,
          can_close: false,
          pid: resolvedPid,
          ...modelFields(isLeadMember && leadSid ? leadSid : sid, resolvedPid),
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

  const cutoffMs = nowMs - maxAgeDays * 86_400_000;
  const recent = listCodexSessionFiles(codexDir).filter((f) => f.mtimeMs >= cutoffMs).slice(0, maxFiles);

  for (const file of recent) {
    const slice = readHeadAndTail(file.path, 0, 4096);
    if (!slice) continue;

    const meta = readCodexSessionMeta(file.path);
    const sessionId = meta.sessionId || path.basename(file.path, '.jsonl');
    const cwd = meta.cwd;
    const createdMs = toEpochMs(meta.timestamp, slice.mtimeMs);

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
    if (displayState === 'stopped' && cwd && !fs.existsSync(cwd)) continue;

    const name = String(sessionId).slice(0, 8);
    const used = readCodexSessionModel(file.path)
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
      provider: used.provider,
      model: used.model,
      effort: used.effort,
      summary: lastSummary || (displayState === 'stopped' ? 'stopped' : 'codex session'),
      updated_ms: Math.max(slice.mtimeMs, createdMs),
      source: 'codex-session',
    });
  }

  return peers;
}

// presence 폴더마다 잠긴 lock 파일을 읽은 결과와 그 시각. TUI 가 2500 ms 마다 다시 읽는다
const PRESENCE_LOCK_TTL_MS = 1500;
const presenceLockCache = new Map();

function parseWorkspaceUriToPath(raw) {
  if (!raw) return null;
  let list = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
      else if (typeof parsed === 'string') list = [parsed];
    } catch {
      list = [raw];
    }
  }
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('file://')) {
      try {
        return fileURLToPath(trimmed);
      } catch {
        // ignore malformed file URI
      }
    } else if (path.isAbsolute(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

// <presenceDir>/*.lock 의 경로. agy 는 열려 있는 대화마다 <conversation id>.lock 에 잠금을 건다
function presenceLockPaths(presenceDir) {
  try {
    return fs.readdirSync(presenceDir).filter((f) => f.endsWith('.lock')).map((f) => path.join(presenceDir, f));
  } catch {
    return [];
  }
}

// 잠긴 lock 파일 경로 → conversation id 의 Map(값은 pid 자리이고 알 수 없어 null). 잠금을 확인하지 못했으면(null) 빈 Map
function presenceLocksOf(lockedPaths) {
  const locks = new Map();
  for (const file of lockedPaths ?? []) locks.set(path.basename(file).slice(0, -5), null);
  return locks;
}

const freshPresenceLocks = (presenceDir) => {
  const cached = presenceLockCache.get(presenceDir);
  return cached && Date.now() - cached.ts < PRESENCE_LOCK_TTL_MS ? cached.locks : null;
};

function detectActivePresenceLocks(presenceDir, { skipPidCheck = false, lockDetector = null } = {}) {
  const lockPaths = presenceLockPaths(presenceDir);
  if (lockPaths.length === 0) return new Map();
  if (typeof lockDetector === 'function') {
    const custom = lockDetector(presenceDir);
    return custom instanceof Map ? custom : new Map();
  }
  if (skipPidCheck) return presenceLocksOf(lockPaths);
  const cached = freshPresenceLocks(presenceDir);
  if (cached) return cached;
  const locks = presenceLocksOf(readLockedFiles(lockPaths));
  presenceLockCache.set(presenceDir, { ts: Date.now(), locks });
  return locks;
}

// discoverHostPeers 가 scanAntigravityHostPeers 앞에서 불러 presenceLockCache 를 채운다. Windows 의 잠금 확인은
// PowerShell 한 번(GitHub 러너에서 350~515 ms)이라, 기다리는 동안 daemon · TUI 의 이벤트 루프를 막지 않으려는 것이다
async function refreshPresenceLocks(geminiDir) {
  for (const { dir } of antigravityDirs(geminiDir)) {
    const presenceDir = path.join(dir, 'presence');
    if (freshPresenceLocks(presenceDir)) continue;
    const lockPaths = presenceLockPaths(presenceDir);
    if (lockPaths.length === 0) continue;
    const locks = presenceLocksOf(await readLockedFilesAsync(lockPaths));
    presenceLockCache.set(presenceDir, { ts: Date.now(), locks });
  }
}

// agy 의 데이터 폴더 두 곳. CLI(agy)와 IDE(Antigravity)가 같은 형식(conversation_summaries.db · presence/)을 쓴다
const antigravityDirs = (geminiDir) => [
  { dir: path.join(geminiDir, 'antigravity-cli'), source: 'agy-cli', allowStopped: true },
  { dir: path.join(geminiDir, 'antigravity'), source: 'agy-ide', allowStopped: false },
];

export function scanAntigravityHostPeers(
  geminiDir,
  { skipPidCheck = false, includeStopped = true, nowMs = Date.now(), lockDetector = null } = {},
) {
  const peers = [];
  if (!geminiDir || !fs.existsSync(geminiDir)) return peers;

  const seenConvIds = new Set();

  for (const { dir, source, allowStopped } of antigravityDirs(geminiDir)) {
    const dbPath = path.join(dir, 'conversation_summaries.db');
    if (!fs.existsSync(dbPath)) continue;

    const locks = detectActivePresenceLocks(path.join(dir, 'presence'), {
      skipPidCheck,
      lockDetector,
    });
    const convDir = path.join(dir, 'conversations');
    const hasConvDir = fs.existsSync(convDir);

    let db = null;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
      const rows = db
        .prepare(
          `SELECT conversation_id, title, preview, status, not_fully_idle, killed,
                  workspace_uris, last_modified_time, last_user_input_time,
                  agent_name, parent_conversation_id
           FROM conversation_summaries
           WHERE (parent_conversation_id IS NULL OR parent_conversation_id = '')
           ORDER BY last_modified_time DESC
           LIMIT 200`,
        )
        .all();

      for (const row of rows) {
        const convId = String(row.conversation_id || '').trim();
        if (!convId || seenConvIds.has(convId)) continue;
        seenConvIds.add(convId);

        const isLocked = locks.has(convId);
        // agy stores a conversation as <id>.pb (before 1.5) or <id>.db (SQLite, 1.5.28 measured 2026-12-10).
        const convFile = hasConvDir
          ? AGY_CONVERSATION_EXTS.map((ext) => path.join(convDir, `${convId}${ext}`)).find((f) => fs.existsSync(f))
          : null;
        if (hasConvDir && !isLocked && !convFile) continue;

        const pid = locks.get(convId) ?? null;
        const rawStatus = String(row.status || '').toUpperCase();
        const notFullyIdle = Number(row.not_fully_idle) === 1;
        const killed = Number(row.killed) === 1;
        let updatedMs = Math.max(
          toEpochMs(row.last_modified_time, 0),
          toEpochMs(row.last_user_input_time, 0),
        );
        if (!updatedMs && convFile) {
          try {
            updatedMs = fs.statSync(convFile).mtimeMs;
          } catch {
            updatedMs = 0;
          }
        }

        let displayState = 'stopped';
        if (killed) {
          displayState = 'stopped';
        } else if (rawStatus.includes('ERROR') || rawStatus.includes('FAILED')) {
          displayState = isLocked ? 'error' : 'stopped';
        } else if (
          rawStatus.includes('WAITING') ||
          rawStatus.includes('INPUT') ||
          rawStatus.includes('BLOCKED')
        ) {
          displayState =
            isLocked || (updatedMs > 0 && nowMs - updatedMs < 120_000) ? 'needs_input' : 'stopped';
        } else if (rawStatus.includes('RUNNING') || notFullyIdle) {
          displayState =
            isLocked || (updatedMs > 0 && nowMs - updatedMs < 300_000) ? 'working' : 'stopped';
        } else if (isLocked) {
          displayState = 'done';
        } else {
          displayState = 'stopped';
        }

        const rawTitle = String(row.title || '').trim();
        const rawPreview = String(row.preview || '').trim();
        const cwd = parseWorkspaceUriToPath(row.workspace_uris);

        if (displayState === 'stopped') {
          if (!includeStopped || !allowStopped) continue;
          if (/^peer-bridge:/i.test(rawTitle)) continue;
          if (cwd && !fs.existsSync(cwd)) continue;
          if (!cwd && !rawTitle && !rawPreview) continue;
        }

        const name = String(row.agent_name || convId.slice(0, 8));
        const summary = cleanSummary(
          rawTitle || rawPreview || (displayState === 'stopped' ? 'stopped' : 'antigravity session'),
          120,
        );

        peers.push({
          id: `host:agy:${convId}`,
          peer_id: null,
          handle: `agy:${name}`,
          runtime: 'agy',
          name,
          session_id: convId,
          cwd,
          origin: 'host',
          exec_mode: source === 'agy-ide' ? 'external' : 'interactive',
          state: row.status || displayState,
          display_state: displayState,
          can_close: false,
          pid,
          summary,
          updated_ms: updatedMs,
          source,
        });
      }
    } catch {
      // ignore unreadable or locked Antigravity SQLite DB
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  return peers;
}

// 카드 세션(pbridge card launch · claude-peer card)의 표시 상태. idle 은 턴을 끝내고 다음 코멘트를 기다리는 상태라 cc 행의 done 과 같다
const CARD_DISPLAY_STATE = { working: 'working', idle: 'done', unknown: 'unknown' }

// 도는 카드는 어느 컴퓨터에서 도는지만, 끝난 카드는 끝난 이유까지
const cardSummary = (card) => {
  const ended = isRunningState(card.state) ? [isWaitingForApproval(card) ? 'waiting for approval' : null] : [card.state, card.exitReason, card.detail]
  return cleanSummary([card.remote ? `on ${card.remote.name}` : null, ...ended].filter(Boolean).join(' · '), 120) || null
}

// 행에 붙이는 카드 정보. tui --json 을 읽는 쪽이 카드 세션과 그 끝난 이유를 가를 수 있게 한다.
// executor 는 그 카드를 띄운 실행기(실행기 상태 계약 v1 의 executor 값)다. TUI 의 [x] 는 pbridge 카드만 숨길 수 있다(tui/host-delete.mjs)
// 등록한 컴퓨터에 띄운 카드면 remote 가 그 컴퓨터의 이름과, 마지막으로 확인한 state 와 시각(ms)이다. 연결이 끊긴 동안 state 는 unknown 이다
const cardFields = (card) => ({
  executor: card.executor,
  short_id: card.shortId,
  session_id: card.sessionId,
  state: card.state,
  exit_reason: card.exitReason,
  remote: card.remote ? { name: card.remote.name, last_state: card.remote.lastState ?? null, confirmed_at: card.remote.confirmedAt ?? null } : null,
})

// 카드 행을 열 명령. claude-peer 카드는 도는 세션에만 `claude-peer attach` 로 붙을 수 있다(끝난 세션은 null 이라 TUI 가 cd 명령을 만든다).
// 서비스 세션 id 가 없는 pbridge 카드는 agy --continue · codex resume --last 가 다른 세션을 열므로 카드 기록을 보여 준다
const cardOpenCommand = (card) => {
  if (card.executor == 'claude-peer') return isRunningState(card.state) ? `claude-peer attach ${card.sessionId}` : null
  // 등록한 컴퓨터에 띄운 세션의 서비스 세션은 그 컴퓨터에만 있다
  return card.serviceSessionId && !card.remote ? null : `pbridge card tail ${card.shortId}`
}

// 서비스 세션 행이 없는 카드의 행. 서비스 세션이 아직 없거나, 위 탐색이 그 세션을 행으로 내지 않을 때다
// (codex 는 14일 안의 세션 파일 가운데 최근 15개만 읽고, codex · agy 모두 끝난 세션의 작업 폴더가 없어졌으면 뺀다).
// claude-peer 카드는 언제나 이 행이다(listClaudePeerCards)
const cardRow = (card) => ({
  id: `card:${card.sessionId}`,
  peer_id: null,
  handle: `${card.service}:${card.name}`,
  runtime: card.service,
  name: card.name,
  session_id: card.serviceSessionId,
  cwd: card.cwd,
  origin: 'host',
  exec_mode: 'background',
  state: card.state,
  display_state: isWaitingForApproval(card) ? 'needs_input' : CARD_DISPLAY_STATE[card.state] ?? 'stopped',
  can_close: false,
  pid: null,
  model: card.model,
  effort: card.effort,
  summary: cardSummary(card),
  updated_ms: card.endedAt ?? card.startedAt,
  open_command: cardOpenCommand(card),
  source: 'card',
  card: cardFields(card),
})

// 카드 세션을 host 행에 붙인다. 카드는 서비스(agy · codex)의 세션 파일로 이미 host 행이 되지만, 이름이 서비스 세션 id
// 앞 8자리이고 agy 행에는 model 이 없어 어느 카드인지 알 수 없다. 서비스 세션 id 가 같은 행에 카드 이름 · model ·
// effort · 상태를 붙이고, 행이 없는 카드는 카드 행을 더한다. model · effort 는 세션 파일이 적은 값이 있으면 그 값이다.
// 같은 서비스 세션을 --resume 으로 이어 쓴 카드가 여럿이면 가장 늦게 시작한 카드다(listCardStates 는 startedAt 내림차순).
// 이름은 끝난 카드도 붙인다. 막 끝난 세션의 host 행은 끝난 세션을 빼는 목록에도 done 으로 남기 때문이다.
// 카드 행은 끝난 카드면 includeStopped 일 때만 더한다. 그 카드가 숨긴 카드(archivedAt, pbridge card archive · TUI 의 [x])면
// host 행도 카드 행도 내지 않는다
export const attachCardSessions = (hostPeers, cards, { includeStopped = true } = {}) => {
  const newest = new Map()
  for (const card of cards) {
    const key = `${card.service}:${card.serviceSessionId}`
    if (card.serviceSessionId && !newest.has(key)) newest.set(key, card)
  }
  const attached = new Set()
  const rows = hostPeers.flatMap((hp) => {
    const card = newest.get(`${hp.runtime}:${hp.session_id}`)
    if (!card) return [hp]
    attached.add(card)
    if (card.archivedAt) return []
    return [{
      ...hp,
      name: card.name,
      handle: `${hp.runtime}:${card.name}`,
      model: hp.model || card.model,
      effort: hp.effort || card.effort,
      card: cardFields(card),
    }]
  })
  const unmatched = cards.filter((card) => {
    if (attached.has(card) || card.archivedAt) return false
    if (!includeStopped && !isRunningState(card.state)) return false
    // 같은 서비스 세션의 더 늦은 카드가 있으면 그 카드가 행을 갖는다
    return !card.serviceSessionId || newest.get(`${card.service}:${card.serviceSessionId}`) === card
  })
  return [...rows, ...unmatched.map(cardRow)]
}

// 실패한 뒤 이 시간이 지난 카드는 사용자가 볼 목록에 내지 않는다
const FAILED_CARD_KEEP_MS = 24 * 60 * 60 * 1000

// 사용자가 볼 실패한 카드 세션(monitor.snapshot 의 failed_cards). cards 는 listCardStates 의 결과(startedAt 내림차순)다. 내지 않는 것:
//   숨긴 카드(archivedAt)
//   같은 이름 · 같은 폴더로 더 늦게 띄운 카드가 있는 것. 다시 띄웠거나 이어 간 것이다
//   다른 컴퓨터가 띄운 카드(launchedBy). 그 컴퓨터가 낸다
// can_resume 은 pbridge card launch --resume 만으로 이어 갈 수 있는지다. between-turns 명령이 있는 카드는 그 명령을 준 도구가 이어 가야 한다
export const failedCardRows = (cards, now = Date.now()) => {
  const isLatest = (card, index) => cards.findIndex(({ name, cwd }) => name == card.name && cwd == card.cwd) == index
  const failed = cards.filter((card, index) => {
    if (card.state != 'failed' || card.archivedAt || card.launchedBy) return false
    return now - (card.endedAt ?? card.startedAt) < FAILED_CARD_KEEP_MS && isLatest(card, index)
  })
  return failed.map((card) => ({
    ...cardRow(card),
    can_resume: Boolean(card.serviceSessionId) && !card.betweenTurns,
    detail: card.detail,
  }))
}

const execFileAsync = promisify(execFile)
// claude-peer cards --json 한 번의 제한 시간. TUI 는 2.5초마다 다시 읽는다(tui/viewer.mjs 의 pollTimer).
// 2026-12-17 이 Mac 에서 항목 30개를 낸 실행이 0.20 ~ 0.33초였다(/usr/bin/time -p 6회)
const CLAUDE_PEER_CARDS_TIMEOUT_MS = 2000
const CLAUDE_PEER_CARDS_MAX_BUFFER = 16 * 1024 * 1024
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

// 계약 2절 표에서 행을 만드는 데 쓰는 필드. sessionId 는 claude-peer attach 명령에 넣으므로 UUID 만 받는다
const isClaudePeerCard = (entry) =>
  entry != null &&
  typeof entry == 'object' &&
  entry.schemaVersion == 1 &&
  entry.executor == 'claude-peer' &&
  typeof entry.service == 'string' &&
  UUID.test(entry.sessionId) &&
  typeof entry.shortId == 'string' &&
  typeof entry.name == 'string' &&
  typeof entry.cwd == 'string' &&
  typeof entry.state == 'string' &&
  Number.isInteger(entry.startedAt)

// claude-peer cards --json 의 stdout. 실행 파일이 없거나(ENOENT), 제한 시간을 넘기거나, 종료 코드가 0 이 아니면 null 이다
const runClaudePeerCards = async (bin, args) => {
  try {
    const target = resolveSpawnTarget(bin, args)
    const { stdout } = await execFileAsync(target.command, target.args, {
      encoding: 'utf8',
      timeout: CLAUDE_PEER_CARDS_TIMEOUT_MS,
      maxBuffer: CLAUDE_PEER_CARDS_MAX_BUFFER,
      windowsHide: true,
    })
    return stdout
  } catch {
    return null
  }
}

// claude-peer 카드 세션(`claude-peer card`)의 항목. claude-peer 는 카드 세션을 broker 에 등록하지 않고(claude-peer README 의
// card 절) 그 세션 파일을 자기 CLAUDE_CONFIG_DIR(~/.claude-peer/claude-config)에 두므로 위의 cc · agy · codex 탐색에는 행이 없다.
// 실행기 상태 계약 v1(skill-kanban docs/executor-contract.md) 1절대로 claude-peer 의 상태 폴더를 읽지 않고 `cards --json` 의 출력만 읽는다.
// all 이면 끝난 항목까지 읽는다(--all). claude-peer 를 설치하지 않은 기계에서도 TUI 가 돌아야 하므로 명령이 실패하거나
// stdout 이 JSON 배열이 아니면 항목이 없고, 위 필드가 계약과 다른 항목은 뺀다
export const listClaudePeerCards = async (bin, { all = false } = {}) => {
  if (!bin) return []
  const stdout = await runClaudePeerCards(bin, ['cards', '--json', ...(all ? ['--all'] : [])])
  if (stdout == null) return []
  try {
    const list = JSON.parse(stdout)
    return Array.isArray(list) ? list.filter(isClaudePeerCard) : []
  } catch (error) {
    if (error instanceof SyntaxError) return []
    throw error
  }
}

export async function discoverHostPeers(config = {}, opts = {}) {
  const includeStopped = opts.includeStopped !== false;
  const ccPeers = scanClaudeHostPeers(config.claudeDir, {
    skipPidCheck: Boolean(opts.skipPidCheck),
    includeStopped,
  });
  if (config.geminiDir && !opts.skipPidCheck && !opts.agyLockDetector) await refreshPresenceLocks(config.geminiDir);
  const agyPeers = scanAntigravityHostPeers(config.geminiDir, {
    skipPidCheck: Boolean(opts.skipPidCheck),
    includeStopped,
    nowMs: opts.nowMs || Date.now(),
    lockDetector: opts.agyLockDetector || null,
  });
  const codexPeers = scanCodexHostPeers(config.codexDir, {
    includeStopped,
    nowMs: opts.nowMs || Date.now(),
  });
  const cards = config.homeDir ? listCardStates(cardsDir(config), { all: true }) : []
  const claudePeerCards = await listClaudePeerCards(config.claudePeerBin, { all: includeStopped })
  return attachCardSessions([...ccPeers, ...agyPeers, ...codexPeers], [...cards, ...claudePeerCards], { includeStopped })
}

// peer.register 의 metadata.open_command: 그 peer 의 세션을 여는 셸 명령 한 줄. TUI 가 [c] 로 복사한다.
// 사용자가 셸에 붙여 넣는 값이라 제어 문자(줄바꿈 포함)가 든 값은 버린다.
function registeredOpenCommand(meta) {
  const cmd = typeof meta.open_command === 'string' ? meta.open_command.trim() : '';
  if (!cmd || cmd.length > 4096 || /[\u0000-\u001f\u007f]/.test(cmd)) return null;
  return cmd;
}

// provider of a broker row from what the broker stored at spawn or register time: the --settings
// profile for cc, or metadata.provider that a registering peer sent (claude-peer sends "anthropic-api"
// or the host of a non-Anthropic base URL).
function brokerProviderName(peer, meta) {
  if (peer.runtime === 'cc') return claudeProviderName(meta.claude_settings, peer.model);
  return typeof meta.provider === 'string' ? meta.provider : null;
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
    pane_id: peer.pane_id || null,
    tmux_session: meta.tmux_session || null,
    tmux_socket: meta.tmux_socket || null,
    claude_settings: typeof meta.claude_settings === 'string' ? meta.claude_settings : null,
    claude_allowed_tools: Array.isArray(meta.claude_allowed_tools) ? meta.claude_allowed_tools : null,
    stderr_lines: Array.isArray(meta.stderr_lines) ? meta.stderr_lines : [],
    engine: typeof meta.engine === 'string' ? meta.engine : null,
    provider: brokerProviderName(peer, meta),
    // codex 세션 파일은 프로필 이름을 적지 않으므로(session_meta 에는 해석된 model_provider 만) broker 가 spawn 때 적은 값을 쓴다
    codex_profile: typeof meta.codex_profile == 'string' ? meta.codex_profile : null,
    model: peer.model || null,
    effort: typeof meta.effort === 'string' ? meta.effort : null,
    open_command: registeredOpenCommand(meta),
    // 조상 목록과 제한(daemon/broker.mjs 의 _relationsOf). 데이터베이스를 직접 읽은 행에는 없다
    parents: peer.parents ?? [],
    allow: peer.allow ?? null,
    ask: peer.ask ?? [],
    // 이 pbridged 가 실행하는 헤드리스 세션. pbridged 가 멈추면 끝난다
    has_worker: peer.has_worker ?? false,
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
  { runtime = null, cwd = null, includeStopped = true, claudeDir = null } = {},
) {
  const normalizedBroker = brokerPeers
    .filter((p) => String(p.state || '').toLowerCase() !== 'deleted')
    .map(normalizeBrokerPeer);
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
  // host 행이 provider · model · effort 를 채운 broker 행. spawn 때 적은 effort 가 있어도 transcript 를 읽을지는 이것으로 가른다
  const filledByHost = new Set()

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
      // The host row read provider · model · effort from the session's own files, so its values
      // replace what the broker stored at spawn time (a model alias such as "sonnet").
      for (const key of ['provider', 'model', 'effort']) {
        if (hp[key]) match[key] = hp[key];
      }
      if (hp.model) filledByHost.add(match)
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

  // A cc broker row whose claude process has exited has no host row: read its transcript directly.
  for (const p of merged) {
    if (p.runtime !== 'cc' || p.source !== 'broker' || filledByHost.has(p) || !p.session_id) continue;
    const { model, effort } = readClaudeRequestModel(claudeTranscriptPath(claudeDir, p.cwd, p.session_id));
    if (!model) continue;
    p.model = model;
    p.effort = effort;
    p.provider = claudeProviderName(p.claude_settings, model);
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
