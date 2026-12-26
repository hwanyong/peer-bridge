import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECT_MARKERS = ['.git', '.peer-bridge.json'];

export function normalizeProjectPath(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return null;
  const resolved = path.resolve(dirPath);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

// 사용자가 --cwd 에 적은 폴더. 상대 경로는 명령을 실행한 폴더에서 정한다. --on 으로 보낼 다른 컴퓨터의 폴더일 수 있어 심볼릭 링크를
// 풀지 않고, Windows 의 절대 경로는 그대로 둔다
export const resolveFolder = (folder) => (path.win32.isAbsolute(folder) ? folder : path.resolve(folder))

export function findProjectRoot(startDir) {
  const normalized = normalizeProjectPath(startDir);
  if (!normalized) return null;

  const home = normalizeProjectPath(os.homedir());
  const tmp = normalizeProjectPath(os.tmpdir());
  const fsRoot = path.parse(normalized).root;

  let cur = normalized;
  while (cur && cur !== fsRoot && cur !== home && cur !== tmp) {
    for (const marker of PROJECT_MARKERS) {
      try {
        if (fs.existsSync(path.join(cur, marker))) {
          return cur;
        }
      } catch {
        // ignore permission errors
      }
    }
    const parent = path.dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }

  return normalized;
}

export function detectDefaultProjectCwd(startDir = process.cwd()) {
  const normalized = normalizeProjectPath(startDir);
  if (!normalized) return null;

  const home = normalizeProjectPath(os.homedir());
  const tmp = normalizeProjectPath(os.tmpdir());
  const fsRoot = path.parse(normalized).root;

  if (normalized === home || normalized === tmp || normalized === fsRoot) {
    return null;
  }
  return findProjectRoot(normalized);
}

export function isSameOrSubPath(childDir, parentDir) {
  const child = normalizeProjectPath(childDir);
  const parent = normalizeProjectPath(parentDir);
  if (!child || !parent) return false;
  if (child === parent) return true;
  const prefix = parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`;
  return child.startsWith(prefix);
}

export function isSameProjectScope(cwdA, cwdB) {
  if (!cwdA || !cwdB) return false;
  const rootA = findProjectRoot(cwdA);
  const rootB = findProjectRoot(cwdB);
  if (!rootA || !rootB) return false;
  return rootA === rootB || isSameOrSubPath(cwdA, rootB) || isSameOrSubPath(cwdB, rootA);
}

export function getProjectLabel(cwd) {
  if (!cwd) return 'all';
  const root = findProjectRoot(cwd) || normalizeProjectPath(cwd);
  if (!root) return 'all';
  const base = path.basename(root);
  return base || root;
}
