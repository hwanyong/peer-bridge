#!/usr/bin/env node
import fs from 'node:fs';
import { runClaudeHook } from '../../../src/adapters/claude/hooks.mjs';

const eventName = process.argv[2] || '';
let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {
  raw = '';
}

runClaudeHook(eventName, raw)
  .then((out) => {
    process.stdout.write(`${JSON.stringify(out || {})}\n`);
  })
  .catch((err) => {
    process.stderr.write(`peer-bridge cc-hook error: ${err.message}\n`);
    process.stdout.write('{}\n');
  });
