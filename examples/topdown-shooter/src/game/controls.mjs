// 입력 상태 → 이번 틱의 조작 값, 상태 전환(terminal.md 3절 · architecture.md 6절).
// 네트워크 판(game.net)의 상태 전환은 network.md 8절 「상태 전환」을 따른다(pickNetTransition).

import { performance } from 'node:perf_hooks'
import { toggleMute } from '../audio/sound.mjs'
import { sendStart } from '../net/client.mjs'
import { isHeld } from '../term/input.mjs'
import { screenToWorld, worldToScreen } from '../world/camera.mjs'
import { resetGame } from './state.mjs'
import { localPlayer } from './teams.mjs'

const MOVE_RIGHT = ['d', 'right']
const MOVE_LEFT = ['a', 'left']
const MOVE_DOWN = ['s', 'down']
const MOVE_UP = ['w', 'up']
const MOVE_KEYS = [...MOVE_RIGHT, ...MOVE_LEFT, ...MOVE_DOWN, ...MOVE_UP]
const DIGIT = /^[0-9]$/

const pressedAny = (input, names) => names.some((name) => input.pressed.has(name))

const heldAny = (input, names, nowMs) => names.some((name) => isHeld(input, name, nowMs))

const clearTickInput = (input) => {
  input.pressed.clear()
  input.mousePressed.clear()
  input.mouseReleased.clear()
  input.wheel = 0
  input.mouse.moved = false
  input.focusLost = false
}

// 이번 틱에 일어날 상태 전환의 이름. 한 틱에 하나만 처리한다
const pickTransition = (game) => {
  const { input, status } = game
  const click = input.mousePressed.has('left')
  if (input.pressed.has('ctrl+c')) return 'quit'
  if (status == 'help') return input.pressed.size > 0 || click ? 'closeHelp' : null
  if (status == 'title' && (input.pressed.has('enter') || click)) return 'restart'
  if ((status == 'paused' || status == 'over') && input.pressed.has('r')) return 'restart'
  if (status != 'playing' && input.pressed.has('x')) return 'quit'
  if (pressedAny(input, ['h', 'f1'])) return 'openHelp'
  if (status == 'playing' && (pressedAny(input, ['p', 'esc']) || input.focusLost)) return 'pause'
  if (status == 'paused' && (pressedAny(input, ['p', 'esc']) || click)) return 'resume'
  return null
}

// 네트워크 판에서 status 는 서버 메시지(start · lobby)와 시뮬레이션(over)만 바꾼다. 로컬 입력은 끝내기 · 음소거 · F3 와
// 로비 · 판 끝 화면의 Enter(start 보내기)뿐이다. 판 중의 P · Esc · 포커스 잃음 · H · F1 · R · 클릭은 전환이 없다.
// 이 클라이언트만 일시 정지 · 도움말 · 다시 시작으로 가면 받은 틱을 건너뛰어 바로 어긋나기 때문이다
const pickNetTransition = (game) => {
  const { input, status } = game
  if (input.pressed.has('ctrl+c')) return 'quit'
  if (status != 'lobby' && status != 'over') return null
  if (pressedAny(input, ['esc', 'x'])) return 'quit'
  if (input.pressed.has('enter')) return 'requestStart'
  return null
}

const nearestVisibleEnemy = (game) => {
  const { view } = game
  const player = localPlayer(game)
  let best = null
  let bestDistance = Infinity
  for (const enemy of game.enemies) {
    if (!enemy.alive) continue
    const { sx, sy } = worldToScreen(game, enemy.x, enemy.y)
    if (sx < view.left || sx >= view.left + view.cols || sy < view.top || sy >= view.top + view.rows) continue
    const distance = (enemy.x - player.x) ** 2 + (enemy.y - player.y) ** 2
    if (distance < bestDistance) {
      best = enemy
      bestDistance = distance
    }
  }
  return best
}

const updateAim = (game) => {
  const { controls, input } = game
  if (input.mouse.seen) {
    const { x, y } = screenToWorld(game, input.mouse.x, input.mouse.y)
    controls.aimX = x
    controls.aimY = y
    return
  }
  const enemy = nearestVisibleEnemy(game)
  if (!enemy) return
  controls.aimX = enemy.x
  controls.aimY = enemy.y
}

const newestMoveKeyMs = (input) => {
  let newest = 0
  for (const key of MOVE_KEYS) newest = Math.max(newest, input.keys.get(key)?.last ?? 0)
  return newest
}

const firstDigit = (input) => {
  for (const name of input.pressed) if (DIGIT.test(name)) return name
  return null
}

const pickWeaponSwitch = (input, sandbox) => {
  const digit = firstDigit(input)
  if (!sandbox && digit != null && digit != '0') return Number(digit)
  if (input.pressed.has('q')) return 'last'
  if (input.wheel > 0) return 'next'
  if (input.wheel < 0) return 'prev'
  return null
}

// 왼쪽 단추 막음(terminal.md 3절): 놓은 틱에 풀고, 그 틱의 값은 평소대로 정한다
const releaseFireBlock = (game) => {
  const { controls, input } = game
  if (!controls.fireBlocked) return
  if (!input.mouse.left || input.mouseReleased.has('left')) controls.fireBlocked = false
}

const fillControls = (game, nowMs) => {
  const { controls, input, options } = game
  const playing = game.status == 'playing'
  const sandbox = options.sandbox
  releaseFireBlock(game)
  controls.lastMoveKeyMs = newestMoveKeyMs(input)
  updateAim(game)

  const leftHeld = input.mouse.left && !controls.fireBlocked
  const leftPressed = input.mousePressed.has('left') && !controls.fireBlocked
  if (playing && input.pressed.has('g')) controls.grenadeMode = !controls.grenadeMode
  controls.throwAiming = playing && (input.mouse.right || controls.grenadeMode)
  controls.throwRelease =
    playing && (input.mouseReleased.has('right') || (controls.grenadeMode && !sandbox && leftPressed))
  controls.moveX = 0
  controls.moveY = 0
  if (playing) {
    controls.moveX = Number(heldAny(input, MOVE_RIGHT, nowMs)) - Number(heldAny(input, MOVE_LEFT, nowMs))
    controls.moveY = Number(heldAny(input, MOVE_DOWN, nowMs)) - Number(heldAny(input, MOVE_UP, nowMs))
  }
  const canFire = playing && !sandbox && !controls.throwAiming
  controls.fire = canFire && leftHeld
  controls.firePressed = canFire && leftPressed
  controls.dash = playing && input.pressed.has('space')
  controls.reload = playing && input.pressed.has('r')
  controls.switchTo = playing ? pickWeaponSwitch(input, sandbox) : null
  controls.cheatKillAll = playing && options.cheats && input.pressed.has('f6')
  controls.sandboxDigit = playing && sandbox ? firstDigit(input) : null
  controls.sandboxClick = playing && sandbox && leftPressed
  // 수류탄을 던지면 G 모드가 끝난다
  if (controls.throwRelease) controls.grenadeMode = false
}

export const applyInput = (game) => {
  const { input } = game
  const nowMs = performance.now()
  game.caps.mouseSeen = input.mouse.seen
  if (input.pressed.has('f3')) game.debug.visible = !game.debug.visible
  // 도움말에서는 M 도 도움말을 닫기만 한다(D-69). 닫기는 pickTransition 이 고른다
  if (game.status != 'help' && input.pressed.has('m')) toggleMute(game)

  const transition = game.net ? pickNetTransition(game) : pickTransition(game)
  if (transition == 'requestStart') sendStart(game)
  if (transition == 'quit') {
    game.status = 'quit'
    clearTickInput(input)
    return
  }
  if (transition == 'restart') {
    // resetGame 이 game.controls 를 새 객체로 바꾸므로 그 앞에서 잡은 참조는 쓰지 않는다
    resetGame(game)
    game.status = 'playing'
    game.controls.fireBlocked = input.mouse.left
    clearTickInput(input)
    return
  }
  if (transition == 'openHelp') {
    input.helpReturn = game.status
    game.status = 'help'
  }
  if (transition == 'closeHelp') game.status = input.helpReturn ?? 'title'
  if (transition == 'pause') game.status = 'paused'
  if (transition == 'resume') game.status = 'playing'
  if (game.status == 'playing' && (transition == 'resume' || transition == 'closeHelp')) {
    game.controls.fireBlocked = input.mouse.left
  }

  fillControls(game, nowMs)
  clearTickInput(input)
}
