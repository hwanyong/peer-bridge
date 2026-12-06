#!/usr/bin/env node
import { runGeminiHook } from '../../../src/adapters/gemini/hooks.mjs';

const eventName = process.argv[2] || '';
let raw = '';
for await (const chunk of process.stdin) {
  raw += chunk.toString('utf8');
}
const out = await runGeminiHook(eventName, raw);
process.stdout.write(`${JSON.stringify(out || {})}\n`);
