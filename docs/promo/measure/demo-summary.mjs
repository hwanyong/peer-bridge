#!/usr/bin/env node
// Summarises a peer-bridge state.db read-only, without message bodies or task outputs.
// Usage: node docs/promo/measure/demo-summary.mjs <state.db>
// Prints: peers (runtime:name, exec mode, state, model, created, closed), each workflow (template, status, seconds from
// creation to completion, approved, rounds used / max, verdict of each round), and each task
// (step, receiver, status, seconds, artifact check: present / expected).
import { DatabaseSync } from 'node:sqlite'

const file = process.argv[2]
if (file == null) {
  process.stderr.write('usage: demo-summary.mjs <state.db>\n')
  process.exit(2)
}

const db = new DatabaseSync(file, { readOnly: true })

const seconds = (from, to) => {
  if (from == null || to == null) return '-'
  return ((Date.parse(to) - Date.parse(from)) / 1000).toFixed(1)
}

const parse = (text) => (text == null ? null : JSON.parse(text))

const artifactCell = (reportText) => {
  const report = parse(reportText)
  if (report == null) return '-'
  return `${report.present.length}/${report.expected.length} present, verified=${report.verified}`
}

process.stdout.write('== peers\n')
const peerQuery = 'SELECT runtime, name, exec_mode, state, model, created_at, closed_at FROM peers ORDER BY created_at'
for (const peer of db.prepare(peerQuery).all()) {
  process.stdout.write(
    `${peer.runtime}:${peer.name}\t${peer.exec_mode}\t${peer.state}\tmodel=${peer.model ?? '-'}` +
      `\t${peer.created_at}\tclosed ${peer.closed_at ?? '-'}\n`,
  )
}

process.stdout.write('\n== workflows\n')
for (const flow of db.prepare('SELECT * FROM workflows ORDER BY created_at').all()) {
  const result = parse(flow.result_json) ?? {}
  const verdicts = (result.rounds ?? []).map((round) => `r${round.round}=${round.verdict}`).join(' ')
  process.stdout.write(
    `${flow.workflow_id}\t${flow.template}\t${flow.status}\t${seconds(flow.created_at, flow.completed_at)} s` +
      `\tapproved=${result.approved}\trounds=${result.rounds_used}/${result.max_rounds}\t${verdicts}` +
      `\tclosed=${(result.closed_ephemeral_peers ?? []).length}\n`,
  )
  process.stdout.write(`  created ${flow.created_at} completed ${flow.completed_at}\n`)
}

process.stdout.write('\n== tasks\n')
const tasks = db
  .prepare('SELECT step_key, to_handle, status, created_at, completed_at, artifact_report_json FROM tasks ORDER BY created_at')
  .all()
for (const task of tasks) {
  process.stdout.write(
    `${task.step_key ?? '-'}\t${task.to_handle}\t${task.status}\t${seconds(task.created_at, task.completed_at)} s` +
      `\t${artifactCell(task.artifact_report_json)}\n`,
  )
}
