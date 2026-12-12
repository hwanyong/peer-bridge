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

// 상자: 윗변에 역할 색 띠, 제목 한 줄과 부제 여러 줄. muted 는 색 띠 없는 회색 점선 테두리(이 시험에서 0건인 인터페이스).
const box = ({ x, y, w, h, title, lines = [], color = INK.border, dashed = false, muted = false }) => [
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${muted ? INK.surface : INK.box}" stroke="${dashed ? ROLE.dead : INK.border}" stroke-width="1" ${dashed || muted ? 'stroke-dasharray="5 4"' : ''}/>`,
  dashed || muted ? '' : `<rect x="${x}" y="${y}" width="${w}" height="5" rx="2" fill="${color}"/>`,
  text(x + 10, y + 23, title, { size: 13, weight: 600, fill: muted ? INK.secondary : INK.primary }),
  ...lines.map((line, index) => text(x + 10, y + 41 + index * 16, line, { size: 11, fill: INK.secondary, family: FONT })),
].join('\n')

const arrowHead = (id, color) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${color}"/></marker>`

// 화살표: 점 목록을 잇는다. both 면 양쪽 끝에 머리를 단다. label 은 [x, y, 글, anchor] 목록.
const HEAD = { [ROLE.dead]: 'head-dead', [ROLE.peer]: 'head-used' }
const arrow = ({ points, both = false, color = INK.line, dashed = false, width = 1.5, labels = [] }) => {
  const id = HEAD[color] ?? 'head'
  return [
    `<polyline points="${points.map((point) => point.join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="${width}" ${dashed ? 'stroke-dasharray="5 4"' : ''} marker-end="url(#${id})" ${both ? `marker-start="url(#${id})"` : ''}/>`,
    ...labels.map(([x, y, body, anchor = 'middle']) => text(x, y, body, { size: 11, fill: color == ROLE.dead ? ROLE.dead : INK.secondary, anchor, family: /[`$-]{2}|--|uk |pbridge|claude-peer/.test(body) ? mono : FONT })),
  ].join('\n')
}

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${FONT}">\n` +
  `<defs>${arrowHead('head', INK.line)}${arrowHead('head-dead', ROLE.dead)}${arrowHead('head-used', ROLE.peer)}</defs>\n` +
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

// 게임 시험의 peer-bridge 송수신. 건수는 ~/.peer-bridge/state.db 의 messages · deliveries(2026-12-11 09:00 ~ 18:30 UTC)를
// sqlite3 -readonly 로 센 값이다. 보내는 쪽 이름은 messages.from_runtime:from_name, 배달 방식은 deliveries.channel 이다.
const traffic = () => {
  const SENDER = { x: 20, w: 270 }
  const BROKER = { x: 410, y: 80, w: 230, h: 500 }
  const PEER = { x: 790, w: 350 }
  const senders = [
    { y: 80, title: '모니터 세션', lines: ['Claude Code(이 대화)의 Bash 도구', 'pbridge send --from cli:monitor'], color: ROLE.monitor, count: '20건' },
    { y: 200, title: '카드 세션 k1 · k2 · k5 · k6 · k8', lines: ['claude-peer card 의 run_command', 'pbridge send --from cli:kanban'], color: ROLE.kanban, count: '8건' },
    { y: 320, title: 'tools/watch-cards.mjs', lines: ['메인이 만든 감시 프로세스(D-32)', 'pbridge send --from cli:kanban'], color: ROLE.kanban, count: '28건' },
    { y: 440, title: 'pbridge spawn', lines: ['cc:shooter-sound 를 띄운 명령의 첫 prompt', 'from cli:spawner'], color: ROLE.monitor, count: '2건' },
  ]
  const peers = [
    { y: 80, h: 130, title: 'custom:shooter-main', lines: ['claude-peer serve(메인)', '받기: channel.subscribe 로 연 연결에 channel.push', '보내기: peer_send 도구 → message.send', '받은 76건 · 보낸 22건(1건 차단)'] },
    { y: 270, h: 130, title: 'custom:shooter-review', lines: ['claude-peer serve(검토)', '받기: channel.push', '보내기: 답(reply) 10건 · prompt 6건', '받은 17건'] },
    { y: 450, h: 130, title: 'cc:shooter-sound', lines: ['Claude Code headless(pbridge spawn 이 띄움)', '받기: stdin 의 stream-json turn', '보내기: Bash 도구의 pbridge send', '받은 6건 · 보낸 4건'] },
  ]
  const parts = [
    text(20, 28, '게임 시험의 peer-bridge 송수신: 메시지 100건(2026-12-11 09:16 ~ 18:02 UTC)', { size: 16, weight: 600 }),
    text(20, 47, '숫자는 broker 의 state.db 에 남은 messages 건수다. 받는 쪽 배달 방식(deliveries.channel)은 channel 93건 · stream-json 6건이었다.', { size: 11, fill: INK.secondary }),
    box({ ...BROKER, title: 'peer-bridge broker', lines: ['pbridged(로컬 데몬)', '~/.peer-bridge/broker.sock', 'JSON-RPC: message.send', 'state.db', 'messages 100 · deliveries 99', '배달 지연: 기록상 0초', '(결과 대기는 보내기 전, O-25)'], color: ROLE.broker }),
  ]
  for (const sender of senders) {
    parts.push(box({ x: SENDER.x, y: sender.y, w: SENDER.w, h: 70, title: sender.title, lines: sender.lines, color: sender.color }))
    const y = sender.y + 35
    parts.push(arrow({ points: [[SENDER.x + SENDER.w, y], [BROKER.x - 2, y]], labels: [[(SENDER.x + SENDER.w + BROKER.x) / 2, y - 7, sender.count]] }))
  }
  for (const peer of peers) parts.push(box({ x: PEER.x, y: peer.y, w: PEER.w, h: peer.h, title: peer.title, lines: peer.lines, color: ROLE.peer }))
  const left = BROKER.x + BROKER.w
  const right = PEER.x
  const mid = (left + right) / 2
  // broker → 피어(받기)와 피어 → broker(보내기)
  parts.push(arrow({ points: [[left, 115], [right - 2, 115]], labels: [[mid, 108, 'channel.push 76건']] }))
  parts.push(arrow({ points: [[right, 165], [left + 2, 165]], labels: [[mid, 158, 'message.send 22건']] }))
  parts.push(arrow({ points: [[left, 305], [right - 2, 305]], labels: [[mid, 298, 'channel.push 17건']] }))
  parts.push(arrow({ points: [[right, 355], [left + 2, 355]], labels: [[mid, 348, 'message.send 16건']] }))
  parts.push(arrow({ points: [[left, 485], [right - 2, 485]], labels: [[mid, 478, 'stream-json 6건']] }))
  parts.push(arrow({ points: [[right, 535], [left + 2, 535]], labels: [[mid, 528, 'pbridge send 4건']] }))
  parts.push(text(20, 620, '메인이 보낸 22건: 검토 피어 17 · 효과음 피어 5(그중 1건은 broker 의 루프 가드가 LOOP_GUARD_NO_REPLY 로 막았다). 검토 피어의 답 10건은 thread 의 reply(kind reply)로 메인에 돌아왔다', { size: 11, fill: INK.secondary }))
  return svg(1160, 640, parts)
}

// 세션 종류별 송수신 인터페이스. 인터페이스 이름은 peer-bridge dd0b729 의 코드에서 옮겼다:
// src/adapters/{claude,codex,gemini,antigravity}/hooks.mjs · src/mcp/server.mjs · src/runtime/workers.mjs ·
// src/daemon/broker.mjs(배달 분기 579 · 672 · 714 · 757행, 루프 가드 468 · 512행). 건수는 traffic() 과 같은 state.db 조회다.
const interfaces = () => {
  const LEFT = { x: 20, w: 330 }
  const BROKER = { x: 410, y: 84, w: 500, h: 488 }
  const SEND = { x: 425, y: 96, w: 120, h: 460 }
  const INNER = { x: 575, w: 320 }
  const RIGHT = { x: 1000, w: 330 }
  const used = { color: ROLE.peer, width: 2.5 }
  const unused = { dashed: true }
  const senders = [
    { y: 84, title: 'Claude Code 대화형 세션', lines: ['PreToolUse(SendMessage) 훅 → peer.resolve', '→ message.send. 또는 MCP 도구 send_peer_message', '이 시험 0건: ~/.claude 에 훅 · MCP 미설치'], count: '0건', muted: true },
    { y: 184, title: 'Codex CLI · Gemini CLI · Antigravity 대화형', lines: ['등록: SessionStart 훅 → peer.register', '보내기: MCP 도구 send_peer_message', '이 시험 0건'], count: '0건', muted: true },
    { y: 284, title: 'custom: claude-peer serve', lines: ['peer_send 도구 → message.send', '작업 결과: task.complete 또는 kind reply', '이 시험: shooter-main 22 · shooter-review 16'], count: '38건' },
    { y: 384, title: 'pbridge spawn 이 띄운 워커', lines: ['broker 는 송신 도구를 넣지 않는다', '이 시험: cc:shooter-sound 가 Bash 도구로', 'pbridge send --from cc:shooter-sound'], count: '4건' },
    { y: 484, title: 'cli: pbridge send · pbridge spawn', lines: ['--from cli:<이름>, 등록하지 않은 이름', '이 시험: monitor 20 · kanban 36 · spawner 2', '받는 인터페이스 없음(peer 가 아니다)'], count: '58건' },
  ]
  const branches = [
    { y: 254, title: '① 워커 있음 → worker.sendTurn', line: 'deliveries.channel = stream-json · 6건' },
    { y: 328, title: '② channel 구독 있음 → channel.push', line: 'deliveries.channel = channel · 93건' },
    { y: 402, title: '③ message.wait 대기 있음 → 대기자', line: 'deliveries.channel = wait · 0건' },
    { y: 476, title: '④ 그 밖 → state.db 에 둔다', line: 'deliveries.channel = queue · 0건' },
  ]
  const receivers = [
    { y: 84, h: 122, title: '① 워커의 stdin 에 turn', lines: ['cc: claude -p --input-format stream-json', 'agy: agy --input-format stream-json', 'codex: codex exec --json · exec resume --json', 'gemini: gemini -p "" -o stream-json', '이 시험: cc:shooter-sound 6건'] },
    { y: 218, h: 80, title: '② custom: claude-peer serve', lines: ['channel.subscribe 로 연 연결에 channel.push', '이 시험: shooter-main 76 · shooter-review 17'] },
    { y: 310, h: 90, title: '② Claude Code 대화형 세션', lines: ['bin/pbridge-mcp.mjs 가 channel.subscribe', '→ notifications/claude/channel 로 세션에 넣음', '이 시험 0건'], muted: true },
    { y: 412, h: 72, title: '③ 기다리는 세션', lines: ['pbridge wait · MCP 도구 wait_peer_messages', '이 시험 0건'], muted: true },
    { y: 496, h: 152, title: '④ 다음 훅이 message.poll', lines: ['Codex: SessionStart · UserPromptSubmit · PostToolUse', '→ additionalContext, Stop → decision block', 'Gemini: SessionStart · BeforeAgent · AfterTool', '→ additionalContext, AfterAgent → decision block', 'Antigravity: SessionStart · PostInvocation', '→ injectSteps, Stop → decision continue', '이 시험 0건'], muted: true },
  ]
  const parts = [
    text(20, 28, 'peer-bridge 의 세션 종류별 송수신 인터페이스와 게임 시험의 메시지 건수', { size: 16, weight: 600 }),
    text(20, 47, '초록 실선과 건수 = 게임 시험(2026-12-11)의 state.db 에 기록이 있는 인터페이스. 회색 점선 = 코드에 있으나 이 시험에서 0건. 모든 송신은 broker 의 message.send 로 모인다', { size: 11, fill: INK.secondary }),
    text(LEFT.x, 74, '보내는 쪽: 세션 종류와 송신 인터페이스', { size: 12, weight: 600, fill: INK.secondary }),
    text(RIGHT.x, 74, '받는 쪽: 배달 분기별 수신 인터페이스', { size: 12, weight: 600, fill: INK.secondary }),
    box({ ...BROKER, title: '', color: ROLE.broker }),
    text(INNER.x, 107, 'peer-bridge broker(pbridged)', { size: 13, weight: 600 }),
    text(INNER.x, 125, '~/.peer-bridge/broker.sock · NDJSON JSON-RPC 2.0', { size: 11, fill: INK.secondary }),
    box({ ...SEND, title: 'message.send', lines: ['_resolveSender', 'resolveTarget', 'messages 행 기록', '이 시험 100건'], color: ROLE.broker }),
    box({ x: INNER.x, y: 140, w: INNER.w, h: 82, title: '루프 가드', lines: ['hop_count > max_hops 6 → LOOP_GUARD_MAX_HOPS', 'no-reply thread 에 상대가 보냄 → LOOP_GUARD_NO_REPLY', '이 시험: 1건 차단(LOOP_GUARD_NO_REPLY)'], color: ROLE.dead }),
    arrow({ points: [[SEND.x + SEND.w, 181], [INNER.x - 2, 181]] }),
    arrow({ points: [[INNER.x + 160, 222], [INNER.x + 160, 252]], labels: [[INNER.x + 168, 241, '처음 맞는 분기 하나로 배달', 'start']] }),
    text(INNER.x, 556, 'queue 에 둔 것은 message.poll · message.wait 가 꺼낸다', { size: 11, fill: INK.secondary }),
  ]
  for (const sender of senders) {
    parts.push(box({ x: LEFT.x, y: sender.y, w: LEFT.w, h: 88, title: sender.title, lines: sender.lines, color: ROLE.peer, muted: sender.muted }))
    const y = sender.y + 44
    parts.push(arrow({ points: [[LEFT.x + LEFT.w, y], [SEND.x - 2, y]], ...(sender.muted ? unused : used), labels: [[(LEFT.x + LEFT.w + SEND.x) / 2, y - 7, sender.count]] }))
  }
  branches.forEach((branch, index) => {
    parts.push(box({ x: INNER.x, y: branch.y, w: INNER.w, h: 56, title: branch.title, lines: [branch.line], color: ROLE.broker }))
    if (index == branches.length - 1) return
    parts.push(arrow({ points: [[INNER.x + 30, branch.y + 56], [INNER.x + 30, branches[index + 1].y - 2]], labels: [[INNER.x + 38, branch.y + 69, '없으면', 'start']] }))
  })
  for (const receiver of receivers) parts.push(box({ x: RIGHT.x, y: receiver.y, w: RIGHT.w, h: receiver.h, title: receiver.title, lines: receiver.lines, color: ROLE.peer, muted: receiver.muted }))
  const edge = INNER.x + INNER.w
  const mid = (edge + RIGHT.x) / 2
  // 분기 → 받는 쪽. ① ② 는 이 시험에서 쓴 인터페이스, 나머지는 0건
  parts.push(arrow({ points: [[edge, 282], [920, 282], [920, 145], [RIGHT.x - 2, 145]], ...used, labels: [[958, 138, '6건', 'start']] }))
  parts.push(arrow({ points: [[edge, 350], [945, 350], [945, 258], [RIGHT.x - 2, 258]], ...used, labels: [[958, 251, '93건', 'start']] }))
  parts.push(arrow({ points: [[edge, 362], [RIGHT.x - 2, 362]], ...unused, labels: [[mid, 377, '0건']] }))
  parts.push(arrow({ points: [[edge, 430], [RIGHT.x - 2, 430]], ...unused, labels: [[mid, 423, '0건']] }))
  parts.push(arrow({ points: [[edge, 504], [RIGHT.x - 2, 504]], ...unused, labels: [[mid, 497, '0건']] }))
  parts.push(text(20, 684, '루프 가드에 막힌 1건: cc:shooter-sound 가 답을 기다리지 않는 메시지(reply_expected 0)로 답해 thread 에 no-reply 표시가 남았고, 메인이 같은 thread 로 다시 보낸 메시지가 막혔다', { size: 11, fill: INK.secondary }))
  parts.push(text(20, 702, '이 시험의 Claude Code 세션 두 개(모니터 · cc:shooter-sound)는 peer-bridge 훅 · MCP 없이 Bash 도구의 pbridge send 로 보냈다. 모니터는 peer 로 등록되지 않아 받지 않았다', { size: 11, fill: INK.secondary }))
  return svg(1350, 720, parts)
}

writeFileSync(here('../figures/architecture.svg'), architecture())
writeFileSync(here('../figures/card-cycle.svg'), cardCycle())
writeFileSync(here('../figures/traffic.svg'), traffic())
writeFileSync(here('../figures/interfaces.svg'), interfaces())
console.log('wrote architecture.svg card-cycle.svg traffic.svg interfaces.svg')
