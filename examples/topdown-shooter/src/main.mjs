// 진입점: 명령행 인자 해석(architecture.md 7절 · network.md 2절), 터미널 수명, 기능 질의 연결(terminal.md 1.1절), 게임 루프 시작.
// --connect 판은 터미널을 열기 전에 서버에 연결 · 인증한다(network.md 8절 「접속」).

import { performance } from 'node:perf_hooks'
import { closeAudio, openAudio } from './audio/sound.mjs'
import { createLog, writeStart } from './core/log.mjs'
import { runLoop } from './core/loop.mjs'
import { createGame } from './game/state.mjs'
import { attachNet, closeNet, connectToServer } from './net/client.mjs'
import { MIN_PASSWORD_BYTES, isValidName } from './net/protocol.mjs'
import { computeView } from './render/view.mjs'
import { detectColorMode } from './term/color.mjs'
import { applyInputEvents, createInputParser } from './term/input.mjs'
import { createProbe } from './term/probe.mjs'
import { createScreen } from './term/screen.mjs'
import { openTerminal } from './term/terminal.mjs'

const USAGE = `사용법: node src/main.mjs [인자…]
  --seed <정수>               난수 시드(기본: 현재 시각)
  --fps <정수>                렌더 주기(기본 30)
  --ascii auto|on|off         ASCII 글자표(기본 auto)
  --color truecolor|256       색 모드(기본: 자동 감지)
  --kitty auto|on|off         kitty 키보드 프로토콜(기본 auto)
  --log <경로>                이벤트와 초당 요약을 JSONL 로 쓴다
  --start                     제목 화면을 건너뛴다
  --god                       플레이어가 피해를 받지 않는다(시험용)
  --no-spawn                  적이 나오지 않는다(시험용)
  --give <무기id,…>           시작할 때 무기를 준다(시험용)
  --sandbox                   효과 시험장(--start --no-spawn --god 를 함께 켠다)
  --wave <정수>               이 웨이브부터 시작한다(기본 1, 시험용)
  --cheats                    시험용 키를 켠다(F6: 적 전부 처치)
  --sound auto|player|bell|off  효과음 재생 수단(기본 auto)
  --volume <0~100>            효과음 음량(기본 70)
  --connect <호스트:포트>     멀티 플레이 서버에 접속한다. 시드 · 웨이브 · 시험용 인자는 서버가 정하므로 함께 쓸 수 없다
  --name <이름>               멀티 플레이 이름(1~12자, 한글 · 영문 · 숫자 · _ · -). --connect 에 필요하다
  --password <암호>           접속 암호(${MIN_PASSWORD_BYTES}바이트 이상). ps 에 보이므로 환경 변수 SHOOTER_PASSWORD 를 권한다`

const FLAGS = {
  '--start': 'start',
  '--god': 'god',
  '--no-spawn': 'noSpawn',
  '--sandbox': 'sandbox',
  '--cheats': 'cheats',
}

const MODES = ['auto', 'on', 'off']
const INTEGER = /^-?\d+$/
const POSITIVE_INTEGER = /^[1-9]\d*$/
const SOUND_MODES = ['auto', 'player', 'bell', 'off']
const VOLUME = /^\d{1,3}$/
const MAX_VOLUME = 100
const PORT_MAX = 65535
// 시뮬레이션을 바꾸는 인자. 네트워크 판에서는 서버가 정한다(network.md 2절)
const SIMULATION_ARGS = ['--seed', '--wave', '--god', '--no-spawn', '--give', '--cheats', '--sandbox', '--start']
const NET_ONLY_ARGS = ['--name', '--password']

// 호스트:포트. IPv6 주소는 [::1]:48620 처럼 대괄호로 감싼다
const parseHostPort = (raw) => {
  const colon = raw.lastIndexOf(':')
  const host = raw.slice(0, Math.max(0, colon)).replace(/^\[(.+)\]$/, '$1')
  const portText = raw.slice(colon + 1)
  if (colon < 0 || host == '' || !POSITIVE_INTEGER.test(portText) || Number(portText) > PORT_MAX) return null
  return { host, port: Number(portText) }
}

// 인자 이름 → [options 칸, 값 해석]. 해석이 null 을 내면 맞지 않는 값이다.
const VALUES = {
  '--seed': ['seed', (raw) => (INTEGER.test(raw) ? Number(raw) : null)],
  '--fps': ['fps', (raw) => (POSITIVE_INTEGER.test(raw) ? Number(raw) : null)],
  '--ascii': ['ascii', (raw) => (MODES.includes(raw) ? raw : null)],
  // 값의 판정과 자동 감지는 detectColorMode 한 곳이 한다
  '--color': ['color', (raw) => raw],
  '--kitty': ['kitty', (raw) => (MODES.includes(raw) ? raw : null)],
  '--log': ['log', (raw) => raw],
  '--give': ['give', (raw) => raw.split(',').filter((id) => id != '')],
  '--wave': ['wave', (raw) => (POSITIVE_INTEGER.test(raw) ? Number(raw) : null)],
  '--sound': ['sound', (raw) => (SOUND_MODES.includes(raw) ? raw : null)],
  '--volume': ['volume', (raw) => (VOLUME.test(raw) && Number(raw) <= MAX_VOLUME ? Number(raw) : null)],
  '--connect': ['connect', parseHostPort],
  '--name': ['name', (raw) => (isValidName(raw) ? raw : null)],
  '--password': ['password', (raw) => raw],
}

const failUsage = (message) => {
  process.stderr.write(`${message}\n${USAGE}\n`)
  process.exit(2)
}

const parseArgs = (argv, env) => {
  const options = {
    seed: Date.now() >>> 0,
    fps: 30,
    ascii: 'auto',
    color: null,
    kitty: 'auto',
    log: null,
    start: false,
    god: false,
    noSpawn: false,
    give: [],
    sandbox: false,
    wave: 1,
    cheats: false,
    sound: 'auto',
    volume: 70,
    connect: null,
    name: null,
    password: null,
  }
  const given = new Set()
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    given.add(arg)
    if (FLAGS[arg]) {
      options[FLAGS[arg]] = true
      continue
    }
    if (!VALUES[arg]) failUsage(`모르는 인자: ${arg}`)
    if (i + 1 >= argv.length) failUsage(`${arg} 의 값이 없다`)
    const [key, parse] = VALUES[arg]
    i += 1
    const value = parse(argv[i])
    if (value == null) failUsage(`${arg} 의 값이 맞지 않는다: ${argv[i]}`)
    options[key] = value
  }
  options.color = detectColorMode(env, argv)
  if (options.color == null) failUsage('--color 의 값이 맞지 않는다')
  // 시험장의 「제목 없음 · 적 없음 · 피해 없음」을 options 에 두어 resetGame 뒤에도 남게 한다(D-25)
  if (options.sandbox) Object.assign(options, { start: true, noSpawn: true, god: true })
  // 암호는 game.options 에 남기지 않는다
  const { password, ...rest } = options
  if (!rest.connect) {
    const netOnly = NET_ONLY_ARGS.find((arg) => given.has(arg))
    if (netOnly) failUsage(`${netOnly} 는 --connect 와 함께 쓴다`)
    return { options: rest, password: null }
  }
  const conflict = SIMULATION_ARGS.find((arg) => given.has(arg))
  if (conflict) failUsage(`--connect 와 ${conflict} 는 함께 쓸 수 없다(서버가 정한다)`)
  if (rest.name == null) failUsage('--connect 에는 --name 이 필요하다')
  const secret = password ?? env.SHOOTER_PASSWORD ?? ''
  if (Buffer.byteLength(secret) < MIN_PASSWORD_BYTES) {
    failUsage(`접속 암호가 없거나 ${MIN_PASSWORD_BYTES}바이트보다 짧다(--password 또는 SHOOTER_PASSWORD)`)
  }
  return { options: rest, password: secret }
}

// 터미널을 열기 전이라 실패하면 되돌릴 화면이 없다. 이유를 stderr 에 쓰고 종료 코드 1(network.md 8절 「접속」)
const connectOrExit = async (options, password, audio) => {
  const { host, port } = options.connect
  const { net, error } = await connectToServer({ host, port, name: options.name, password })
  if (!error) return net
  closeAudio(audio)
  process.stderr.write(`--connect ${host}:${port}: ${error}\n`)
  process.exit(1)
}

// --log 의 start 줄에 암호 값을 적지 않는다
const redactArgv = (argv) => argv.map((arg, i) => (i > 0 && argv[i - 1] == '--password' ? '***' : arg))

const startGame = async () => {
  const argv = process.argv.slice(2)
  const { options, password } = parseArgs(argv, process.env)
  // 재생 수단 고르기와 WAV 만들기는 터미널을 열기 전에 한다. 실패해도 되돌릴 화면 상태가 없다(audio.md 5절)
  const { audio, error } = openAudio(options, process.env)
  if (error) {
    process.stderr.write(`--sound ${options.sound}: ${error}\n`)
    process.exit(2)
  }
  const net = options.connect ? await connectOrExit(options, password, audio) : null
  const term = openTerminal()
  // backend 가 실행 중 bell 로 바뀌어도 쓸 수 있게 backend 와 상관없이 넣는다
  audio.writeBell = () => term.bell()
  const size = term.size()
  const game = createGame(options, computeView(size.cols, size.rows))
  const screen = createScreen({ cols: size.cols, rows: size.rows, colorMode: options.color })
  game.audio = audio
  game.net = net
  if (options.log) game.log = createLog(options.log, audio, net)
  if (net) attachNet(game)

  // --kitty on 은 질의 없이 켠 것으로 본다. probe 에는 off 로 넘겨 push 가 한 번만 일어나게 한다(D-23)
  if (options.kitty == 'on') {
    term.setKitty(true)
    game.caps.kitty = true
    game.input.mode = 'kitty'
  }
  const parser = createInputParser()
  const probe = createProbe(term, { kitty: options.kitty == 'on' ? 'off' : options.kitty, ascii: options.ascii })
  const probeState = { applied: false }

  const applyProbe = () => {
    probeState.applied = true
    const { result } = probe
    game.caps.ascii = options.ascii == 'auto' ? result.ambiguousWide == true : options.ascii == 'on'
    if (options.kitty != 'on') {
      game.caps.kitty = result.kitty
      game.input.mode = result.kitty ? 'kitty' : 'legacy'
    }
    if (!game.log) return
    writeStart(game.log, {
      seed: options.seed,
      cols: screen.cols,
      rows: screen.rows,
      colorMode: game.caps.colorMode,
      kitty: game.caps.kitty,
      ascii: game.caps.ascii,
      sound: audio.backend,
      soundReason: audio.reason,
      soundBuildMs: audio.buildMs,
      argv: redactArgv(argv),
    })
  }

  // 입력 시각은 performance.now() 다. controls.mjs 의 isHeld 와 --log 의 move 줄도 같은 시계를 쓴다.
  const handleEvents = (events, nowMs) => {
    applyInputEvents(game.input, probe.handle(events, nowMs), nowMs)
    if (probe.done && !probeState.applied) applyProbe()
  }

  term.onData((buffer) => {
    const now = performance.now()
    handleEvents(parser.feed(buffer, now), now)
  })
  term.onResize(({ cols, rows }) => {
    screen.resize(cols, rows)
    game.view = computeView(cols, rows)
  })
  probe.start(performance.now())
  await runLoop({
    game,
    screen,
    term,
    fps: options.fps,
    pollInput: (now) => handleEvents(parser.flush(now), now),
  })
  // 끝내기(status 'quit'). 터미널 수명의 주인은 이 파일이다(architecture.md 6절)
  closeAudio(game.audio)
  if (game.net) closeNet(game.net)
  term.close()
  process.exit(0)
}

await startGame()
