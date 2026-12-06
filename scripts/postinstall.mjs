#!/usr/bin/env node
import { installGlobalSkills } from '../src/skills.mjs';

if (process.env.CI || process.env.PBRIDGE_SKIP_POSTINSTALL === '1') {
  process.exit(0);
}

const isGlobal =
  process.env.npm_config_global === 'true' ||
  process.env.npm_config_location === 'global';

if (!isGlobal) {
  process.exit(0);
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
