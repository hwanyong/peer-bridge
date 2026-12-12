// 모니터 세션의 대기 명령. 피어 상태 · 카드 세션 상태 · docs/process/log.md 줄 수 · 커밋 수 중 하나가 바뀌면
// 바뀐 것을 출력하고 끝난다. 바뀐 것이 없으면 인자로 받은 초(기본 1200)가 지나 종료 코드 3 으로 끝난다.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const PROJECT = '<projects>/peer-bridge-demo-shooter'
const LOG = `${PROJECT}/docs/process/log.md`
const POLL_MS = 15_000
const limitSec = Number(process.argv[2] ?? 1200)
const env = { ...process.env, PATH: `${PROJECT}/.tools/bin:${process.env.PATH}` }

const run = (bin, args) => {
  try {
    return execFileSync(bin, args, { cwd: PROJECT, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

const parse = (text, fallback) => {
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}

const readState = () => {
  const peers = parse(run('pbridge', ['peers', '--json']), { peers: [] }).peers
    .filter((peer) => String(peer.cwd ?? '').startsWith(PROJECT))
    // claude-peer 는 실패한 task 를 state 가 아니라 summary 앞머리 「[failed]」 로만 알린다(state 는 idle). 그래서 failed 로 바꿔 센다.
    .map((peer) => `${peer.handle}=${String(peer.summary ?? peer.metadata?.summary ?? '').startsWith('[failed]') ? 'failed' : peer.state}`)
    .sort()
  const cards = parse(run('claude-peer', ['cards', '--json', '--all']), [])
  const cardList = (Array.isArray(cards) ? cards : cards.cards ?? []).map((card) => `${card.name}=${card.state}`).sort()
  const logLines = existsSync(LOG) ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean) : []
  return { peers: peers.join(' '), cards: cardList.join(' '), logCount: logLines.length, logLines, commits: run('git', ['rev-list', '--count', 'HEAD']).trim() }
}

// 두 번째 인자(기본 300초) 전에는 바뀐 것을 모으기만 한다. 실패 · 오류 상태는 기다리지 않고 바로 낸다.
const minSec = Number(process.argv[3] ?? 300)
const FAILURE = /=(failed|error|stopped|blocked)\b/
const base = readState()
const started = Date.now()

const check = () => {
  const now = readState()
  const changes = []
  if (now.peers != base.peers) changes.push(`peers: ${now.peers}`)
  if (now.cards != base.cards) changes.push(`cards: ${now.cards}`)
  if (now.logCount > base.logCount) changes.push(...now.logLines.slice(base.logCount).map((line) => `log: ${line.slice(0, 260)}`))
  if (now.commits != base.commits) changes.push(`commits: ${base.commits} -> ${now.commits}`)
  const before = new Set(`${base.peers} ${base.cards}`.split(' '))
  const failing = `${now.peers} ${now.cards}`.split(' ').some((entry) => FAILURE.test(entry) && !before.has(entry))
  const waited = Date.now() - started >= minSec * 1000
  if (changes.length > 0 && (waited || failing)) {
    console.log(`[${new Date().toISOString()}] after ${Math.round((Date.now() - started) / 1000)} s`)
    console.log(changes.join('\n'))
    process.exit(0)
  }
  if (Date.now() - started > limitSec * 1000) {
    console.log(`[${new Date().toISOString()}] no change in ${limitSec} s; peers: ${now.peers}`)
    process.exit(3)
  }
}

setInterval(check, POLL_MS)
