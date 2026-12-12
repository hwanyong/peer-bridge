// 실행 확인 도구(verification.md 1절). tmux 의 별도 소켓(tmux -L shooter-<이름>)에 게임을 띄우고
// 키 · 마우스를 보내고 화면을 읽는다. 사용자의 tmux 서버와 섞이지 않는다.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { charWidth } from '../src/term/width.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

const USAGE = `사용법: node tools/drive.mjs <명령> <이름> …
  start <이름> [--cols 140] [--rows 45] -- <게임 인자…>
  keys <이름> <키…>
  hold <이름> <키> <초>
  kitty <이름> <키> press|release
  mouse <이름> move <x> <y>
  mouse <이름> down|up left|right <x> <y>
  mouse <이름> wheel up|down <x> <y>
  focus <이름> in|out
  wait <이름> <초>
  capture <이름> [--color]
  cell <이름> <x> <y>
  find <이름> <글자>
  status <이름>
  stop <이름>`

// start 가 고정하는 것(verification.md 1절 표). 서버를 띄울 때 읽는 설정 파일에 두어,
// 게임이 곧바로 끝나도 remain-on-exit 가 먼저 걸려 있게 한다.
const SERVER_OPTIONS = [
  'set -g window-size manual',
  'set -g mouse off',
  'set -g extended-keys off',
  'set -g remain-on-exit on',
]

// hold: legacy 키 반복 흉내(첫 입력 뒤 0.5초, 그 뒤 0.033초 간격)
const HOLD_FIRST_DELAY_MS = 500
const HOLD_INTERVAL_MS = 33
const STOP_WAIT_MS = 3000
const STOP_POLL_MS = 100

const ESC = '\x1b'

const failUsage = (message) => {
  process.stderr.write(`${message}\n${USAGE}\n`)
  process.exit(2)
}

const tmux = (name, args) => execFileSync('tmux', ['-L', `shooter-${name}`, ...args], { encoding: 'utf8' })

const sendLiteral = (name, text) => tmux(name, ['send-keys', '-t', name, '-l', text])

const toInt = (raw, label) => {
  if (!/^\d+$/.test(raw ?? '')) failUsage(`${label} 는 0 이상의 정수다: ${raw}`)
  return Number(raw)
}

const toSeconds = (raw, label) => {
  const value = Number(raw)
  if (raw == undefined || !Number.isFinite(value) || value < 0) failUsage(`${label} 는 0 이상의 초다: ${raw}`)
  return value
}

const sessionFiles = (name) => ({
  config: join(tmpdir(), `shooter-${name}.tmux.conf`),
  output: join(tmpdir(), `shooter-${name}.out`),
})

const start = (name, rest) => {
  const split = rest.indexOf('--')
  const own = split >= 0 ? rest.slice(0, split) : rest
  const gameArgs = split >= 0 ? rest.slice(split + 1) : []
  const size = { cols: 140, rows: 45 }
  for (let i = 0; i < own.length; i += 2) {
    if (own[i] == '--cols') size.cols = toInt(own[i + 1], '--cols')
    else if (own[i] == '--rows') size.rows = toInt(own[i + 1], '--rows')
    else failUsage(`모르는 start 인자: ${own[i]}`)
  }
  if (!gameArgs.includes('--color')) gameArgs.push('--color', 'truecolor')
  const { config, output } = sessionFiles(name)
  writeFileSync(config, `${SERVER_OPTIONS.join('\n')}\n`)
  writeFileSync(output, '')
  // 게임의 출력 바이트를 output 에 남긴다(status 의 cursor_flag 판정). pipe-pane 을 건 뒤에 게임을 띄워야
  // 첫 출력(대체 화면 · 커서 숨김)을 놓치지 않으므로, 기다리기만 하는 sleep 으로 pane 을 만들고 respawn-pane 으로 바꾼다.
  // 명령은 인자 여러 개로 넘겨 셸 없이 node 가 pane 의 프로세스가 되게 한다(#{pane_pid} 가 node 의 pid)
  const command = ['node', 'src/main.mjs', ...gameArgs]
  execFileSync('tmux', [
    '-L', `shooter-${name}`, '-f', config,
    'new-session', '-d', '-s', name, '-x', `${size.cols}`, '-y', `${size.rows}`, 'sleep', '86400',
  ])
  tmux(name, ['pipe-pane', '-t', name, '-o', `cat >> '${output}'`])
  tmux(name, ['respawn-pane', '-k', '-t', name, '-c', ROOT, ...command])
  process.stdout.write(`${JSON.stringify({ name, socket: `shooter-${name}`, cols: size.cols, rows: size.rows, command })}\n`)
}

// kitty 키 이름 → [code, 끝 글자]. 글자 · 제어 키는 u, 방향 · F 키는 1;mods 꼴(terminal.md 2절 표).
const KITTY_KEYS = {
  enter: [13, 'u'],
  tab: [9, 'u'],
  escape: [27, 'u'],
  esc: [27, 'u'],
  bspace: [127, 'u'],
  backspace: [127, 'u'],
  space: [32, 'u'],
  up: [1, 'A'],
  down: [1, 'B'],
  right: [1, 'C'],
  left: [1, 'D'],
  f1: [1, 'P'],
  f2: [1, 'Q'],
  f3: [13, '~'],
  f4: [1, 'S'],
  f5: [15, '~'],
  f6: [17, '~'],
  f7: [18, '~'],
  f8: [19, '~'],
  f9: [20, '~'],
  f10: [21, '~'],
  f11: [23, '~'],
  f12: [24, '~'],
}

// 키 이름 앞에 C- 를 붙이면 ctrl(mods 5)이다. 예: C-c → ESC[99;5u
const kittySequence = (key, action) => {
  const ctrl = key.startsWith('C-')
  const base = ctrl ? key.slice(2) : key
  const named = KITTY_KEYS[base.toLowerCase()]
  if (!named && [...base].length != 1) failUsage(`kitty 키 이름을 모른다: ${key}`)
  const [code, final] = named ?? [base.toLowerCase().codePointAt(0), 'u']
  const mods = ctrl ? 5 : 1
  const event = action == 'release' ? 3 : 1
  // 수정자 없는 누름은 ;1:1 을 통째로 빼고, 수정자가 있는 누름은 :1 만 뺀다(terminal.md 2절)
  const tail = mods == 1 && event == 1 ? '' : event == 1 ? `;${mods}` : `;${mods}:${event}`
  if (final == 'u') return `${ESC}[${code}${tail}u`
  if (final == '~') return `${ESC}[${code}${tail}~`
  return tail == '' ? `${ESC}[${final}` : `${ESC}[1${tail}${final}`
}

const MOUSE_BUTTONS = { left: 0, right: 2 }
const WHEEL = { up: 64, down: 65 }

const mouse = (name, args) => {
  const [action, ...rest] = args
  const sgr = (b, x, y, final) => sendLiteral(name, `${ESC}[<${b};${toInt(x, 'x') + 1};${toInt(y, 'y') + 1}${final}`)
  if (action == 'move') return sgr(35, rest[0], rest[1], 'M')
  if (action == 'down' || action == 'up') {
    const b = MOUSE_BUTTONS[rest[0]]
    if (b == undefined) failUsage(`단추는 left · right 다: ${rest[0]}`)
    return sgr(b, rest[1], rest[2], action == 'down' ? 'M' : 'm')
  }
  if (action == 'wheel') {
    const b = WHEEL[rest[0]]
    if (b == undefined) failUsage(`휠 방향은 up · down 이다: ${rest[0]}`)
    return sgr(b, rest[1], rest[2], 'M')
  }
  failUsage(`mouse 동작을 모른다: ${action}`)
}

const hold = async (name, key, seconds) => {
  const begin = Date.now()
  const end = begin + seconds * 1000
  tmux(name, ['send-keys', '-t', name, key])
  let next = begin + HOLD_FIRST_DELAY_MS
  while (next <= end) {
    await sleep(Math.max(0, next - Date.now()))
    tmux(name, ['send-keys', '-t', name, key])
    next += HOLD_INTERVAL_MS
  }
}

const STATUS_FORMAT = '#{pane_dead} #{pane_dead_status} #{alternate_on} #{cursor_flag} #{mouse_any_flag}'

const CURSOR_SHOW = `${ESC}[?25h`
const CURSOR_HIDE = `${ESC}[?25l`

// pane 이 끝나면 tmux 는 그 pane 의 cursor_flag 를 늘 0 으로 둔다(tmux 3.7c 에서 커서를 보이게 하고 끝나는
// 명령으로 확인했다). 그래서 끝난 pane 의 cursor_flag 는 게임이 마지막으로 쓴 커서 모드(?25h · ?25l)로 낸다.
// 둘 다 쓰지 않았으면 터미널의 처음 상태(보임)인 1 이다. cursor_source 가 어느 쪽에서 읽었는지 적는다.
const cursorFromOutput = (name) => {
  const { output } = sessionFiles(name)
  const text = existsSync(output) ? readFileSync(output, 'latin1') : ''
  return text.lastIndexOf(CURSOR_SHOW) >= text.lastIndexOf(CURSOR_HIDE) ? 1 : 0
}

const readStatus = (name) => {
  // 살아 있는 pane 은 pane_dead_status 가 비어 있다. 빈 칸은 null 로 낸다
  const [paneDead, deadStatus, alternate, cursor, mouseAny] = tmux(name, ['display', '-p', '-t', name, STATUS_FORMAT])
    .replace(/\n$/, '')
    .split(' ')
    .map((v) => (v == '' ? null : Number(v)))
  const dead = paneDead == 1
  return {
    pane_dead: paneDead,
    pane_dead_status: deadStatus,
    alternate_on: alternate,
    cursor_flag: dead ? cursorFromOutput(name) : cursor,
    cursor_source: dead ? 'output' : 'tmux',
    mouse_any_flag: mouseAny,
  }
}

const capture = (name, color) => tmux(name, ['capture-pane', '-p', ...(color ? ['-e', '-N'] : []), '-t', name])

// 줄의 글자를 칸 좌표로 펼친다. 폭 2 글자는 두 칸을 차지하고 뒤 칸은 null 이다.
const toColumns = (line) => {
  const columns = []
  for (const ch of line) {
    columns.push(ch)
    if (charWidth(ch) == 2) columns.push(null)
  }
  return columns
}

const hex = (r, g, b) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`

// xterm 의 기본 16색
const BASIC_16 = '000000 cd0000 00cd00 cdcd00 0000ee cd00cd 00cdcd e5e5e5 7f7f7f ff0000 00ff00 ffff00 5c5cff ff00ff 00ffff ffffff'
  .split(' ')
  .map((v) => `#${v}`)

// xterm 256색 번호 → #rrggbb
const ansi256Hex = (n) => {
  if (n < 16) return BASIC_16[n]
  if (n >= 232) {
    const v = 8 + (n - 232) * 10
    return hex(v, v, v)
  }
  const levels = [0, 95, 135, 175, 215, 255]
  const i = n - 16
  return hex(levels[Math.floor(i / 36)], levels[Math.floor(i / 6) % 6], levels[i % 6])
}

// SGR 매개변수 목록으로 { fg, bg } 를 바꾼다. 기본색은 null 이다.
const applySgr = (colors, params) => {
  for (let i = 0; i < params.length; i++) {
    const p = params[i]
    if (p == 0) {
      colors.fg = null
      colors.bg = null
    }
    else if (p == 39) colors.fg = null
    else if (p == 49) colors.bg = null
    else if (p == 38 || p == 48) {
      const target = p == 38 ? 'fg' : 'bg'
      if (params[i + 1] == 2) {
        colors[target] = hex(params[i + 2], params[i + 3], params[i + 4])
        i += 4
      }
      else if (params[i + 1] == 5) {
        colors[target] = ansi256Hex(params[i + 2])
        i += 2
      }
    }
    else if (p >= 30 && p <= 37) colors.fg = ansi256Hex(p - 30)
    else if (p >= 40 && p <= 47) colors.bg = ansi256Hex(p - 40)
    else if (p >= 90 && p <= 97) colors.fg = ansi256Hex(p - 90 + 8)
    else if (p >= 100 && p <= 107) colors.bg = ansi256Hex(p - 100 + 8)
  }
}

const SGR_OR_CHAR = /\x1b\[([0-9;:]*)m|([\s\S])/gu

// capture-pane -e 는 앞 줄과 같은 색을 줄 머리에서 다시 쓰지 않으므로 첫 줄부터 색을 이어 읽는다.
const cell = (name, x, y) => {
  const lines = capture(name, true).split('\n')
  const colors = { fg: null, bg: null }
  for (let row = 0; row < y; row++) {
    for (const match of (lines[row] ?? '').matchAll(SGR_OR_CHAR)) {
      if (match[1] != undefined) applySgr(colors, match[1] == '' ? [0] : match[1].split(/[;:]/).map(Number))
    }
  }
  let column = 0
  for (const match of (lines[y] ?? '').matchAll(SGR_OR_CHAR)) {
    if (match[1] != undefined) {
      applySgr(colors, match[1] == '' ? [0] : match[1].split(/[;:]/).map(Number))
      continue
    }
    const ch = match[2]
    const width = charWidth(ch)
    if (x >= column && x < column + width) {
      return { x, y, ch: x == column ? ch : '', fg: colors.fg, bg: colors.bg }
    }
    column += width
  }
  // 줄이 그 칸보다 짧다(pane 폭 밖)
  return { x, y, ch: ' ', fg: null, bg: null }
}

const find = (name, text) => {
  const target = toColumns(text)
  const found = []
  capture(name, false).split('\n').forEach((line, y) => {
    const columns = toColumns(line)
    for (let x = 0; x + target.length <= columns.length; x++) {
      if (target.every((ch, k) => columns[x + k] == ch)) found.push({ x, y })
    }
  })
  return found
}

const stop = async (name) => {
  tmux(name, ['send-keys', '-t', name, 'C-c'])
  const deadline = Date.now() + STOP_WAIT_MS
  while (Date.now() < deadline && readStatus(name).pane_dead != 1) await sleep(STOP_POLL_MS)
  const status = readStatus(name)
  const screen = capture(name, false)
  // kill-server 는 소켓 파일을 남기므로 경로를 먼저 읽어 두었다가 지운다
  const socket = tmux(name, ['display', '-p', '#{socket_path}']).trim()
  tmux(name, ['kill-server'])
  rmSync(socket, { force: true })
  const { config, output } = sessionFiles(name)
  rmSync(config, { force: true })
  rmSync(output, { force: true })
  process.stdout.write(`${JSON.stringify(status)}\n${screen}`)
}

const main = async () => {
  const [command, name, ...rest] = process.argv.slice(2)
  if (!command || !name) failUsage('명령과 이름이 필요하다')
  if (command == 'start') return start(name, rest)
  if (command == 'keys') {
    if (rest.length == 0) failUsage('보낼 키가 없다')
    return tmux(name, ['send-keys', '-t', name, ...rest])
  }
  if (command == 'hold') return hold(name, rest[0], toSeconds(rest[1], '초'))
  if (command == 'kitty') {
    if (rest[1] != 'press' && rest[1] != 'release') failUsage('kitty 동작은 press · release 다')
    return sendLiteral(name, kittySequence(rest[0], rest[1]))
  }
  if (command == 'mouse') return mouse(name, rest)
  if (command == 'focus') {
    if (rest[0] != 'in' && rest[0] != 'out') failUsage('focus 는 in · out 이다')
    return sendLiteral(name, rest[0] == 'in' ? `${ESC}[I` : `${ESC}[O`)
  }
  if (command == 'wait') return sleep(toSeconds(rest[0], '초') * 1000)
  if (command == 'capture') return process.stdout.write(capture(name, rest[0] == '--color'))
  if (command == 'cell') return process.stdout.write(`${JSON.stringify(cell(name, toInt(rest[0], 'x'), toInt(rest[1], 'y')))}\n`)
  if (command == 'find') return process.stdout.write(`${JSON.stringify(find(name, rest[0] ?? ''))}\n`)
  if (command == 'status') return process.stdout.write(`${JSON.stringify(readStatus(name))}\n`)
  if (command == 'stop') return stop(name)
  failUsage(`모르는 명령: ${command}`)
}

await main()
