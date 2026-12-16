#!/usr/bin/env node
// Reads `claude -p --output-format stream-json --verbose` lines on stdin and prints
// what the session did: the model, each tool call with its command, the first lines
// of each tool result, assistant text, and the final result line with duration and cost.
// Assistant text is held until the next event, so the final answer is printed once,
// under the result line, and not also as assistant text.
import readline from 'node:readline'

const WIDTH = 150
const DIM = '\x1b[2m'
const BOLD = '\x1b[1m'
const CYAN = '\x1b[36m'
const GREEN = '\x1b[32m'
const RESET = '\x1b[0m'

const clip = (line) => (line.length > WIDTH ? `${line.slice(0, WIDTH - 1)}…` : line)

const firstLines = (text, count) =>
  String(text)
    .split('\n')
    .filter((line) => line.trim() != '')
    .slice(0, count)
    .map(clip)

const resultText = (content) => {
  if (typeof content == 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => part.text || '').join('\n')
}

const heldText = []

const flushText = () => {
  for (const text of heldText.splice(0)) {
    for (const line of firstLines(text, 4)) process.stdout.write(`  ${line}\n`)
  }
}

const printAssistant = (message) => {
  for (const part of message.content || []) {
    if (part.type == 'text') {
      heldText.push(part.text)
      continue
    }
    flushText()
    if (part.type != 'tool_use') continue
    const input = part.input || {}
    const shown = input.command || input.file_path || input.pattern || JSON.stringify(input)
    process.stdout.write(`${CYAN}● ${part.name}${RESET} ${clip(String(shown))}\n`)
  }
}

const printToolResults = (message) => {
  for (const part of message.content || []) {
    if (part.type != 'tool_result') continue
    for (const line of firstLines(resultText(part.content), 2)) process.stdout.write(`${DIM}  ${line}${RESET}\n`)
  }
}

const printResult = (event) => {
  heldText.splice(0)
  const seconds = (event.duration_ms / 1000).toFixed(1)
  const cost = Number(event.total_cost_usd || 0).toFixed(2)
  process.stdout.write(`\n${BOLD}${GREEN}result${RESET} ${event.subtype} · ${seconds} s · ${event.num_turns} turns · $${cost}\n`)
  for (const line of firstLines(event.result || '', 14)) process.stdout.write(`  ${line}\n`)
}

const handle = (event) => {
  if (event.type == 'system' && event.subtype == 'init') {
    process.stdout.write(`${DIM}model ${event.model}${RESET}\n`)
    return
  }
  if (event.type == 'assistant') return printAssistant(event.message)
  if (event.type == 'user') {
    flushText()
    return printToolResults(event.message)
  }
  if (event.type == 'result') return printResult(event)
}

for await (const line of readline.createInterface({ input: process.stdin })) {
  if (line.trim() == '') continue
  const event = JSON.parse(line)
  handle(event)
}
