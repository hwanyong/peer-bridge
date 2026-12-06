import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonWithBackup(filePath, data, { dryRun = false } = {}) {
  const existed = fs.existsSync(filePath);
  const backupPath = existed ? `${filePath}.bak` : null;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (existed) {
      fs.copyFileSync(filePath, backupPath);
    }
    fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  }
  return { filePath, existed, backupPath };
}

function writeTextWithBackup(filePath, text, { dryRun = false } = {}) {
  const existed = fs.existsSync(filePath);
  const backupPath = existed ? `${filePath}.bak` : null;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    if (existed) {
      fs.copyFileSync(filePath, backupPath);
    }
    fs.writeFileSync(filePath, text, 'utf8');
  }
  return { filePath, existed, backupPath };
}

function tomlString(value) {
  return JSON.stringify(String(value));
}

function upsertTomlSection(existingText, header, bodyLines) {
  const block = `[${header}]\n${bodyLines.join('\n')}\n`;
  if (!existingText || !existingText.trim()) {
    return block;
  }
  const lines = existingText.split(/\r?\n/);
  const targetHeader = `[${header}]`;
  const startIdx = lines.findIndex((l) => l.trim() === targetHeader);
  if (startIdx === -1) {
    const trimmed = existingText.replace(/\s*$/, '');
    return `${trimmed}\n\n${block}`;
  }
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^\s*\[/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  const before = lines.slice(0, startIdx);
  const after = lines.slice(endIdx);
  const nextLines = [...before, targetHeader, ...bodyLines];
  if (after.length > 0 && after[0].trim() !== '') {
    nextLines.push('');
  }
  nextLines.push(...after);
  return `${nextLines.join('\n').replace(/\s*$/, '')}\n`;
}

function upsertHookEntry(hooksMap, event, entry, scriptToken) {
  if (!Array.isArray(hooksMap[event])) {
    hooksMap[event] = [];
  }
  const serializedCmd = entry.hooks?.[0]?.command || '';
  const idx = hooksMap[event].findIndex((existing) => {
    const existingMatcher = existing.matcher || '';
    const newMatcher = entry.matcher || '';
    const existingCmd = existing.hooks?.[0]?.command || '';
    return (
      existingMatcher === newMatcher &&
      (existingCmd === serializedCmd || (scriptToken && existingCmd.includes(scriptToken)))
    );
  });
  if (idx >= 0) {
    hooksMap[event][idx] = entry;
  } else {
    hooksMap[event].push(entry);
  }
}

function upsertClaudeHookEntry(hooksMap, event, entry) {
  return upsertHookEntry(hooksMap, event, entry, 'cc-hook.mjs');
}

export function installAdapter({
  runtime,
  targetDir = process.cwd(),
  scope = 'project',
  nodeBin = process.execPath,
  dryRun = false,
} = {}) {
  if (runtime === 'all') {
    return {
      agy: installAdapter({ runtime: 'agy', targetDir, scope, nodeBin, dryRun }),
      cc: installAdapter({ runtime: 'cc', targetDir, scope, nodeBin, dryRun }),
      codex: installAdapter({ runtime: 'codex', targetDir, scope, nodeBin, dryRun }),
      gemini: installAdapter({ runtime: 'gemini', targetDir, scope, nodeBin, dryRun }),
    };
  }

  const absMcpBin = path.join(REPO_ROOT, 'bin', 'pbridge-mcp.mjs');
  const absAgyHookBin = path.join(REPO_ROOT, 'adapters', 'antigravity', 'bin', 'agy-hook.mjs');
  const absCcHookBin = path.join(REPO_ROOT, 'adapters', 'claude', 'bin', 'cc-hook.mjs');
  const absCodexHookBin = path.join(REPO_ROOT, 'adapters', 'codex', 'bin', 'codex-hook.mjs');
  const absGeminiHookBin = path.join(REPO_ROOT, 'adapters', 'gemini', 'bin', 'gemini-hook.mjs');

  if (runtime === 'agy') {
    const pluginDir =
      scope === 'global'
        ? path.join(os.homedir(), '.gemini', 'config', 'plugins', 'peer-bridge')
        : path.join(targetDir, '.agents', 'plugins', 'peer-bridge');

    const pluginJson = {
      name: 'peer-bridge',
      description:
        'Bidirectional peer messaging and lifecycle control across Antigravity and Claude Code sessions',
    };

    const hooksJson = {
      SessionStart: [
        { type: 'command', command: `"${nodeBin}" "${absAgyHookBin}" SessionStart`, timeout: 5 },
      ],
      PostInvocation: [
        { type: 'command', command: `"${nodeBin}" "${absAgyHookBin}" PostInvocation`, timeout: 5 },
      ],
      Stop: [
        { type: 'command', command: `"${nodeBin}" "${absAgyHookBin}" Stop`, timeout: 5 },
      ],
    };

    const mcpConfigJson = {
      mcpServers: {
        'peer-bridge': {
          command: nodeBin,
          args: [absMcpBin, '--runtime', 'agy'],
        },
      },
    };

    const rulesSrc = path.join(REPO_ROOT, 'adapters', 'antigravity', 'rules', 'AGENTS.md');
    const skillSrc = path.join(
      REPO_ROOT,
      'adapters',
      'antigravity',
      'skills',
      'peer-bridge',
      'SKILL.md',
    );

    const files = [
      path.join(pluginDir, 'plugin.json'),
      path.join(pluginDir, 'hooks.json'),
      path.join(pluginDir, 'mcp_config.json'),
      path.join(pluginDir, 'rules', 'AGENTS.md'),
      path.join(pluginDir, 'skills', 'peer-bridge', 'SKILL.md'),
    ];

    if (!dryRun) {
      fs.mkdirSync(path.join(pluginDir, 'rules'), { recursive: true });
      fs.mkdirSync(path.join(pluginDir, 'skills', 'peer-bridge'), { recursive: true });
      fs.writeFileSync(files[0], `${JSON.stringify(pluginJson, null, 2)}\n`, 'utf8');
      fs.writeFileSync(files[1], `${JSON.stringify(hooksJson, null, 2)}\n`, 'utf8');
      fs.writeFileSync(files[2], `${JSON.stringify(mcpConfigJson, null, 2)}\n`, 'utf8');
      fs.copyFileSync(rulesSrc, files[3]);
      fs.copyFileSync(skillSrc, files[4]);
    }

    return {
      runtime: 'agy',
      scope,
      dry_run: dryRun,
      plugin_dir: pluginDir,
      files,
    };
  }

  if (runtime === 'cc') {
    const baseDir = scope === 'global' ? os.homedir() : targetDir;
    const mcpPath =
      scope === 'global'
        ? path.join(os.homedir(), '.claude', 'mcp.json')
        : path.join(baseDir, '.mcp.json');
    const settingsPath =
      scope === 'global'
        ? path.join(os.homedir(), '.claude', 'settings.json')
        : path.join(baseDir, '.claude', 'settings.local.json');

    const existingMcp = readJsonSafe(mcpPath) || {};
    const nextMcp = {
      ...existingMcp,
      mcpServers: {
        ...(existingMcp.mcpServers || {}),
        'peer-bridge': {
          command: nodeBin,
          args: [absMcpBin, '--runtime', 'cc', '--channel'],
        },
      },
    };

    const existingSettings = readJsonSafe(settingsPath) || {};
    const nextHooks = { ...(existingSettings.hooks || {}) };
    upsertClaudeHookEntry(nextHooks, 'SessionStart', {
      hooks: [{ type: 'command', command: `"${nodeBin}" "${absCcHookBin}" SessionStart` }],
    });
    upsertClaudeHookEntry(nextHooks, 'PreToolUse', {
      matcher: 'SendMessage',
      hooks: [{ type: 'command', command: `"${nodeBin}" "${absCcHookBin}" PreToolUse` }],
    });
    upsertClaudeHookEntry(nextHooks, 'PostToolUse', {
      matcher: 'ListAgents',
      hooks: [{ type: 'command', command: `"${nodeBin}" "${absCcHookBin}" PostToolUse` }],
    });
    upsertClaudeHookEntry(nextHooks, 'Stop', {
      hooks: [{ type: 'command', command: `"${nodeBin}" "${absCcHookBin}" Stop` }],
    });

    const nextSettings = {
      ...existingSettings,
      hooks: nextHooks,
    };

    const mcpWrite = writeJsonWithBackup(mcpPath, nextMcp, { dryRun });
    const settingsWrite = writeJsonWithBackup(settingsPath, nextSettings, { dryRun });

    return {
      runtime: 'cc',
      scope,
      dry_run: dryRun,
      files: [mcpPath, settingsPath],
      backups: [mcpWrite.backupPath, settingsWrite.backupPath].filter(Boolean),
    };
  }

  if (runtime === 'codex') {
    const codexDir =
      scope === 'global'
        ? path.join(os.homedir(), '.codex')
        : path.join(path.resolve(targetDir), '.codex');
    const hooksPath = path.join(codexDir, 'hooks.json');
    const configPath = path.join(codexDir, 'config.toml');

    const existingHooksDoc = readJsonSafe(hooksPath) || {};
    const nextHooks = { ...(existingHooksDoc.hooks || {}) };
    for (const ev of ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'Stop']) {
      upsertHookEntry(
        nextHooks,
        ev,
        { hooks: [{ type: 'command', command: `"${nodeBin}" "${absCodexHookBin}" ${ev}` }] },
        'codex-hook.mjs',
      );
    }
    const nextHooksDoc = { ...existingHooksDoc, hooks: nextHooks };
    const hooksWrite = writeJsonWithBackup(hooksPath, nextHooksDoc, { dryRun });

    const existingToml = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
    const nextToml = upsertTomlSection(existingToml, 'mcp_servers.peer-bridge', [
      `command = ${tomlString(nodeBin)}`,
      `args = [${tomlString(absMcpBin)}, "--runtime", "codex"]`,
      'enabled = true',
    ]);
    const configWrite = writeTextWithBackup(configPath, nextToml, { dryRun });

    return {
      runtime: 'codex',
      scope,
      dry_run: dryRun,
      files: [hooksPath, configPath],
      backups: [hooksWrite.backupPath, configWrite.backupPath].filter(Boolean),
    };
  }

  if (runtime === 'gemini') {
    const geminiDir =
      scope === 'global'
        ? path.join(os.homedir(), '.gemini')
        : path.join(path.resolve(targetDir), '.gemini');
    const settingsPath = path.join(geminiDir, 'settings.json');

    const existingSettings = readJsonSafe(settingsPath) || {};
    const nextHooks = { ...(existingSettings.hooks || {}) };
    for (const ev of ['SessionStart', 'BeforeAgent', 'AfterTool', 'AfterAgent']) {
      upsertHookEntry(
        nextHooks,
        ev,
        { hooks: [{ type: 'command', command: `"${nodeBin}" "${absGeminiHookBin}" ${ev}` }] },
        'gemini-hook.mjs',
      );
    }
    const nextSettings = {
      ...existingSettings,
      mcpServers: {
        ...(existingSettings.mcpServers || {}),
        'peer-bridge': {
          command: nodeBin,
          args: [absMcpBin, '--runtime', 'gemini'],
          trust: true,
        },
      },
      hooks: nextHooks,
    };
    const settingsWrite = writeJsonWithBackup(settingsPath, nextSettings, { dryRun });

    return {
      runtime: 'gemini',
      scope,
      dry_run: dryRun,
      files: [settingsPath],
      backups: [settingsWrite.backupPath].filter(Boolean),
    };
  }

  throw new Error(
    `Unsupported runtime "${runtime}". Expected "agy", "cc", "codex", "gemini", or "all".`,
  );
}
