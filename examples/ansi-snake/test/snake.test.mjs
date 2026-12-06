import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STAGES, getStage } from '../src/stages.mjs'
import { ITEM_TYPES, pickItemType } from '../src/items.mjs'
import { SnakeEngine, createRng } from '../src/engine.mjs'
import { ScoreStore } from '../src/store.mjs'
import { VfxEngine } from '../src/vfx.mjs'
import { renderGameFrame } from '../src/renderer.mjs'
import * as screens from '../src/screens.mjs'
import { stripAnsi, visualWidth } from '../src/ansi.mjs'

const BIN = fileURLToPath(new URL('../bin/ansi-snake.mjs', import.meta.url))
const placeItem = (engine, type, dx = 1) => {
  const head = engine.snake[0]
  engine.item = { x: head.x + dx, y: head.y, type, expiresAt: Infinity }
}

test('5 stages with valid layout and start cells', () => {
  assert.deepEqual(STAGES.map((s) => s.name), ['Neon Meadow', 'Twin Pillars', 'Portal Labyrinth', 'Magma Crossfire', 'Cyber Core'])
  for (const stage of STAGES) {
    assert.equal(getStage(stage.id), stage)
    for (const o of stage.obstacles) assert.ok(o.x >= 0 && o.y >= 0 && o.x + o.w <= stage.width && o.y + o.h <= stage.height)
    const engine = new SnakeEngine({ stageId: stage.id, seed: 1 })
    for (const seg of engine.snake) assert.equal(engine.isWall(seg), false, `stage ${stage.id} start overlaps a wall`)
  }
  assert.ok(getStage(3).portals.length > 0 && getStage(4).hazards.length > 0)
})

test('5 item types and stage-gated weighted picking', () => {
  assert.deepEqual(Object.keys(ITEM_TYPES), ['apple', 'golden_star', 'turbo_chili', 'frost_berry', 'shield_gem'])
  const rng = createRng(7)
  const seen = (stageId) => new Set(Array.from({ length: 2000 }, () => pickItemType(rng, stageId).id))
  assert.deepEqual([...seen(1)].sort(), ['apple', 'golden_star'])
  assert.equal(seen(5).size, 5)
})

test('autopilot clears every stage with a fixed seed', () => {
  for (const stage of STAGES) {
    const engine = new SnakeEngine({ stageId: stage.id, seed: 42 })
    const types = new Set()
    for (let i = 0; i < 2000 && engine.alive && !engine.cleared; i++) {
      engine.queueDir(engine.chooseAutoDir())
      for (const ev of engine.step()) types.add(ev.type)
    }
    assert.ok(engine.cleared && types.has('stage_clear'), `stage ${stage.id} not cleared`)
  }
})

test('combo multiplies points; effects change tick speed', () => {
  const engine = new SnakeEngine({ stageId: 2, seed: 1 })
  placeItem(engine, 'apple')
  assert.deepEqual(engine.step().map((e) => e.type), ['eat'])
  placeItem(engine, 'turbo_chili')
  const events = engine.step()
  assert.deepEqual(events.find((e) => e.type == 'combo'), { type: 'combo', combo: 2, multiplier: 2 })
  assert.equal(events.find((e) => e.type == 'eat').points, ITEM_TYPES.turbo_chili.points * 2)
  assert.ok(engine.getEffectiveTickMs() < engine.stage.tickMs)
  assert.equal(engine.queueDir('left'), false, 'reverse direction must be rejected')
})

test('portal teleports, shield absorbs one hit, then collision', () => {
  const portal = new SnakeEngine({ stageId: 3, seed: 1 })
  Object.assign(portal, { item: null, dir: 'right', snake: [{ x: 1, y: 2 }, { x: 0, y: 2 }, { x: 0, y: 3 }] })
  assert.equal(portal.step()[0].type, 'portal')
  assert.deepEqual(portal.snake[0], { x: 27, y: 15 })

  const engine = new SnakeEngine({ stageId: 1, seed: 1 })
  Object.assign(engine, { item: null, shield: 1 })
  const types = []
  for (let i = 0; i < 40 && engine.alive; i++) types.push(...engine.step().map((e) => `${e.type}:${e.cause}`))
  assert.deepEqual(types, ['shield_break:wall', 'collision:wall'])
})

test('VFX: burst particles, popups, colour wave, rainbow, shake and flash', () => {
  const engine = new SnakeEngine({ stageId: 1, seed: 1 })
  engine.grow = 6
  for (let i = 0; i < 6; i++) engine.step()
  const snapshot = engine.getSnapshot()
  const palette = snapshot.stage.palette
  const vfx = new VfxEngine({ rng: createRng(3) })
  const resting = vfx.getSegmentColor(2, snapshot.snake.length, palette)
  vfx.handleEvents([{ type: 'eat', item: 'apple', points: 10, x: 5, y: 5 }, { type: 'combo', combo: 3, multiplier: 3 }], snapshot)
  assert.ok(vfx.particles.length >= 16)
  assert.deepEqual(vfx.popups.map((p) => p.text), ['+10', 'COMBO x3!'])
  vfx.update()
  assert.notDeepEqual(vfx.getSegmentColor(2, snapshot.snake.length, palette), resting, 'wave must light segment 2')
  vfx.handleEvents([{ type: 'eat', item: 'golden_star', points: 50, x: 5, y: 5 }], snapshot)
  assert.equal(vfx.wave.rainbow, true)
  vfx.handleEvents([{ type: 'collision', cause: 'wall', x: 0, y: 0 }], snapshot)
  assert.notDeepEqual(vfx.getBorderColor(palette.border), [57, 255, 20])
  assert.ok(Array.from({ length: 10 }, () => vfx.getShakeOffset()).some((o) => o.x || o.y))
  for (let i = 0; i < 60; i++) vfx.update()
  assert.deepEqual(vfx.getStats(), { frame: 61, particles: 0, popups: 0, wave: false, flash: false, shake: false })
  const quiet = new VfxEngine({ particles: false, colorWave: false })
  quiet.handleEvents([{ type: 'eat', item: 'apple', points: 10, x: 5, y: 5 }], snapshot)
  assert.equal(quiet.particles.length + Number(Boolean(quiet.wave)), 0)
})

test('ScoreStore persists scores, options and unlocks', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ansi-snake-'))
  const filePath = join(dir, 'nested', 'scores.json')
  const store = await new ScoreStore({ filePath }).load()
  for (let i = 1; i <= 12; i++) store.addScore({ name: `P${i}`, score: i * 10, stageId: 1 })
  assert.equal(store.addScore({ name: 'TOP', score: 999, stageId: 5 }), 1)
  assert.equal(store.addScore({ name: 'LOW', score: 1, stageId: 1 }), 0)
  store.setOptions({ speed: 1.5 })
  store.unlockStage(4)
  store.unlockStage(2)
  await store.save()
  const reloaded = await new ScoreStore({ filePath }).load()
  assert.equal(reloaded.getHighScores().length, 10)
  assert.equal(reloaded.getHighScores()[0].name, 'TOP')
  assert.equal(reloaded.getOptions().speed, 1.5)
  assert.equal(reloaded.getUnlockedStage(), 4)
  await rm(dir, { recursive: true, force: true })
})

test('screens and renderer produce aligned output', () => {
  const snapshot = new SnakeEngine({ stageId: 5, seed: 2 }).getSnapshot()
  const frame = renderGameFrame({ snapshot, vfx: new VfxEngine(), colorMode: 'truecolor' })
  const board = frame.split('\n').slice(2, 2 + snapshot.stage.height + 2)
  assert.equal(new Set(board.map(visualWidth)).size, 1)
  assert.match(stripAnsi(frame), /STAGE 5 · Cyber Core/)
  assert.doesNotMatch(renderGameFrame({ snapshot, colorMode: 'mono' }), /\x1b\[(38|48);/)
  const texts = [
    [screens.renderMainMenu(), 'Stage Select'],
    [screens.renderStageSelect({ stages: STAGES, unlocked: 2 }), '(locked)'],
    [screens.renderHighScores({ scores: [{ name: 'AI', score: 120, stageId: 2 }] }), 'AI'],
    [screens.renderControls(), 'toggle autopilot'],
    [screens.renderOptions({ options: { speed: 1, colorWave: true, particles: true, autoPilot: false } }), 'Color waves'],
    [screens.renderPauseOverlay({ baseFrame: frame }), 'PAUSED'],
    [screens.renderStageClear({ snapshot, nextStageId: null }), 'STAGE CLEAR'],
    [screens.renderGameOver({ snapshot, rank: 1, cause: 'self' }), 'NEW HIGH SCORE  #1'],
  ]
  for (const [text, expected] of texts) assert.ok(stripAnsi(text).includes(expected), expected)
})

test('--demo CLI runs headless and reports the result', () => {
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' })
  const demo = run('--demo', '400', '--seed', '42', '--color', 'mono')
  assert.equal(demo.status, 0, demo.stderr)
  assert.match(demo.stdout, /DEMO ticks=\d+ stage=5 score=\d+ result=all_clear/)
  assert.match(run('--demo', '20', '--stage', '3').stdout, /DEMO ticks=20 stage=3 .*result=running/)
  assert.equal(run('--color', 'rainbow').status, 2)
})
