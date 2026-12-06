#!/usr/bin/env node
import { uninstallGlobalSkills } from '../src/skills.mjs';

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
  uninstallGlobalSkills();
} catch {
  // Never fail npm uninstall
}
