// 시뮬레이션 조작 값(network.md 4절). 단일 판의 차례 1b · 서버의 합치기 · 선로 형식이 모두 이 파일을 쓴다.
// 선로 배열: [moveX, moveY, aimX16, aimY16, bits, switchCode]

const AIM_SCALE = 16
const AIM_WIRE_LIMIT = 1048576
const WIRE_LENGTH = 6
const BITS = { fire: 1, firePressed: 2, reload: 4, dash: 8, throwRelease: 16 }
const BITS_ALL = 31
const SWITCH_WORDS = ['next', 'prev', 'last']
const SWITCH_WORD_BASE = 10
const SWITCH_CODE_MAX = 12
const SLOT_MAX = 9

export const emptySimControls = () => ({
  moveX: 0,
  moveY: 0,
  aimX: 0,
  aimY: 0,
  fire: false,
  firePressed: false,
  reload: false,
  dash: false,
  throwRelease: false,
  switchTo: null,
})

const toMove = (value) => (value == 1 || value == -1 ? value : 0)

// 1/16 단위로 맞추고 선로 범위 안에 둔다. 단일 판과 네트워크 판이 같은 값을 쓰게 하려는 것이다(D-81)
const toAim = (value) => {
  if (!Number.isFinite(value)) return 0
  const wire = Math.max(-AIM_WIRE_LIMIT, Math.min(AIM_WIRE_LIMIT, Math.round(value * AIM_SCALE)))
  return wire / AIM_SCALE
}

const isSwitchValue = (value) =>
  SWITCH_WORDS.includes(value) || (Number.isInteger(value) && value >= 1 && value <= SLOT_MAX)

export const toSimControls = (local) => ({
  moveX: toMove(local.moveX),
  moveY: toMove(local.moveY),
  aimX: toAim(local.aimX),
  aimY: toAim(local.aimY),
  fire: local.fire == true,
  firePressed: local.firePressed == true,
  reload: local.reload == true,
  dash: local.dash == true,
  throwRelease: local.throwRelease == true,
  switchTo: isSwitchValue(local.switchTo) ? local.switchTo : null,
})

const switchCode = (value) => {
  if (value == null) return 0
  const word = SWITCH_WORDS.indexOf(value)
  return word >= 0 ? SWITCH_WORD_BASE + word : value
}

export const encodeSimControls = (controls) => {
  let bits = 0
  for (const [name, bit] of Object.entries(BITS)) if (controls[name]) bits |= bit
  return [
    controls.moveX,
    controls.moveY,
    Math.round(controls.aimX * AIM_SCALE),
    Math.round(controls.aimY * AIM_SCALE),
    bits,
    switchCode(controls.switchTo),
  ]
}

const inRange = (value, low, high) => Number.isInteger(value) && value >= low && value <= high

// 받은 배열은 남의 것이다. 길이 · 정수 · 범위가 하나라도 틀리면 null 을 내고, 맞으면 값을 새 객체에 옮긴다
export const decodeSimControls = (array) => {
  if (!Array.isArray(array) || array.length != WIRE_LENGTH) return null
  const [moveX, moveY, aimX, aimY, bits, code] = array
  if (!inRange(moveX, -1, 1) || !inRange(moveY, -1, 1)) return null
  if (!inRange(aimX, -AIM_WIRE_LIMIT, AIM_WIRE_LIMIT) || !inRange(aimY, -AIM_WIRE_LIMIT, AIM_WIRE_LIMIT)) return null
  if (!inRange(bits, 0, BITS_ALL) || !inRange(code, 0, SWITCH_CODE_MAX)) return null
  let switchTo = null
  if (code >= SWITCH_WORD_BASE) switchTo = SWITCH_WORDS[code - SWITCH_WORD_BASE]
  else if (code > 0) switchTo = code
  return {
    moveX,
    moveY,
    aimX: aimX / AIM_SCALE,
    aimY: aimY / AIM_SCALE,
    fire: (bits & BITS.fire) != 0,
    firePressed: (bits & BITS.firePressed) != 0,
    reload: (bits & BITS.reload) != 0,
    dash: (bits & BITS.dash) != 0,
    throwRelease: (bits & BITS.throwRelease) != 0,
    switchTo,
  }
}

// 틱 사이에 여러 번 받은 값을 합친다. 누르고 있는 값은 마지막 값, 새로 누름은 OR, switchTo 는 마지막 null 아닌 값.
// 틱에 넣은 뒤 누름 · switchTo 를 비우는 일은 틱을 내는 쪽(서버)이 한다
export const mergeSimControls = (pending, next) => {
  pending.moveX = next.moveX
  pending.moveY = next.moveY
  pending.aimX = next.aimX
  pending.aimY = next.aimY
  pending.fire = next.fire
  pending.firePressed = pending.firePressed || next.firePressed
  pending.reload = pending.reload || next.reload
  pending.dash = pending.dash || next.dash
  pending.throwRelease = pending.throwRelease || next.throwRelease
  if (next.switchTo != null) pending.switchTo = next.switchTo
  return pending
}
