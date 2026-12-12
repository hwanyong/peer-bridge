// 글자표(render.md 2절). 기본 글자와 --ascii 짝을 함께 둔다.
// 여러 글자를 가진 이름(floor · grass · water · rubble · shade · gunDir · spinner)은 문자열 하나에 이어 두고,
// 쓰는 쪽이 무늬 · 방향 · 진행으로 그 안의 한 글자를 고른다. 모두 BMP 글자라 str[i] 로 고를 수 있다.

const GLYPHS = {
  wall: ['█', '#'],
  wallShade: ['▓', '#'],
  brick: ['▒', '='],
  crate: ['▤', 'x'],
  barrel: ['0', '0'],
  sandbag: ['◠', 'n'],
  floor: ['· ', '. '],
  grass: [',"\'', ',"\''],
  water: ['~≈', '~'],
  rubble: [':;', ':'],
  shade: ['█▓▒░ ', '#%+-. '],
  dot: ['·', '.'],
  bullet: ['•', '*'],
  trail: ['·', '.'],
  player: ['@', '@'],
  corpse: ['%', '%'],
  // 0 · 180도, 45 · 225도, 90 · 270도, 135 · 315도 차례(아래가 +y)
  gunDir: ['─╲│╱', '-\\|/'],
  spinner: ['◜◝◞◟', '|/-\\'],
  hpFull: ['█', '#'],
  hpEmpty: ['░', '-'],
  reticle: ['+', '+'],
  spreadL: ['[', '['],
  spreadR: [']', ']'],
  laser: ['·', '.'],
  arc: ['·', '.'],
  bounceMark: ['x', 'x'],
  impactMark: ['*', '*'],
  grenade: ['o', 'o'],
  shadow: ['.', '.'],
  pickupWeapon: ['!', '!'],
  pickupHealth: ['+', '+'],
  pickupArmor: [']', ']'],
  pickupGrenade: ['o', 'o'],
  grenadeFull: ['●', 'o'],
  grenadeEmpty: ['○', '-'],
  boxTL: ['┌', '+'],
  boxTR: ['┐', '+'],
  boxBL: ['└', '+'],
  boxBR: ['┘', '+'],
  boxH: ['─', '-'],
  boxV: ['│', '|'],
  minimapWall: ['▒', '#'],
  minimapDot: ['•', '*'],
  barFull: ['█', '#'],
  barEmpty: ['░', '-'],
  // 연속 처치 배수(HUD 점수 옆 · 처치 알림 text)
  times: ['×', 'x'],
}

// 표에 없는 이름은 예외로 막는다. undefined 를 그리면 화면에 'undefined' 가 찍히거나 칸이 비기 때문이다.
export const glyph = (game, name) => {
  const pair = GLYPHS[name]
  if (!pair) throw new Error(`글자표에 없는 이름: ${name}`)
  return pair[game.caps.ascii ? 1 : 0]
}
