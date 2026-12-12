// 제목 · 일시 정지 · 게임 오버 · 도움말 · 크기 부족 화면(render.md 5절).
// 네트워크 판(game.net)은 로비 · 대기 · 판 끝 · 어긋남 · 끊김 화면을 그린다(network.md 8절).
// 한글은 폭 2 이므로 칸 계산은 textWidth 와 screen.text 의 반환값으로 한다. 모호 폭 글자(· × █)는 글자표를 거쳐 쓴다.

import { ENEMIES } from '../data/enemies.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { localPlayer, memberColor, teamOf } from '../game/teams.mjs'
import { glyph } from '../render/glyphs.mjs'
import { formatNumber, formatTime } from '../render/hud.mjs'
import { PICKUP_ITEMS } from '../render/entities.mjs'
import { SANDBAG } from '../render/world.mjs'
import { mix, ramp } from '../term/color.mjs'
import { textWidth } from '../term/width.mjs'
import { DEFEAT_ROWS, TITLE_ROWS, isInk } from './title-art.mjs'

const TITLE_RAMP = [0xff3a20, 0xff9a30, 0xffe060]
const DEFEAT_FG = 0xff5040
const PANEL_BG = 0x14181f
const PANEL_BORDER_FG = 0xa0a8b8
const PANEL_TEXT_FG = 0xe0e4ec
const PANEL_LABEL_FG = 0x80c0ff
const PANEL_DIM_FG = 0x8088a0
const PANEL_PADDING = 2
const PAIR_MIN_WIDTH = 34
const KEY_GAP = 2
const PAUSE_DIM = 0.4
const OVER_TINT_COLOR = 0xb00000
const OVER_TINT_AMOUNT = 0.4
const TOO_SMALL_FG = 0xffe060
const NOTICE_FG = 0xff6050

const EMBER_COUNT = 60
const EMBER_COLORS = [0xff8030, 0x401008]
const GRADIENT_SPEED = 0.35
const GRADIENT_SPAN = 0.025
const PROMPT_PULSE_HZ = 0.8

// 맵의 무기 픽업은 무기마다 무기 색이라 도움말 견본만 이 색을 쓴다. 나머지 견본은 맵과 같은 PICKUP_ITEMS 의 색
const PICKUP_WEAPON_LOOK = { name: 'pickupWeapon', color: 0xffe060 }
const PICKUP_NAMES = { weapon: '무기', health: '구급상자', armor: '방어구', grenade: '수류탄' }

// 제목 화면의 흐르는 색과 불씨는 게임 시간이 아니라 실제 시간으로 움직인다.
// 제목 · 일시 정지 · 게임 오버에서 game.time 이 멈추기 때문이다(tick.mjs 차례 2).
const clock = () => performance.now() / 1000

// 난수 대신 번호에서 정하는 0 ~ 1 값. 불씨의 모양이 프레임마다 바뀌지 않게 한다.
const hash01 = (i, salt) => {
  let h = Math.imul(i + 1, 2654435761) ^ Math.imul(salt + 1, 40503)
  h ^= h >>> 15
  h = Math.imul(h, 2246822519)
  h ^= h >>> 13
  return (h >>> 0) / 4294967296
}

const separator = (game) => ` ${glyph(game, 'dot')} `

const centerX = (cols, width) => Math.max(0, Math.floor((cols - width) / 2))

// 제목 화면의 기능 감지 줄(audio.md 6절): 재생 명령 이름 · BEL · 없음. 음소거면 뒤에 꺼짐을 붙인다
const soundLabel = (audio) => {
  if (!audio || audio.backend == 'off') return '소리: 없음'
  const name = audio.backend == 'bell' ? 'BEL' : audio.backend
  return `소리: ${name}${audio.muted ? ' 꺼짐' : ''}`
}

const drawCentered = (screen, y, text, fg, bg) => {
  screen.text(centerX(screen.cols, textWidth(text)), y, text, fg, bg)
}

const drawArt = (game, screen, rows, x0, y0, colorAt) => {
  const ink = glyph(game, 'barFull')
  rows.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (isInk(row[c])) screen.put(x0 + c, y0 + r, ink, colorAt(c, r))
    }
  })
}

const drawEmbers = (game, screen, t) => {
  const low = glyph(game, 'dot')
  const high = glyph(game, 'trail')
  for (let i = 0; i < EMBER_COUNT; i++) {
    const speed = 1.5 + hash01(i, 2) * 2.5
    const rise = (t * speed + hash01(i, 3) * screen.rows) % screen.rows
    const y = screen.rows - 1 - Math.floor(rise)
    const x = Math.floor(hash01(i, 1) * screen.cols + Math.sin(t * 0.7 + i) * 2)
    const life = rise / screen.rows
    screen.put(x, y, life < 0.5 ? low : high, mix(EMBER_COLORS[0], EMBER_COLORS[1], life))
  }
}

export const drawTitle = (game, screen) => {
  const t = clock()
  drawEmbers(game, screen, t)

  const artWidth = TITLE_ROWS[0].length
  const lines = [
    `WASD 이동${separator(game)}마우스 조준${separator(game)}왼쪽 단추 사격${separator(game)}오른쪽 단추 수류탄`,
    `Space 구르기${separator(game)}휠 / 1~9 / Q 무기 바꾸기${separator(game)}R 재장전${separator(game)}G 수류탄 모드`,
    `P 일시 정지${separator(game)}H 도움말${separator(game)}F3 디버그${separator(game)}Ctrl+C 끝내기`,
  ]
  const { caps } = game
  const capsLine = [
    `키 놓음 감지: ${caps.kitty ? 'kitty 지원' : '근사'}`,
    `색: ${caps.colorMode == 'truecolor' ? 'truecolor' : '256'}`,
    `마우스: ${caps.mouseSeen ? '감지' : '대기'}`,
    soundLabel(game.audio),
  ].join(separator(game))
  const prompt = `Enter 또는 클릭으로 시작${separator(game)}H 도움말${separator(game)}X 끝내기`

  const contentHeight = TITLE_ROWS.length + 1 + lines.length + 1 + 1 + 1 + 1
  const top = Math.max(1, Math.floor((screen.rows - contentHeight) / 2))
  const artX = centerX(screen.cols, artWidth)
  drawArt(game, screen, TITLE_ROWS, artX, top, (c) => {
    const phase = 0.5 + 0.5 * Math.sin((c * GRADIENT_SPAN + t * GRADIENT_SPEED) * Math.PI * 2)
    return ramp(TITLE_RAMP, phase)
  })

  let y = top + TITLE_ROWS.length + 1
  for (const line of lines) drawCentered(screen, y++, line, 0xc0c8d4)
  y += 1
  drawCentered(screen, y, capsLine, 0x80c0ff)
  y += 2
  const pulse = 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t * PROMPT_PULSE_HZ * Math.PI * 2))
  drawCentered(screen, y, prompt, mix(0x101010, 0xffffff, pulse))
}

// 상자 안에 쓸 줄. kind: text(가운데 정렬) · pair(왼쪽 이름 · 오른쪽 값) · row(키 열 · 설명 열) · items(색 다른 조각 이어 쓰기, 조각마다 bg 를 주면 그 배경) · art(큰 글자 한 줄) · blank
const lineWidth = (line, keyWidth) => {
  if (line.kind == 'text') return textWidth(line.text)
  if (line.kind == 'pair') return PAIR_MIN_WIDTH
  if (line.kind == 'row') return keyWidth + KEY_GAP + textWidth(line.desc)
  if (line.kind == 'items') return line.items.reduce((sum, item) => sum + textWidth(item.text), 0)
  if (line.kind == 'art') return line.row.length
  return 0
}

const drawPanel = (game, screen, lines) => {
  const { view } = game
  const keyWidth = lines.reduce((max, line) => (line.kind == 'row' ? Math.max(max, textWidth(line.key)) : max), 0)
  const innerWidth = lines.reduce((max, line) => Math.max(max, lineWidth(line, keyWidth)), 0)
  const width = innerWidth + PANEL_PADDING * 2 + 2
  const height = lines.length + 2
  const x0 = view.left + centerX(view.cols, width)
  const y0 = view.top + Math.max(0, Math.floor((view.rows - height) / 2))

  screen.fill(x0, y0, width, height, ' ', PANEL_TEXT_FG, PANEL_BG)
  const h = glyph(game, 'boxH')
  const v = glyph(game, 'boxV')
  for (let i = 1; i < width - 1; i++) {
    screen.put(x0 + i, y0, h, PANEL_BORDER_FG, PANEL_BG)
    screen.put(x0 + i, y0 + height - 1, h, PANEL_BORDER_FG, PANEL_BG)
  }
  for (let j = 1; j < height - 1; j++) {
    screen.put(x0, y0 + j, v, PANEL_BORDER_FG, PANEL_BG)
    screen.put(x0 + width - 1, y0 + j, v, PANEL_BORDER_FG, PANEL_BG)
  }
  screen.put(x0, y0, glyph(game, 'boxTL'), PANEL_BORDER_FG, PANEL_BG)
  screen.put(x0 + width - 1, y0, glyph(game, 'boxTR'), PANEL_BORDER_FG, PANEL_BG)
  screen.put(x0, y0 + height - 1, glyph(game, 'boxBL'), PANEL_BORDER_FG, PANEL_BG)
  screen.put(x0 + width - 1, y0 + height - 1, glyph(game, 'boxBR'), PANEL_BORDER_FG, PANEL_BG)

  const innerX = x0 + 1 + PANEL_PADDING
  lines.forEach((line, j) => {
    const y = y0 + 1 + j
    if (line.kind == 'text') {
      screen.text(innerX + Math.floor((innerWidth - textWidth(line.text)) / 2), y, line.text, line.fg ?? PANEL_TEXT_FG, PANEL_BG)
    }
    else if (line.kind == 'pair') {
      screen.text(innerX, y, line.label, PANEL_LABEL_FG, PANEL_BG)
      screen.text(innerX + innerWidth - textWidth(line.value), y, line.value, PANEL_TEXT_FG, PANEL_BG)
    }
    else if (line.kind == 'row') {
      screen.text(innerX, y, line.key, PANEL_LABEL_FG, PANEL_BG)
      screen.text(innerX + keyWidth + KEY_GAP, y, line.desc, PANEL_TEXT_FG, PANEL_BG)
    }
    else if (line.kind == 'items') {
      let x = innerX + Math.floor((innerWidth - lineWidth(line, keyWidth)) / 2)
      for (const item of line.items) x += screen.text(x, y, item.text, item.fg, item.bg ?? PANEL_BG)
    }
    else if (line.kind == 'art') {
      drawArt(game, screen, [line.row], innerX + Math.floor((innerWidth - line.row.length) / 2), y, () => line.fg)
    }
  })
}

// 큰 글자는 줄마다 한 줄씩 차지하므로 줄 목록으로 펼쳐 쓴다
const artLines = (rows, fg) => rows.map((row) => ({ kind: 'art', row, fg }))
const text = (value, fg) => ({ kind: 'text', text: value, fg })
const blank = { kind: 'blank' }

const pausedLines = (game) => [
  text('일시 정지', 0xffffff),
  blank,
  text(`P 계속${separator(game)}R 다시 시작${separator(game)}H 도움말${separator(game)}X 끝내기`),
]

const accuracyText = ({ shotsHit, shotsFired }) => (shotsFired == 0 ? '--' : `${Math.round((shotsHit / shotsFired) * 100)}% (${shotsHit}/${shotsFired})`)

// footer 는 판 끝 화면 맨 아래의 키 안내 줄들. 단일 판은 R · X, 네트워크 판은 netOverFooter
const overLines = (game, footer) => {
  const { stats, wave } = game
  return [
    ...artLines(DEFEAT_ROWS, DEFEAT_FG),
    blank,
    { kind: 'pair', label: '점수', value: formatNumber(stats.score) },
    { kind: 'pair', label: '처치', value: String(stats.kills) },
    { kind: 'pair', label: '도달 웨이브', value: String(wave.number) },
    { kind: 'pair', label: '버틴 시간', value: formatTime(stats.timeAlive) },
    { kind: 'pair', label: '명중률', value: accuracyText(stats) },
    blank,
    ...footer,
  ]
}

// 판 끝 · 끊김(network.md 8절 「끝」 · 「연결 끊김」). 서버가 로비로 돌아간 뒤에만 Enter 가 start 를 보낸다(controls.mjs)
const netOverFooter = (game) => {
  const { net } = game
  if (!net.connected) {
    return [text('서버와 연결이 끊겼습니다', NOTICE_FG), text(`이유: ${net.closeReason}`, PANEL_DIM_FG), blank, text('Esc 끝내기')]
  }
  if (net.serverState == 'lobby') return [text(`Enter 다음 판${separator(game)}Esc 나가기`)]
  return [text('다른 플레이어의 판 끝을 기다립니다', PANEL_DIM_FG), text('Esc 나가기')]
}

// 로비(network.md 8절 「로비」): 인원 이름을 연결 차례(판을 시작하면 slot 차례)대로 members 색으로.
// 한 판의 플레이어 수보다 뒤의 이름은 대기가 되므로 흐린 색이다. 이름은 protocol.mjs 의 이름 규칙을 지난 글자뿐이다
const lobbyLines = (game) => {
  const { net } = game
  const { members } = teamOf('squad')
  const lines = [text('로비', 0xffffff), blank]
  net.lobby.forEach((entry, i) => {
    const label = entry.id == net.id ? `${entry.name} (나)` : entry.name
    lines.push(text(label, i < members.length ? members[i] : PANEL_DIM_FG))
  })
  lines.push(blank)
  if (net.notice?.kind == 'desync') lines.push(text(`동기화가 깨졌습니다(틱 ${net.notice.t})`, NOTICE_FG), blank)
  if (net.serverState == 'running') lines.push(text('진행 중인 판이 끝나면 들어갑니다', PANEL_LABEL_FG), text('Esc: 나가기'))
  else lines.push(text(`Enter: 시작${separator(game)}Esc: 나가기`))
  // 판 중에는 도움말을 열 수 없으므로 로비 아래에 줄여 그린다(D-83)
  lines.push(
    blank,
    text(`WASD 이동${separator(game)}마우스 조준${separator(game)}왼쪽 단추 사격${separator(game)}오른쪽 단추 수류탄`, PANEL_DIM_FG),
    text(`Space 구르기${separator(game)}휠 / 1~9 / Q 무기 바꾸기${separator(game)}R 재장전${separator(game)}G 수류탄 모드`, PANEL_DIM_FG),
    text(`M 소리${separator(game)}F3 디버그${separator(game)}Ctrl+C 끝내기${separator(game)}판 중에는 일시 정지와 도움말이 없습니다`, PANEL_DIM_FG),
  )
  return lines
}

// 편 행(render.md 5절): 이 터미널의 플레이어 글자와 적 글자 전부를 각 편의 mark 배경 위에 그린다
const teamItems = (game) => {
  const player = localPlayer(game)
  const squad = teamOf(player.team)
  const horde = teamOf('horde')
  const items = [
    { text: '편  ', fg: PANEL_DIM_FG },
    { text: glyph(game, 'player'), fg: memberColor(player), bg: squad.mark },
    { text: ` ${squad.name}  `, fg: PANEL_TEXT_FG },
  ]
  for (const enemy of ENEMIES.list) items.push({ text: enemy.glyph, fg: enemy.color, bg: horde.mark })
  items.push({ text: ` ${horde.name}${separator(game)}${horde.name} 탄환은 붉은 바탕`, fg: PANEL_TEXT_FG })
  return items
}

const helpLines = (game) => {
  const keys = [
    ['W A S D / 방향키', '이동'],
    ['마우스 이동', '조준'],
    ['왼쪽 단추', '사격(이름 뒤 (연사) 무기는 누르고 있으면 계속 쏜다)'],
    ['오른쪽 단추', '수류탄 조준, 놓으면 던진다'],
    ['G', '수류탄 조준 모드 전환(왼쪽 클릭이 던진다)'],
    ['휠 / 1~9 / Q', '무기 바꾸기(Q 는 직전 무기)'],
    ['R', '재장전'],
    ['Space', '구르기(짧은 무적 돌진)'],
    ['P / Esc', '일시 정지'],
    ['M', '소리 켜기 / 끄기'],
    ['H / F1', '도움말'],
    ['F3', '디버그 표시'],
    ['Ctrl+C', '즉시 끝내기'],
  ]
  const lines = [text('도움말', 0xffffff), blank]
  for (const [key, desc] of keys) lines.push({ kind: 'row', key, desc })

  lines.push(blank)
  const autos = [{ text: '연사  ', fg: PANEL_DIM_FG }]
  for (const spec of WEAPONS.list) if (spec.auto) autos.push({ text: `${spec.name}  `, fg: spec.color })
  lines.push({ kind: 'items', items: autos })
  if (ENEMIES.list.length > 0) {
    const items = [{ text: '적  ', fg: PANEL_DIM_FG }]
    for (const enemy of ENEMIES.list) items.push({ text: `${enemy.glyph} ${enemy.name}  `, fg: enemy.color })
    lines.push({ kind: 'items', items })
  }
  const pickups = [{ text: '픽업  ', fg: PANEL_DIM_FG }]
  for (const item of Object.keys(PICKUP_NAMES)) {
    const look = item == 'weapon' ? PICKUP_WEAPON_LOOK : PICKUP_ITEMS[item]
    pickups.push({ text: `${glyph(game, look.name)} ${PICKUP_NAMES[item]}  `, fg: look.color })
  }
  lines.push({ kind: 'items', items: pickups })
  lines.push({ kind: 'items', items: teamItems(game) })
  lines.push({ kind: 'items', items: [
    { text: '모래주머니  ', fg: PANEL_DIM_FG },
    { text: glyph(game, 'sandbag'), fg: SANDBAG.fg, bg: SANDBAG.bg },
    { text: ' ', fg: PANEL_TEXT_FG },
    { text: '지나갈 수 있고 총알은 막는다', fg: PANEL_TEXT_FG },
  ] })
  lines.push(blank)
  lines.push(text('아무 키나 누르면 돌아갑니다', PANEL_DIM_FG))
  return lines
}

const eachViewCell = (game, visit) => {
  const { view } = game
  for (let y = view.top; y < view.top + view.rows; y++) {
    for (let x = view.left; x < view.left + view.cols; x++) visit(x, y)
  }
}

// 네트워크 판에는 일시 정지 · 도움말이 없다. 끊김은 판 전에 났으면(game.tick 0) 점수 없이 알림만 그린다
const drawNetOverlay = (game, screen) => {
  const { status } = game
  if (status == 'lobby') {
    eachViewCell(game, (x, y) => screen.dim(x, y, PAUSE_DIM))
    drawPanel(game, screen, lobbyLines(game))
    return
  }
  if (status != 'over') return
  eachViewCell(game, (x, y) => screen.tint(x, y, OVER_TINT_COLOR, OVER_TINT_AMOUNT))
  const footer = netOverFooter(game)
  drawPanel(game, screen, game.tick > 0 ? overLines(game, footer) : footer)
}

export const drawOverlay = (game, screen) => {
  const { status } = game
  if (game.net) {
    drawNetOverlay(game, screen)
    return
  }
  if (status == 'over') {
    eachViewCell(game, (x, y) => screen.tint(x, y, OVER_TINT_COLOR, OVER_TINT_AMOUNT))
    drawPanel(game, screen, overLines(game, [text(`R 다시 시작${separator(game)}X 끝내기`)]))
    return
  }
  if (status != 'paused' && status != 'help') return
  eachViewCell(game, (x, y) => screen.dim(x, y, PAUSE_DIM))
  drawPanel(game, screen, status == 'paused' ? pausedLines(game) : helpLines(game))
}

// 단어 단위로 maxWidth 칸에 맞춰 줄을 나눈다. 한 단어가 maxWidth 보다 길면 그 단어는 한 줄을 차지하고 화면이 자른다.
const wrapWords = (message, maxWidth) => {
  const lines = []
  let current = ''
  for (const word of message.split(' ')) {
    const next = current == '' ? word : `${current} ${word}`
    if (current != '' && textWidth(next) > maxWidth) {
      lines.push(current)
      current = word
    }
    else current = next
  }
  lines.push(current)
  return lines
}

export const drawTooSmall = (game, screen) => {
  screen.clear()
  const message = `터미널을 100x30 이상으로 키워 주세요 (지금 ${screen.cols}x${screen.rows})`
  const lines = wrapWords(message, screen.cols).slice(0, screen.rows)
  const top = Math.max(0, Math.floor((screen.rows - lines.length) / 2))
  lines.forEach((line, i) => drawCentered(screen, top + i, line, TOO_SMALL_FG))
}
