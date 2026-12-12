// 위 1줄 · 아래 2줄 HUD · 미니맵 · 피격 테두리(render.md 4절). 상태를 읽기만 하고 이벤트는 읽지 않는다(architecture.md 5절 끝).

import { ASPECT } from '../core/units.mjs'
import { WEAPONS } from '../data/weapons.mjs'
import { weaponLabel } from '../game/weapons.mjs'
import { comboMultiplier } from '../game/state.mjs'
import { localPlayer, memberColor } from '../game/teams.mjs'
import { ramp } from '../term/color.mjs'
import { charWidth, textWidth } from '../term/width.mjs'
import { tileOrigin } from '../world/camera.mjs'
import { blocksMove } from '../world/map.mjs'
import { glyph } from './glyphs.mjs'

const HUD_BG = 0x10141c
const TEXT_FG = 0xd0d4dc
const LABEL_FG = 0x80c0ff
const DIM_FG = 0x505560
const WARN_FG = 0xffe040

const HP_CELLS = 20
const AR_CELLS = 10
const RELOAD_CELLS = 8
const GRENADE_SLOTS = 5
const WEAPON_SLOTS = 8
const HP_RAMP = [0xe03030, 0xe0c030, 0x40d060]
const AR_FG = 0x60c0ff
const BAR_EMPTY_FG = 0x3a404c

const MINIMAP_COLS = 30
const MINIMAP_ROWS = 10
const MINIMAP_FLOOR_BG = 0x0c0e12
const MINIMAP_WALL_FG = 0x6a6f78
const MINIMAP_ENEMY_FG = 0xff4040
const MINIMAP_PICKUP_FG = 0xffe040
const MINIMAP_FRAME_COLOR = 0x80a0ff
const MINIMAP_FRAME_AMOUNT = 0.5
const MINIMAP_WALL_RATIO = 0.2

const HURT_EDGE_CELLS = 2
const GAP_WIDE = 2
const GAP_NARROW = 1

// 폭 maxWidth 칸 안에 들어가게 뒤를 자른다. 폭 2 글자가 걸치면 그 글자를 뺀다.
const fitText = (str, maxWidth) => {
  let width = 0
  let out = ''
  for (const ch of str) {
    const w = charWidth(ch)
    if (width + w > maxWidth) break
    width += w
    out += ch
  }
  return out
}

export const formatNumber = (n) => Math.round(n).toLocaleString('en-US')

export const formatTime = (seconds) => {
  const total = Math.floor(seconds)
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

const isTestRun = (options) => options.god || options.noSpawn || options.give.length > 0 || options.wave > 1 || options.cheats

const fillBar = (game, screen, x, y, cells, ratio, fullFg, emptyGlyphName = 'barEmpty') => {
  const filled = Math.round(Math.max(0, Math.min(1, ratio)) * cells)
  const full = glyph(game, 'barFull')
  const empty = glyph(game, emptyGlyphName)
  for (let i = 0; i < cells; i++) {
    if (i < filled) screen.put(x + i, y, full, fullFg, HUD_BG)
    else screen.put(x + i, y, empty, BAR_EMPTY_FG, HUD_BG)
  }
}

// 항목을 왼쪽부터 차례로 놓는다. 항목 폭의 합이 모자라면 간격을 좁히고, 그래도 모자라면
// dropOrder 가 있는 항목을 숫자가 작은 쪽부터 뺀다(버틴 시간 → 처치 수).
const rowWidth = (items, gap) => items.reduce((sum, item) => sum + item.width, 0) + gap * (items.length - 1)

const fitRow = (items, available) => {
  if (rowWidth(items, GAP_WIDE) <= available) return { items, gap: GAP_WIDE }
  const kept = [...items]
  while (rowWidth(kept, GAP_NARROW) > available) {
    const droppable = kept.filter((item) => item.dropOrder != undefined)
    if (droppable.length == 0) break
    const victim = droppable.reduce((a, b) => (a.dropOrder < b.dropOrder ? a : b))
    kept.splice(kept.indexOf(victim), 1)
  }
  return { items: kept, gap: GAP_NARROW }
}

const drawTopRow = (game, screen) => {
  const { stats, wave, options } = game
  const player = localPlayer(game)
  const y = 0
  screen.fill(0, y, screen.cols, 1, ' ', TEXT_FG, HUD_BG)

  const hpValue = String(Math.max(0, Math.ceil(player.hp))).padStart(3)
  const arValue = String(Math.max(0, Math.ceil(player.armor))).padStart(3)
  const waveRest = wave.state == 'rest' ? ` (${Math.max(0, Math.ceil(wave.restUntil - game.time))}s)` : ''
  const waveText = `${wave.number}${waveRest}`
  const multiplier = comboMultiplier(game)
  const scoreText = formatNumber(stats.score)
  const multiplierText = multiplier > 1 ? ` ${glyph(game, 'times')}${multiplier}` : ''

  const items = [
    {
      width: 2 + 1 + HP_CELLS + 1 + 3,
      draw: (x) => {
        screen.text(x, y, 'HP', LABEL_FG, HUD_BG)
        fillBar(game, screen, x + 3, y, HP_CELLS, player.hp / player.maxHp, ramp(HP_RAMP, player.hp / player.maxHp), 'hpEmpty')
        screen.text(x + 3 + HP_CELLS + 1, y, hpValue, TEXT_FG, HUD_BG)
      },
    },
    {
      width: 2 + 1 + AR_CELLS + 1 + 3,
      draw: (x) => {
        screen.text(x, y, 'AR', LABEL_FG, HUD_BG)
        fillBar(game, screen, x + 3, y, AR_CELLS, player.armor / player.maxArmor, AR_FG)
        screen.text(x + 3 + AR_CELLS + 1, y, arValue, TEXT_FG, HUD_BG)
      },
    },
    {
      width: textWidth('웨이브 ') + textWidth(waveText),
      draw: (x) => {
        const w = screen.text(x, y, '웨이브 ', LABEL_FG, HUD_BG)
        screen.text(x + w, y, waveText, TEXT_FG, HUD_BG)
      },
    },
    {
      dropOrder: 2,
      width: textWidth('처치 ') + textWidth(String(stats.kills)),
      draw: (x) => {
        const w = screen.text(x, y, '처치 ', LABEL_FG, HUD_BG)
        screen.text(x + w, y, String(stats.kills), TEXT_FG, HUD_BG)
      },
    },
    {
      width: textWidth('점수 ') + textWidth(scoreText) + textWidth(multiplierText),
      draw: (x) => {
        let cx = x + screen.text(x, y, '점수 ', LABEL_FG, HUD_BG)
        cx += screen.text(cx, y, scoreText, TEXT_FG, HUD_BG)
        screen.text(cx, y, multiplierText, WARN_FG, HUD_BG)
      },
    },
    {
      dropOrder: 1,
      width: 5,
      draw: (x) => screen.text(x, y, formatTime(stats.timeAlive), TEXT_FG, HUD_BG),
    },
  ]

  const testWidth = isTestRun(options) ? textWidth('TEST') + 1 : 0
  const available = screen.cols - 2 - testWidth
  const { items: shown, gap } = fitRow(items, available)
  let x = 1
  for (const item of shown) {
    item.draw(x)
    x += item.width + gap
  }
  if (testWidth > 0) screen.text(screen.cols - testWidth, y, 'TEST', WARN_FG, HUD_BG)
}

const weaponInSlot = (slot) => WEAPONS.list.find((w) => w.slot == slot)

// 아래 위 줄: 무기 칸 1 ~ 8과 탄창 · 재장전. 이름이 모두 들어가지 않으면 지금 무기 말고는 번호만 쓴다.
const drawWeaponRow = (game, screen, y) => {
  const { weapons } = localPlayer(game)
  screen.fill(0, y, screen.cols, 1, ' ', TEXT_FG, HUD_BG)

  const slot = weapons.slots[weapons.current]
  const reserve = slot.reserve == Infinity ? '--' : String(slot.reserve)
  const ammoText = `${slot.mag}/${reserve}`
  const reloadWidth = weapons.reloading > 0 ? RELOAD_CELLS + 1 : 0
  const rightWidth = textWidth(ammoText) + reloadWidth
  const rightX = screen.cols - 1 - rightWidth

  const cells = []
  for (let n = 1; n <= WEAPON_SLOTS; n++) {
    const weapon = weaponInSlot(n)
    const owned = weapon != undefined && weapons.slots[weapon.id] != undefined
    cells.push({ n, weapon, owned, current: owned && weapon.id == weapons.current })
  }
  const fullWidth = (cell) => (cell.owned ? textWidth(`${cell.n} ${weaponLabel(cell.weapon)}`) : 1)
  const compactWidth = (cell) => (cell.owned && cell.current ? textWidth(`${cell.n} ${weaponLabel(cell.weapon)}`) : 1)
  const total = (widthOf) => cells.reduce((sum, cell) => sum + widthOf(cell), 0) + (cells.length - 1)
  const room = rightX - 2
  const widthOf = total(fullWidth) <= room ? fullWidth : compactWidth

  let x = 1
  for (const cell of cells) {
    const label = widthOf(cell) == 1 ? String(cell.n) : `${cell.n} ${weaponLabel(cell.weapon)}`
    const fg = cell.current ? HUD_BG : cell.owned ? TEXT_FG : DIM_FG
    const bg = cell.current ? (cell.weapon.color ?? 0xe0e0e0) : HUD_BG
    x += screen.text(x, y, label, fg, bg) + 1
  }

  let rx = rightX
  if (weapons.reloading > 0) {
    const weapon = WEAPONS.byId.get(weapons.current)
    fillBar(game, screen, rx, y, RELOAD_CELLS, 1 - weapons.reloading / weapon.reload, WARN_FG)
    rx += RELOAD_CELLS + 1
  }
  screen.text(rx, y, ammoText, TEXT_FG, HUD_BG)
}

// 아래 아래 줄: 수류탄 · 구르기 · G 모드 · 최근 처치 알림
const drawStatusRow = (game, screen, y) => {
  const { controls, messages } = game
  const player = localPlayer(game)
  screen.fill(0, y, screen.cols, 1, ' ', TEXT_FG, HUD_BG)

  const full = glyph(game, 'grenadeFull')
  const empty = glyph(game, 'grenadeEmpty')
  let x = 1
  x += screen.text(x, y, '수류탄 ', LABEL_FG, HUD_BG)
  for (let i = 0; i < GRENADE_SLOTS; i++) {
    const owned = i < player.weapons.grenades
    x += screen.text(x, y, owned ? full : empty, owned ? 0xa0a840 : DIM_FG, HUD_BG) + 1
  }
  x += 1

  x += screen.text(x, y, '구르기 ', LABEL_FG, HUD_BG)
  const dashText = player.dashCooldown > 0 ? `${player.dashCooldown.toFixed(1)}s` : '준비'
  x += screen.text(x, y, dashText, player.dashCooldown > 0 ? DIM_FG : TEXT_FG, HUD_BG) + 2

  if (controls.grenadeMode) x += screen.text(x, y, 'G 모드', WARN_FG, HUD_BG) + 2
  // 음소거 표시(audio.md 6절). backend 가 off 면 끌 소리가 없으므로 쓰지 않는다
  const { audio } = game
  if (audio?.muted && audio.backend != 'off') x += screen.text(x, y, '소리 꺼짐', DIM_FG, HUD_BG) + 2

  // slot 이 null 인 알림(처치 · 웨이브)은 모두에게, 아니면 그 slot 의 터미널에만 보인다(D-94)
  const { slot } = localPlayer(game)
  const message = messages.findLast((m) => m.until > game.time && (m.slot == null || m.slot == slot))
  if (!message) return
  const room = screen.cols - 1 - x
  if (room <= 0) return
  const text = fitText(message.text, room)
  screen.text(screen.cols - 1 - textWidth(text), y, text, message.color, HUD_BG)
}

const drawHurtBorder = (game, screen) => {
  const amount = game.fx.hurt
  if (amount <= 0) return
  const { view } = game
  const edge = HURT_EDGE_CELLS
  for (let y = view.top; y < view.top + view.rows; y++) {
    for (let x = view.left; x < view.left + view.cols; x++) {
      const inside = x >= view.left + edge && x < view.left + view.cols - edge && y >= view.top + edge && y < view.top + view.rows - edge
      if (!inside) screen.tint(x, y, 0xff0000, Math.min(1, amount))
    }
  }
}

const drawMinimap = (game, screen) => {
  const { map, view, camera } = game
  const x0 = view.left + view.cols - MINIMAP_COLS
  const y0 = view.top
  const wallGlyph = glyph(game, 'minimapWall')
  const dotGlyph = glyph(game, 'minimapDot')
  const mapRows = map.h
  const cellOfTile = (tx, ty) => ({
    cx: Math.floor((tx * MINIMAP_COLS) / map.w),
    cy: Math.floor((ty * MINIMAP_ROWS) / mapRows),
  })

  for (let cy = 0; cy < MINIMAP_ROWS; cy++) {
    const ty0 = Math.floor((cy * mapRows) / MINIMAP_ROWS)
    const ty1 = Math.floor(((cy + 1) * mapRows) / MINIMAP_ROWS)
    for (let cx = 0; cx < MINIMAP_COLS; cx++) {
      const tx0 = Math.floor((cx * map.w) / MINIMAP_COLS)
      const tx1 = Math.floor(((cx + 1) * map.w) / MINIMAP_COLS)
      let walls = 0
      for (let ty = ty0; ty < ty1; ty++) {
        for (let tx = tx0; tx < tx1; tx++) if (blocksMove(map, tx, ty)) walls++
      }
      const isWall = walls >= (tx1 - tx0) * (ty1 - ty0) * MINIMAP_WALL_RATIO
      screen.put(x0 + cx, y0 + cy, isWall ? wallGlyph : ' ', MINIMAP_WALL_FG, MINIMAP_FLOOR_BG)
    }
  }

  // 지금 화면 범위의 테두리. 글자를 바꾸지 않고 테두리 칸의 색만 밝힌다.
  const origin = tileOrigin(camera)
  const from = cellOfTile(Math.max(0, origin.tx), Math.max(0, origin.ty))
  const to = cellOfTile(Math.min(map.w - 1, origin.tx + view.cols - 1), Math.min(mapRows - 1, origin.ty + view.rows - 1))
  for (let cy = from.cy; cy <= to.cy; cy++) {
    for (let cx = from.cx; cx <= to.cx; cx++) {
      const onEdge = cx == from.cx || cx == to.cx || cy == from.cy || cy == to.cy
      if (onEdge) screen.tint(x0 + cx, y0 + cy, MINIMAP_FRAME_COLOR, MINIMAP_FRAME_AMOUNT)
    }
  }

  const mark = (x, y, fg) => {
    const { cx, cy } = cellOfTile(Math.floor(x), Math.floor(y / ASPECT))
    if (cx < 0 || cx >= MINIMAP_COLS || cy < 0 || cy >= MINIMAP_ROWS) return
    screen.put(x0 + cx, y0 + cy, dotGlyph, fg)
  }
  for (const pickup of game.pickups) {
    if (pickup.item == 'weapon') mark(pickup.x, pickup.y, MINIMAP_PICKUP_FG)
  }
  for (const enemy of game.enemies) {
    if (enemy.alive) mark(enemy.x, enemy.y, MINIMAP_ENEMY_FG)
  }
  // 플레이어는 slot 색 점으로. 빠진 플레이어는 그리지 않는다. 죽은 플레이어는 단일 판처럼 죽은 자리에 남긴다
  for (const player of game.players) {
    if (!player.left) mark(player.x, player.y, memberColor(player))
  }
}

export const drawHud = (game, screen) => {
  drawHurtBorder(game, screen)
  drawMinimap(game, screen)
  drawTopRow(game, screen)
  drawWeaponRow(game, screen, screen.rows - 2)
  drawStatusRow(game, screen, screen.rows - 1)
}
