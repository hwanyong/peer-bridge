// 멀티 플레이 서버(network.md 5절 · 6절 · 7절). 게임을 돌리지 않고 틱마다 플레이어별 시뮬레이션 조작 값을 모아 보낸다.
// 한 연결에서 잘못이 생기면 그 연결만 끊고 서버는 계속 돈다. 받은 바이트는 형식 검사만 거치고 실행하지 않는다.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:net'
import { performance } from 'node:perf_hooks'
import { emptySimControls, encodeSimControls, mergeSimControls } from '../game/sim-controls.mjs'
import {
  HASH_INTERVAL,
  LIMITS,
  PROTOCOL_VERSION,
  SEED_MAX,
  computeProof,
  createLineReader,
  encodeMessage,
  isHex64,
  isValidName,
  parseClientMessage,
} from './protocol.mjs'

const TICKS_PER_SECOND = 60n
const NS_PER_SECOND = 1_000_000_000n
const CLOCK_WAKE_MS = 5
const MAX_CATCHUP_TICKS = 10
const HOUSEKEEPING_MS = 1000
const NONCE_BYTES = 16
// reject 를 보낸 뒤 상대가 닫지 않아도 이만큼 뒤에는 소켓을 없앤다
const REJECT_LINGER_MS = 1000

const authedConnections = (server) => [...server.connections.values()].filter((conn) => conn.authed)

// 로비 인원: 인증했고 지금 판의 플레이어가 아닌 연결(로비 상태면 전부, 판 중이면 대기)
const lobbyConnections = (server) => authedConnections(server).filter((conn) => conn.slot == null)

const lobbyList = (server) => lobbyConnections(server).map((conn) => ({ id: conn.id, name: conn.name }))

const playerOf = (server, conn) => (server.match && conn.slot != null ? server.match.players[conn.slot] : null)

const activePlayers = (match) => match.players.filter((player) => !player.left)

const send = (server, conn, line) => {
  if (conn.closed || conn.socket.destroyed) return
  conn.socket.write(line)
  conn.sentBytes += Buffer.byteLength(line)
  if (conn.socket.writableLength > LIMITS.writeBacklogBytes) closeConnection(server, conn, 'slow')
}

const sendAll = (server, conns, message) => {
  const line = encodeMessage(message)
  for (const conn of conns) send(server, conn, line)
}

const broadcastRoster = (server) => {
  const list = lobbyList(server)
  sendAll(server, lobbyConnections(server), { type: 'roster', list, state: server.state })
}

// 인증 전에 끊긴 것은 이유와 상관없이 그 주소의 실패로 센다(7절). 1분에 5번이면 5분 막는다
const recordFailure = (server, address) => {
  const now = performance.now()
  const recent = (server.failures.get(address) ?? []).filter((at) => now - at < LIMITS.failureWindowMs)
  recent.push(now)
  if (recent.length < LIMITS.failureLimit) {
    server.failures.set(address, recent)
    return
  }
  server.failures.delete(address)
  server.bans.set(address, now + LIMITS.banMs)
  server.log({ kind: 'auth', ok: false, reason: 'ban', address, minutes: LIMITS.banMs / 60000 })
}

// finalLine 이 있으면(reject) 그 줄을 보낸 뒤 닫는다
const closeConnection = (server, conn, reason, finalLine = null) => {
  if (conn.closed) return
  conn.closed = true
  clearTimeout(conn.authTimer)
  server.connections.delete(conn.id)
  server.log({ kind: 'close', id: conn.id, reason })
  if (finalLine && !conn.socket.destroyed) {
    conn.socket.end(finalLine)
    setTimeout(() => conn.socket.destroy(), REJECT_LINGER_MS).unref()
  } else {
    conn.socket.destroy()
  }
  if (!conn.authed) {
    recordFailure(server, conn.address)
    return
  }
  const player = playerOf(server, conn)
  if (player) {
    leavePlayer(server, player)
    return
  }
  broadcastRoster(server)
}

const endMatch = (server, reason) => {
  const { match } = server
  if (!match) return
  clearInterval(server.clockTimer)
  server.clockTimer = null
  server.match = null
  server.state = 'lobby'
  for (const player of match.players) player.conn.slot = null
  server.log({ kind: 'lobby', reason, t: match.tick })
  sendAll(server, authedConnections(server), { type: 'lobby', reason, t: match.tick })
  broadcastRoster(server)
}

const checkOverComplete = (server) => {
  const { match } = server
  if (!match || match.stopT == null) return
  if (activePlayers(match).every((player) => player.overT == match.stopT)) endMatch(server, 'over')
}

// 다르면 desync 로 판을 끝내고 true
const compareHashes = (server, t, entry) => {
  const values = new Set(entry.values())
  if (values.size <= 1) return false
  server.log({ kind: 'desync', t, hashes: [...entry].map(([slot, h]) => ({ slot, h })) })
  endMatch(server, 'desync')
  return true
}

// 남은 플레이어 모두에게서 받은 t 까지 비교한다. 비교 대기가 위 끝을 넘으면 가장 오래된 것을 받은 값만으로 비교한다
const resolveHashes = (server) => {
  const { match } = server
  if (!match) return
  const active = activePlayers(match)
  const pending = [...match.hashes.keys()].sort((a, b) => a - b)
  if (pending.length == 0) return
  let until = -1
  for (const t of pending) {
    const entry = match.hashes.get(t)
    if (active.every((player) => entry.has(player.slot))) until = t
  }
  if (pending.length > LIMITS.pendingHashes) until = Math.max(until, pending[0])
  for (const t of pending) {
    if (t > until) return
    const entry = match.hashes.get(t)
    match.hashes.delete(t)
    match.lastHashT = t
    if (compareHashes(server, t, entry)) return
  }
}

const leavePlayer = (server, player) => {
  const { match } = server
  player.left = true
  player.conn.slot = null
  match.leave.push(player.slot)
  server.log({ kind: 'leave', id: player.conn.id, slot: player.slot, t: match.tick })
  broadcastRoster(server)
  if (activePlayers(match).length == 0) {
    endMatch(server, 'empty')
    return
  }
  resolveHashes(server)
  checkOverComplete(server)
}

// 틱에 넣은 누름(OR) · switchTo 를 비운다. 이동 · 조준 · fire 는 다음 input 까지 그대로 간다(4절 서버 합치기 열)
const releasePresses = (controls) => {
  controls.firePressed = false
  controls.reload = false
  controls.dash = false
  controls.throwRelease = false
  controls.switchTo = null
}

const emitTick = (server, match) => {
  if (match.stopT != null && match.tick >= match.stopT) return
  match.tick += 1
  const message = {
    type: 'tick',
    t: match.tick,
    c: match.players.map((player) => (!player.left && player.pending ? encodeSimControls(player.pending) : null)),
  }
  if (match.leave.length > 0) {
    message.l = match.leave
    match.leave = []
  }
  for (const player of match.players) if (player.pending) releasePresses(player.pending)
  sendAll(server, activePlayers(match).map((player) => player.conn), message)
}

// 5ms 마다 깨어나 밀린 틱을 낸다. 10틱보다 많이 밀렸으면 10틱만 내고 시계를 지금으로 맞춘다(서버가 멈췄던 시간은 게임에서 빠진다)
const runClock = (server) => {
  const { match } = server
  if (!match) return
  try {
    const now = process.hrtime.bigint()
    const due = Number(((now - match.clockStart) * TICKS_PER_SECOND) / NS_PER_SECOND)
    const behind = due - match.clockTicks
    const count = Math.min(behind, MAX_CATCHUP_TICKS)
    for (let i = 0; i < count; i++) emitTick(server, match)
    if (behind > MAX_CATCHUP_TICKS) {
      match.clockStart = now
      match.clockTicks = 0
    } else {
      match.clockTicks += count
    }
    if (match.firstOverAt != null && performance.now() - match.firstOverAt >= LIMITS.overWaitMs) endMatch(server, 'over')
  } catch (error) {
    server.log({ kind: 'error', where: 'clock', message: String(error?.stack ?? error) })
  }
}

const startMatch = (server) => {
  const { config } = server
  const lobby = authedConnections(server)
  const players = lobby.slice(0, config.maxPlayers).map((conn, slot) => {
    conn.slot = slot
    return { slot, conn, name: conn.name, pending: null, left: false, overT: null }
  })
  const seed = config.seed ?? randomInt(1, SEED_MAX + 1)
  const { wave, god, noSpawn, give } = config.options
  const options = { wave, god, noSpawn, give: [...give] }
  const roster = players.map((player) => ({ slot: player.slot, name: player.name }))
  server.state = 'running'
  server.match = {
    players,
    tick: 0,
    leave: [],
    stopT: null,
    firstOverAt: null,
    hashes: new Map(),
    lastHashT: 0,
    clockStart: process.hrtime.bigint(),
    clockTicks: 0,
  }
  server.log({ kind: 'start', seed, players: players.length, waiting: lobby.length - players.length })
  for (const conn of lobby) {
    send(server, conn, encodeMessage({ type: 'start', seed, options, roster, slot: conn.slot }))
  }
  server.clockTimer = setInterval(() => runClock(server), CLOCK_WAKE_MS)
}

const handleHello = (server, conn, hello) => {
  const { config } = server
  const reject = (reason, fields = {}) => {
    server.log({ kind: 'auth', ok: false, id: conn.id, reason, ...fields })
    closeConnection(server, conn, 'reject', encodeMessage({ type: 'reject', reason }))
  }
  if (hello.v != PROTOCOL_VERSION) return reject('version')
  if (hello.build != config.build) return reject('build')
  // 길이가 다르면 timingSafeEqual 이 예외를 내므로 16진 64자인지 먼저 본다
  if (!isHex64(hello.proof)) return reject('auth')
  const expected = computeProof(config.key, conn.nonce, hello.v, hello.build, hello.name)
  if (!timingSafeEqual(Buffer.from(hello.proof, 'hex'), Buffer.from(expected, 'hex'))) return reject('auth')
  // 거절한 이름은 원래 값 대신 바이트 길이만 적는다(JSON.stringify 는 C1 제어 문자를 escape 하지 않는다)
  const nameBytes = Buffer.byteLength(hello.name)
  if (!isValidName(hello.name)) return reject('name', { nameBytes })
  const authed = authedConnections(server)
  if (authed.some((other) => other.name == hello.name)) return reject('name', { nameBytes, duplicate: true })
  if (authed.length >= LIMITS.authedConnections) return reject('full')
  conn.authed = true
  conn.name = hello.name
  clearTimeout(conn.authTimer)
  server.log({ kind: 'auth', ok: true, id: conn.id, name: conn.name })
  send(server, conn, encodeMessage({ type: 'welcome', id: conn.id, state: server.state, roster: lobbyList(server) }))
  broadcastRoster(server)
}

const handleInput = (server, conn, controls) => {
  const player = playerOf(server, conn)
  // 로비 · 대기에서 온 input 은 판 끝과 겹친 경합이라 버린다
  if (!player) return
  if (!player.pending) player.pending = emptySimControls()
  mergeSimControls(player.pending, controls)
}

const handleOver = (server, conn, t) => {
  const player = playerOf(server, conn)
  if (!player) return
  const { match } = server
  if (t > match.tick || player.overT != null) return closeConnection(server, conn, 'input')
  player.overT = t
  if (match.stopT == null) {
    match.stopT = t
    match.firstOverAt = performance.now()
  }
  server.log({ kind: 'over', id: conn.id, slot: player.slot, t })
  checkOverComplete(server)
}

const handleHash = (server, conn, t, h) => {
  const player = playerOf(server, conn)
  if (!player) return
  const { match } = server
  if (t % HASH_INTERVAL != 0 || t > match.tick || t <= match.lastHashT) return closeConnection(server, conn, 'input')
  const entry = match.hashes.get(t) ?? new Map()
  if (entry.has(player.slot)) return closeConnection(server, conn, 'input')
  entry.set(player.slot, h)
  match.hashes.set(t, entry)
  resolveHashes(server)
}

const takeToken = (conn, now) => {
  conn.tokens = Math.min(LIMITS.rateBurst, conn.tokens + ((now - conn.tokenTime) / 1000) * LIMITS.ratePerSecond)
  conn.tokenTime = now
  if (conn.tokens < 1) return false
  conn.tokens -= 1
  return true
}

const handleLine = (server, conn, line) => {
  const now = performance.now()
  if (!takeToken(conn, now)) return closeConnection(server, conn, 'rate')
  conn.lastReceived = now
  const { message, error } = parseClientMessage(line)
  if (error) return closeConnection(server, conn, error)
  const { type } = message
  // 생길 수 없는 차례(인증 전에 hello 아닌 것, hello 두 번)는 끊는다
  if (!conn.authed) {
    if (type != 'hello') return closeConnection(server, conn, 'state')
    return handleHello(server, conn, message)
  }
  if (type == 'hello') return closeConnection(server, conn, 'state')
  if (type == 'start') {
    // running 중 start 는 두 사람이 거의 같이 Enter 를 누른 경합이라 버린다
    if (server.state == 'lobby') startMatch(server)
    return
  }
  if (type == 'input') return handleInput(server, conn, message.controls)
  if (type == 'over') return handleOver(server, conn, message.t)
  if (type == 'hash') return handleHash(server, conn, message.t, message.h)
}

const handleData = (server, conn, chunk) => {
  if (conn.closed) return
  try {
    const { lines, error } = conn.reader.push(chunk)
    for (const line of lines) {
      if (conn.closed) return
      handleLine(server, conn, line)
    }
    if (error) closeConnection(server, conn, error)
  } catch (error) {
    // 메시지 처리의 예외는 그 연결만 끊는다(7절)
    server.log({ kind: 'error', where: 'message', id: conn.id, message: String(error?.stack ?? error) })
    closeConnection(server, conn, 'error')
  }
}

const acceptConnection = (server, socket) => {
  const address = socket.remoteAddress ?? ''
  const now = performance.now()
  socket.on('error', () => socket.destroy())
  const banUntil = server.bans.get(address)
  if (banUntil != null && banUntil > now) {
    server.log({ kind: 'close', address, reason: 'ban' })
    socket.destroy()
    return
  }
  const pending = [...server.connections.values()].filter((conn) => !conn.authed)
  if (pending.filter((conn) => conn.address == address).length >= LIMITS.pendingPerAddress) {
    server.log({ kind: 'close', address, reason: 'pending' })
    socket.destroy()
    recordFailure(server, address)
    return
  }
  // 가득 찼으면 가장 오래된 인증 전 연결을 끊고 새 연결을 받는다(Map 은 넣은 차례 = 연결 차례)
  if (pending.length >= LIMITS.pendingConnections) closeConnection(server, pending[0], 'pending')
  const conn = {
    id: server.nextId,
    socket,
    address,
    authed: false,
    closed: false,
    name: null,
    slot: null,
    reader: createLineReader(LIMITS.clientLineBytes),
    tokens: LIMITS.rateBurst,
    tokenTime: now,
    lastReceived: now,
    sentBytes: 0,
    sentReported: 0,
    nonce: randomBytes(NONCE_BYTES).toString('hex'),
    authTimer: null,
  }
  server.nextId += 1
  server.connections.set(conn.id, conn)
  server.log({ kind: 'connect', id: conn.id, address })
  socket.setNoDelay(true)
  socket.removeAllListeners('error')
  socket.on('error', () => closeConnection(server, conn, 'error'))
  socket.on('data', (chunk) => handleData(server, conn, chunk))
  socket.on('end', () => closeConnection(server, conn, 'eof'))
  socket.on('close', () => closeConnection(server, conn, 'eof'))
  conn.authTimer = setTimeout(() => closeConnection(server, conn, 'timeout'), LIMITS.authTimeoutMs)
  send(server, conn, encodeMessage({ type: 'challenge', v: PROTOCOL_VERSION, nonce: conn.nonce }))
}

// 1초마다: 무응답 연결 끊기, 지난 차단 · 실패 기록 지우기, 연결별 보낸 바이트(stats)
const housekeeping = (server) => {
  const now = performance.now()
  for (const conn of [...server.connections.values()]) {
    if (conn.authed && now - conn.lastReceived > LIMITS.idleMs) closeConnection(server, conn, 'idle')
  }
  for (const [address, until] of server.bans) if (until <= now) server.bans.delete(address)
  for (const [address, list] of server.failures) {
    if (list.every((at) => now - at >= LIMITS.failureWindowMs)) server.failures.delete(address)
  }
  if (server.connections.size == 0) return
  const conns = [...server.connections.values()].map((conn) => {
    const sent = conn.sentBytes - conn.sentReported
    conn.sentReported = conn.sentBytes
    return { id: conn.id, sent }
  })
  server.log({ kind: 'stats', conns })
}

// config: { port, bind, maxPlayers, seed(null 이면 판마다 randomInt), options: { wave, god, noSpawn, give }, key, build, log }
export const startServer = (config) => {
  const server = {
    config,
    log: config.log,
    state: 'lobby',
    connections: new Map(),
    nextId: 1,
    failures: new Map(),
    bans: new Map(),
    match: null,
    clockTimer: null,
  }
  const listener = createServer((socket) => acceptConnection(server, socket))
  return new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(config.port, config.bind, () => {
      listener.off('error', reject)
      listener.on('error', (error) => server.log({ kind: 'error', where: 'listener', message: error.message }))
      const { address, port } = listener.address()
      server.log({ kind: 'listen', address, port })
      setInterval(() => housekeeping(server), HOUSEKEEPING_MS)
      resolve()
    })
  })
}
