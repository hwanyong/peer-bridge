import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { restrictToOwner } from './runtime/file-access.mjs';

export function isNamedPipePath(sockPath) {
  return (
    typeof sockPath === 'string' &&
    (sockPath.startsWith('\\\\.\\pipe\\') || sockPath.startsWith('//./pipe/'))
  );
}

// platform 이 가리키는 OS 의 경로 규칙. 설정의 경로 문자열은 실행 중인 OS 가 아니라 이 규칙으로 만든다.
// platform 이 실행 중인 OS 와 같으면 node:path 와 같은 객체다(Windows 에서 path === path.win32, 그 밖에서 path === path.posix)
const pathFor = (platform) => (platform == 'win32' ? path.win32 : path.posix)

export function defaultSockPath(homeDir, platform = process.platform) {
  if (platform === 'win32') {
    const hash = crypto
      .createHash('sha1')
      .update(String(homeDir || '').toLowerCase())
      .digest('hex')
      .slice(0, 12);
    return `\\\\.\\pipe\\peer-bridge-${hash}`;
  }
  return pathFor(platform).join(homeDir, 'broker.sock');
}

export function resolveRuntimeBin(
  name,
  {
    explicit = null,
    envVal = null,
    platform = process.platform,
    envPath = process.env.PATH || '',
    homeDir = os.homedir(),
  } = {},
) {
  if (explicit) return explicit;
  if (envVal) return envVal;

  const isWin = platform === 'win32';
  const sep = isWin ? ';' : ':';
  const pathDirs = String(envPath || '')
    .split(sep)
    .map((d) => d.trim())
    .filter(Boolean);

  const fallbackDirs = isWin
    ? [
        process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : null,
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : null,
        path.join(homeDir, '.local', 'bin'),
      ].filter(Boolean)
    : [path.join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];

  const searchDirs = [...new Set([...pathDirs, ...fallbackDirs])];
  const exts = isWin ? ['.cmd', '.exe', '.bat', ''] : [''];

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore inaccessible paths
      }
    }
  }

  return name;
}

const APPROVAL_TIMEOUT_MS = 10 * 60_000
// setTimeout 이 받는 최대값
const MAX_TIMER_MS = 2_147_483_647

export function getConfig(overrides = {}) {
  const platform = overrides.platform || process.platform;
  const p = pathFor(platform);
  const envPath = overrides.envPath !== undefined ? overrides.envPath : process.env.PATH || '';
  const homeDir = p.resolve(
    overrides.homeDir ||
      process.env.PBRIDGE_HOME ||
      p.join(os.homedir(), '.peer-bridge'),
  );
  const claudeDir = p.resolve(
    overrides.claudeDir ||
      process.env.PBRIDGE_CLAUDE_DIR ||
      p.join(os.homedir(), '.claude'),
  );
  const codexDir = p.resolve(
    overrides.codexDir ||
      process.env.PBRIDGE_CODEX_DIR ||
      p.join(os.homedir(), '.codex'),
  );
  const defaultUserHome =
    overrides.homeDir && (overrides.claudeDir || overrides.codexDir)
      ? p.dirname(p.resolve(String(overrides.claudeDir || overrides.codexDir)))
      : os.homedir();
  // ~/.gemini 는 agy 의 설정 폴더(antigravity-cli · antigravity)를 담는다. Gemini CLI 지원은 2026-12-14 에 뺐다
  const geminiDir = p.resolve(
    overrides.geminiDir ||
      process.env.PBRIDGE_GEMINI_DIR ||
      p.join(defaultUserHome, '.gemini'),
  );

  const binOpts = { platform, envPath };

  return {
    homeDir,
    dbPath: p.join(homeDir, 'state.db'),
    sockPath: overrides.sockPath || defaultSockPath(homeDir, platform),
    pidPath: p.join(homeDir, 'pbridged.pid'),
    logPath: p.join(homeDir, 'pbridged.log'),
    // 사용자가 남긴 선호 설정(쓰는 AI · AI 마다 맡길 일 · 우선순위). 읽고 쓰는 곳은 preferences.mjs 다
    preferencesPath: p.join(homeDir, 'preferences.md'),
    // pbridge remote add 로 등록한 컴퓨터. 읽고 쓰는 곳은 remote/registry.mjs 다
    remotesPath: p.join(homeDir, 'remotes.json'),
    claudeDir,
    codexDir,
    geminiDir,
    nodeBin: overrides.nodeBin || process.env.PBRIDGE_NODE_BIN || process.execPath,
    claudeBin: resolveRuntimeBin('claude', {
      ...binOpts,
      explicit: overrides.claudeBin,
      envVal: process.env.PBRIDGE_CLAUDE_BIN,
    }),
    agyBin: resolveRuntimeBin('agy', {
      ...binOpts,
      explicit: overrides.agyBin,
      envVal: process.env.PBRIDGE_AGY_BIN,
    }),
    codexBin: resolveRuntimeBin('codex', {
      ...binOpts,
      explicit: overrides.codexBin,
      envVal: process.env.PBRIDGE_CODEX_BIN,
    }),
    // host 탐색이 claude-peer 카드 세션을 `claude-peer cards --json` 으로 읽을 때 쓴다(runtime/host-discovery.mjs 의 listClaudePeerCards)
    claudePeerBin: resolveRuntimeBin('claude-peer', {
      ...binOpts,
      explicit: overrides.claudePeerBin,
      envVal: process.env.PBRIDGE_CLAUDE_PEER_BIN,
    }),
    tmuxBin: resolveRuntimeBin('tmux', {
      ...binOpts,
      explicit: overrides.tmuxBin,
      envVal: process.env.PBRIDGE_TMUX_BIN,
    }),
    // Windows 의 pane 모드가 쓰는 Windows Terminal(runtime/panes.mjs). wt.exe 는 실행 별칭(app execution alias)이라
    // PATH 탐색(resolveRuntimeBin)의 stat 으로 파일을 확인하지 못할 수 있어 별칭의 경로를 그대로 쓴다
    wtBin:
      overrides.wtBin ||
      process.env.PBRIDGE_WT_BIN ||
      p.join(process.env.LOCALAPPDATA || p.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'WindowsApps', 'wt.exe'),
    defaultMaxHops: Number(overrides.defaultMaxHops ?? process.env.PBRIDGE_MAX_HOPS ?? 6),
    defaultWaitTimeoutMs: Number(overrides.defaultWaitTimeoutMs ?? 600_000),
    // 승인 요청(session/approval-store.mjs)이 답을 기다리는 시간. 지나면 거절된다
    approvalTimeoutMs: Math.min(Number(process.env.PBRIDGE_APPROVAL_TIMEOUT_MS) || APPROVAL_TIMEOUT_MS, MAX_TIMER_MS),
    // 승인 요청이 왔을 때 내는 OS 알림. PBRIDGE_NOTICES=0 이면 내지 않는다
    hasUserNotices: process.env.PBRIDGE_NOTICES != '0',
  };
}

// PBRIDGE_HOME 을 처음 만들 때만 실행 중인 사용자만 쓰게 한다(runtime/file-access.mjs 의 restrictToOwner).
// 이미 있는 폴더의 권한은 바꾸지 않는다
export function ensureHomeDir(homeDir) {
  if (fs.existsSync(homeDir)) return;
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
  restrictToOwner(homeDir);
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}
