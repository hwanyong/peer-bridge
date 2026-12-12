// 카메라 추적 · 흔들림 적용 · 화면 ↔ 월드 변환(world.md 4절).
// camera.x · camera.y 는 화면 왼쪽 위의 월드 좌표다. 그릴 때는 타일 단위로 반올림한 원점(tileOrigin)을 쓴다.
// 그러면 화면 칸 하나가 타일 하나와 어긋남 없이 겹치고, 개체 칸과 바닥 · 벽 칸이 같은 타일을 가리킨다.

import { ASPECT } from '../core/units.mjs'
import { clamp } from '../core/vec.mjs'
import { localPlayer } from '../game/teams.mjs'

const AIM_LEAD = 0.25
const FOLLOW_RATE = 8
const SHAKE_X_CELLS = 3
const SHAKE_Y_CELLS = 1

export const createCamera = () => ({ x: 0, y: 0, shakeX: 0, shakeY: 0 })

// 맵이 화면보다 작은 축은 가운데 정렬(음수 쪽으로 반 칸씩 벌어진다), 큰 축은 맵 경계에서 자른다.
const clampAxis = (value, mapSize, viewSize) => {
  const max = mapSize - viewSize
  if (max < 0) return max / 2
  return clamp(value, 0, max)
}

// 화면 왼쪽 위 칸이 가리키는 타일(타일 번호). draw · 변환이 같은 값을 쓴다.
export const tileOrigin = (camera) => ({ tx: Math.round(camera.x), ty: Math.round(camera.y / ASPECT) })

// 시간의 사인 합. game.rng 를 쓰지 않아 시드 재현성을 바꾸지 않는다.
const noise = (time, a, b, phase) => (Math.sin(time * a + phase) + Math.sin(time * b + phase * 2.3)) / 2

// 따라갈 플레이어와 그 조준점. 이 터미널의 플레이어가 살아 있으면 그 플레이어와 이 터미널의 조준점(game.controls),
// 죽었으면 살아 있는 플레이어 가운데 slot 이 가장 작은 쪽과 그 플레이어의 조준점, 아무도 없으면 null(network.md 3절 「카메라」).
const followTarget = (game) => {
  const local = localPlayer(game)
  if (local.alive) return { player: local, aimX: game.controls.aimX, aimY: game.controls.aimY }
  const other = game.players.find((p) => p.alive)
  if (!other) return null
  return { player: other, aimX: other.controls.aimX, aimY: other.controls.aimY }
}

const followPlayer = (game, dt, { player, aimX, aimY }) => {
  const { camera, map, view } = game
  const targetX = player.x + (aimX - player.x) * AIM_LEAD
  const targetY = player.y + (aimY - player.y) * AIM_LEAD
  // 화면 가운데가 목표다. 화면 높이는 view.rows × ASPECT 단위다.
  const wantX = clampAxis(targetX - view.cols / 2, map.w, view.cols)
  const wantY = clampAxis(targetY - view.rows, map.h * ASPECT, view.rows * ASPECT)
  // 첫 틱(제목에서 시작해도 게임이 돌기 전까지 game.tick 은 0)에는 따라가지 않고 바로 놓는다.
  const follow = game.tick == 0 ? 1 : 1 - Math.exp(-FOLLOW_RATE * dt)
  camera.x = clampAxis(camera.x + (wantX - camera.x) * follow, map.w, view.cols)
  camera.y = clampAxis(camera.y + (wantY - camera.y) * follow, map.h * ASPECT, view.rows * ASPECT)
}

// 따라갈 플레이어가 없으면 위치는 멈추고 흔들림만 갱신한다.
export const updateCamera = (game, dt) => {
  const { camera } = game
  const target = followTarget(game)
  if (target) followPlayer(game, dt, target)

  const s = clamp(game.fx.shake.trauma, 0, 1) ** 2
  camera.shakeX = Math.round(SHAKE_X_CELLS * s * noise(game.time, 37, 53, 0))
  camera.shakeY = Math.round(SHAKE_Y_CELLS * s * noise(game.time, 43, 61, 1.7))
}

export const worldToScreen = (game, x, y) => {
  const { camera, view } = game
  const origin = tileOrigin(camera)
  return {
    sx: view.left + Math.floor(x) - origin.tx + camera.shakeX,
    sy: view.top + Math.floor(y / ASPECT) - origin.ty + camera.shakeY,
  }
}

// 칸의 가운데를 돌려준다. worldToScreen 에 넣으면 같은 칸이 나온다.
export const screenToWorld = (game, sx, sy) => {
  const { camera, view } = game
  const origin = tileOrigin(camera)
  return {
    x: sx - view.left - camera.shakeX + origin.tx + 0.5,
    y: (sy - view.top - camera.shakeY + origin.ty + 0.5) * ASPECT,
  }
}
