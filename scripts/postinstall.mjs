#!/usr/bin/env node
import path from 'node:path'
import { installGlobalSkills, npmGlobalSkillOwner } from '../src/skills.mjs';

if (process.env.CI || process.env.PBRIDGE_SKIP_POSTINSTALL === '1') {
  process.exit(0);
}

// npm 전역 설치일 때만, 그리고 이 설치의 pbridge 가 PATH 에서 처음 나오는 pbridge 일 때만 HOME 의 스킬 사본을 쓴다
const owner = npmGlobalSkillOwner()
if (!owner) {
  process.exit(0);
}
if (!owner.owns) {
  process.stdout.write(
    `peer-bridge: skill not installed, because the first pbridge on PATH is ${owner.pathDir ? `in ${owner.pathDir}` : 'missing'}, not in ${owner.binDir}. Run "${path.join(owner.binDir, 'pbridge')} skills install" to install this version's skill.\n`,
  )
  process.exit(0)
}

try {
  const res = installGlobalSkills();
  if (res.installed.length > 0) {
    process.stdout.write(
      `peer-bridge: AI skill auto-installed (${res.installed.length} skill dir${res.installed.length === 1 ? '' : 's'}). Mention "peer-bridge" in any AI prompt to collaborate!\n`,
    );
  }
} catch {
  // Never fail npm install due to read-only or sandboxed home directories
}
