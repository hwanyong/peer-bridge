#!/usr/bin/env node
import fs from 'node:fs';
import { runAntigravityHook } from '../../../src/adapters/antigravity/hooks.mjs';

const eventName = process.argv[2] || '';
let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8');
} catch {
  raw = '';
}

runAntigravityHook(eventName, raw)
  .then((out) => {
    process.stdout.write(`${JSON.stringify(out || {})}\n`);
  })
  .catch((err) => {
    process.stderr.write(`peer-bridge agy-hook error: ${err.message}\n`);
    if (eventName === 'Stop') {
      process.stdout.write('{"decision":"allow"}\n');
    } else {
      process.stdout.write('{}\n');
    }
  });
