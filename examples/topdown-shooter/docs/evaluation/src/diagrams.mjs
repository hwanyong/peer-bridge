// 평가 보고서의 도식 두 장을 SVG 로 쓴다: 구조도(architecture.svg) · 카드 한 바퀴의 메시지 순서(card-cycle.svg).
// 도식의 이름 · 명령 · 시각은 observations.md · timeline.md · 카드 파일 kanban/4-done/0160-k17-*.md · pbridge logs 에서 옮겼다.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const FONT = "system-ui, -apple-system, 'Apple SD Gothic Neo', sans-serif"
const INK = { primary: '#191919', secondary: '#666666', line: '#8a8a8a', surface: '#ffffff', box: '#f4f6f8', border: '#c2c2c2' }
const ROLE = { monitor: '#257de0', broker: '#6a4ce2', peer: '#00b894', kanban: '#f47230', dead: '#dc3c3d' }

const escape = (body) => String(body).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const text = (x, y, body, { size = 12, fill = INK.primary, anchor = 'start', weight = 400, family = FONT } = {}) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-weight="${weight}" font-family="${family}">${escape(body)}</text>`
const mono = "ui-monospace, Menlo, monospace"

// 상자: 윗변에 역할 색 띠, 제목 한 줄과 부제 여러 줄.
const box = ({ x, y, w, h, title, lines = [], color = INK.border, dashed = false }) => [
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${INK.box}" stroke="${dashed ? ROLE.dead : INK.border}" stroke-width="1" ${dashed ? 'stroke-dasharray="5 4"' : ''}/>`,
  dashed ? '' : `<rect x="${x}" y="${y}" width="${w}" height="5" rx="2" fill="${color}"/>`,
  text(x + 10, y + 23, title, { size: 13, weight: 600 }),
  ...lines.map((line, index) => text(x + 10, y + 41 + index * 16, line, { size: 11, fill: INK.secondary, family: FONT })),
].join('\n')

const arrowHead = (id, color) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`

// 화살표: 점 목록을 잇는다. both 면 양쪽 끝에 머리를 단다. label 은 [x, y, 글, anchor] 목록.
const arrow = ({ points, both = false, color = INK.line, dashed = false, labels = [] }) => {
  const id = color == ROLE.dead ? 'head-dead' : 'head'
  return [
    `<polyline points="${points.map((point) => point.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="1.5" ${dashed ? 'stroke-dasharray="5 4"' : ''} marker-end="url(#${id})" ${both ? `marker-start="url(#${id})"` : ''}/>`,
    ...labels.map(([x, y, body, anchor = 'middle']) => text(x, y, body, { size: 11, fill: color == ROLE.dead ? ROLE.dead : INK.secondary, anchor, family: /[`$-]{2}|--|uk |pbridge|claude-peer/.test(body) ? mono : FONT })),
  ].join('\n')
}

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">\n` +
  `<defs>${arrowHead('head', INK.line)}${arrowHead('head-dead', ROLE.dead)}</defs>\n` +
  `<rect width="${width}" height="${height}" fill="${INK.surface}"/>\n${body.join('\n')}\n</svg>\n`

const architecture = () => {
  const parts = [
    text(20, 28, '게임 시험의 구성 요소와 연결 통로', { size: 16, weight: 600 }),
    text(20, 47, '상자 윗변의 색 = 역할(파랑 모니터 · 보라 메시지 중계 · 초록 claude-peer/Claude Code 피어 · 주황 uhd-kanban). 빨간 점선 = 이 시험에서 쓰이지 않은 배달 통로', { size: 11, fill: INK.secondary }),
    box({ x: 20, y: 70, w: 220, h: 50, title: '사용자', lines: ['요청 · 결정 · 게임 시험'], color: ROLE.monitor }),
    box({ x: 20, y: 160, w: 220, h: 66, title: '모니터 세션', lines: ['Claude Code (이 대화)', '메인을 띄우고 지켜봄 · 전달만'], color: ROLE.monitor }),
    box({ x: 20, y: 262, w: 220, h: 66, title: '검토 피어', lines: ['custom:shooter-review', 'claude-peer serve'], color: ROLE.peer }),
    box({ x: 20, y: 364, w: 220, h: 66, title: '효과음 피어', lines: ['cc:shooter-sound', 'Claude Code · ElevenLabs 커넥터'], color: ROLE.peer }),
    box({ x: 330, y: 160, w: 170, h: 270, title: 'peer-bridge broker', lines: ['pbridged (로컬 데몬)', '피어 등록 · thread', '한 thread 최대 6 hop', '메시지 로그'], color: ROLE.broker }),
    box({ x: 590, y: 200, w: 250, h: 98, title: '메인', lines: ['custom:shooter-main', 'claude-peer serve · Opus 5.5', '기획 · 설계 · 카드 · 검토 · 커밋'], color: ROLE.peer }),
    box({ x: 940, y: 70, w: 200, h: 66, title: 'git 저장소', lines: ['peer-bridge-demo-shooter', '커밋은 메인만(D-03)'], color: INK.border }),
    box({ x: 330, y: 520, w: 200, h: 66, title: 'tools/watch-cards.mjs', lines: ['메인이 만든 감시 프로세스', '60초마다 읽기(D-32)'], color: ROLE.kanban }),
    box({ x: 590, y: 520, w: 250, h: 66, title: 'uhd-kanban 보드', lines: ['kanban/*.md · uk 명령', '카드 · 코멘트(question · result)'], color: ROLE.kanban }),
    box({ x: 940, y: 520, w: 200, h: 66, title: '카드 세션', lines: ['claude-peer card', '동시 최대 3개 · 카드 한도 $8'], color: ROLE.peer }),
    box({ x: 940, y: 640, w: 200, h: 56, title: '.uhd-kanban/outbox', lines: ['꺼내 보낼 mod 가 없음(O-25)'], dashed: true }),
    // 사용자 → 모니터 → broker
    arrow({ points: [[130, 120], [130, 158]], labels: [[138, 143, '채팅', 'start']] }),
    arrow({ points: [[240, 193], [328, 193]], labels: [[284, 186, 'pbridge send']] }),
    arrow({ points: [[240, 295], [328, 295]], both: true, labels: [[284, 288, 'peer_send']] }),
    arrow({ points: [[240, 397], [328, 397]], both: true, labels: [[284, 390, 'peer_send']] }),
    // broker ↔ 메인
    arrow({ points: [[500, 249], [588, 249]], both: true, labels: [[544, 242, 'task · reply']] }),
    // 메인 → git
    arrow({ points: [[800, 200], [800, 103], [938, 103]], labels: [[806, 160, '카드 단위 커밋', 'start']] }),
    // 메인 → 보드
    arrow({ points: [[715, 298], [715, 518]], labels: [[722, 400, 'uk add · uk comment', 'start'], [722, 415, 'uk run · uk move', 'start']] }),
    // 보드 ↔ 카드 세션
    arrow({ points: [[840, 540], [938, 540]], labels: [[889, 533, 'uk run']] }),
    arrow({ points: [[938, 570], [842, 570]], labels: [[889, 584, 'uk comment']] }),
    // 카드 세션 → 작업 폴더(git 저장소의 파일)
    arrow({ points: [[1060, 518], [1060, 138]], dashed: true, labels: [[1066, 330, '파일 쓰기', 'start'], [1066, 345, '(커밋 안 함)', 'start']] }),
    // watch-cards ← 보드, watch-cards → broker
    arrow({ points: [[588, 553], [532, 553]], labels: [[560, 546, '읽기']] }),
    arrow({ points: [[430, 518], [430, 432]], labels: [[437, 470, 'pbridge send', 'start'], [437, 485, '--from cli:kanban', 'start']] }),
    // 카드 세션 → outbox (배달 안 됨)
    arrow({ points: [[1040, 588], [1040, 638]], color: ROLE.dead, dashed: true, labels: [[1047, 618, '알림 적음', 'start']] }),
  ]
  return svg(1160, 720, parts)
}

const cardCycle = () => {
  const lanes = [
    { name: '메인', sub: 'custom:shooter-main', x: 120 },
    { name: 'uhd-kanban 보드', sub: 'kanban/*.md', x: 330 },
    { name: '카드 세션 k17', sub: '461b10b9', x: 540 },
    { name: 'watch-cards', sub: 'tools/watch-cards.mjs', x: 750 },
    { name: 'peer-bridge', sub: 'pbridged', x: 950 },
  ]
  const top = 110
  const rowGap = 40
  const steps = [
    { at: '14:37:30', from: 0, to: 1, label: 'uk run k17 (c1 assign)' },
    { at: '14:37', from: 1, to: 2, label: 'claude-peer card 시작' },
    { at: '14:40:24', from: 2, to: 1, label: 'c2 progress' },
    { at: '14:46:33', from: 2, to: 1, label: 'c3 progress' },
    { at: '14:52:24', from: 2, to: 1, label: 'c4 result · 세션 끝 $6.28' },
    { gap: true, label: '메인은 알림이 올 때까지 결과를 모른다: 11분 01초' },
    { at: '15:03:25', from: 3, to: 1, label: '읽기: 답 없는 result 10분', back: true },
    { at: '15:03:25', from: 3, to: 4, label: 'pbridge send --from cli:kanban' },
    { at: '15:03', from: 4, to: 0, label: 'task: 「k17 c4 result 가 11분째」' },
    { at: '15:04:01', self: 0, label: '시나리오 다시 실행 · 커밋 2af26b5' },
    { at: '15:05:25', from: 0, to: 1, label: 'c5 done-evidence · done 으로' },
    { at: '15:05', from: 0, to: 1, label: 'uk run k19' },
  ]
  const height = top + steps.length * rowGap + 70
  const parts = [
    text(20, 28, '카드 한 바퀴의 메시지 순서: k17 플레이어 목록(UTC, 2026-12-11)', { size: 16, weight: 600 }),
    text(20, 47, '시각은 카드 파일 코멘트 머리 줄(at=)과 pbridge logs, git 커밋 시각이다. 세로 간격은 시간에 비례하지 않는다', { size: 11, fill: INK.secondary }),
  ]
  for (const lane of lanes) {
    parts.push(`<rect x="${lane.x - 85}" y="62" width="170" height="40" rx="6" fill="${INK.box}" stroke="${INK.border}"/>`)
    parts.push(text(lane.x, 80, lane.name, { size: 12, weight: 600, anchor: 'middle' }))
    parts.push(text(lane.x, 95, lane.sub, { size: 10, fill: INK.secondary, anchor: 'middle', family: mono }))
    parts.push(`<line x1="${lane.x}" x2="${lane.x}" y1="102" y2="${height - 40}" stroke="${INK.border}" stroke-width="1" stroke-dasharray="4 4"/>`)
  }
  steps.forEach((step, index) => {
    const y = top + index * rowGap + 20
    if (step.gap) {
      parts.push(`<rect x="${lanes[0].x - 60}" y="${y - 16}" width="${lanes[4].x - lanes[0].x + 120}" height="26" rx="4" fill="#fdecea"/>`)
      parts.push(text((lanes[0].x + lanes[4].x) / 2, y + 2, step.label, { size: 12, fill: ROLE.dead, anchor: 'middle', weight: 600 }))
      return
    }
    parts.push(text(20, y + 4, step.at, { size: 11, fill: INK.secondary, family: mono }))
    if (step.self != undefined) {
      const x = lanes[step.self].x
      parts.push(`<rect x="${x - 6}" y="${y - 12}" width="12" height="24" fill="${ROLE.peer}" opacity="0.5"/>`)
      parts.push(text(x + 14, y + 4, step.label, { size: 11 }))
      return
    }
    const x1 = lanes[step.from].x
    const x2 = lanes[step.to].x
    const direction = x2 > x1 ? 1 : -1
    parts.push(arrow({ points: [[x1, y], [x2 - direction * 2, y]], dashed: Boolean(step.back) }))
    parts.push(text((x1 + x2) / 2, y - 6, step.label, { size: 11, anchor: 'middle', family: /uk |pbridge|claude-peer/.test(step.label) ? mono : FONT }))
  })
  parts.push(text(20, height - 14, 'k17 카드 세션은 카드 지시문(「메인 세션에 따로 메시지를 보내지 않는다」)을 따라 직접 알리지 않았다. 카드 결과 22건의 대기: 중앙값 12.2분, 최소 2.1분, 최대 39.0분(O-25)', { size: 11, fill: INK.secondary }))
  return svg(1060, height, parts)
}

writeFileSync(here('../figures/architecture.svg'), architecture())
writeFileSync(here('../figures/card-cycle.svg'), cardCycle())
console.log('wrote architecture.svg card-cycle.svg')
