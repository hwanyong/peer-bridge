import fs from 'node:fs';
import path from 'node:path';
import { isProcessAlive } from '../config.mjs';

function safeReadJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

export function scanNativeClaudePeers(claudeDir, { skipPidCheck = false } = {}) {
  const peers = [];
  if (!claudeDir || !fs.existsSync(claudeDir)) return peers;

  const sessionsDir = path.join(claudeDir, 'sessions');
  if (fs.existsSync(sessionsDir)) {
    let entries = [];
    try {
      entries = fs.readdirSync(sessionsDir);
    } catch {
      entries = [];
    }
    for (const file of entries) {
      if (!file.endsWith('.json')) continue;
      const data = safeReadJson(path.join(sessionsDir, file));
      if (!data) continue;
      const pid = Number(data.pid);
      if (!skipPidCheck && Number.isInteger(pid) && pid > 0 && !isProcessAlive(pid)) {
        continue;
      }
      const sessionId = data.sessionId || data.session_id || file.replace(/\.json$/, '');
      const name = data.name || data.agentName || null;
      peers.push({
        source: 'claude-session',
        runtime: 'cc',
        id: sessionId,
        name: name || sessionId.slice(0, 8),
        raw_name: name,
        pid: Number.isInteger(pid) ? pid : null,
        cwd: data.cwd || null,
        status: data.status || 'active',
        kind: data.kind || 'session',
      });
    }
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
      const cfg = safeReadJson(path.join(teamsDir, team, 'config.json'));
      if (!cfg || !Array.isArray(cfg.members)) continue;
      for (const member of cfg.members) {
        if (!member?.name) continue;
        peers.push({
          source: 'claude-team',
          runtime: 'cc',
          id: member.agentId || `${team}/${member.name}`,
          name: member.name,
          raw_name: member.name,
          team,
          status: member.status || 'active',
          kind: 'teammate',
        });
      }
    }
  }

  return peers;
}

export function matchNativeClaudePeers(nativePeers, query) {
  const q = String(query || '').trim();
  if (!q) return [];
  const exactName = nativePeers.filter((p) => p.raw_name === q || p.name === q);
  if (exactName.length) return exactName;
  if (q.length >= 6) {
    return nativePeers.filter((p) => p.id && p.id.startsWith(q));
  }
  return [];
}
