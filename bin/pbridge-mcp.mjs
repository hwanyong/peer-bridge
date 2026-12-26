#!/usr/bin/env node
import { startMcpServer } from '../src/mcp/server.mjs';
import { forgetSshdStdio } from '../src/runtime/session-env.mjs';

forgetSshdStdio();

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    }
  }
  return flags;
}

const flags = parseFlags(process.argv.slice(2));
const runtime = flags.runtime || 'agy';
const enableChannel = Boolean(flags.channel) || runtime === 'cc';

startMcpServer({
  runtime,
  enableChannel,
  peerName: typeof flags.name === 'string' ? flags.name : null,
  sessionId: typeof flags.session === 'string' ? flags.session : null,
  cwd: typeof flags.cwd === 'string' ? flags.cwd : process.cwd(),
});
