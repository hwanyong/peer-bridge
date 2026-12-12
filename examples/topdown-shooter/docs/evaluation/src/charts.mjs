// 평가 보고서의 차트 두 장(카드 타임라인 · 비용 누계)을 SVG 로 쓴다. 입력: ../data/series.json(build-data.mjs 가 만든다).
// 출력: ../figures/card-timeline.svg · ../figures/cost.svg. PNG 는 render.mjs 가 Chrome headless 로 만든다.
// 색은 dataviz 스킬의 reference palette(light)다: 범주 1 ~ 3 슬롯 · 상태 네 가지 · 잉크 · 격자.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const data = JSON.parse(readFileSync(here('../data/series.json'), 'utf8'))

const INK = { primary: '#191919', secondary: '#666666', grid: '#e7e7e7', axis: '#c2c2c2', surface: '#ffffff' }
const SERIES = ['#257de0', '#f47230', '#00b894']
const STATUS = { good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d' }
const FONT = "system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif"

// 두 차트에 함께 표시하는 사건. 시각은 timeline.md 와 메인 log.md 에서 옮겼다.
const EVENTS = [
  { ts: '2026-12-11T11:30:00Z', label: 'API 사용 한도' },
  { ts: '2026-12-11T12:34:50Z', label: '사용자 요청(게임 시험 뒤)' },
  { ts: '2026-12-11T13:37:19Z', label: '멀티플레이 지시' },
]

const CARD_TITLES = {
  k1: '기반(터미널 · 셀 버퍼 · 루프)', k2: '입력과 조작 값', k3: '맵 · 충돌 · 카메라', k4: '효과 엔진',
  k5: '플레이어 · 무기 · 탄환', k6: 'HUD · 미니맵', k7: '효과 레시피', k8: '적 · AI · 스폰',
  k9: '폭발 · 수류탄 · 로켓 · 조준', k10: '무기 출현과 픽업', k11: '통합 · 밸런스 · 성능', k12: 'README · 문서',
  k13: '연사 무기 표시', k14: '소리', k15: '모래주머니', k16: '편 구분', k17: '플레이어 목록',
  k18: '서버 · 프로토콜 · 보안', k19: '클라이언트 · 로비',
}

const OUTCOMES = {
  finished: { color: STATUS.good, label: '정상 종료' },
  idle_timeout: { color: STATUS.warning, label: '대기 시간 초과' },
  budget: { color: STATUS.serious, label: '카드 한도 $8' },
  error: { color: STATUS.critical, label: '네트워크 오류' },
}

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const text = (x, y, body, { size = 12, fill = INK.primary, anchor = 'start', weight = 400 } = {}) =>
  `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}">${escape(body)}</text>`
const hhmm = (t) => new Date(t).toISOString().slice(11, 16)
const usd = (value) => `$${value.toFixed(2)}`

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">\n` +
  `<rect width="${width}" height="${height}" fill="${INK.surface}"/>\n${body.join('\n')}\n</svg>\n`

// x 축 눈금(정시)과 사건 선. 사건 이름은 두 줄에 번갈아 둬서 겹치지 않게 한다.
const timeAxis = ({ x, top, bottom, from, to }) => {
  const parts = []
  const firstHour = Math.ceil(from / 3_600_000) * 3_600_000
  for (let t = firstHour; t <= to; t += 3_600_000) {
    parts.push(`<line x1="${x(t)}" x2="${x(t)}" y1="${top}" y2="${bottom}" stroke="${INK.grid}" stroke-width="1"/>`)
    parts.push(text(x(t), bottom + 16, hhmm(t), { size: 11, fill: INK.secondary, anchor: 'middle' }))
  }
  parts.push(`<line x1="${x(from)}" x2="${x(to)}" y1="${bottom}" y2="${bottom}" stroke="${INK.axis}" stroke-width="1"/>`)
  EVENTS.forEach((event, index) => {
    const at = x(Date.parse(event.ts))
    const labelY = top - 8 - (EVENTS.length - 1 - index) * 14
    parts.push(`<line x1="${at}" x2="${at}" y1="${labelY + 3}" y2="${bottom}" stroke="${INK.secondary}" stroke-width="1" stroke-dasharray="3 3"/>`)
    parts.push(text(at + 3, labelY, `${hhmm(Date.parse(event.ts))} ${event.label}`, { size: 11, fill: INK.secondary }))
  })
  return parts
}

const cardTimeline = () => {
  const cards = Object.keys(CARD_TITLES)
  const width = 900
  const rowHeight = 20
  const left = 210
  const right = 70
  const top = 128
  const plotBottom = top + cards.length * rowHeight
  const height = plotBottom + 52
  const from = Date.parse('2026-12-11T10:15:00Z')
  const to = Date.parse('2026-12-11T17:15:00Z')
  const x = (t) => left + ((t - from) / (to - from)) * (width - left - right)
  const parts = [
    text(16, 24, '카드 세션 실행 구간(UTC, 2026-12-11)', { size: 15, weight: 600 }),
    text(16, 42, '막대 하나 = claude-peer card 세션 하나, 색 = 끝난 이유. 오른쪽 수 = 카드별 비용 합(claude-peer 값)', { size: 11, fill: INK.secondary }),
  ]
  let legendX = 16
  for (const outcome of Object.values(OUTCOMES)) {
    parts.push(`<rect x="${legendX}" y="54" width="10" height="10" rx="2" fill="${outcome.color}"/>`)
    parts.push(text(legendX + 14, 63, outcome.label, { size: 11, fill: INK.secondary }))
    legendX += 40 + outcome.label.length * 9
  }
  parts.push(...timeAxis({ x, top, bottom: plotBottom, from, to }))
  cards.forEach((card, index) => {
    const y = top + index * rowHeight
    const sessions = data.sessions.filter((session) => session.card == card)
    const total = sessions.reduce((sum, session) => sum + session.usd, 0)
    if (card == 'k13') parts.push(`<line x1="16" x2="${width - 16}" y1="${y}" y2="${y}" stroke="${INK.axis}" stroke-width="1" stroke-dasharray="2 2"/>`)
    parts.push(text(16, y + 14, card, { size: 12, weight: 600 }))
    parts.push(text(50, y + 14, CARD_TITLES[card], { size: 12, fill: INK.secondary }))
    parts.push(text(width - 16, y + 14, usd(total), { size: 11, anchor: 'end' }))
    for (const session of sessions) {
      const outcome = OUTCOMES[session.exitReason] ?? OUTCOMES.finished
      const x0 = x(session.start)
      const barWidth = Math.max(3, x(session.end) - x0)
      parts.push(`<rect x="${x0.toFixed(1)}" y="${y + 4}" width="${barWidth.toFixed(1)}" height="12" rx="3" fill="${outcome.color}" stroke="${INK.surface}" stroke-width="1"/>`)
    }
    const marked = sessions.filter((session) => session.exitReason != 'finished')
    if (marked.length == 0) return
    const label = marked.map((session) => OUTCOMES[session.exitReason].label).join(' · ') + ` · 세션 ${sessions.length}개`
    const lastEnd = Math.max(...sessions.map((session) => session.end))
    const fitsRight = x(lastEnd) + 6 + label.length * 9 < width - right - 8
    const labelX = fitsRight ? x(lastEnd) + 6 : x(Math.min(...sessions.map((session) => session.start))) - 6
    parts.push(text(labelX, y + 14, label, { size: 11, fill: INK.secondary, anchor: fitsRight ? 'start' : 'end' }))
  })
  parts.push(text(16, plotBottom + 36, 'k13 아래 = 사용자 요청으로 더한 카드. 세션이 여럿인 카드는 멈추거나 실패한 뒤 메인이 uk recover 로 이어 간 것이다', { size: 11, fill: INK.secondary }))
  return svg(width, height, parts)
}

const costChart = () => {
  const width = 900
  const height = 440
  const left = 56
  const right = 150
  const top = 110
  const bottom = height - 56
  const from = data.range.start
  const to = data.range.end
  const yMax = 180
  const x = (t) => left + ((t - from) / (to - from)) * (width - left - right)
  const y = (value) => bottom - (value / yMax) * (bottom - top)
  const roles = [
    { name: '메인', points: data.cost.main, color: SERIES[0] },
    { name: '카드 세션', points: data.cost.cards, color: SERIES[1] },
    { name: '검토 피어', points: data.cost.review, color: SERIES[2] },
  ]
  const parts = [
    text(16, 24, '누적 비용(USD, claude-peer 값, UTC)', { size: 15, weight: 600 }),
    text(16, 42, '역할별로 쌓았다. 메인 비용은 task 가 끝날 때만 summary 에 남아 계단으로 오른다. 11:34 ~ 12:03 메인 $13.4 는 어림', { size: 11, fill: INK.secondary }),
  ]
  for (let value = 0; value <= yMax; value += 30) {
    parts.push(`<line x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}" stroke="${INK.grid}" stroke-width="1"/>`)
    parts.push(text(left - 6, y(value) + 4, `$${value}`, { size: 11, fill: INK.secondary, anchor: 'end' }))
  }
  parts.push(...timeAxis({ x, top, bottom, from, to }))
  // 쌓은 띠: 아래 경계는 앞 역할들의 합이다. 띠 사이에 2px 바탕색 선을 둔다.
  const base = data.cost.main.map(() => 0)
  for (const role of roles) {
    const lower = [...base]
    role.points.forEach((point, index) => { base[index] += point.usd })
    const upperPath = role.points.map((point, index) => `${x(point.t).toFixed(1)},${y(base[index]).toFixed(1)}`)
    const lowerPath = role.points.map((point, index) => `${x(point.t).toFixed(1)},${y(lower[index]).toFixed(1)}`).reverse()
    parts.push(`<polygon points="${[...upperPath, ...lowerPath].join(' ')}" fill="${role.color}" fill-opacity="0.85"/>`)
    parts.push(`<polyline points="${upperPath.join(' ')}" fill="none" stroke="${INK.surface}" stroke-width="2"/>`)
    const lastLower = lower.at(-1)
    const lastUpper = base.at(-1)
    parts.push(text(width - right + 8, y((lastLower + lastUpper) / 2) + 4, `${role.name} $${(lastUpper - lastLower).toFixed(1)}`, { size: 12 }))
  }
  const total = base.at(-1)
  parts.push(`<line x1="${left}" x2="${width - right}" y1="${y(yMax)}" y2="${y(yMax)}" stroke="${INK.primary}" stroke-width="1.5" stroke-dasharray="6 4"/>`)
  parts.push(text(width - right + 8, y(yMax) + 4, '예산 $180', { size: 12, weight: 600 }))
  parts.push(text(width - right + 8, y(total) - 8, `합 $${total.toFixed(1)}`, { size: 12, weight: 600 }))
  parts.push(text(16, height - 14, `범위 ${hhmm(from)} ~ ${hhmm(to)}. 출처: snapshots.jsonl(1분 간격 ${data.cost.main.length}개) · claude-peer cards --json --all(카드 세션 ${data.sessions.length}개)`, { size: 11, fill: INK.secondary }))
  return svg(width, height, parts)
}

writeFileSync(here('../figures/card-timeline.svg'), cardTimeline())
writeFileSync(here('../figures/cost.svg'), costChart())
console.log('wrote card-timeline.svg cost.svg')
