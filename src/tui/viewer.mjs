import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getConfig } from '../config.mjs';
import { detectDefaultProjectCwd, getProjectLabel, normalizeProjectPath } from '../project.mjs';
import { callRpc, isDaemonRunning, subscribeMonitor } from '../client/rpc.mjs';
import { discoverHostPeers, mergeAllPeers } from '../runtime/host-discovery.mjs';
import { StateDB, sanitizePeerForClient } from '../storage/db.mjs';
import { renderFrame } from './render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PBRIDGE_BIN = path.resolve(__dirname, '../../bin/pbridge.mjs');
const RUNTIME_CYCLE = ['all', 'cc', 'agy', 'codex', 'gemini', 'paseo'];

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
    peers,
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
  if (opts.hideStopped) forwardArgs.push('--active');

  const tmuxArgs = opts.tmuxPopup
    ? ['display-popup', '-E', '-d', process.cwd(), '-w', '88%', '-h', '82%', ...forwardArgs]
    : ['split-window', '-h', '-c', process.cwd(), '-l', '48%', ...forwardArgs];

  const res = spawnSync(config.tmuxBin || 'tmux', tmuxArgs, { stdio: 'inherit' });
  return { ok: res.status === 0, status: res.status };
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

  const detectedProjectCwd = opts.cwd
    ? normalizeProjectPath(opts.cwd)
    : detectDefaultProjectCwd(opts.launchCwd || process.cwd());
  const initialScopeMode = opts.allProjects ? 'all' : detectedProjectCwd ? 'project' : 'all';
  const getEffectiveCwd = (scopeMode) => (scopeMode === 'project' ? detectedProjectCwd : null);

  const snapshot = await collectMonitorSnapshot(config, {
    runtime: initialRuntime,
    cwd: getEffectiveCwd(initialScopeMode),
    brokerOnly: Boolean(opts.brokerOnly),
    hideStopped: Boolean(opts.hideStopped),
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
        hideStopped: Boolean(opts.hideStopped),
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
    hideStopped: Boolean(opts.hideStopped),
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
    const width = process.stdout.columns || 100;
    const height = process.stdout.rows || 30;
    const frame = renderFrame(state, {
      width,
      height,
      color: !process.env.NO_COLOR,
    });
    state.flatRows = frame.flatRows;
    state.selectedIndex = frame.selectedIndex;
    process.stdout.write(`\x1b[H\x1b[2J${frame.lines.join('\n')}`);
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
            await callRpc(
              'peer.close',
              {
                peer_id: target.peer_id,
                policy: 'archive',
                reason: 'Closed via pbridge tui',
              },
              { config, timeoutMs: 15_000 },
            );
            setStatus('info', `Stopped spawned peer: ${target.handle}`);
          } catch (err) {
            setStatus('error', `Failed to stop ${target.handle}: ${err.message}`);
          }
          await refresh();
        } else {
          state.confirmClosePeer = null;
          setStatus('info', 'Stop cancelled.', 2000);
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
        return;
      }
      if (str === 'r') {
        await refresh();
        setStatus('info', 'Refreshed peer list.', 1500);
        draw();
        return;
      }
      if (str === 'x' || key.name === 'delete' || key.name === 'backspace') {
        const peer = state.flatRows[state.selectedIndex];
        if (!peer) return;
        if (!peer.can_close) {
          const kindLabel = peer.origin === 'host' ? 'host session' : 'attached external session';
          const reason =
            peer.origin === 'spawned'
              ? `${peer.handle} is already stopped.`
              : `Protected: ${peer.handle} (${kindLabel}) cannot be stopped. Only peer-bridge spawned peers can be stopped.`;
          setStatus('warn', reason, 4500);
          draw();
          return;
        }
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
