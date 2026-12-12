// 게임 상태 만들기 · 다시 시작 · 처치 점수(architecture.md 3절, gameplay.md 7절).

import { readFileSync } from 'node:fs'
import { createRng } from '../core/rng.mjs'
import { ENEMIES } from '../data/enemies.mjs'
import { createDecals } from '../fx/decals.mjs'
import { createFloaters } from '../fx/floaters.mjs'
import { createLights } from '../fx/lights.mjs'
import { createParticles } from '../fx/particles.mjs'
import { glyph } from '../render/glyphs.mjs'
import { createInputState } from '../term/input.mjs'
import { createCamera } from '../world/camera.mjs'
import { loadMap } from '../world/map.mjs'
import { createPlayer } from './player.mjs'
import { localPlayer } from './teams.mjs'
import { giveWeapon } from './weapons.mjs'

const MAP_URL = new URL('../data/maps/arena.txt', import.meta.url)

// 처치 점수(gameplay.md 7절)
const COMBO_WINDOW = 2.5
const COMBO_CAP = 28
const COMBO_DIVISOR = 4
const KILL_MESSAGE_SECONDS = 3
// 단일 판의 플레이어 목록(network.md 3절)
const SOLO_ROSTER = [{ slot: 0, name: '' }]

// terminal.md 3절 표의 모든 필드. 조준점은 플레이어 위치에서 시작한다.
const createControls = (player) => ({
  moveX: 0,
  moveY: 0,
  lastMoveKeyMs: 0,
  aimX: player.x,
  aimY: player.y,
  fire: false,
  firePressed: false,
  fireBlocked: false,
  throwAiming: false,
  throwRelease: false,
  dash: false,
  reload: false,
  switchTo: null,
  grenadeMode: false,
  cheatKillAll: false,
  sandboxDigit: null,
  sandboxClick: false,
})

export const createGame = (options, view) => {
  const map = loadMap(readFileSync(MAP_URL, 'utf8'))
  const game = {
    options,
    rng: createRng(options.seed),
    time: 0,
    tick: 0,
    // --connect 판은 로비에서 시작한다. 판 시작 · 끝은 서버 메시지가 정한다(network.md 8절)
    status: options.connect ? 'lobby' : options.start ? 'playing' : 'title',
    map,
    camera: createCamera(),
    view,
    input: createInputState(),
    controls: null,
    sandbox: { digit: 0 },
    // 차례가 slot 이다. 이 터미널의 플레이어는 localPlayer(game)
    players: [],
    localSlot: options.localSlot ?? 0,
    enemies: [],
    projectiles: [],
    ordnance: [],
    pickups: [],
    corpses: [],
    pendingExplosions: [],
    fires: [],
    fx: {
      rng: createRng(options.seed + 1),
      particles: createParticles(),
      decals: createDecals(map),
      lights: createLights(),
      floaters: createFloaters(),
      shake: { trauma: 0 },
      hurt: 0,
    },
    events: [],
    stats: { score: 0, kills: 0, combo: 0, comboUntil: 0, timeAlive: 0, shotsFired: 0, shotsHit: 0 },
    wave: { number: 0, quota: 0, spawned: 0, killed: 0, state: 'rest', restUntil: 0, nextSpawnAt: 0 },
    flow: null,
    itemTimer: { nextWeaponAt: 0 },
    messages: [],
    nextId: 1,
    // kitty · ascii 는 기능 질의가 끝나면 main.mjs 가 옮겨 적는다(terminal.md 1.1절)
    caps: { kitty: false, ascii: options.ascii == 'on', mouseSeen: false, colorMode: options.color },
    // visible 은 F3(controls.mjs)이 뒤집는다. 나머지는 loop.mjs 가 실제 시간 1초마다 직전 1초 값으로 바꾼다
    debug: { visible: options.start, fps: 0, frameMs: 0, tickMs: 0, bytesPerFrame: 0, skippedFrames: 0 },
    // --log 면 main.mjs 가 createLog 결과를 넣는다
    log: null,
    // main.mjs 가 audio/sound.mjs openAudio 결과를 넣는다(audio.md 5절). node -e 확인에서는 null 이라 소리가 나지 않는다
    audio: null,
    // --connect 판이면 main.mjs 가 net/client.mjs connectToServer 결과를 넣는다. 단일 판은 null
    net: null,
  }
  for (const { slot, name } of options.roster ?? SOLO_ROSTER) game.players[slot] = createPlayer(game, slot, name)
  game.controls = createControls(localPlayer(game))
  for (const player of game.players) for (const weaponId of options.give) giveWeapon(game, player, weaponId)
  return game
}

// loop.mjs · main.mjs 가 처음 game 참조를 들고 있으므로 새 객체를 돌려주지 않고 그 객체를 덮어쓴다.
// caps · input · debug · log · audio · net 은 판을 넘어 남는다(음소거도 남는다).
// options 는 네트워크 판이 start 메시지로 새로 만든 값을 넘긴다(network.md 8절 「판 시작」). 단일 판은 지금 값 그대로다.
export const resetGame = (game, options = game.options) => {
  const { caps, input, debug, log, audio, net, ...fresh } = createGame(options, game.view)
  Object.assign(game, fresh)
}

const isComboActive = (stats, time) => stats.combo > 0 && time <= stats.comboUntil

// 지금 적용되는 연속 처치 배수. 연속이 끊겼으면 1 이다. scoreKill 과 render/hud.mjs 가 함께 쓴다(D-46).
export const comboMultiplier = (game) => {
  const { stats } = game
  if (!isComboActive(stats, game.time)) return 1
  return 1 + Math.min(stats.combo, COMBO_CAP) / COMBO_DIVISOR
}

export const scoreKill = (game, event) => {
  const enemy = ENEMIES.byId.get(event.entityType)
  if (!enemy) throw new Error(`적 수치 표에 없는 type: ${event.entityType}`)
  const { stats } = game
  stats.combo = isComboActive(stats, game.time) ? stats.combo + 1 : 1
  stats.comboUntil = game.time + COMBO_WINDOW
  const multiplier = comboMultiplier(game)
  stats.score += Math.round(enemy.score * multiplier)
  stats.kills += 1
  game.messages.push({
    text: `${enemy.name} 처치 +${enemy.score} ${glyph(game, 'times')}${multiplier}`,
    color: enemy.color,
    until: game.time + KILL_MESSAGE_SECONDS,
    slot: null,
  })
}
