#!/usr/bin/env node
import { runCodexHook } from '../../../src/adapters/codex/hooks.mjs';

const eventName = process.argv[2] || '';
let raw = '';
for await (const chunk of process.stdin) {
  raw += chunk.toString('utf8');
}
const out = await runCodexHook(eventName, raw);
process.stdout.write(`${JSON.stringify(out || {})}\n`);
