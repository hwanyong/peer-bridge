#!/usr/bin/env node
import { runCli } from '../src/cli/main.mjs';
import { forgetSshdStdio } from '../src/runtime/session-env.mjs';

forgetSshdStdio();

runCli(['tui', ...process.argv.slice(2)]).catch((err) => {
  process.stderr.write(`${err?.message || String(err)}\n`);
  process.exit(1);
});
