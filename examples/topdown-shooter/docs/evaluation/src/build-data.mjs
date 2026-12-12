// 평가 보고서의 차트 데이터를 만든다. 사용: node build-data.mjs <snapshots.jsonl>
// 입력: 첫 인자(sampler.mjs 가 1분마다 남긴 pbridge peers, 이 폴더에는 넣지 않았다), ../data/cards.json(`claude-peer cards --json --all`).
// 출력: ../data/series.json.
// 비용은 claude-peer 가 낸 값(summary 끝의 `($N)` 과 카드 `costUsd`)이다. Claude Console 값과는 O-21 만큼 어긋난다.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const [snapshotsPath] = process.argv.slice(2)
if (!snapshotsPath) {
  console.error('사용법: node build-data.mjs <snapshots.jsonl>')
  process.exit(2)
}
const snapshots = readFileSync(snapshotsPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
const cards = JSON.parse(readFileSync(here('../data/cards.json'), 'utf8'))

// sampler 밖의 메인 프로세스 두 개. 값과 출처는 observations.md O-03 · O-21 에 있다.
const MAIN_OUTSIDE_SAMPLER = [
  { ts: '2026-12-11T09:25:00Z', usd: 0.7973, estimate: false, note: '첫 메인, max_tokens 4096 으로 실패(O-03)' },
  { ts: '2026-12-11T12:03:14Z', usd: 13.4, estimate: true, note: '11:34 ~ 12:03 메인, summary 에 비용이 남기 전에 끝남(O-21)' },
]

// 한 handle 의 summary 비용을 프로세스마다 이어 붙인 누계로 바꾼다. 값이 줄면 새 프로세스로 본다.
const cumulativeOf = (handle, extra = []) => {
  const points = []
  let done = 0
  let current = 0
  for (const snapshot of snapshots) {
    const live = snapshot.peers.filter((peer) => peer.handle == handle && !['archived', 'closed'].includes(peer.state))
    for (const peer of live) {
      const match = String(peer.summary ?? '').match(/\$([0-9.]+)\)?\s*$/)
      if (!match) continue
      const usd = Number(match[1])
      if (usd + 0.0001 < current) {
        done += current
        current = usd
      } else current = Math.max(current, usd)
    }
    points.push({ t: Date.parse(snapshot.ts), usd: done + current })
  }
  for (const item of extra) {
    const at = Date.parse(item.ts)
    for (const point of points) if (point.t >= at) point.usd += item.usd
  }
  return points
}

const main = cumulativeOf('custom:shooter-main', MAIN_OUTSIDE_SAMPLER)
const review = cumulativeOf('custom:shooter-review')

const sessions = cards
  .map((card) => ({
    card: card.name,
    start: card.startedAt,
    end: card.endedAt,
    state: card.state,
    exitReason: card.exitReason,
    usd: card.costUsd,
  }))
  .sort((a, b) => a.start - b.start)

// 카드 비용은 세션이 끝난 시각에 더한다(계단).
const cardPoints = snapshots.map((snapshot) => {
  const t = Date.parse(snapshot.ts)
  return { t, usd: sessions.filter((session) => session.end && session.end <= t).reduce((sum, session) => sum + session.usd, 0) }
})

const last = (points) => points.at(-1).usd
const out = {
  generatedFrom: ['snapshots.jsonl', 'report/data/cards.json'],
  range: { start: Date.parse(snapshots[0].ts), end: Date.parse(snapshots.at(-1).ts) },
  mainOutsideSampler: MAIN_OUTSIDE_SAMPLER,
  cost: { main, review, cards: cardPoints },
  totals: { main: last(main), review: last(review), cards: sessions.reduce((sum, session) => sum + session.usd, 0) },
  sessions,
}
out.totals.all = out.totals.main + out.totals.review + out.totals.cards
writeFileSync(here('../data/series.json'), JSON.stringify(out, null, 1))
console.log(JSON.stringify({ totals: out.totals, sessions: sessions.length, snapshots: snapshots.length }))
