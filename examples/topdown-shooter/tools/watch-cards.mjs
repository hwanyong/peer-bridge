// 카드 감시(D-32). 카드 세션의 알림(D-11)이 오지 않거나 늦어도 메인 세션이 멈춰 있지 않도록,
// 카드 세션 · inbox · 보드를 주기적으로 읽어 조건이 맞으면 메인 세션에 pbridge 메시지를 보낸다.
// 같은 알림은 한 번만 보낸다(보낸 키를 .tools/watch-state.json 에 둔다).
//
// node tools/watch-cards.mjs [--interval 60] [--inbox-min 10] [--stall-min 20] [--empty-min 15] [--once] [--dry-run]
//   --once     한 번 읽고 끝난다.
//   --dry-run  보내지 않고 stdout 에 알림 글을 낸다. 보낸 키도 적지 않는다.
//
// 알림 조건(docs/tasks.md 3절):
//   ended  카드의 마지막 세션이 failed · blocked · stopped 이거나 idle_timeout 으로 끝났다. 이 상태에서는 카드가 알릴 수 없다.
//   inbox  main 앞 result · question 코멘트가 --inbox-min 분 넘게 답 없이 남았다.
//   stall  working 세션의 transcript 가 --stall-min 분 넘게 바뀌지 않았다.
//   empty  돌고 있는 카드 세션이 없는데 to-do · in-review 카드가 남은 상태가 --empty-min 분 넘게 이어졌다.
// to-do · in-progress · in-review 가 모두 0 이면 끝난다.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const ROOT = path.resolve(import.meta.dirname, '..')
const STATE_PATH = path.join(ROOT, '.tools', 'watch-state.json')
const MAIN = 'custom:shooter-main'
const SENDER = 'cli:kanban'
const ENDED_STATES = ['failed', 'blocked', 'stopped']
const RUNNING_STATES = ['working', 'idle']
const MINUTE_MS = 60_000

const parseOptions = (argv) => {
  const value = (name, fallback) => {
    const index = argv.indexOf(name)
    return index < 0 ? fallback : Number(argv[index + 1])
  }
  return {
    intervalMs: value('--interval', 60) * 1000,
    inboxMs: value('--inbox-min', 10) * MINUTE_MS,
    stallMs: value('--stall-min', 20) * MINUTE_MS,
    emptyMs: value('--empty-min', 15) * MINUTE_MS,
    once: argv.includes('--once'),
    dryRun: argv.includes('--dry-run'),
  }
}

const readJson = (command, args) => JSON.parse(execFileSync(command, args, { cwd: ROOT, encoding: 'utf8' }))

const loadState = () => {
  if (!fs.existsSync(STATE_PATH)) return { sent: [], emptySince: null }
  return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'))
}

const saveState = (state) => {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true })
  fs.writeFileSync(`${STATE_PATH}.tmp`, `${JSON.stringify(state, null, 2)}\n`)
  fs.renameSync(`${STATE_PATH}.tmp`, STATE_PATH)
}

// 카드 이름(k1 …)마다 가장 늦게 시작한 세션.
const latestSessions = (sessions) => {
  const latest = new Map()
  sessions
    .filter((session) => session.cwd == ROOT && session.name != null)
    .forEach((session) => {
      const known = latest.get(session.name)
      if (known == null || session.startedAt > known.startedAt) latest.set(session.name, session)
    })
  return [...latest.values()]
}

const transcriptAgeMs = (session, now) => {
  if (session.transcriptPath == null || !fs.existsSync(session.transcriptPath)) return null
  return now - fs.statSync(session.transcriptPath).mtimeMs
}

const columnCount = (board, status) => board.columns.find((column) => column.status == status)?.count ?? 0

// 반환: { alerts: [{ key, text }], emptySince, finished }
const inspect = ({ sessions, inbox, board }, state, options, now) => {
  const alerts = []
  sessions.forEach((session) => {
    const ended = ENDED_STATES.includes(session.state) || session.exitReason == 'idle_timeout'
    if (ended) {
      const detail = session.detail == null ? '' : ` ${session.detail}`
      alerts.push({ key: `ended:${session.sessionId}:${session.state}`, text: `${session.name} 세션 ${session.shortId} 이 ${session.state}(${session.exitReason}${detail})로 끝났다. 비용 $${session.costUsd.toFixed(4)}` })
    }
    const age = session.state == 'working' ? transcriptAgeMs(session, now) : null
    if (age != null && age > options.stallMs) {
      alerts.push({ key: `stall:${session.sessionId}:${Math.round(now - age)}`, text: `${session.name} 세션 ${session.shortId} 은 working 인데 transcript 가 ${Math.round(age / MINUTE_MS)}분 동안 바뀌지 않았다` })
    }
  })
  inbox.items
    .filter((item) => now - Date.parse(item.at) > options.inboxMs)
    .forEach((item) => alerts.push({ key: `inbox:k${item.card}:c${item.comment}`, text: `k${item.card} c${item.comment} [${item.kind}](${item.at})가 ${Math.round((now - Date.parse(item.at)) / MINUTE_MS)}분째 답 없이 inbox main 에 있다` }))
  const waiting = columnCount(board, 'to-do') + columnCount(board, 'in-review')
  const running = sessions.some((session) => RUNNING_STATES.includes(session.state))
  const emptySince = running || waiting == 0 ? null : state.emptySince ?? now
  if (emptySince != null && now - emptySince > options.emptyMs) {
    const signature = board.columns.map((column) => `${column.status}=${column.count}`).join(',')
    alerts.push({ key: `empty:${signature}`, text: `돌고 있는 카드 세션이 없는데 ${Math.round((now - emptySince) / MINUTE_MS)}분째 카드가 남아 있다(${signature})` })
  }
  const finished = waiting + columnCount(board, 'in-progress') == 0
  return { alerts, emptySince, finished }
}

const message = (alerts) => [
  `tools/watch-cards.mjs 의 알림(D-32). 처리 절차는 docs/tasks.md 3절이다.`,
  ...alerts.map((alert) => `- ${alert.text}`),
].join('\n')

const log = (text) => console.log(`${new Date().toISOString()} ${text}`)

// 반환: 읽은 사실. uk 의 lock 이나 SMB 가 잠깐 막혀 읽지 못하면 null 이고, 그 회차는 건너뛴다.
const readFacts = () => {
  try {
    return {
      sessions: latestSessions(readJson('claude-peer', ['cards', '--json', '--all'])),
      inbox: readJson('uk', ['inbox', 'main', '--kind', 'result,question', '--json']),
      board: readJson('uk', ['board', '--json']),
    }
  } catch (error) {
    log(`skipped: ${error.message.split('\n')[0]}`)
    return null
  }
}

// 반환: 보냈으면 true. 보내지 못하면 키를 적지 않아 다음 회차에 다시 보낸다.
const send = (text) => {
  try {
    execFileSync('pbridge', ['send', MAIN, text, '--from', SENDER, '--no-reply'], { cwd: ROOT, encoding: 'utf8' })
    return true
  } catch (error) {
    log(`send failed: ${error.message.split('\n')[0]}`)
    return false
  }
}

// 반환: 감시를 끝낼 때면 true.
const cycle = (options) => {
  const now = Date.now()
  const facts = readFacts()
  if (facts == null) return false
  const state = loadState()
  const { alerts, emptySince, finished } = inspect(facts, state, options, now)
  const fresh = alerts.filter((alert) => !state.sent.includes(alert.key))
  if (options.dryRun) {
    log(`dry-run alerts=${alerts.length} fresh=${fresh.length} finished=${finished}`)
    if (fresh.length > 0) console.log(message(fresh))
    return finished
  }
  const sent = fresh.length > 0 && send(message(fresh))
  if (sent) log(`sent ${fresh.map((alert) => alert.key).join(' ')}`)
  saveState({ sent: [...state.sent, ...(sent ? fresh.map((alert) => alert.key) : [])], emptySince })
  if (finished) log('finished: to-do · in-progress · in-review 가 모두 0 이다')
  return finished
}

const options = parseOptions(process.argv.slice(2))
while (!cycle(options) && !options.once) await sleep(options.intervalMs)
