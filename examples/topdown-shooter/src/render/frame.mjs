// 그리는 순서(render.md 1절). 뒤 카드는 이 파일을 고치지 않고 자기 모듈의 본문만 채운다.

import { applyLighting } from '../fx/lights.mjs'
import { countParticles, drawParticles } from '../fx/particles.mjs'
import { drawFloaters } from '../fx/floaters.mjs'
import { localPlayer } from '../game/teams.mjs'
import { drawSandbox } from '../ui/sandbox.mjs'
import { drawOverlay, drawTitle, drawTooSmall } from '../ui/screens.mjs'
import { drawAim } from './aim.mjs'
import { drawEnemyOverlays } from './enemy-overlays.mjs'
import { drawEntities } from './entities.mjs'
import { drawHud } from './hud.mjs'
import { computeView } from './view.mjs'
import { drawWorld } from './world.mjs'

const MIN_COLS = 100
const MIN_ROWS = 30
const DEBUG_FG = 0xe0e0e0
const DEBUG_LABEL_FG = 0x80c0ff
const DEBUG_BG = 0x202838

// 디버그 줄(차례 14)은 게임 화면의 아래 두 줄에 쓴다. 위 줄은 HUD · 시험장 줄, 아래 두 줄은 HUD 다.
// 뒤 카드의 확인이 이 글을 읽으므로 항목 이름과 차례를 바꾸지 않는다.
const debugLines = (game) => {
  const { debug, input, controls, caps } = game
  const player = localPlayer(game)
  const performanceLine = [
    { label: 'fps', value: `${debug.fps}` },
    { label: 'frame', value: `${debug.frameMs.toFixed(2)}ms` },
    { label: 'tick', value: `${debug.tickMs.toFixed(3)}ms` },
    { label: 'KB/f', value: (debug.bytesPerFrame / 1024).toFixed(1) },
    { label: 'skip', value: `${debug.skippedFrames}` },
    { label: '적', value: `${game.enemies.length}` },
    { label: '파티클', value: `${countParticles(game.fx.particles)}` },
  ]
  const stateLine = [
    { label: '입력', value: input.mode },
    { label: 'rep', value: `${input.repeat.delayMs}/${input.repeat.intervalMs}` },
    { label: '색', value: caps.colorMode },
    { label: 'move', value: `${controls.moveX},${controls.moveY}` },
    { label: 'aim', value: `${controls.aimX.toFixed(1)},${controls.aimY.toFixed(1)}` },
    { label: 'pos', value: `${player.x.toFixed(1)},${player.y.toFixed(1)}` },
    { label: '무기', value: player.weapons.current },
  ]
  return [performanceLine, stateLine]
}

const drawDebug = (game, screen) => {
  const { view } = game
  const lines = debugLines(game)
  lines.forEach((items, row) => {
    const y = view.top + view.rows - lines.length + row
    screen.fill(view.left, y, view.cols, 1, ' ', DEBUG_FG, DEBUG_BG)
    let x = view.left + 1
    for (const { label, value } of items) {
      x += screen.text(x, y, label, DEBUG_LABEL_FG, DEBUG_BG) + 1
      x += screen.text(x, y, value, DEBUG_FG, DEBUG_BG) + 2
    }
  })
}

export const renderFrame = (game, screen) => {
  if (screen.cols < MIN_COLS || screen.rows < MIN_ROWS) {
    drawTooSmall(game, screen)
    return
  }
  game.view = computeView(screen.cols, screen.rows)
  screen.clear()
  if (game.status == 'title') {
    drawTitle(game, screen)
    return
  }
  drawWorld(game, screen)
  drawParticles(game, screen, 'low')
  drawEntities(game, screen)
  drawEnemyOverlays(game, screen)
  drawParticles(game, screen, 'high')
  applyLighting(game, screen)
  drawFloaters(game, screen)
  drawAim(game, screen)
  drawHud(game, screen)
  drawOverlay(game, screen)
  if (game.options.sandbox) drawSandbox(game, screen)
  if (game.debug.visible) drawDebug(game, screen)
}
