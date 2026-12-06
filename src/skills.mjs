import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

export const MANAGED_SKILL_MARKER = '<!-- peer-bridge:managed-skill -->';
export const CANONICAL_SKILL_PATH = path.join(REPO_ROOT, 'skills', 'peer-bridge', 'SKILL.md');

export function getSkillCandidateDirs(homeDir = os.homedir()) {
  return [
    { runtime: 'agents', parent: path.join(homeDir, '.agents'), dir: path.join(homeDir, '.agents', 'skills', 'peer-bridge'), always: true },
    { runtime: 'claude', parent: path.join(homeDir, '.claude'), dir: path.join(homeDir, '.claude', 'skills', 'peer-bridge'), always: true },
    { runtime: 'codex', parent: path.join(homeDir, '.codex'), dir: path.join(homeDir, '.codex', 'skills', 'peer-bridge'), always: false },
    { runtime: 'gemini', parent: path.join(homeDir, '.gemini'), dir: path.join(homeDir, '.gemini', 'skills', 'peer-bridge'), always: false },
  ];
}

export function getSkillTargetDirs({ homeDir = os.homedir(), includeAll = false } = {}) {
  return getSkillCandidateDirs(homeDir)
    .filter((entry) => includeAll || entry.always || fs.existsSync(entry.parent))
    .map((entry) => entry.dir);
}

export function readCanonicalSkill() {
  return fs.readFileSync(CANONICAL_SKILL_PATH, 'utf8');
}

export function installGlobalSkills({ homeDir = os.homedir(), includeAll = false, dryRun = false } = {}) {
  const content = readCanonicalSkill();
  const targetDirs = getSkillTargetDirs({ homeDir, includeAll });
  const installed = [];
  const skipped = [];

  for (const dir of targetDirs) {
    const destFile = path.join(dir, 'SKILL.md');
    if (fs.existsSync(destFile)) {
      try {
        const existing = fs.readFileSync(destFile, 'utf8');
        if (!existing.includes(MANAGED_SKILL_MARKER)) {
          skipped.push({ path: destFile, reason: 'custom_user_skill' });
          continue;
        }
      } catch {
        skipped.push({ path: destFile, reason: 'unreadable' });
        continue;
      }
    }

    if (!dryRun) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(destFile, content, 'utf8');
    }
    installed.push(destFile);
  }

  return { installed, skipped, dry_run: dryRun };
}

export function uninstallGlobalSkills({ homeDir = os.homedir(), dryRun = false } = {}) {
  const candidates = getSkillCandidateDirs(homeDir);
  const removed = [];
  const skipped = [];

  for (const entry of candidates) {
    const destFile = path.join(entry.dir, 'SKILL.md');
    if (!fs.existsSync(destFile)) continue;
    try {
      const existing = fs.readFileSync(destFile, 'utf8');
      if (!existing.includes(MANAGED_SKILL_MARKER)) {
        skipped.push({ path: destFile, reason: 'custom_user_skill' });
        continue;
      }
      if (!dryRun) {
        fs.rmSync(destFile, { force: true });
        try {
          if (fs.readdirSync(entry.dir).length === 0) {
            fs.rmdirSync(entry.dir);
          }
        } catch {
          // ignore non-empty dir
        }
      }
      removed.push(destFile);
    } catch {
      skipped.push({ path: destFile, reason: 'error' });
    }
  }

  return { removed, skipped, dry_run: dryRun };
}

export function getGlobalSkillsStatus({ homeDir = os.homedir() } = {}) {
  const skills = getSkillCandidateDirs(homeDir).map((entry) => {
    const destFile = path.join(entry.dir, 'SKILL.md');
    const installed = fs.existsSync(destFile);
    let managed = false;
    if (installed) {
      try {
        managed = fs.readFileSync(destFile, 'utf8').includes(MANAGED_SKILL_MARKER);
      } catch {
        managed = false;
      }
    }
    return {
      runtime: entry.runtime,
      path: destFile,
      installed,
      managed,
    };
  });
  return { skills };
}
