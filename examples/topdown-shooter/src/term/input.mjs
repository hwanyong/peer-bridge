// 바이트열 → 키 · 마우스 · 포커스 · 질의 응답 이벤트, input 상태, 키 누름 판정(terminal.md 2절).

const ESC = 0x1b
const LEFT_BRACKET = 0x5b
const LETTER_O = 0x4f
const ESC_TIMEOUT_MS = 30
const STALE_MS = 200
const MAX_CSI_BYTES = 64

const BUTTONS = ['left', 'middle', 'right']
const ACTIONS = { 1: 'press', 2: 'repeat', 3: 'release' }
const CODE_KEYS = { 13: 'enter', 9: 'tab', 27: 'esc', 127: 'backspace', 32: 'space' }
const MODIFIER_CODE_FIRST = 57441
const MODIFIER_CODE_LAST = 57452
const CSI_KEYS = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end', P: 'f1', Q: 'f2', S: 'f4' }
const SS3_KEYS = { A: 'up', B: 'down', C: 'right', D: 'left', P: 'f1', Q: 'f2', R: 'f3', S: 'f4' }
// terminal.md 2절 「n ~ 꼴의 n → 키 이름」
const TILDE_KEYS = {
  2: 'insert', 3: 'delete', 5: 'pageUp', 6: 'pageDown', 13: 'f3', 15: 'f5', 17: 'f6', 18: 'f7',
  19: 'f8', 20: 'f9', 21: 'f10', 23: 'f11', 24: 'f12',
}
// caps lock(64) · num lock(128)을 지우고 shift(1) · alt(2) · ctrl(4) 만 본다
const MODS_MASK = 0x07

// legacy 시간 창 맞추기(terminal.md 2절)
const CHAIN_BREAK_MS = 1500
const SAMPLE_KEEP = 8
const SAMPLE_MIN = 3
const DELAY_MARGIN_MS = 60
const INTERVAL_FLOOR_MS = 60
const INTERVAL_FACTOR = 2

const MOVE_KEYS = {
  w: { axis: 'y', sign: -1 },
  up: { axis: 'y', sign: -1 },
  s: { axis: 'y', sign: 1 },
  down: { axis: 'y', sign: 1 },
  a: { axis: 'x', sign: -1 },
  left: { axis: 'x', sign: -1 },
  d: { axis: 'x', sign: 1 },
  right: { axis: 'x', sign: 1 },
}

const num = (text, fallback) => {
  const value = parseInt(text, 10)
  return Number.isNaN(value) ? fallback : value
}

const keyEvent = (key, mods = {}, action = 'press') => ({
  type: 'key',
  key,
  ctrl: mods.ctrl == true,
  alt: mods.alt == true,
  shift: mods.shift == true,
  action,
})

// "mods:event" 필드. 없으면 mods 1(수정자 없음) · event 1(누름)
const decodeModsField = (field) => {
  const [modsText, eventText] = (field ?? '').split(':')
  const bits = (num(modsText, 1) - 1) & MODS_MASK
  return {
    mods: { shift: (bits & 1) != 0, alt: (bits & 2) != 0, ctrl: (bits & 4) != 0 },
    action: ACTIONS[num(eventText, 1)] ?? 'press',
  }
}

const keyOfCode = (code) => {
  if (code >= MODIFIER_CODE_FIRST && code <= MODIFIER_CODE_LAST) return null
  if (CODE_KEYS[code]) return CODE_KEYS[code]
  if (code > 32 && code < 127) return String.fromCharCode(code).toLowerCase()
  return null
}

const mouseEvent = (fields, final) => {
  const code = num(fields[0], 0)
  const x = Math.max(0, num(fields[1], 1) - 1)
  const y = Math.max(0, num(fields[2], 1) - 1)
  const mods = { shift: (code & 4) != 0, alt: (code & 8) != 0, ctrl: (code & 16) != 0 }
  const buttonBits = code & 3
  const base = { type: 'mouse', x, y, ctrl: mods.ctrl, alt: mods.alt, shift: mods.shift }
  if ((code & 64) != 0) {
    if (final == 'm' || buttonBits > 1) return null
    return { ...base, button: buttonBits == 0 ? 'wheelUp' : 'wheelDown', action: 'press' }
  }
  const button = buttonBits == 3 ? 'none' : BUTTONS[buttonBits]
  if ((code & 32) != 0) return { ...base, button, action: 'move' }
  return { ...base, button, action: final == 'M' ? 'press' : 'release' }
}

// prefix: params 맨 앞의 < = > ? 중 하나 또는 ''. params 는 나머지(숫자 · ; · :)
const csiEvent = (prefix, params, final) => {
  const fields = params == '' ? [] : params.split(';')
  if (prefix == '<') return final == 'M' || final == 'm' ? mouseEvent(fields, final) : null
  if (prefix == '?') {
    if (final == 'u') return { type: 'kittyReply', flags: num(fields[0], 0) }
    if (final == 'c') return { type: 'da1' }
    return null
  }
  if (prefix != '') return null
  if (final == 'I' || final == 'O') return { type: 'focus', focused: final == 'I' }
  // legacy 의 수정자 + F3(ESC [ 1 ; mods R)과 모양이 같으므로 R 은 모두 cpr 로 읽는다
  if (final == 'R') return fields.length == 2 ? { type: 'cpr', row: num(fields[0], 1), col: num(fields[1], 1) } : null
  if (final == 'Z') return keyEvent('tab', { shift: true })
  const { mods, action } = decodeModsField(fields[1])
  if (final == 'u') {
    const key = keyOfCode(num((fields[0] ?? '').split(':')[0], 0))
    return key ? keyEvent(key, mods, action) : null
  }
  if (final == '~') {
    const key = TILDE_KEYS[num(fields[0], 0)]
    return key ? keyEvent(key, mods, action) : null
  }
  const key = CSI_KEYS[final]
  return key ? keyEvent(key, mods, action) : null
}

// ESC 로 시작하지 않는 바이트 하나
const plainByte = (byte) => {
  if (byte >= 0x61 && byte <= 0x7a) return keyEvent(String.fromCharCode(byte))
  if (byte >= 0x41 && byte <= 0x5a) return keyEvent(String.fromCharCode(byte + 0x20), { shift: true })
  if (byte == 0x20) return keyEvent('space')
  if (byte > 0x20 && byte < 0x7f) return keyEvent(String.fromCharCode(byte))
  if (byte == 0x0d || byte == 0x0a) return keyEvent('enter')
  if (byte == 0x09) return keyEvent('tab')
  if (byte == 0x7f || byte == 0x08) return keyEvent('backspace')
  if (byte >= 0x01 && byte <= 0x1a) return keyEvent(String.fromCharCode(0x60 + byte), { ctrl: true })
  return null
}

const skipToEsc = (bytes, from) => {
  let i = from
  while (i < bytes.length && bytes[i] != ESC) i += 1
  return i
}

// 읽은 이벤트와 아직 끝나지 않은 꼬리 바이트를 돌려준다
const readBytes = (bytes) => {
  const events = []
  const n = bytes.length
  let i = 0
  while (i < n) {
    const byte = bytes[i]
    if (byte != ESC) {
      const event = plainByte(byte)
      if (event) events.push(event)
      i += 1
      continue
    }
    if (i + 1 >= n) break
    const next = bytes[i + 1]
    if (next == LEFT_BRACKET) {
      let j = i + 2
      while (j < n && bytes[j] >= 0x20 && bytes[j] <= 0x3f) j += 1
      if (j >= n) {
        if (n - i > MAX_CSI_BYTES) i = n
        break
      }
      const final = bytes[j]
      if (final < 0x40 || final > 0x7e || j - i > MAX_CSI_BYTES) {
        i = skipToEsc(bytes, j)
        continue
      }
      const body = String.fromCharCode(...bytes.slice(i + 2, j))
      const hasPrefix = body.length > 0 && '<=>?'.includes(body[0])
      const prefix = hasPrefix ? body[0] : ''
      const params = hasPrefix ? body.slice(1) : body
      // 0x20 ~ 0x2f 중간 바이트가 든 시퀀스는 이 게임이 쓰지 않는다
      if (/^[0-9;:]*$/.test(params)) {
        const event = csiEvent(prefix, params, String.fromCharCode(final))
        if (event) events.push(event)
      }
      i = j + 1
      continue
    }
    if (next == LETTER_O) {
      if (i + 2 >= n) break
      const key = SS3_KEYS[String.fromCharCode(bytes[i + 2])]
      if (key) events.push(keyEvent(key))
      i += 3
      continue
    }
    if (next == ESC) {
      events.push(keyEvent('esc'))
      i += 1
      continue
    }
    const event = plainByte(next)
    if (event) events.push({ ...event, alt: true })
    i += 2
  }
  return { events, rest: bytes.slice(i) }
}

export const createInputParser = () => {
  let pending = []
  let pendingSince = 0
  return {
    feed: (buffer, nowMs) => {
      const combined = pending.length > 0 ? [...pending, ...buffer] : [...buffer]
      const { events, rest } = readBytes(combined)
      // 하나도 읽지 못해 꼬리가 그대로면 기다리기 시작한 시각을 유지한다
      if (rest.length > 0 && (pending.length == 0 || rest.length != combined.length)) pendingSince = nowMs
      pending = rest
      return events
    },
    // 혼자 온 ESC 는 30ms 뒤 Esc 키로 확정하고, 끝나지 않은 시퀀스는 200ms 뒤 버린다
    flush: (nowMs) => {
      if (pending.length == 0) return []
      const age = nowMs - pendingSince
      if (pending.length == 1 && pending[0] == ESC && age >= ESC_TIMEOUT_MS) {
        pending = []
        return [keyEvent('esc')]
      }
      if (age >= STALE_MS) pending = []
      return []
    },
  }
}

export const createInputState = () => ({
  mode: 'legacy',
  repeat: { delayMs: 550, intervalMs: 140, samples: { delay: [], interval: [] } },
  keys: new Map(),
  pressed: new Set(),
  mouse: { x: 0, y: 0, left: false, middle: false, right: false, moved: false, seen: false },
  mousePressed: new Set(),
  mouseReleased: new Set(),
  wheel: 0,
  focused: true,
  // 이번 틱에 포커스를 잃었는가. controls.mjs 가 읽고 비운다(일시 정지 전환)
  focusLost: false,
  // 도움말을 열기 직전의 status. controls.mjs 가 쓰고 읽는다
  helpReturn: null,
})

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 == 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// 같은 키의 입력 시각 네 개(g1 = 누름 → 둘째 입력, g2 · g3 = 그 뒤 입력 사이)로 표본을 넣는다
const learnRepeat = (input, entry) => {
  const [t0, t1, t2, t3] = entry.stamps
  const g1 = t1 - t0
  const g2 = t2 - t1
  const g3 = t3 - t2
  if (g2 >= g1 / 2 || g3 >= g1 / 2) return
  const { repeat } = input
  const { samples } = repeat
  samples.delay.push(g1)
  samples.interval.push(g2, g3)
  samples.delay.splice(0, samples.delay.length - SAMPLE_KEEP)
  samples.interval.splice(0, samples.interval.length - SAMPLE_KEEP)
  if (samples.delay.length >= SAMPLE_MIN) repeat.delayMs = Math.round(median(samples.delay) + DELAY_MARGIN_MS)
  if (samples.interval.length >= SAMPLE_MIN) {
    repeat.intervalMs = Math.max(INTERVAL_FLOOR_MS, Math.round(median(samples.interval) * INTERVAL_FACTOR))
  }
}

// 표본을 다 모은 열(입력 시각 네 개)은 다음 새 누름에서 새로 시작한다.
// 첫 반복 지연이 지금 창보다 길어 둘째 입력이 새 누름으로 읽혀도 표본이 모이도록, 모으는 중인 열은 새 누름에서 끊지 않는다
const recordStamp = (input, entry, nowMs, isRepeat) => {
  const full = entry.stamps.length >= 4
  if (entry.stamps.length == 0 || nowMs - entry.last > CHAIN_BREAK_MS || (full && !isRepeat)) entry.stamps = [nowMs]
  else if (entry.stamps.length < 4) entry.stamps.push(nowMs)
  else return
  if (entry.stamps.length == 4) learnRepeat(input, entry)
}

const ownWindowHeld = (input, entry, nowMs) => {
  if (!entry.down) return false
  const window = entry.repeats == 0 ? input.repeat.delayMs : input.repeat.intervalMs
  return nowMs - entry.last < window
}

export const isHeld = (input, key, nowMs) => {
  const entry = input.keys.get(key)
  if (!entry || !entry.down) return false
  if (input.mode == 'kitty') return true
  // 다른 축의 이동 키를 나중에 눌렀으면 그 키가 참인 동안 참, 그 키가 거짓이면 함께 거짓
  if (entry.leader) return isHeld(input, entry.leader, nowMs)
  return ownWindowHeld(input, entry, nowMs)
}

const getEntry = (input, key) => {
  const found = input.keys.get(key)
  if (found) return found
  const entry = { down: false, since: 0, last: 0, repeats: 0, stamps: [], leader: null }
  input.keys.set(key, entry)
  return entry
}

// legacy 의 새 누름이 이전 이동 키에 미치는 영향: 반대 키는 놓고, 다른 축 키는 이 키를 따라가게 한다
const retargetMoveKeys = (input, key, nowMs) => {
  const target = MOVE_KEYS[key]
  if (!target) return
  const heldBefore = new Map()
  for (const other of Object.keys(MOVE_KEYS)) heldBefore.set(other, isHeld(input, other, nowMs))
  for (const [other, move] of Object.entries(MOVE_KEYS)) {
    const entry = input.keys.get(other)
    if (other == key || !entry || !entry.down) continue
    if (move.axis != target.axis) {
      if (heldBefore.get(other)) entry.leader = key
      else entry.down = false
      continue
    }
    if (move.sign != target.sign) entry.down = false
  }
}

const applyLegacyKey = (input, key, nowMs) => {
  const entry = getEntry(input, key)
  const isRepeat = ownWindowHeld(input, entry, nowMs)
  recordStamp(input, entry, nowMs, isRepeat)
  if (isRepeat) {
    entry.repeats += 1
    entry.last = nowMs
    return
  }
  entry.down = true
  entry.since = nowMs
  entry.last = nowMs
  entry.repeats = 0
  entry.leader = null
  input.pressed.add(key)
  retargetMoveKeys(input, key, nowMs)
}

const applyKittyKey = (input, key, action, nowMs) => {
  const entry = getEntry(input, key)
  entry.last = nowMs
  if (action == 'press') {
    entry.down = true
    entry.since = nowMs
    entry.repeats = 0
    input.pressed.add(key)
    return
  }
  entry.down = true
  entry.repeats += 1
}

const applyKey = (input, event, nowMs) => {
  if (event.alt) return
  // Ctrl 이 눌린 키는 상태로 추적하지 않고 한 번의 입력으로만 낸다(예: ctrl+c)
  if (event.ctrl) {
    if (event.action == 'press') input.pressed.add(`ctrl+${event.key}`)
    return
  }
  if (event.action == 'release') {
    const entry = getEntry(input, event.key)
    entry.down = false
    entry.leader = null
    entry.last = nowMs
    return
  }
  if (input.mode == 'kitty') applyKittyKey(input, event.key, event.action, nowMs)
  else applyLegacyKey(input, event.key, nowMs)
}

const applyMouse = (input, event) => {
  const { mouse } = input
  mouse.seen = true
  mouse.x = event.x
  mouse.y = event.y
  if (event.button == 'wheelUp') {
    input.wheel -= 1
    return
  }
  if (event.button == 'wheelDown') {
    input.wheel += 1
    return
  }
  if (event.action == 'move') {
    mouse.moved = true
    return
  }
  if (event.button == 'none') return
  const down = event.action == 'press'
  mouse[event.button] = down
  const changed = down ? input.mousePressed : input.mouseReleased
  changed.add(event.button)
}

const applyFocus = (input, focused) => {
  input.focused = focused
  if (focused) return
  input.focusLost = true
  for (const entry of input.keys.values()) {
    entry.down = false
    entry.leader = null
  }
  input.mouse.left = false
  input.mouse.middle = false
  input.mouse.right = false
}

export const applyInputEvents = (input, events, nowMs) => {
  for (const event of events) {
    if (event.type == 'key') applyKey(input, event, nowMs)
    else if (event.type == 'mouse') applyMouse(input, event)
    else if (event.type == 'focus') applyFocus(input, event.focused)
  }
}
