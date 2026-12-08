import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { getConfig, isProcessAlive } from '../config.mjs';
import { detectDefaultProjectCwd, getProjectLabel, normalizeProjectPath } from '../project.mjs';
import { callRpc, isDaemonRunning, subscribeMonitor } from '../client/rpc.mjs';
import { discoverHostPeers, mergeAllPeers } from '../runtime/host-discovery.mjs';
import { PaseoClient } from '../runtime/paseo.mjs';
import { StateDB, sanitizePeerForClient } from '../storage/db.mjs';
import { renderFrame } from './render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PBRIDGE_BIN = path.resolve(__dirname, '../../bin/pbridge.mjs');
const RUNTIME_CYCLE = ['all', 'cc', 'agy', 'codex', 'gemini', 'paseo'];

function quoteShellArg(val, platform = process.platform) {
  const s = String(val);
  if (platform === 'win32') {
    return /^[A-Za-z0-9_./:\\@=-]+$/.test(s) ? s : `"${s.replace(/"/g, '""')}"`;
  }
  return /^[A-Za-z0-9_./:@=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

function withCwdPrefix(cwd, cmd, platform = process.platform) {
  if (!cwd) return cmd;
  const quoted = quoteShellArg(cwd, platform);
  return platform === 'win32' ? `cd /d ${quoted} && ${cmd}` : `cd ${quoted} && ${cmd}`;
}

export function buildOpenSessionCommand(peer, { platform = process.platform } = {}) {
  if (!peer) return null;

  if (peer.exec_mode === 'pane' && peer.display_state !== 'stopped' && (peer.tmux_session || peer.pane_id)) {
    const target = peer.tmux_session
      ? `${peer.tmux_session}:${peer.runtime}-${peer.name}`
      : peer.pane_id;
    const sock = peer.tmux_socket ? `-L ${quoteShellArg(peer.tmux_socket, platform)} ` : '';
    return `tmux ${sock}attach -t ${quoteShellArg(target, platform)}`;
  }

  if (peer.runtime === 'cc') {
    if ((peer.source === 'claude-job' || peer.exec_mode === 'background') && peer.job_id) {
      return withCwdPrefix(peer.cwd, `claude attach ${quoteShellArg(peer.job_id, platform)}`, platform);
    }
    const rawSid = peer.resume_session_id || peer.session_id || '';
    const sid = rawSid && !rawSid.includes('@') && !rawSid.includes('/') ? rawSid : '';
    const cmd = sid ? `claude --resume ${quoteShellArg(sid, platform)}` : 'claude --continue';
    return withCwdPrefix(peer.cwd, cmd, platform);
  }

  if (peer.runtime === 'agy') {
    if (peer.source === 'agy-ide') {
      if (platform === 'darwin') {
        return peer.cwd ? `open -a Antigravity ${quoteShellArg(peer.cwd, platform)}` : 'open -a Antigravity';
      }
      return peer.cwd ? `antigravity ${quoteShellArg(peer.cwd, platform)}` : 'antigravity';
    }
    const cmd = peer.session_id
      ? `agy --resume ${quoteShellArg(peer.session_id, platform)}`
      : 'agy --continue';
    return withCwdPrefix(peer.cwd, cmd, platform);
  }

  if (peer.runtime === 'codex') {
    const cmd = peer.session_id
      ? `codex resume ${quoteShellArg(peer.session_id, platform)}`
      : 'codex resume --last';
    return withCwdPrefix(peer.cwd, cmd, platform);
  }

  if (peer.runtime === 'gemini') {
    const cmd = peer.session_id
      ? `gemini --resume ${quoteShellArg(peer.session_id, platform)}`
      : 'gemini --resume latest';
    return withCwdPrefix(peer.cwd, cmd, platform);
  }

  if (peer.runtime === 'paseo') {
    if (peer.session_id) {
      return `paseo agent open ${quoteShellArg(peer.session_id, platform)}`;
    }
    return withCwdPrefix(peer.cwd, 'paseo ls', platform);
  }

  if (peer.cwd) {
    const quoted = quoteShellArg(peer.cwd, platform);
    return platform === 'win32' ? `cd /d ${quoted}` : `cd ${quoted}`;
  }
  return null;
}

export function copyTextToClipboard(
  text,
  {
    platform = process.platform,
    env = process.env,
    stdout = process.stdout,
    clipboardWriter = null,
  } = {},
) {
  const payload = String(text ?? '');
  if (typeof clipboardWriter === 'function') {
    clipboardWriter(payload);
    return { ok: true, method: 'custom' };
  }

  let candidates = [];
  let childEnv = env;
  if (platform === 'darwin') {
    candidates = [['pbcopy', []]];
    childEnv = { ...env, LANG: env.LANG || 'en_US.UTF-8' };
  } else if (platform === 'win32') {
    candidates = [['clip', []]];
  } else {
    candidates = [
      ...(env.WAYLAND_DISPLAY ? [['wl-copy', []]] : []),
      ['xclip', ['-selection', 'clipboard']],
      ['xsel', ['--clipboard', '--input']],
    ];
  }

  for (const [bin, args] of candidates) {
    try {
      const res = spawnSync(bin, args, {
        input: payload,
        encoding: 'utf8',
        env: childEnv,
        timeout: 2000,
      });
      if (!res.error && res.status === 0) {
        return { ok: true, method: bin };
      }
    } catch {
      // try next candidate
    }
  }

  if (stdout?.isTTY) {
    try {
      const b64 = Buffer.from(payload, 'utf8').toString('base64');
      const osc = env.TMUX
        ? `\x1bPtmux;\x1b\x1b]52;c;${b64}\x07\x1b\\`
        : `\x1b]52;c;${b64}\x07`;
      stdout.write(osc);
      return { ok: true, method: 'osc52' };
    } catch {
      // ignore
    }
  }

  return { ok: false, method: null };
}

function attachOpenCommands(peers = []) {
  return peers.map((p) => ({
    ...p,
    open_command: p.open_command || buildOpenSessionCommand(p),
  }));
}

export async function collectMonitorSnapshot(config, opts = {}) {
  const includeHost = !opts.brokerOnly;
  const includeStopped = !opts.hideStopped;
  const runtime = opts.runtime && opts.runtime !== 'all' ? opts.runtime : null;
  const cwd = opts.cwd || null;

  if (!opts.noDaemon && (await isDaemonRunning({ config }))) {
    const snap = await callRpc(
      'monitor.snapshot',
      {
        include_offline: includeStopped,
        include_host: includeHost,
        runtime,
        cwd,
      },
      { config, timeoutMs: 3000 },
    );
    if (Array.isArray(snap?.peers)) {
      snap.peers = attachOpenCommands(snap.peers);
    }
    return snap;
  }

  // Standalone fallback when pbridged daemon is not running
  let brokerPeers = [];
  if (fs.existsSync(config.dbPath)) {
    let db = null;
    try {
      db = new StateDB(config.dbPath);
      brokerPeers = db.listPeers({ includeOffline: includeStopped }).map(sanitizePeerForClient);
    } catch {
      brokerPeers = [];
    } finally {
      try {
        db?.close();
      } catch {
        // ignore
      }
    }
  }

  const hostPeers = includeHost
    ? await discoverHostPeers(config, {
        includeStopped,
        skipPidCheck: Boolean(opts.skipPidCheck),
        paseoClientFactory: opts.paseoClientFactory || null,
      })
    : [];

  const { peers, counts } = mergeAllPeers(brokerPeers, hostPeers, {
    runtime,
    cwd,
    includeStopped,
  });

  return {
    daemon: null,
    active_workflows: 0,
    counts,
    peers: attachOpenCommands(peers),
  };
}

function launchInTmux(config, opts) {
  if (!process.env.TMUX) {
    const msg =
      '--tmux-split / --tmux-popup requires an active tmux session. Run `pbridge tui` directly in a standard terminal.\n';
    process.stderr.write(msg);
    return { ok: false, reason: 'not_in_tmux' };
  }
  const forwardArgs = [config.nodeBin, PBRIDGE_BIN, 'tui'];
  if (opts.runtime && opts.runtime !== 'all') forwardArgs.push('--runtime', String(opts.runtime));
  if (opts.allProjects) forwardArgs.push('--all');
  if (opts.cwd) forwardArgs.push('--cwd', String(opts.cwd));
  if (opts.brokerOnly) forwardArgs.push('--broker-only');
  const initialHideStopped =
    opts.hideStopped !== undefined ? Boolean(opts.hideStopped) : !opts.showHistory;
  if (!initialHideStopped) forwardArgs.push('--history');
  else forwardArgs.push('--active');

  const tmuxArgs = opts.tmuxPopup
    ? ['display-popup', '-E', '-d', process.cwd(), '-w', '88%', '-h', '82%', ...forwardArgs]
    : ['split-window', '-h', '-c', process.cwd(), '-l', '48%', ...forwardArgs];

  const res = spawnSync(config.tmuxBin || 'tmux', tmuxArgs, { stdio: 'inherit' });
  return { ok: res.status === 0, status: res.status };
}

function collectCodexFilesForDelete(dir, depth, maxDepth, out) {
  if (depth > maxDepth || !dir || !fs.existsSync(dir)) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectCodexFilesForDelete(full, depth + 1, maxDepth, out);
    } else if (ent.isFile() && ent.name.endsWith('.jsonl')) {
      out.push(full);
    }
  }
}

export async function deletePeerFromTui(
  peer,
  { config = getConfig(), paseoClientFactory = null } = {},
) {
  if (!peer) throw new Error('No peer selected');

  // 1. Broker record cleanup (if registered/spawned in peer-bridge)
  if (peer.peer_id) {
    if (await isDaemonRunning({ config })) {
      await callRpc(
        'peer.close',
        {
          peer_id: peer.peer_id,
          policy: 'delete',
          force: true,
          reason: 'Deleted via pbridge tui',
        },
        { config, timeoutMs: 15_000 },
      );
    } else if (fs.existsSync(config.dbPath)) {
      if (Number.isInteger(peer.pid) && peer.pid > 0 && isProcessAlive(peer.pid)) {
        try {
          process.kill(peer.pid, 'SIGTERM');
        } catch {
          // ignore
        }
      }
      let db = null;
      try {
        db = new StateDB(config.dbPath);
        db.updatePeerState(peer.peer_id, 'deleted', {
          metadata: { summary: 'Deleted via pbridge tui', needs_input: false },
        });
      } finally {
        try {
          db?.close();
        } catch {
          // ignore
        }
      }
    }
    if (peer.origin === 'spawned') {
      return { ok: true, deleted: peer.handle, origin: 'spawned' };
    }
  }

  // 2. Host / external runtime artifact cleanup
  if (peer.runtime === 'cc') {
    if (peer.job_id && peer.display_state !== 'stopped') {
      try {
        spawnSync(config.claudeBin || 'claude', ['stop', peer.job_id], {
          encoding: 'utf8',
          timeout: 5000,
        });
      } catch {
        // ignore
      }
    }
    if (Number.isInteger(peer.pid) && peer.pid > 0 && isProcessAlive(peer.pid)) {
      try {
        process.kill(peer.pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    if (peer.job_id) {
      const jobDir = path.join(config.claudeDir, 'jobs', peer.job_id);
      if (fs.existsSync(jobDir)) {
        let jobData = null;
        try {
          jobData = JSON.parse(fs.readFileSync(path.join(jobDir, 'state.json'), 'utf8'));
        } catch {
          jobData = null;
        }
        if (jobData?.worktreePath && fs.existsSync(jobData.worktreePath)) {
          const rmRes = spawnSync(config.claudeBin || 'claude', ['rm', peer.job_id], {
            encoding: 'utf8',
            timeout: 8000,
          });
          if (rmRes.error) {
            fs.rmSync(jobDir, { recursive: true, force: true });
          } else if (rmRes.status !== 0 && fs.existsSync(jobDir)) {
            throw new Error(
              (rmRes.stderr || rmRes.stdout || 'claude rm refused due to unpushed worktree changes').trim(),
            );
          }
        } else {
          fs.rmSync(jobDir, { recursive: true, force: true });
        }
      }
    }
    const sessionsDir = path.join(config.claudeDir, 'sessions');
    if (fs.existsSync(sessionsDir)) {
      let files = [];
      try {
        files = fs.readdirSync(sessionsDir);
      } catch {
        files = [];
      }
      const matchIds = new Set(
        [peer.session_id, peer.resume_session_id, peer.job_id].filter(Boolean).map(String),
      );
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        const full = path.join(sessionsDir, file);
        const base = file.slice(0, -5);
        let matched = matchIds.has(base) || (peer.pid && base === String(peer.pid));
        if (!matched) {
          try {
            const data = JSON.parse(fs.readFileSync(full, 'utf8'));
            const sid = String(data?.sessionId || data?.session_id || '');
            const jid = String(data?.jobId || '');
            if ((sid && matchIds.has(sid)) || (jid && matchIds.has(jid))) {
              matched = true;
            }
          } catch {
            // ignore
          }
        }
        if (matched) {
          fs.rmSync(full, { force: true });
        }
      }
    }
    const teamsDir = path.join(config.claudeDir, 'teams');
    if (fs.existsSync(teamsDir)) {
      const shortKey = String(peer.job_id || peer.resume_session_id || peer.session_id || '').slice(0, 8);
      if (shortKey) {
        const stubDir = path.join(teamsDir, `session-${shortKey}`);
        if (fs.existsSync(stubDir)) {
          fs.rmSync(stubDir, { recursive: true, force: true });
        }
      }
      if (peer.source === 'claude-team') {
        let teamDirs = [];
        try {
          teamDirs = fs.readdirSync(teamsDir);
        } catch {
          teamDirs = [];
        }
        for (const team of teamDirs) {
          const tDir = path.join(teamsDir, team);
          const cfgPath = path.join(tDir, 'config.json');
          if (!fs.existsSync(cfgPath)) continue;
          try {
            const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
            if (!Array.isArray(cfg?.members)) continue;
            const idx = cfg.members.findIndex(
              (m) => String(m?.agentId || `${team}/${m?.name}`) === peer.session_id,
            );
            if (idx === -1) continue;
            if (cfg.members.length <= 1) {
              fs.rmSync(tDir, { recursive: true, force: true });
            } else {
              cfg.members.splice(idx, 1);
              fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
            }
          } catch {
            // ignore
          }
        }
      }
    }
  } else if (peer.runtime === 'agy') {
    const convId = peer.session_id;
    if (convId) {
      const appDirs = [
        path.join(config.geminiDir, 'antigravity-cli'),
        path.join(config.geminiDir, 'antigravity'),
      ];
      for (const appDir of appDirs) {
        const lockPath = path.join(appDir, 'presence', `${convId}.lock`);
        if (peer.display_state !== 'stopped' && fs.existsSync(lockPath) && process.platform !== 'win32') {
          try {
            const res = spawnSync('lsof', ['-t', lockPath], { encoding: 'utf8', timeout: 1000 });
            if (!res.error && res.stdout) {
              for (const line of res.stdout.split(/\r?\n/)) {
                const holderPid = Number(line.trim());
                if (Number.isInteger(holderPid) && holderPid > 0 && holderPid !== process.pid) {
                  try {
                    process.kill(holderPid, 'SIGTERM');
                  } catch {
                    // ignore
                  }
                }
              }
            }
          } catch {
            // ignore
          }
        }
      }
      if (Number.isInteger(peer.pid) && peer.pid > 0 && isProcessAlive(peer.pid)) {
        try {
          process.kill(peer.pid, 'SIGTERM');
        } catch {
          // ignore
        }
      }
      if (config.geminiDir === path.join(os.homedir(), '.gemini')) {
        try {
          spawnSync(config.agyBin || 'agy', ['conversations', 'clean', '--yes', convId], {
            encoding: 'utf8',
            timeout: 8000,
          });
        } catch {
          // ignore
        }
      }
      for (const appDir of appDirs) {
        if (!fs.existsSync(appDir)) continue;
        fs.rmSync(path.join(appDir, 'conversations', `${convId}.pb`), { force: true });
        fs.rmSync(path.join(appDir, 'annotations', `${convId}.pbtxt`), { force: true });
        fs.rmSync(path.join(appDir, 'presence', `${convId}.lock`), { force: true });
        fs.rmSync(path.join(appDir, 'brain', convId), { recursive: true, force: true });
        const dbPath = path.join(appDir, 'conversation_summaries.db');
        if (fs.existsSync(dbPath)) {
          let db = null;
          try {
            db = new DatabaseSync(dbPath);
            db.prepare('DELETE FROM conversation_summaries WHERE conversation_id = ?').run(convId);
          } catch {
            // ignore locked or read-only DB
          } finally {
            try {
              db?.close();
            } catch {
              // ignore
            }
          }
        }
      }
    }
  } else if (peer.runtime === 'codex') {
    if (Number.isInteger(peer.pid) && peer.pid > 0 && isProcessAlive(peer.pid)) {
      try {
        process.kill(peer.pid, 'SIGTERM');
      } catch {
        // ignore
      }
    }
    if (peer.session_id) {
      if (config.codexDir === path.join(os.homedir(), '.codex')) {
        try {
          spawnSync(config.codexBin || 'codex', ['delete', peer.session_id], {
            encoding: 'utf8',
            timeout: 5000,
          });
        } catch {
          // ignore
        }
      }
      const files = [];
      collectCodexFilesForDelete(path.join(config.codexDir, 'sessions'), 0, 4, files);
      for (const file of files) {
        let matched = path.basename(file).includes(peer.session_id);
        if (!matched) {
          try {
            const firstLine = fs.readFileSync(file, 'utf8').split(/\r?\n/, 1)[0];
            const parsed = JSON.parse(firstLine);
            const sid = parsed?.payload?.session_id || parsed?.payload?.id || parsed?.session_id;
            if (sid === peer.session_id) matched = true;
          } catch {
            // ignore
          }
        }
        if (matched) {
          fs.rmSync(file, { force: true });
        }
      }
    }
  } else if (peer.runtime === 'paseo' && peer.session_id) {
    const client = paseoClientFactory
      ? paseoClientFactory({ host: config.paseoHost, home: config.paseoHome })
      : new PaseoClient({
          paseoBin: config.paseoBin,
          host: config.paseoHost,
          home: config.paseoHome,
        });
    await client.deleteAgent(peer.session_id);
  }

  return { ok: true, deleted: peer.handle, origin: peer.origin || 'host' };
}

export async function runTuiViewer(opts = {}) {
  const config = getConfig(opts.config || {});

  if (opts.tmuxSplit || opts.tmuxPopup) {
    return launchInTmux(config, opts);
  }

  const initialRuntime =
    opts.runtime && RUNTIME_CYCLE.includes(String(opts.runtime).toLowerCase())
      ? String(opts.runtime).toLowerCase()
      : 'all';
  const initialHideStopped =
    opts.hideStopped !== undefined ? Boolean(opts.hideStopped) : !opts.showHistory;

  const detectedProjectCwd = opts.cwd
    ? normalizeProjectPath(opts.cwd)
    : detectDefaultProjectCwd(opts.launchCwd || process.cwd());
  const initialScopeMode = opts.allProjects ? 'all' : detectedProjectCwd ? 'project' : 'all';
  const getEffectiveCwd = (scopeMode) => (scopeMode === 'project' ? detectedProjectCwd : null);

  const snapshot = await collectMonitorSnapshot(config, {
    runtime: initialRuntime,
    cwd: getEffectiveCwd(initialScopeMode),
    brokerOnly: Boolean(opts.brokerOnly),
    hideStopped: initialHideStopped,
    noDaemon: Boolean(opts.noDaemon),
    skipPidCheck: Boolean(opts.skipPidCheck),
    paseoClientFactory: opts.paseoClientFactory || null,
  });

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(snapshot, null, 2)}\n`);
    return snapshot;
  }

  const isTty = Boolean(process.stdout.isTTY && process.stdin.isTTY);
  if (opts.once || !isTty) {
    const cols = Number(opts.width || process.stdout.columns || 100);
    const frame = renderFrame(
      {
        daemon: snapshot.daemon,
        activeWorkflows: snapshot.active_workflows || 0,
        counts: snapshot.counts,
        peers: snapshot.peers,
        runtimeFilter: initialRuntime,
        hideStopped: initialHideStopped,
        scopeMode: initialScopeMode,
        projectCwd: detectedProjectCwd,
        selectedIndex: 0,
      },
      {
        width: cols,
        height: Math.max(12, snapshot.peers.length + 12),
        color: Boolean(process.stdout.isTTY && !process.env.NO_COLOR),
        compact: true,
      },
    );
    process.stdout.write(`${frame.lines.join('\n')}\n`);
    return snapshot;
  }

  // Interactive TTY full-screen loop
  const state = {
    daemon: snapshot.daemon,
    activeWorkflows: snapshot.active_workflows || 0,
    counts: snapshot.counts,
    peers: snapshot.peers,
    runtimeFilter: initialRuntime,
    hideStopped: initialHideStopped,
    scopeMode: initialScopeMode,
    projectCwd: detectedProjectCwd,
    selectedIndex: 0,
    scrollOffset: 0,
    confirmClosePeer: null,
    statusMessage: null,
    flatRows: [],
  };

  let statusTimer = null;
  const setStatus = (level, text, ttlMs = 4000) => {
    state.statusMessage = { level, text };
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      state.statusMessage = null;
      draw();
    }, ttlMs);
  };

  const draw = () => {
    const rawCols = process.stdout.columns || 100;
    const width = Math.max(40, rawCols - 1);
    const height = process.stdout.rows || 30;
    const frame = renderFrame(state, {
      width,
      height,
      color: !process.env.NO_COLOR,
    });
    state.flatRows = frame.flatRows;
    state.selectedIndex = frame.selectedIndex;
    process.stdout.write(`\x1b[H${frame.lines.map((l) => `${l}\x1b[K`).join('\n')}\x1b[J`);
  };

  let refreshing = false;
  let pendingRefresh = false;
  const refresh = async () => {
    if (refreshing) {
      pendingRefresh = true;
      return;
    }
    refreshing = true;
    try {
      const prevSelectedId = state.flatRows[state.selectedIndex]?.id || null;
      const snap = await collectMonitorSnapshot(config, {
        runtime: state.runtimeFilter,
        cwd: getEffectiveCwd(state.scopeMode),
        brokerOnly: Boolean(opts.brokerOnly),
        hideStopped: state.hideStopped,
        noDaemon: Boolean(opts.noDaemon),
      });
      state.daemon = snap.daemon;
      state.activeWorkflows = snap.active_workflows || 0;
      state.counts = snap.counts;
      state.peers = snap.peers;

      draw();
      if (prevSelectedId) {
        const nextIdx = state.flatRows.findIndex((p) => p.id === prevSelectedId);
        if (nextIdx >= 0 && nextIdx !== state.selectedIndex) {
          state.selectedIndex = nextIdx;
          draw();
        }
      }
    } catch {
      // keep previous frame on transient error
    } finally {
      refreshing = false;
      if (pendingRefresh) {
        pendingRefresh = false;
        setTimeout(() => refresh(), 40);
      }
    }
  };

  let sub = null;
  let debounceTimer = null;
  const scheduleRefresh = () => {
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      refresh();
    }, 50);
  };

  const connectMonitor = async () => {
    if (opts.noDaemon || sub) return;
    if (!(await isDaemonRunning({ config }))) return;
    try {
      const conn = subscribeMonitor(
        {
          include_offline: !state.hideStopped,
          include_host: !opts.brokerOnly,
          runtime: state.runtimeFilter === 'all' ? null : state.runtimeFilter,
          cwd: getEffectiveCwd(state.scopeMode),
        },
        () => scheduleRefresh(),
        {
          config,
          onDisconnect: () => {
            sub = null;
            scheduleRefresh();
          },
        },
      );
      await conn.ready;
      sub = conn;
    } catch {
      sub = null;
    }
  };

  return new Promise((resolve) => {
    let cleanedUp = false;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (pollTimer) clearInterval(pollTimer);
      if (statusTimer) clearTimeout(statusTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      try {
        sub?.close();
      } catch {
        // ignore
      }
      process.stdout.off('resize', draw);
      process.stdin.off('keypress', onKeypress);
      if (process.stdin.isTTY) {
        try {
          process.stdin.setRawMode(false);
        } catch {
          // ignore
        }
      }
      process.stdin.pause();
      process.stdout.write('\x1b[?25h\x1b[?1049l');
      resolve({ exited: true });
    };

    const onKeypress = async (str, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        return;
      }

      if (state.confirmClosePeer) {
        const target = state.confirmClosePeer;
        if (str === 'y' || str === 'Y' || key.name === 'return') {
          state.confirmClosePeer = null;
          draw();
          try {
            await deletePeerFromTui(target, {
              config,
              paseoClientFactory: opts.paseoClientFactory || null,
            });
            const label = target.origin === 'spawned' ? 'spawned worker' : 'external session';
            setStatus('info', `Deleted ${label}: ${target.handle}`);
          } catch (err) {
            setStatus('error', `Failed to delete ${target.handle}: ${err.message}`, 6000);
          }
          await refresh();
        } else {
          state.confirmClosePeer = null;
          setStatus('info', 'Delete cancelled.', 2000);
          draw();
        }
        return;
      }

      if (str === 'q' || key.name === 'escape') {
        cleanup();
        return;
      }
      if (key.name === 'up' || str === 'k') {
        if (state.flatRows.length > 0) {
          state.selectedIndex = Math.max(0, state.selectedIndex - 1);
          draw();
        }
        return;
      }
      if (key.name === 'down' || str === 'j') {
        if (state.flatRows.length > 0) {
          state.selectedIndex = Math.min(state.flatRows.length - 1, state.selectedIndex + 1);
          draw();
        }
        return;
      }
      if (str === 'g' || key.name === 'home') {
        state.selectedIndex = 0;
        draw();
        return;
      }
      if (str === 'G' || key.name === 'end') {
        if (state.flatRows.length > 0) {
          state.selectedIndex = state.flatRows.length - 1;
          draw();
        }
        return;
      }
      if (str === 'f') {
        const curIdx = RUNTIME_CYCLE.indexOf(state.runtimeFilter);
        state.runtimeFilter = RUNTIME_CYCLE[(curIdx + 1) % RUNTIME_CYCLE.length];
        state.selectedIndex = 0;
        await refresh();
        return;
      }
      if (str === 'p') {
        if (!state.projectCwd) {
          setStatus('warn', 'Launched outside a project directory; showing all projects.', 3000);
          draw();
          return;
        }
        state.scopeMode = state.scopeMode === 'project' ? 'all' : 'project';
        state.selectedIndex = 0;
        state.scrollOffset = 0;
        await refresh();
        setStatus(
          'info',
          state.scopeMode === 'project'
            ? `Scope: project (${getProjectLabel(state.projectCwd)})`
            : 'Scope: all projects',
          2000,
        );
        draw();
        return;
      }
      if (str === 'a') {
        state.hideStopped = !state.hideStopped;
        state.selectedIndex = 0;
        await refresh();
        setStatus(
          'info',
          state.hideStopped
            ? 'Showing active sessions only ([a] to show stopped history).'
            : 'Showing active + stopped history ([a] for active only).',
          2000,
        );
        draw();
        return;
      }
      if (str === 'r') {
        await refresh();
        setStatus('info', 'Refreshed peer list.', 1500);
        draw();
        return;
      }
      if (str === 'c' || str === 'y' || key.name === 'return') {
        const peer = state.flatRows[state.selectedIndex];
        if (!peer) return;
        const cmd = peer.open_command || buildOpenSessionCommand(peer);
        if (!cmd) {
          setStatus('warn', `No open command available for ${peer.handle}.`, 3000);
          draw();
          return;
        }
        const copied = copyTextToClipboard(cmd, { clipboardWriter: opts.clipboardWriter });
        if (copied.ok) {
          setStatus('info', `Copied: ${cmd}`, 4500);
        } else {
          setStatus('warn', `Open cmd (clipboard unavailable): ${cmd}`, 6000);
        }
        draw();
        return;
      }
      if (str === 'x' || key.name === 'delete' || key.name === 'backspace') {
        const peer = state.flatRows[state.selectedIndex];
        if (!peer) return;
        state.confirmClosePeer = peer;
        draw();
      }
    };

    process.stdout.write('\x1b[?1049h\x1b[?25l');
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('keypress', onKeypress);
    process.stdout.on('resize', draw);
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);

    draw();
    connectMonitor();

    const pollTimer = setInterval(async () => {
      if (!sub && !opts.noDaemon) {
        await connectMonitor();
      }
      await refresh();
    }, 2500);
  });
}
