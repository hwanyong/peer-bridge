import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function isNamedPipePath(sockPath) {
  return (
    typeof sockPath === 'string' &&
    (sockPath.startsWith('\\\\.\\pipe\\') || sockPath.startsWith('//./pipe/'))
  );
}

export function defaultSockPath(homeDir, platform = process.platform) {
  if (platform === 'win32') {
    const hash = crypto
      .createHash('sha1')
      .update(String(homeDir || '').toLowerCase())
      .digest('hex')
      .slice(0, 12);
    return `\\\\.\\pipe\\peer-bridge-${hash}`;
  }
  return path.join(homeDir, 'broker.sock');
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

export function getConfig(overrides = {}) {
  const platform = overrides.platform || process.platform;
  const envPath = overrides.envPath !== undefined ? overrides.envPath : process.env.PATH || '';
  const homeDir =
    platform === 'win32' && overrides.homeDir
      ? String(overrides.homeDir)
      : path.resolve(
          overrides.homeDir ||
            process.env.PBRIDGE_HOME ||
            path.join(os.homedir(), '.peer-bridge'),
        );
  const claudeDir = path.resolve(
    overrides.claudeDir ||
      process.env.PBRIDGE_CLAUDE_DIR ||
      path.join(os.homedir(), '.claude'),
  );
  const codexDir = path.resolve(
    overrides.codexDir ||
      process.env.PBRIDGE_CODEX_DIR ||
      path.join(os.homedir(), '.codex'),
  );
  const defaultUserHome =
    overrides.homeDir && (overrides.claudeDir || overrides.codexDir)
      ? path.dirname(path.resolve(String(overrides.claudeDir || overrides.codexDir)))
      : os.homedir();
  const geminiDir =
    platform === 'win32' && overrides.geminiDir
      ? String(overrides.geminiDir)
      : path.resolve(
          overrides.geminiDir ||
            process.env.PBRIDGE_GEMINI_DIR ||
            path.join(defaultUserHome, '.gemini'),
        );

  const binOpts = { platform, envPath };

  return {
    homeDir,
    dbPath: path.join(homeDir, 'state.db'),
    sockPath: overrides.sockPath || defaultSockPath(homeDir, platform),
    pidPath: path.join(homeDir, 'pbridged.pid'),
    logPath: path.join(homeDir, 'pbridged.log'),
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
    geminiBin: resolveRuntimeBin('gemini', {
      ...binOpts,
      explicit: overrides.geminiBin,
      envVal: process.env.PBRIDGE_GEMINI_BIN,
    }),
    paseoBin: resolveRuntimeBin('paseo', {
      ...binOpts,
      explicit: overrides.paseoBin,
      envVal: process.env.PBRIDGE_PASEO_BIN,
    }),
    paseoHost: overrides.paseoHost || process.env.PBRIDGE_PASEO_HOST || process.env.PASEO_HOST || null,
    paseoHome: overrides.paseoHome || process.env.PBRIDGE_PASEO_HOME || null,
    tmuxBin: resolveRuntimeBin('tmux', {
      ...binOpts,
      explicit: overrides.tmuxBin,
      envVal: process.env.PBRIDGE_TMUX_BIN,
    }),
    defaultMaxHops: Number(overrides.defaultMaxHops ?? process.env.PBRIDGE_MAX_HOPS ?? 6),
    defaultWaitTimeoutMs: Number(overrides.defaultWaitTimeoutMs ?? 600_000),
  };
}

export function ensureHomeDir(homeDir) {
  fs.mkdirSync(homeDir, { recursive: true, mode: 0o700 });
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
