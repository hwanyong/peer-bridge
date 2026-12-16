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
  ];
}

// 지원을 뺀 런타임의 스킬 폴더. 예전 판이 설치한 사본이 남아 있으면 install · uninstall 이 지운다.
// gemini: Gemini CLI 지원을 2026-12-14 에 뺐다. agy 는 ~/.agents/skills 를 읽는다
const retiredSkillDirs = (homeDir = os.homedir()) => [path.join(homeDir, '.gemini', 'skills', 'peer-bridge')]

// dir/SKILL.md 가 peer-bridge 가 설치한 사본(MANAGED_SKILL_MARKER 가 있다)일 때만 지우고, 폴더가 비면 폴더도 지운다.
// 반환: { removed: 경로 } · { skipped: { path, reason } } · 파일이 없으면 null
const removeManagedSkill = (dir, dryRun) => {
  const destFile = path.join(dir, 'SKILL.md')
  if (!fs.existsSync(destFile)) return null
  try {
    if (!fs.readFileSync(destFile, 'utf8').includes(MANAGED_SKILL_MARKER)) {
      return { skipped: { path: destFile, reason: 'custom_user_skill' } }
    }
    if (dryRun) return { removed: destFile }
    fs.rmSync(destFile, { force: true })
    if (fs.readdirSync(dir).length == 0) fs.rmdirSync(dir)
    return { removed: destFile }
  } catch {
    return { skipped: { path: destFile, reason: 'error' } }
  }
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

  const removed = [];
  for (const dir of retiredSkillDirs(homeDir)) {
    const res = removeManagedSkill(dir, dryRun)
    if (res?.removed) removed.push(res.removed)
    if (res?.skipped) skipped.push(res.skipped)
  }

  return { installed, removed, skipped, dry_run: dryRun };
}

export function uninstallGlobalSkills({ homeDir = os.homedir(), dryRun = false } = {}) {
  const dirs = [...getSkillCandidateDirs(homeDir).map((entry) => entry.dir), ...retiredSkillDirs(homeDir)]
  const removed = [];
  const skipped = [];

  for (const dir of dirs) {
    const res = removeManagedSkill(dir, dryRun)
    if (res?.removed) removed.push(res.removed)
    if (res?.skipped) skipped.push(res.skipped)
  }

  return { removed, skipped, dry_run: dryRun };
}

// current: peer-bridge 가 설치한 사본(managed)이 이 판의 SKILL.md 와 내용이 같은가. 직접 쓴 사본 · 없는 사본은 null 이다.
// 사본은 postinstall · `pbridge daemon start` · `pbridge skills install` 때만 갱신되어, npm link 처럼 postinstall 이
// 돌지 않는 설치 뒤에는 옛 판이 남는다(2026-12-16 에 사본 세 곳이 지원을 뺀 Gemini CLI 를 안내하고 있었다)
export function getGlobalSkillsStatus({ homeDir = os.homedir() } = {}) {
  const canonical = readCanonicalSkill()
  const skills = getSkillCandidateDirs(homeDir).map((entry) => {
    const destFile = path.join(entry.dir, 'SKILL.md');
    const installed = fs.existsSync(destFile);
    let managed = false;
    let current = null
    if (installed) {
      try {
        const content = fs.readFileSync(destFile, 'utf8')
        managed = content.includes(MANAGED_SKILL_MARKER);
        if (managed) current = content == canonical
      } catch {
        managed = false;
      }
    }
    return {
      runtime: entry.runtime,
      path: destFile,
      installed,
      managed,
      current,
    };
  });
  return { skills };
}
