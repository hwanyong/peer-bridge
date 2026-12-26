import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getConfig } from '../config.mjs';
import { CODEX_PROFILE_NAME, CODEX_PROVIDER_ID } from '../protocol.mjs';
import { detectDefaultProjectCwd, getProjectLabel, normalizeProjectPath } from '../project.mjs';
import { callRpc, isDaemonRunning, subscribeMonitor } from '../client/rpc.mjs';
import { discoverHostPeers, mergeAllPeers } from '../runtime/host-discovery.mjs';
import { isWindowsTerminalPane, startInWindowsTerminal } from '../runtime/panes.mjs';
import { systemExe } from '../runtime/windows-tools.mjs';
import { StateDB, sanitizePeerForClient } from '../storage/db.mjs';
import { describeStep, executeDeletionPlan, planPeerDeletion } from './host-delete.mjs';
import { renderFrame } from './render.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PBRIDGE_BIN = path.resolve(__dirname, '../../bin/pbridge.mjs');
// [f] 가 차례로 고르는 runtime 값. claude-peer 는 claude-peer 카드 세션의 행이다(runtime/host-discovery.mjs 의 listClaudePeerCards)
const RUNTIME_CYCLE = ['all', 'cc', 'agy', 'codex', 'custom', 'claude-peer'];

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
  // A Windows Terminal tab has no command that focuses it (wt.exe focuses tabs by index only). It is the tab
  // titled <runtime>-<name> in the Windows Terminal window named pbridge.
  if (peer.exec_mode === 'pane' && isWindowsTerminalPane(peer.pane_id)) return null;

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
    const settings = peer.claude_settings ? ` --settings ${quoteShellArg(peer.claude_settings, platform)}` : '';
    const cmd = sid ? `claude${settings} --resume ${quoteShellArg(sid, platform)}` : `claude${settings} --continue`;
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
    // Resume with the provider the session recorded; without -c Codex uses the config default.
    const provider = CODEX_PROVIDER_ID.test(peer.provider || '') ? ` -c model_provider=${peer.provider}` : '';
    // 프로필로 띄운 세션은 그 프로필도 넘긴다. provider 표가 프로필 파일에만 있으면 -c 만으로는 이어 갈 수 없다
    const profile = CODEX_PROFILE_NAME.test(peer.codex_profile || '') ? ` -p ${peer.codex_profile}` : ''
    const cmd = peer.session_id
      ? `codex${profile} resume${provider} ${quoteShellArg(peer.session_id, platform)}`
      : `codex${profile} resume${provider} --last`;
    return withCwdPrefix(peer.cwd, cmd, platform);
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
    candidates = [[systemExe('clip.exe'), []]];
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
      })
    : [];

  const { peers, counts } = mergeAllPeers(brokerPeers, hostPeers, {
    runtime,
    cwd,
    includeStopped,
    claudeDir: config.claudeDir,
  });

  return {
    daemon: null,
    active_workflows: 0,
    counts,
    peers: attachOpenCommands(peers),
  };
}

function tuiForwardArgs(opts) {
  const forwardArgs = ['tui'];
  if (opts.runtime && opts.runtime !== 'all') forwardArgs.push('--runtime', String(opts.runtime));
  if (opts.allProjects) forwardArgs.push('--all');
  if (opts.cwd) forwardArgs.push('--cwd', String(opts.cwd));
  if (opts.brokerOnly) forwardArgs.push('--broker-only');
  const initialHideStopped =
    opts.hideStopped !== undefined ? Boolean(opts.hideStopped) : !opts.showHistory;
  if (!initialHideStopped) forwardArgs.push('--history');
  else forwardArgs.push('--active');
  return forwardArgs;
}

// On Windows, --tmux-split opens the TUI in a Windows Terminal split pane beside the current one and
// --tmux-popup in a new tab of the current window (Windows Terminal has no popup).
async function launchInWindowsTerminal(config, opts) {
  if (!process.env.WT_SESSION) {
    process.stderr.write('--tmux-split / --tmux-popup on Windows requires Windows Terminal. Run `pbridge tui` directly.\n');
    return { ok: false, reason: 'not_in_windows_terminal' };
  }
  const placement = opts.tmuxPopup ? ['new-tab'] : ['split-pane', '-V', '-s', '0.48'];
  await startInWindowsTerminal({
    config,
    window: '0',
    placement,
    bin: config.nodeBin,
    args: [PBRIDGE_BIN, ...tuiForwardArgs(opts)],
    cwd: process.cwd(),
  });
  return { ok: true, status: 0 };
}

function launchInTmux(config, opts) {
  if (process.platform === 'win32') return launchInWindowsTerminal(config, opts);
  if (!process.env.TMUX) {
    const msg =
      '--tmux-split / --tmux-popup requires an active tmux session. Run `pbridge tui` directly in a standard terminal.\n';
    process.stderr.write(msg);
    return { ok: false, reason: 'not_in_tmux' };
  }
  const forwardArgs = [config.nodeBin, PBRIDGE_BIN, ...tuiForwardArgs(opts)];
  const tmuxArgs = opts.tmuxPopup
    ? ['display-popup', '-E', '-d', process.cwd(), '-w', '88%', '-h', '82%', ...forwardArgs]
    : ['split-window', '-h', '-c', process.cwd(), '-l', '48%', ...forwardArgs];

  const res = spawnSync(config.tmuxBin || 'tmux', tmuxArgs, { stdio: 'inherit' });
  return { ok: res.status === 0, status: res.status };
}

export async function deletePeerFromTui(peer, { config = getConfig() } = {}) {
  const plan = await planPeerDeletion(peer, { config });
  return executeDeletionPlan(plan, { config });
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
        approvals: snapshot.approvals,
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
    approvals: snapshot.approvals ?? [],
    // 열린 승인 요청 { id, scroll, canApprove }(render.mjs 의 renderApproval)
    approvalView: null,
    confirmDeletion: null,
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
    state.approvalView = frame.approvalView ?? null;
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
      state.approvals = snap.approvals ?? [];
      const viewedId = state.approvalView?.id
      if (viewedId && !state.approvals.some(({ id }) => id == viewedId)) setStatus('info', `${viewedId} ended: it was answered elsewhere, timed out, or its caller stopped.`)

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

    // 승인 요청이 열린 동안의 키. 화면에 있는 그 요청의 id 로만 답한다
    const onApprovalKey = async (str, key) => {
      const { id, scroll, canApprove } = state.approvalView
      if (str == 'j' || key.name == 'down') state.approvalView = { id, scroll: scroll + 1 }
      if (str == 'k' || key.name == 'up') state.approvalView = { id, scroll: scroll - 1 }
      if (str == 'q' || key.name == 'escape') state.approvalView = null
      if (str != 'N' && !(str == 'Y' && canApprove)) return draw()
      state.approvalView = null
      try {
        await callRpc('approval.answer', { id, approve: str == 'Y' }, { config, timeoutMs: 40_000 })
        setStatus('info', `${str == 'Y' ? 'Approved' : 'Denied'} ${id}.`)
      } catch (err) {
        setStatus('error', `Cannot answer ${id}: ${err.message}`, 6000)
      }
      await refresh()
    }

    const onKeypress = async (str, key = {}) => {
      if (key.ctrl && key.name === 'c') {
        cleanup();
        return;
      }

      if (state.confirmDeletion) {
        const { plan } = state.confirmDeletion;
        state.confirmDeletion = null;
        // Only Shift+Y confirms. y / Enter are the copy keys and Backspace no longer opens the prompt,
        // so a stray copy keystroke cannot delete anything.
        const archive = plan.action == 'archive'
        if (str !== 'Y') {
          setStatus('info', archive ? 'Archive cancelled.' : 'Delete cancelled.', 2000);
          draw();
          return;
        }
        draw();
        try {
          await executeDeletionPlan(plan, { config });
          const label = archive ? 'card session' : plan.peer.origin === 'spawned' ? 'spawned worker' : 'external session';
          setStatus('info', `${archive ? 'Archived' : 'Deleted'} ${label}: ${plan.peer.handle}`);
        } catch (err) {
          setStatus('error', `Failed to ${archive ? 'archive' : 'delete'} ${plan.peer.handle}: ${err.message}`, 6000);
        }
        await refresh();
        return;
      }

      if (str == 'w') {
        const next = state.approvals.findIndex(({ id }) => id == state.approvalView?.id) + 1
        const approval = state.approvals[next % state.approvals.length]
        if (approval) state.approvalView = { id: approval.id, scroll: 0 }
        else setStatus('info', 'Nothing is waiting for approval.', 2000)
        return draw()
      }
      if (state.approvalView) return onApprovalKey(str, key)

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
      if (str === 'x' || key.name === 'delete') {
        const peer = state.flatRows[state.selectedIndex];
        if (!peer) return;
        try {
          const plan = await planPeerDeletion(peer, { config });
          state.confirmDeletion = { plan, lines: plan.steps.map(describeStep) };
        } catch (err) {
          setStatus('error', `Cannot ${peer.card ? 'archive' : 'delete'} ${peer.handle}: ${err.message}`, 6000);
        }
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
