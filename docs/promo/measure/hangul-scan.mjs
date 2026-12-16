#!/usr/bin/env node
// Counts Hangul syllables in what a recording could show: every text column of every table in a
// peer-bridge state.db, and every line of a `claude -p --output-format stream-json` capture.
// Usage: node docs/promo/measure/hangul-scan.mjs <state.db> [<claude-stream.jsonl>]
// Prints one line per table column or file with a non-zero count, the first match in context,
// and a total. Exit code 1 when the total is not 0.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const HANGUL = /[가-힣]/g
const [dbFile, streamFile] = process.argv.slice(2)
if (dbFile == null) {
  process.stderr.write('usage: hangul-scan.mjs <state.db> [<claude-stream.jsonl>]\n')
  process.exit(2)
}

const context = (text) => {
  const at = text.search(/[가-힣]/)
  return text.slice(Math.max(0, at - 30), at + 50).replace(/\s+/g, ' ')
}

let total = 0
const report = (label, text) => {
  const count = (text.match(HANGUL) || []).length
  if (count == 0) return
  total += count
  process.stdout.write(`${label}\t${count}\t…${context(text)}…\n`)
}

const db = new DatabaseSync(dbFile)
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
for (const { name } of tables) {
  const columns = db.prepare(`PRAGMA table_info(${name})`).all()
  for (const column of columns) {
    const rows = db.prepare(`SELECT ${column.name} AS value FROM ${name}`).all()
    const text = rows.map((row) => (typeof row.value == 'string' ? row.value : '')).join('\n')
    report(`${name}.${column.name}`, text)
  }
}

if (streamFile != null) report(streamFile, fs.readFileSync(streamFile, 'utf8'))

process.stdout.write(`total Hangul syllables: ${total}\n`)
process.exit(total == 0 ? 0 : 1)
