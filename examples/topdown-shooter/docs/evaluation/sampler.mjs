// 모니터 세션의 진행 기록기. 60초마다 피어 · 카드 세션 · 보드 · git 상태를 snapshots.jsonl 에 한 줄씩 덧붙인다.
// 평가 문서의 시간축 도식(카드 상태 · 비용 누적 · 피어 상태)은 이 파일에서 만든다.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const PROJECT = '<projects>/peer-bridge-demo-shooter'
const OUT = new URL('./snapshots.jsonl', import.meta.url)
const INTERVAL_MS = 60_000
const env = { ...process.env, PATH: `${PROJECT}/.tools/bin:${process.env.PATH}` }

// 명령 하나를 실행해 JSON 으로 읽는다. 실패하면 오류 문자열을 남기고 표본은 계속 쓴다.
const readJson = (bin, args) => {
  try {
    return JSON.parse(execFileSync(bin, args, { cwd: PROJECT, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }))
  } catch (error) {
    return { error: String(error.stderr || error.message).slice(0, 300) }
  }
}

const readText = (bin, args) => {
  try {
    return execFileSync(bin, args, { cwd: PROJECT, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  } catch (error) {
    return `error: ${String(error.stderr || error.message).slice(0, 300)}`
  }
}

const peerRow = (peer) => ({
  handle: peer.handle,
  state: peer.state,
  model: peer.model ?? null,
  summary: peer.metadata?.summary ?? null,
  cwd: peer.cwd ?? null,
})

const sample = () => {
  const peers = readJson('pbridge', ['peers', '--all', '--json'])
  const row = {
    ts: new Date().toISOString(),
    peers: (peers.peers ?? []).filter((peer) => String(peer.cwd ?? '').startsWith(PROJECT)).map(peerRow),
    cards: readJson('claude-peer', ['cards', '--json', '--all']),
    board: readJson('uk', ['board', '--json']),
    commits: readText('git', ['rev-list', '--count', 'HEAD']),
    head: readText('git', ['log', '-1', '--format=%h %cI %s']),
  }
  appendFileSync(OUT, `${JSON.stringify(row)}\n`)
}

sample()
setInterval(sample, INTERVAL_MS)
