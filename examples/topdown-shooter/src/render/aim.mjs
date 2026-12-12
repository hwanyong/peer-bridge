// 레티클 · 레이저 조준선 · 수류탄과 로켓 미리보기(aim.md 2절 ~ 4절).
// 화면 칸은 worldToScreen 으로만 구한다(world.md 4절, D-42). 미리보기의 끝점은 실제 비행과 같은
// ballistics.mjs 의 함수로 계산한다. 그래서 놓기 직전에 그린 `*` 칸이 실제 폭발 칸과 같다.

import { MOVING_SPREAD, WEAPONS } from '../data/weapons.mjs'
import { clamp } from '../core/vec.mjs'
import { GRENADE_BLAST, predictGrenade, predictRocket } from '../game/ballistics.mjs'
import { toSimControls } from '../game/sim-controls.mjs'
import { hostilesOf, localPlayer } from '../game/teams.mjs'
import { add, ramp, scale } from '../term/color.mjs'
import { raycast, lineOfSight } from '../world/map.mjs'
import { screenToWorld, worldToScreen } from '../world/camera.mjs'
import { glyph } from './glyphs.mjs'
import { inView, lineCells } from './view.mjs'

const DEG = Math.PI / 180
const RETICLE_COLOR = 0xffffff
const RETICLE_TARGET_COLOR = 0xff3030
const RETICLE_OUT_OF_RANGE_COLOR = 0x808080
const RETICLE_TARGET_RANGE = 1.2
const SPREAD_COLOR = 0xc0c0c0
const MAX_SPREAD_CELLS = 6
const LASER_RGB = 0xff2020
const LASER_TINT = 0.12
const RAIL_TINT = 0.3
const ARC_COLORS = [0xffffff, 0xffe040, 0xff8020]
const ARC_HIGH_Z = 2
const ARC_HIGH_ADD = 0x303030
const BOUNCE_COLOR = 0xff9020
const IMPACT_COLOR = 0xff2020
const FUSE_TEXT_COLOR = 0xff8080
const NO_GRENADE_COLOR = 0xc0c0c0
const RING_COLOR = 0xff5020
const RING_INNER = 0.6
const RING_OUTER = 0.4
const RING_TINT_RGB = 0xff3010
const RING_TINT = 0.15
const RING_BLINK_RATE = 10
const TARGET_TINT_RGB = 0xff0000
const TARGET_TINT = 0.45
const ROCKET_PATH_COLOR = 0xa05010

// 칸 위에 레이저 · 궤적 글자를 그려도 되는 바닥 글자(빈칸 포함). 개체 · 벽 글자는 덮지 않는다.
const isBareFloor = (game, ch) => ch == ' ' || glyph(game, 'floor').includes(ch)

const put = (game, screen, sx, sy, ch, fg) => {
  if (inView(game, sx, sy)) screen.put(sx, sy, ch, fg)
}

const tint = (game, screen, sx, sy, rgb, amount) => {
  if (inView(game, sx, sy)) screen.tint(sx, sy, rgb, amount)
}

// 0 · 180도 `─`, 45 · 225도 `╲`, 90 · 270도 `│`, 135 · 315도 `╱`(render.md 2절 gunDir)
const dirGlyph = (game, angle) => glyph(game, 'gunDir')[(((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4)]

const sameCell = (a, b) => a.sx == b.sx && a.sy == b.sy

// 총구 칸을 뺀 선분의 칸들
const segmentCells = (game, x0, y0, x1, y1) => {
  const a = worldToScreen(game, x0, y0)
  const b = worldToScreen(game, x1, y1)
  return lineCells(a.sx, a.sy, b.sx, b.sy).slice(1)
}

const reticleColor = (game, spec, aimDist) => {
  const { controls } = game
  if (aimDist > spec.range) return RETICLE_OUT_OF_RANGE_COLOR
  const near = game.enemies.some(
    (e) => e.alive && Math.hypot(e.x - controls.aimX, e.y - controls.aimY) <= RETICLE_TARGET_RANGE,
  )
  return near ? RETICLE_TARGET_COLOR : RETICLE_COLOR
}

const drawReticle = (game, screen, spec, at, aimDist) => {
  const loadout = localPlayer(game).weapons
  if (loadout.reloading > 0) {
    const spinner = glyph(game, 'spinner')
    const done = 1 - loadout.reloading / spec.reload
    const i = clamp(Math.floor(done * spinner.length), 0, spinner.length - 1)
    put(game, screen, at.sx, at.sy, spinner[i], RETICLE_COLOR)
    return
  }
  put(game, screen, at.sx, at.sy, glyph(game, 'reticle'), reticleColor(game, spec, aimDist))
}

// 퍼짐 괄호. 사격(weapons.mjs)과 같은 이동 판정(MOVING_SPREAD)을 쓴다.
const drawSpread = (game, screen, spec, at, aimDist) => {
  const player = localPlayer(game)
  const moving = Math.hypot(player.vx, player.vy) > MOVING_SPREAD.minSpeed
  const spread = spec.spreadDeg * DEG * (moving ? MOVING_SPREAD.factor : 1)
  const w = clamp(Math.round(aimDist * Math.tan(spread / 2)), 0, MAX_SPREAD_CELLS)
  put(game, screen, at.sx - 1 - w, at.sy, glyph(game, 'spreadL'), SPREAD_COLOR)
  put(game, screen, at.sx + 1 + w, at.sy, glyph(game, 'spreadR'), SPREAD_COLOR)
}

// 총구에서 조준점(또는 그 앞의 벽)까지 배경만 붉게 한다.
const drawLaser = (game, screen) => {
  const { controls } = game
  const player = localPlayer(game)
  const end = raycast(game.map, player.x, player.y, controls.aimX, controls.aimY)
  for (const c of segmentCells(game, player.x, player.y, end.x, end.y)) tint(game, screen, c.x, c.y, LASER_RGB, LASER_TINT)
}

// 저격소총: 사거리 끝(또는 벽)까지 `·` 빨강. 바닥이 아닌 칸은 글자를 두고 배경만 붉게 한다.
const drawRailLine = (game, screen, spec) => {
  const player = localPlayer(game)
  const x1 = player.x + Math.cos(player.angle) * spec.range
  const y1 = player.y + Math.sin(player.angle) * spec.range
  const end = raycast(game.map, player.x, player.y, x1, y1)
  const ch = glyph(game, 'laser')
  for (const c of segmentCells(game, player.x, player.y, end.x, end.y)) {
    if (!inView(game, c.x, c.y)) continue
    if (isBareFloor(game, screen.get(c.x, c.y).ch)) screen.put(c.x, c.y, ch, LASER_RGB)
    screen.tint(c.x, c.y, LASER_RGB, RAIL_TINT)
  }
}

// 폭발 반경 원과 피해 예상 대상(aim.md 3절 · 4절). 수류탄과 로켓이 함께 쓴다.
const drawBlast = (game, screen, x, y) => {
  const r = GRENADE_BLAST.radius
  const center = worldToScreen(game, x, y)
  const ringColor = scale(RING_COLOR, 0.75 + 0.25 * Math.sin(game.time * RING_BLINK_RATE))
  const ch = glyph(game, 'arc')
  const spanX = Math.ceil(r + RING_OUTER) + 1
  const spanY = Math.ceil((r + RING_OUTER) / 2) + 1
  for (let sy = center.sy - spanY; sy <= center.sy + spanY; sy++) {
    for (let sx = center.sx - spanX; sx <= center.sx + spanX; sx++) {
      if (!inView(game, sx, sy)) continue
      const w = screenToWorld(game, sx, sy)
      const d = Math.hypot(w.x - x, w.y - y)
      if (d < r) screen.tint(sx, sy, RING_TINT_RGB, RING_TINT)
      if (d < r - RING_INNER || d > r + RING_OUTER) continue
      // 원 위의 개체 · 벽 글자는 덮지 않고 배경만 원 색으로 섞는다. 덮으면 원 위의 적이 보이지 않는다
      if (isBareFloor(game, screen.get(sx, sy).ch)) screen.put(sx, sy, ch, ringColor)
      else screen.tint(sx, sy, ringColor, RING_TINT)
    }
  }
  // 피해 예상 대상은 이 터미널의 플레이어의 상대 편(gameplay.md 10절)
  for (const e of hostilesOf(game, localPlayer(game).team)) {
    if (Math.hypot(e.x - x, e.y - y) >= r) continue
    if (!lineOfSight(game.map, x, y, e.x, e.y)) continue
    const at = worldToScreen(game, e.x, e.y)
    tint(game, screen, at.sx, at.sy, TARGET_TINT_RGB, TARGET_TINT)
  }
}

const drawGrenadePreview = (game, screen, at) => {
  const { map } = game
  const player = localPlayer(game)
  if (player.weapons.grenades <= 0) {
    if (inView(game, at.sx + 2, at.sy)) screen.text(at.sx + 2, at.sy, '수류탄 없음', NO_GRENADE_COLOR)
    return
  }
  // 던지는 쪽(ordnance.mjs)은 1/16 로 맞춘 시뮬레이션 조작 값의 조준점을 쓰므로 미리보기도 같은 값으로 계산한다(D-81).
  // 프레임마다 한 번만 계산한다
  const aim = toSimControls(game.controls)
  const pred = predictGrenade(map, player.x, player.y, aim.aimX, aim.aimY)
  drawBlast(game, screen, pred.endX, pred.endY)
  const origin = worldToScreen(game, player.x, player.y)
  const arc = glyph(game, 'arc')
  for (const p of pred.points) {
    const c = worldToScreen(game, p.x, p.y)
    if (sameCell(c, origin)) continue
    const color = ramp(ARC_COLORS, p.t / pred.fuse)
    put(game, screen, c.sx, c.sy, arc, p.z > ARC_HIGH_Z ? add(color, ARC_HIGH_ADD) : color)
  }
  for (const b of pred.bounces) {
    const c = worldToScreen(game, b.x, b.y)
    put(game, screen, c.sx, c.sy, glyph(game, 'bounceMark'), BOUNCE_COLOR)
  }
  const end = worldToScreen(game, pred.endX, pred.endY)
  put(game, screen, end.sx, end.sy, glyph(game, 'impactMark'), IMPACT_COLOR)
  if (inView(game, end.sx + 2, end.sy)) screen.text(end.sx + 2, end.sy, `${pred.fuse.toFixed(1)}s`, FUSE_TEXT_COLOR)
}

const drawRocketPreview = (game, screen) => {
  const player = localPlayer(game)
  const pred = predictRocket(game, player, player.angle)
  drawBlast(game, screen, pred.endX, pred.endY)
  const ch = dirGlyph(game, player.angle)
  for (const c of segmentCells(game, player.x, player.y, pred.endX, pred.endY)) {
    if (!inView(game, c.x, c.y)) continue
    if (isBareFloor(game, screen.get(c.x, c.y).ch)) screen.put(c.x, c.y, ch, ROCKET_PATH_COLOR)
  }
}

export const drawAim = (game, screen) => {
  const { status, controls } = game
  const player = localPlayer(game)
  if (status != 'playing' || !player.alive) return
  const spec = WEAPONS.byId.get(player.weapons.current)
  const at = worldToScreen(game, controls.aimX, controls.aimY)
  const aimDist = Math.hypot(controls.aimX - player.x, controls.aimY - player.y)
  if (!controls.throwAiming) {
    if (spec.kind == 'rocket') drawRocketPreview(game, screen)
    else if (spec.kind == 'rail') drawRailLine(game, screen, spec)
    else drawLaser(game, screen)
    drawSpread(game, screen, spec, at, aimDist)
  }
  drawReticle(game, screen, spec, at, aimDist)
  // 터지는 지점 `*` 이 레티클 칸과 겹치면 `*` 를 보인다(T9-2 가 find 로 읽는다)
  if (controls.throwAiming) drawGrenadePreview(game, screen, at)
}
