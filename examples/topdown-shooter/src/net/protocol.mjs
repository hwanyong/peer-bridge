// 선로 형식(network.md 5절)과 보안 위 끝(7절). 서버(src/net/server.mjs)와 클라이언트(k19)가 같이 쓴다.
// 받은 바이트는 JSON.parse 와 아래 형식 검사만 거친다. 받은 객체를 펼치거나 넘기지 않고 쓸 값을 새 객체에 옮긴다.

import { createHmac, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import { WEAPONS } from '../data/weapons.mjs'
import { decodeSimControls } from '../game/sim-controls.mjs'

export const PROTOCOL_VERSION = 1

export const LIMITS = {
  clientLineBytes: 512,
  serverLineBytes: 65536,
  ratePerSecond: 150,
  rateBurst: 150,
  authedConnections: 8,
  pendingConnections: 32,
  pendingPerAddress: 2,
  authTimeoutMs: 5000,
  idleMs: 15000,
  failureWindowMs: 60000,
  failureLimit: 5,
  banMs: 300000,
  writeBacklogBytes: 1024 * 1024,
  // 클라이언트가 받아 두고 아직 돌리지 않은 틱(10초)
  queuedTicks: 600,
  pendingHashes: 4,
  overWaitMs: 10000,
}

export const HASH_INTERVAL = 120
export const MAX_PLAYERS = 4
export const MIN_PASSWORD_BYTES = 12
export const WAVE_MAX = 99
export const GIVE_MAX = 9
export const SEED_MAX = 2 ** 31 - 1

const SCRYPT_SALT = 'peer-bridge-demo-shooter/1'
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 }
const KEY_BYTES = 32
const NAME_PATTERN = /^[가-힣A-Za-z0-9_-]{1,12}$/
const HEX64 = /^[0-9a-f]{64}$/
const HEX32 = /^[0-9a-f]{32}$/
const HEX8 = /^[0-9a-f]{8}$/
const NEWLINE = 0x0a

// 이름은 다른 사람의 터미널에 그려진다. 제어 문자 · ESC 가 들어가면 그 터미널을 조작할 수 있다
export const isValidName = (name) => typeof name == 'string' && NAME_PATTERN.test(name)

export const isHex64 = (text) => typeof text == 'string' && HEX64.test(text)

const scryptAsync = promisify(scrypt)

export const deriveKey = (password) => scryptAsync(password, SCRYPT_SALT, KEY_BYTES, SCRYPT_PARAMS)

// nonce · v · build · name 을 함께 묶어, 가운데서 이름이나 판을 바꾸면 proof 가 틀리게 한다
export const computeProof = (key, nonce, v, build, name) =>
  createHmac('sha256', key).update(`${nonce}\n${v}\n${build}\n${name}`).digest('hex')

export const encodeMessage = (message) => `${JSON.stringify(message)}\n`

// 받은 Buffer 를 0x0A 로 나눈다. 줄 길이는 줄바꿈 전에 쌓인 버퍼를 포함해 바이트로 센다.
// push 는 { lines, error } 를 낸다. error 는 'line'(위 끝 넘음) · 'format'(틀린 UTF-8) · null
export const createLineReader = (maxBytes) => {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let partial = Buffer.alloc(0)
  const push = (chunk) => {
    const data = partial.length == 0 ? chunk : Buffer.concat([partial, chunk])
    const lines = []
    let start = 0
    let end = data.indexOf(NEWLINE, start)
    while (end >= 0) {
      if (end - start > maxBytes) return { lines, error: 'line' }
      try {
        lines.push(decoder.decode(data.subarray(start, end)))
      } catch {
        return { lines, error: 'format' }
      }
      start = end + 1
      end = data.indexOf(NEWLINE, start)
    }
    if (data.length - start > maxBytes) return { lines, error: 'line' }
    partial = Buffer.from(data.subarray(start))
    return { lines, error: null }
  }
  return { push }
}

const parseObject = (line) => {
  let value
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (value == null || typeof value != 'object' || Array.isArray(value)) return null
  return value
}

// Object.keys 의 개수와 이름을 표와 정확히 비교한다. __proto__ 같은 키도 「표에 없는 키」로 걸린다
const hasExactKeys = (value, keys) => {
  const actual = Object.keys(value)
  return actual.length == keys.length && keys.every((key) => actual.includes(key))
}

const isNonNegativeInteger = (value) => Number.isInteger(value) && value >= 0

const CLIENT_KEYS = {
  hello: ['type', 'v', 'build', 'name', 'proof'],
  input: ['type', 'c'],
  start: ['type'],
  over: ['type', 't'],
  hash: ['type', 't', 'h'],
  ping: ['type'],
}

// 클라이언트 → 서버 한 줄. { message } 또는 { error: 'format' | 'input' }.
// hello 의 v · build · proof · name 값 판정은 reject 이유가 따로 있어 서버가 한다
export const parseClientMessage = (line) => {
  const value = parseObject(line)
  if (!value || typeof value.type != 'string' || !Object.hasOwn(CLIENT_KEYS, value.type)) return { error: 'format' }
  const { type } = value
  if (!hasExactKeys(value, CLIENT_KEYS[type])) return { error: 'format' }
  if (type == 'hello') {
    const { v, build, name, proof } = value
    if (!Number.isInteger(v) || typeof build != 'string' || typeof name != 'string' || typeof proof != 'string') {
      return { error: 'format' }
    }
    return { message: { type, v, build, name, proof } }
  }
  if (type == 'input') {
    const controls = decodeSimControls(value.c)
    if (!controls) return { error: 'input' }
    return { message: { type, controls } }
  }
  if (type == 'over') {
    if (!isNonNegativeInteger(value.t)) return { error: 'format' }
    return { message: { type, t: value.t } }
  }
  if (type == 'hash') {
    if (!isNonNegativeInteger(value.t) || typeof value.h != 'string' || !HEX8.test(value.h)) return { error: 'format' }
    return { message: { type, t: value.t, h: value.h } }
  }
  return { message: { type } }
}

const SERVER_KEYS = {
  challenge: ['type', 'v', 'nonce'],
  welcome: ['type', 'id', 'state', 'roster'],
  reject: ['type', 'reason'],
  roster: ['type', 'list', 'state'],
  start: ['type', 'seed', 'options', 'roster', 'slot'],
  tick: ['type', 't', 'c'],
  lobby: ['type', 'reason', 't'],
}
const OPTION_KEYS = ['wave', 'god', 'noSpawn', 'give']
const SERVER_STATES = ['lobby', 'running']
const REJECT_REASONS = ['version', 'build', 'auth', 'name', 'full']
const LOBBY_REASONS = ['over', 'desync', 'empty']

const isPositiveInteger = (value) => Number.isInteger(value) && value >= 1

// roster · welcome 의 [{ id, name }]. 인원 위 끝은 인증한 연결 수
const copyConnectionList = (list) => {
  if (!Array.isArray(list) || list.length > LIMITS.authedConnections) return null
  const copy = []
  for (const entry of list) {
    if (entry == null || typeof entry != 'object' || !hasExactKeys(entry, ['id', 'name'])) return null
    if (!isPositiveInteger(entry.id) || !isValidName(entry.name)) return null
    copy.push({ id: entry.id, name: entry.name })
  }
  return copy
}

// start 의 [{ slot, name }]. 1 ~ 4명, slot 이 0 ~ n−1 로 겹치지 않고 이어진다
const copySlotRoster = (list) => {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_PLAYERS) return null
  const copy = []
  for (const [index, entry] of list.entries()) {
    if (entry == null || typeof entry != 'object' || !hasExactKeys(entry, ['slot', 'name'])) return null
    if (entry.slot != index || !Number.isInteger(entry.slot) || !isValidName(entry.name)) return null
    copy.push({ slot: entry.slot, name: entry.name })
  }
  return copy
}

export const isValidGive = (give) =>
  Array.isArray(give) && give.length <= GIVE_MAX && give.every((id) => typeof id == 'string' && WEAPONS.byId.has(id))

const copyOptions = (options) => {
  if (options == null || typeof options != 'object' || Array.isArray(options)) return null
  if (!hasExactKeys(options, OPTION_KEYS)) return null
  const { wave, god, noSpawn, give } = options
  if (!Number.isInteger(wave) || wave < 1 || wave > WAVE_MAX) return null
  if (typeof god != 'boolean' || typeof noSpawn != 'boolean' || !isValidGive(give)) return null
  return { wave, god, noSpawn, give: [...give] }
}

const parseStart = (value) => {
  const { seed, slot } = value
  if (!Number.isInteger(seed) || seed < 1 || seed > SEED_MAX) return null
  const options = copyOptions(value.options)
  const roster = copySlotRoster(value.roster)
  if (!options || !roster) return null
  if (slot != null && !(Number.isInteger(slot) && slot >= 0 && slot < roster.length)) return null
  return { type: 'start', seed, options, roster, slot }
}

// tick 의 c 는 원소마다 null 또는 선로 배열, l 은 slot 번호 배열. 인원 · 앞 틱과의 관계는 checkTick 이 본다
const parseTick = (value) => {
  const hasLeave = Object.hasOwn(value, 'l')
  if (!hasExactKeys(value, hasLeave ? [...SERVER_KEYS.tick, 'l'] : SERVER_KEYS.tick)) return null
  if (!isPositiveInteger(value.t) || !Array.isArray(value.c) || value.c.length > MAX_PLAYERS) return null
  const controls = []
  for (const wire of value.c) {
    if (wire == null) {
      controls.push(null)
      continue
    }
    const decoded = decodeSimControls(wire)
    if (!decoded) return null
    controls.push(decoded)
  }
  let leave = []
  if (hasLeave) {
    if (!Array.isArray(value.l) || value.l.length < 1 || value.l.length > MAX_PLAYERS) return null
    if (!value.l.every((slot) => isNonNegativeInteger(slot))) return null
    leave = [...value.l]
  }
  return { type: 'tick', t: value.t, controls, leave }
}

// 서버 → 클라이언트 한 줄(5절 「클라이언트가 서버 메시지를 검사하는 규칙」). 맞으면 새 객체, 틀리면 null.
// 악의적 서버 · 가운데서 바꾼 연결을 막는 검사이므로 표에 없는 키 · 범위 밖 값은 모두 null 이다
export const parseServerMessage = (line) => {
  const value = parseObject(line)
  if (!value || typeof value.type != 'string' || !Object.hasOwn(SERVER_KEYS, value.type)) return null
  const { type } = value
  if (type == 'tick') return parseTick(value)
  if (!hasExactKeys(value, SERVER_KEYS[type])) return null
  if (type == 'challenge') {
    if (!Number.isInteger(value.v) || typeof value.nonce != 'string' || !HEX32.test(value.nonce)) return null
    return { type, v: value.v, nonce: value.nonce }
  }
  if (type == 'welcome') {
    const roster = copyConnectionList(value.roster)
    if (!isPositiveInteger(value.id) || !SERVER_STATES.includes(value.state) || !roster) return null
    return { type, id: value.id, state: value.state, roster }
  }
  if (type == 'reject') return REJECT_REASONS.includes(value.reason) ? { type, reason: value.reason } : null
  if (type == 'roster') {
    const list = copyConnectionList(value.list)
    if (!list || !SERVER_STATES.includes(value.state)) return null
    return { type, list, state: value.state }
  }
  if (type == 'start') return parseStart(value)
  if (!LOBBY_REASONS.includes(value.reason) || !isNonNegativeInteger(value.t)) return null
  return { type, reason: value.reason, t: value.t }
}

// parseServerMessage 를 지난 tick 이 지금 판과 맞는지. lastTick 은 앞 틱의 t(첫 틱 전에는 0),
// rosterSize 는 start 의 인원, leftSlots 는 이미 빠진 slot 의 Set
export const checkTick = (tick, { lastTick, rosterSize, leftSlots }) => {
  if (tick.t != lastTick + 1 || tick.controls.length != rosterSize) return false
  const seen = new Set()
  for (const slot of tick.leave) {
    if (slot >= rosterSize || leftSlots.has(slot) || seen.has(slot)) return false
    seen.add(slot)
  }
  return true
}
