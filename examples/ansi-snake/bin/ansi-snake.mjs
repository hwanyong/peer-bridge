#!/usr/bin/env node
// ANSI Snake entry point: interactive alternate-screen TUI, or `--demo [ticks]` autopilot run.
import { SnakeEngine, createRng } from '../src/engine.mjs'
import { STAGES } from '../src/stages.mjs'
import { ScoreStore } from '../src/store.mjs'
import { VfxEngine } from '../src/vfx.mjs'
import { renderGameFrame } from '../src/renderer.mjs'
import { HOME, HIDE_CURSOR, SHOW_CURSOR, ESC, stripAnsi } from '../src/ansi.mjs'
import * as screens from '../src/screens.mjs'

const USAGE = `usage: ansi-snake [--demo [ticks]] [--stage <1-5>] [--seed <n>] [--color truecolor|ansi256|mono] [--store <file>]`
const COLOR_MODES = ['truecolor', 'ansi256', 'mono']
const ALT_ON = `${ESC}?1049h`
const ALT_OFF = `${ESC}?1049l`
const AFTERGLOW_FRAMES = 30
const KEYS = { '\x1b[A': 'up', '\x1b[B': 'down', '\x1b[C': 'right', '\x1b[D': 'left', '\r': 'enter', '\n': 'enter', '\x1b': 'esc', '\x03': 'ctrl-c', ' ': 'space' }
const STEER = { up: 'up', down: 'down', left: 'left', right: 'right', w: 'up', s: 'down', a: 'left', d: 'right' }

const out = (text) => process.stdout.write(text)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const terminal = { active: false }
const enterScreen = () => { terminal.active = true; out(ALT_ON + HIDE_CURSOR) }
const leaveScreen = () => { if (terminal.active) out(SHOW_CURSOR + ALT_OFF); terminal.active = false }
const paintScreen = (text) => out(HOME + text.split('\n').map((line) => `${line}${ESC}K`).join('\n') + `${ESC}J`)

// Returns { args } or { error }.
const parseCli = (argv) => {
  const args = { demo: 0, stage: 1, seed: null, color: null, store: process.env.ANSI_SNAKE_STORE ?? null, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg == '-h' || arg == '--help') args.help = true
    else if (arg == '--demo') {
      const ticks = Number(argv[i + 1])
      args.demo = Number.isInteger(ticks) && ticks > 0 ? (i++, ticks) : 400
    } else if (['--stage', '--seed', '--color', '--store'].includes(arg) && argv[i + 1] != null) args[arg.slice(2)] = argv[++i]
    else return { error: `unknown or incomplete argument: ${arg}` }
  }
  args.stage = Number(args.stage)
  if (!STAGES.some((s) => s.id == args.stage)) return { error: '--stage must be 1-5' }
  if (args.seed != null && !Number.isInteger(Number(args.seed))) return { error: '--seed must be an integer' }
  args.seed = args.seed == null ? null : Number(args.seed)
  if (args.color != null && !COLOR_MODES.includes(args.color)) return { error: `--color must be one of ${COLOR_MODES.join(', ')}` }
  args.color ??= process.env.NO_COLOR ? 'mono' : /truecolor|24bit/i.test(process.env.COLORTERM ?? '') ? 'truecolor' : 'ansi256'
  return { args }
}

const runDemo = async ({ demo: ticks, stage, seed, color }) => {
  const animate = Boolean(process.stdout.isTTY)
  const runSeed = seed ?? 42
  let engine = new SnakeEngine({ stageId: stage, seed: runSeed })
  const vfx = new VfxEngine({ rng: createRng(runSeed + 1) })
  const results = []
  let result = 'running'
  let played = 0
  if (animate) enterScreen()
  for (; played < ticks; played++) {
    engine.queueDir(engine.chooseAutoDir())
    const events = engine.step()
    vfx.handleEvents(events, engine.getSnapshot())
    vfx.update()
    if (animate) {
      paintScreen(renderGameFrame({ snapshot: engine.getSnapshot(), vfx, colorMode: color, hint: 'DEMO · Ctrl-C to stop' }))
      await sleep(engine.getEffectiveTickMs())
    }
    if (!engine.alive) { result = 'collision'; results.push(`stage ${engine.stage.id}: collision at score ${engine.score}`); break }
    if (!engine.cleared) continue
    results.push(`stage ${engine.stage.id}: stage_clear score ${engine.score} in ${engine.tick} ticks`)
    if (engine.stage.id == STAGES.length) { result = 'all_clear'; played++; break }
    engine = new SnakeEngine({ stageId: engine.stage.id + 1, seed: runSeed })
  }
  leaveScreen()
  if (!animate) out(renderGameFrame({ snapshot: engine.getSnapshot(), vfx, colorMode: color }) + '\n')
  out(results.map((line) => `  ${line}`).join('\n') + (results.length ? '\n' : ''))
  out(`DEMO ticks=${played} stage=${engine.stage.id} score=${engine.score} result=${result} particles=${vfx.getStats().particles}\n`)
}

class App {
  constructor({ store, colorMode, stageId, seed }) {
    Object.assign(this, { store, colorMode, stageId, seed, screen: 'menu', selected: 0, frame: 0, engine: null, vfx: null })
    Object.assign(this, { autoPilot: false, rank: 0, cause: '', endFrame: 0, tickTimer: null, frameTimer: null, saving: Promise.resolve() })
    this.done = new Promise((resolve) => { this.finish = resolve })
  }

  start() {
    enterScreen()
    process.stdin.setRawMode(true)
    process.stdin.on('data', (buf) => this.onKey(KEYS[buf.toString()] ?? buf.toString().toLowerCase()))
    this.frameTimer = setInterval(() => this.draw(), 33)
    return this.done
  }

  persist() { this.saving = this.saving.then(() => this.store.save()) }

  async quit() {
    clearInterval(this.frameTimer)
    clearTimeout(this.tickTimer)
    process.stdin.setRawMode(false)
    process.stdin.pause()
    leaveScreen()
    this.persist()
    await this.saving
    this.finish()
  }

  go(screen, selected = 0) { Object.assign(this, { screen, selected }) }

  startGame(stageId) {
    const options = this.store.getOptions()
    this.stageId = stageId
    this.engine = new SnakeEngine({ stageId, seed: this.seed ?? Date.now(), options: { speed: options.speed } })
    this.vfx = new VfxEngine({ particles: options.particles, colorWave: options.colorWave })
    this.autoPilot = options.autoPilot
    this.go('game')
    this.scheduleTick()
  }

  scheduleTick() {
    clearTimeout(this.tickTimer)
    this.tickTimer = setTimeout(() => this.tick(), this.engine.getEffectiveTickMs())
  }

  tick() {
    if (this.screen != 'game') return
    if (this.autoPilot) this.engine.queueDir(this.engine.chooseAutoDir())
    const events = this.engine.step()
    const snapshot = this.engine.getSnapshot()
    this.vfx.handleEvents(events, snapshot)
    const name = (process.env.USER ?? 'PLAYER').slice(0, 12)
    for (const ev of events) {
      if (ev.type == 'stage_clear') this.store.unlockStage(ev.nextStageId ?? ev.stageId)
      if (ev.type == 'collision') this.cause = ev.cause
      if (ev.type != 'stage_clear' && ev.type != 'collision') continue
      this.rank = this.store.addScore({ name, score: snapshot.score, stageId: snapshot.stage.id })
      this.endFrame = this.frame
      this.persist()
      this.go(ev.type == 'collision' ? 'over' : 'clear')
    }
    if (this.screen == 'game') this.scheduleTick()
  }

  move(delta, count) { this.selected = (this.selected + delta + count) % count }

  onKey(key) {
    if (key == 'ctrl-c') return this.quit()
    const vertical = key == 'up' || key == 'w' ? -1 : key == 'down' || key == 's' ? 1 : 0
    const { screen } = this
    if (screen == 'menu') {
      if (vertical) return this.move(vertical, screens.MENU_ITEMS.length)
      if (key == 'q') return this.quit()
      if (key != 'enter') return
      const id = screens.MENU_ITEMS[this.selected].id
      if (id == 'play') return this.startGame(this.stageId)
      if (id == 'quit') return this.quit()
      return this.go(id, id == 'stages' ? this.store.getUnlockedStage() - 1 : 0)
    }
    if (screen == 'stages') {
      if (vertical) return this.move(vertical, STAGES.length)
      if (key == 'enter' && STAGES[this.selected].id <= this.store.getUnlockedStage()) return this.startGame(STAGES[this.selected].id)
      if (key == 'esc') return this.go('menu', 1)
    }
    if (screen == 'scores' || screen == 'controls') return key == 'esc' || key == 'enter' ? this.go('menu') : undefined
    if (screen == 'options') {
      if (vertical) return this.move(vertical, screens.OPTION_ITEMS.length)
      const step = key == 'right' || key == 'd' ? 1 : key == 'left' || key == 'a' ? -1 : 0
      const item = screens.OPTION_ITEMS[this.selected]
      if (step) {
        const index = item.values.indexOf(this.store.getOptions()[item.id])
        this.store.setOptions({ [item.id]: item.values[(index + step + item.values.length) % item.values.length] })
      }
      if (key == 'esc') { this.persist(); this.go('menu', 4) }
      return
    }
    if (screen == 'game') {
      if (STEER[key]) return this.engine.queueDir(STEER[key])
      if (key == 'p' || key == 'space') return this.go('paused')
      if (key == 't') { this.autoPilot = !this.autoPilot; return }
      if (key == 'esc') return this.go('menu')
      if (key == 'q') return this.quit()
    }
    if (screen == 'paused') {
      if (key == 'p' || key == 'space') { this.go('game'); return this.scheduleTick() }
      if (key == 'esc') return this.go('menu')
      if (key == 'q') return this.quit()
    }
    if (screen == 'clear') {
      const next = this.engine.stage.id < STAGES.length ? this.engine.stage.id + 1 : null
      if (key == 'enter') return next ? this.startGame(next) : this.go('menu')
      if (key == 'esc') return this.go('menu')
    }
    if (screen == 'over') {
      if (key == 'r') return this.startGame(this.stageId)
      if (key == 'esc' || key == 'enter') return this.go('menu')
      if (key == 'q') return this.quit()
    }
  }

  render() {
    const colorMode = this.colorMode
    const { screen, selected, frame } = this
    if (screen == 'menu') return screens.renderMainMenu({ selected, frame, colorMode })
    if (screen == 'stages') return screens.renderStageSelect({ stages: STAGES, unlocked: this.store.getUnlockedStage(), selected, colorMode })
    if (screen == 'scores') return screens.renderHighScores({ scores: this.store.getHighScores(), colorMode })
    if (screen == 'controls') return screens.renderControls({ colorMode })
    if (screen == 'options') return screens.renderOptions({ options: this.store.getOptions(), selected, frame, colorMode })
    const snapshot = this.engine.getSnapshot()
    const hint = `arrows/WASD move · P pause · T autopilot${this.autoPilot ? ' [ON]' : ''} · Q quit`
    const gameFrame = renderGameFrame({ snapshot, vfx: this.vfx, colorMode, hint })
    if (screen == 'game' || frame - this.endFrame < AFTERGLOW_FRAMES) return gameFrame
    if (screen == 'paused') return screens.renderPauseOverlay({ baseFrame: gameFrame, colorMode })
    if (screen == 'clear') return screens.renderStageClear({ snapshot, nextStageId: snapshot.stage.id < STAGES.length ? snapshot.stage.id + 1 : null, frame, colorMode })
    return screens.renderGameOver({ snapshot, rank: this.rank, cause: this.cause, frame, colorMode })
  }

  draw() {
    this.frame++
    if (this.vfx && this.screen != 'paused') this.vfx.update()
    paintScreen(this.render())
  }
}

const main = async () => {
  const { args, error } = parseCli(process.argv.slice(2))
  if (error) { process.stderr.write(`${error}\n${USAGE}\n`); process.exitCode = 2; return }
  if (args.help) { out(`${USAGE}\n`); return }
  if (args.demo) return runDemo(args)
  if (!process.stdin.isTTY || !process.stdout.isTTY) { process.stderr.write(`interactive mode needs a TTY; try --demo\n`); process.exitCode = 1; return }
  const store = await new ScoreStore(args.store ? { filePath: args.store } : {}).load()
  await new App({ store, colorMode: args.color, stageId: args.stage, seed: args.seed }).start()
}

process.on('exit', leaveScreen)
process.on('SIGINT', () => process.exit(130))
process.on('SIGTERM', () => process.exit(143))
main().catch((error) => { leaveScreen(); process.stderr.write(`${stripAnsi(error.stack ?? error)}\n`); process.exitCode = 1 })
