// 시체 → 픽업 → 적 → 플레이어 → 탄환 → 수류탄 · 로켓 그리기(render.md 3절).
// 편 표시(D-64): 개체 칸의 배경이 편(mark)을, 글자색이 개체(플레이어 slot · 적 종류)를 나타낸다.
// 탄 · 로켓의 머리 칸 배경은 이 터미널의 플레이어(localPlayer)의 상대 편일 때만 칠한다. 「상대 편인가」는 game/teams.mjs 의 isHostile 이 정한다.
// 화면 칸은 worldToScreen 으로만 구한다. camera.x 를 직접 빼면 바닥과 한 칸 어긋난다(world.md 4절, D-42).

import { ENEMIES } from '../data/enemies.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { isHostile, localPlayer, memberColor, teamOf } from '../game/teams.mjs'
import { weaponLabel } from '../game/weapons.mjs'
import { mix, scale } from '../term/color.mjs'
import { textWidth } from '../term/width.mjs'
import { worldToScreen } from '../world/camera.mjs'
import { glyph } from './glyphs.mjs'
import { inView } from './view.mjs'

const WHITE = 0xffffff
// 구르는 중의 글자색: slot 색을 흰색 쪽으로 섞는 비율
const DASH_LIGHTEN = 0.6
const CORPSE_DARK_AFTER = 20
const CORPSE_DARK_SCALE = 0.55
const TRAIL_SCALES = [0.6, 0.35]
const GRENADE_COLOR = 0xc8c8a8
const GRENADE_ALERT_COLOR = 0xff2020
const GRENADE_ALERT_SECONDS = 0.5
const GRENADE_BLINK_RATE = 10
const SHADOW_COLOR = 0x484848
const TICKS_PER_SECOND = 60
// 픽업 배경은 0.6초 주기로 밝았다 어두워진다. 사라지기 5초 전부터 깜박인다.
const PICKUP_PULSE_SECONDS = 0.6
const PICKUP_BG_MIN = 0.12
const PICKUP_BG_MAX = 0.4
const PICKUP_EXPIRE_WARN = 5
const PICKUP_BLINK_RATE = 4
const PICKUP_LABEL_RANGE = 12
const PICKUP_LABEL_SCALE = 0.55
// 맵의 회복 · 방어구 · 수류탄 픽업 글자와 색. 도움말(ui/screens.mjs)의 견본도 이 표를 읽는다
export const PICKUP_ITEMS = {
  health: { name: 'pickupHealth', color: 0x40d040 },
  armor: { name: 'pickupArmor', color: 0x60c8ff },
  grenade: { name: 'pickupGrenade', color: 0x9a9a30 },
}

// 각도를 45도 구간으로 나눈 차례(0 = 오른쪽, 아래가 +y). gunDir 글자와 옆 칸을 함께 정한다.
const OCTANT_STEPS = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
]
const octantOf = (angle) => (((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8)

const dirGlyph = (game, angle) => glyph(game, 'gunDir')[octantOf(angle) % 4]

const putWorld = (game, screen, x, y, ch, fg, bg) => {
  const { sx, sy } = worldToScreen(game, x, y)
  if (!inView(game, sx, sy)) return
  screen.put(sx, sy, ch, fg, bg)
}

// 조준 방향 옆 칸에 무기 방향 글자
const drawGun = (game, screen, entity, color) => {
  const { sx, sy } = worldToScreen(game, entity.x, entity.y)
  const [dx, dy] = OCTANT_STEPS[octantOf(entity.angle)]
  if (!inView(game, sx + dx, sy + dy)) return
  screen.put(sx + dx, sy + dy, dirGlyph(game, entity.angle), color)
}

const drawCorpses = (game, screen) => {
  for (const c of game.corpses) {
    const old = game.time - c.time > CORPSE_DARK_AFTER
    putWorld(game, screen, c.x, c.y, c.glyph, old ? scale(c.color, CORPSE_DARK_SCALE) : c.color)
  }
}

const pickupLook = (game, p) => {
  if (p.item == 'weapon') {
    const spec = WEAPONS.byId.get(p.weapon)
    return { ch: glyph(game, 'pickupWeapon'), color: spec.color, label: weaponLabel(spec) }
  }
  const item = PICKUP_ITEMS[p.item]
  return { ch: glyph(game, item.name), color: item.color, label: null }
}

const drawPickups = (game, screen) => {
  const { time } = game
  const player = localPlayer(game)
  const pulse = 0.5 + 0.5 * Math.sin((time / PICKUP_PULSE_SECONDS) * Math.PI * 2)
  const bgScale = PICKUP_BG_MIN + (PICKUP_BG_MAX - PICKUP_BG_MIN) * pulse
  const blinkOff = Math.floor(time * PICKUP_BLINK_RATE) % 2 == 1
  for (const p of game.pickups) {
    if (p.until - time < PICKUP_EXPIRE_WARN && blinkOff) continue
    const look = pickupLook(game, p)
    const { sx, sy } = worldToScreen(game, p.x, p.y)
    if (!inView(game, sx, sy)) continue
    screen.put(sx, sy, look.ch, look.color, scale(look.color, bgScale))
    if (!look.label || Math.hypot(p.x - player.x, p.y - player.y) > PICKUP_LABEL_RANGE) continue
    const x0 = sx - Math.floor(textWidth(look.label) / 2)
    if (inView(game, x0, sy - 1)) screen.text(x0, sy - 1, look.label, scale(look.color, PICKUP_LABEL_SCALE))
  }
}

const drawEnemies = (game, screen) => {
  for (const enemy of game.enemies) {
    if (!enemy.alive) continue
    const data = ENEMIES.byId.get(enemy.type)
    if (!data) throw new Error(`적 수치 표에 없는 type: ${enemy.type}`)
    const flash = enemy.hitFlash > 0
    putWorld(game, screen, enemy.x, enemy.y, data.glyph, flash ? WHITE : data.color, teamOf(enemy.team).mark)
    // 근접 적(돌격병)은 무기가 없어 방향 글자를 그리지 않는다
    if (!data.weapon) continue
    const gunColor = WEAPONS.byId.get(data.weapon.id)?.color ?? data.color
    drawGun(game, screen, enemy, flash ? WHITE : gunColor)
  }
}

// 이름은 플레이어가 2명 이상일 때 플레이어 칸 위 줄 가운데에 slot 색으로. 이름은 서버 · 클라이언트가
// 글자 규칙(network.md 7절)을 검사한 것이므로 그대로 쓴다.
// 앞서 그린 이름과 같은 줄에서 칸이 겹치면 한 줄씩 더 위로 올린다. 출발 위치가 2단위 간격이라 판 시작에
// 플레이어가 모여 있어도 이름이 서로 덮지 않는다. 인원 수만큼 올려도 자리가 없으면 위 줄에 그린다.
const drawName = (game, screen, player, color, placed) => {
  if (game.players.length < 2 || player.name == '') return
  const { sx, sy } = worldToScreen(game, player.x, player.y)
  const width = textWidth(player.name)
  const x0 = sx - Math.floor(width / 2)
  const overlaps = (row) => placed.some((p) => p.row == row && x0 < p.x1 && p.x0 < x0 + width)
  let row = sy - 1
  for (let lift = 0; lift < game.players.length && overlaps(row); lift++) row -= 1
  if (overlaps(row)) row = sy - 1
  placed.push({ row, x0, x1: x0 + width })
  if (inView(game, x0, row)) screen.text(x0, row, player.name, color)
}

// 살아 있고 빠지지 않은 플레이어 모두(빠지면 alive 도 false 다). 이름은 모든 플레이어의 몸 · 총 방향 글자를
// 그린 뒤에 그려, 옆 플레이어의 총 방향 글자가 이름을 덮지 않게 한다
const drawPlayers = (game, screen) => {
  const shown = game.players.filter((player) => player.alive && !player.left)
  for (const player of shown) {
    const base = memberColor(player)
    const color = player.hitFlash > 0 ? WHITE : player.dashTime > 0 ? mix(base, WHITE, DASH_LIGHTEN) : base
    putWorld(game, screen, player.x, player.y, glyph(game, 'player'), color, teamOf(player.team).mark)
    drawGun(game, screen, player, WEAPONS.byId.get(player.weapons.current).color)
  }
  const placed = []
  for (const player of shown) drawName(game, screen, player, memberColor(player), placed)
}

// 탄 · 로켓 머리 칸의 배경. 이 터미널의 플레이어를 맞힐 수 있는 상대 편의 것만 그 편의 mark 로 칠한다
const threatMark = (game, team) => (isHostile(localPlayer(game).team, team) ? teamOf(team).mark : undefined)

// 머리 칸과 겹치지 않는 꼬리 칸을 최근 위치부터 2칸까지 점점 어둡게. 꼬리 칸은 배경을 칠하지 않는다
const drawBullets = (game, screen) => {
  const head = glyph(game, 'bullet')
  const tail = glyph(game, 'trail')
  for (const p of game.projectiles) {
    if (p.kind != 'bullet') continue
    const at = worldToScreen(game, p.x, p.y)
    let drawn = 0
    let last = at
    for (let i = p.trail.length - 1; i >= 0 && drawn < TRAIL_SCALES.length; i--) {
      const cell = worldToScreen(game, p.trail[i].x, p.trail[i].y)
      if (cell.sx == last.sx && cell.sy == last.sy) continue
      if (inView(game, cell.sx, cell.sy)) screen.put(cell.sx, cell.sy, tail, scale(p.color, TRAIL_SCALES[drawn]))
      last = cell
      drawn += 1
    }
    if (inView(game, at.sx, at.sy)) screen.put(at.sx, at.sy, head, p.color, threatMark(game, p.team))
  }
}

// 수류탄은 바닥 위치에 그림자, 높이만큼 위에 몸체(aim.md 5절, effects.md 5절 「수류탄 비행 중」)
const drawGrenade = (game, screen, g) => {
  putWorld(game, screen, g.x, g.y, glyph(game, 'shadow'), SHADOW_COLOR)
  const fuse = g.ticksLeft / TICKS_PER_SECOND
  const alert = fuse < GRENADE_ALERT_SECONDS && Math.floor(game.time * GRENADE_BLINK_RATE) % 2 == 0
  putWorld(game, screen, g.x, g.y - g.z * 0.5, glyph(game, 'grenade'), alert ? GRENADE_ALERT_COLOR : GRENADE_COLOR)
}

const drawOrdnance = (game, screen) => {
  for (const o of game.ordnance) {
    if (o.kind == 'grenade') drawGrenade(game, screen, o)
    else putWorld(game, screen, o.x, o.y, dirGlyph(game, o.angle), teamOf(o.team).shot, threatMark(game, o.team))
  }
}

export const drawEntities = (game, screen) => {
  drawCorpses(game, screen)
  drawPickups(game, screen)
  drawEnemies(game, screen)
  drawPlayers(game, screen)
  drawBullets(game, screen)
  drawOrdnance(game, screen)
}
