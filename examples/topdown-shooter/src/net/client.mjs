// 네트워크 클라이언트(network.md 8절 · 5절 · 9절). 터미널을 열기 전에 연결 · 인증하고(connectToServer), 터미널을 연 뒤
// attachNet 으로 game.net 에 붙인다. 받은 줄은 protocol.mjs 의 검사(5절 「클라이언트가 서버 메시지를 검사하는 규칙」)를
// 지난 값만 쓰고, 틀린 줄 · 위 끝을 넘은 줄 · 차례가 틀린 메시지 · 큐 600 초과는 연결을 끊고 화면에 알린다.
// 이 터미널의 조작도 서버가 돌려준 tick 의 값으로 시뮬레이션한다(9절). 루프(core/loop.mjs)가 큐의 틱을 돌린다.

import { connect } from 'node:net'
import { performance } from 'node:perf_hooks'
import { writeNet } from '../core/log.mjs'
import { stateHash } from '../game/digest.mjs'
import { encodeSimControls, toSimControls } from '../game/sim-controls.mjs'
import { resetGame } from '../game/state.mjs'
import { buildHash } from './build-hash.mjs'
import {
  HASH_INTERVAL,
  LIMITS,
  PROTOCOL_VERSION,
  checkTick,
  computeProof,
  createLineReader,
  deriveKey,
  encodeMessage,
  parseServerMessage,
} from './protocol.mjs'

const CONNECT_TIMEOUT_MS = 5000
// 로비 · 대기 · 판 끝 화면의 ping 간격. 서버의 무응답 위 끝은 15초다(7절)
const PING_MS = 2000
// 큐가 이 수 이하면 한 루프에 전부, 넘으면 MAX_TICKS_PER_STEP 까지 돌린다(8절). 버리지 않는다
const DRAIN_ALL_TICKS = 2
const MAX_TICKS_PER_STEP = 8

const REJECT_TEXT = {
  version: '서버와 프로토콜 판이 다르다',
  build: '서버와 코드가 다르다(빌드 hash 가 다르다)',
  auth: '암호가 틀렸다',
  name: '이 이름을 쓸 수 없다(규칙에 맞지 않거나 같은 이름이 이미 있다)',
  full: '서버의 인원이 가득 찼다',
}

const createNet = (name) => ({
  socket: null,
  reader: createLineReader(LIMITS.serverLineBytes),
  name,
  id: null,
  connected: false,
  // 끊긴 이유: eof · error · line · format · state · tick · queue
  closeReason: null,
  // 서버 상태 'lobby' · 'running'. running 인데 game.status 가 'lobby' 면 대기 중이다
  serverState: 'lobby',
  // 로비 · 대기 인원 [{ id, name }], 연결 차례
  lobby: [],
  // 지금 판. { rosterSize, lastTick, leftSlots, overSent } 또는 null
  match: null,
  // 받아 두고 아직 돌리지 않은 tick
  queue: [],
  // 화면에 알릴 것. { kind: 'desync', t } 또는 null
  notice: null,
  lastSentMs: 0,
  // --log 초 요약의 netQueue(큐 최대 길이) · netBytes(받은 바이트). core/log.mjs 가 1초마다 읽고 비운다
  queueMax: 0,
  bytes: 0,
  // 인증 뒤 attachNet 전까지 받은 줄 · 끊김 · 로그 줄. attachNet 이 처리하고 null 로 둔다
  early: { lines: [], error: null, closed: null, logRows: [] },
})

// 연결 · 인증(8절 「접속」). 실패면 { error: 사람이 읽을 이유 }, 성공이면 { net }.
// 5초 안에 welcome 을 받지 못하면 실패다. 터미널을 열기 전이라 이유는 main.mjs 가 stderr 에 쓴다.
export const connectToServer = async ({ host, port, name, password }) => {
  const key = await deriveKey(password)
  const build = buildHash()
  const net = createNet(name)
  const openedAt = performance.now()
  const error = await new Promise((resolve) => {
    let phase = 'challenge'
    const socket = connect({ host, port })
    net.socket = socket
    const finish = (reason) => {
      if (phase == 'done') return
      phase = 'done'
      clearTimeout(timer)
      resolve(reason)
    }
    const timer = setTimeout(() => finish(`${CONNECT_TIMEOUT_MS / 1000}초 안에 연결 · 인증을 마치지 못했다`), CONNECT_TIMEOUT_MS)

    const handshake = (line) => {
      const message = parseServerMessage(line)
      if (phase == 'challenge') {
        if (message?.type != 'challenge') return finish('서버가 challenge 가 아닌 메시지를 먼저 보냈다')
        if (message.v != PROTOCOL_VERSION) return finish(REJECT_TEXT.version)
        const proof = computeProof(key, message.nonce, PROTOCOL_VERSION, build, name)
        socket.write(encodeMessage({ type: 'hello', v: PROTOCOL_VERSION, build, name, proof }))
        net.lastSentMs = performance.now()
        phase = 'welcome'
        return
      }
      if (message?.type == 'reject') return finish(REJECT_TEXT[message.reason])
      if (message?.type != 'welcome') return finish('서버가 welcome · reject 가 아닌 메시지를 보냈다')
      net.id = message.id
      net.serverState = message.state
      net.lobby = message.roster
      net.connected = true
      net.early.logRows.push({ type: 'auth', ok: true, id: message.id, state: message.state })
      finish(null)
    }

    socket.on('connect', () => {
      net.early.logRows.push({ type: 'connect', port, connectMs: Math.round(performance.now() - openedAt) })
    })
    socket.on('error', (err) => {
      if (phase != 'done') finish(`연결 실패: ${err.code ?? err.message}`)
      else net.early.error ??= 'error'
    })
    socket.on('close', () => {
      if (phase != 'done') finish('인증을 마치기 전에 서버가 연결을 끊었다')
      else net.early.closed ??= 'eof'
    })
    socket.on('data', (chunk) => {
      net.bytes += chunk.length
      const { lines, error: lineError } = net.reader.push(chunk)
      for (const line of lines) {
        if (phase == 'done') net.early.lines.push(line)
        else handshake(line)
      }
      if (!lineError) return
      if (phase != 'done') finish(`서버가 보낸 줄이 틀렸다(${lineError})`)
      else net.early.error ??= lineError
    })
  })
  if (error) {
    net.socket.destroy()
    return { error }
  }
  return { net }
}

const logNet = (game, row) => {
  if (game.log) writeNet(game.log, { ms: Math.round(performance.now()), ...row })
}

const write = (net, message) => {
  if (!net.connected) return
  net.socket.write(encodeMessage(message))
  net.lastSentMs = performance.now()
}

// 서버가 끊었거나 받은 것이 틀렸다(8절 「연결 끊김」). 판 끝과 같은 화면에 알리고 Esc 로 끝낸다
const dropConnection = (game, reason) => {
  const { net } = game
  if (!net.connected) return
  net.connected = false
  net.closeReason = reason
  net.match = null
  net.queue.length = 0
  net.socket.destroy()
  if (game.status != 'quit') game.status = 'over'
  logNet(game, { type: 'close', reason })
}

// start 의 값은 parseServerMessage 가 이미 새 객체로 옮겼다. 그래도 펼치지 않고 필드마다 옮긴다.
// 화면 · 소리 인자는 이 터미널의 값을 쓰고, 시뮬레이션을 바꾸는 단일 판 전용 값(cheats · sandbox · start)은 false 다
const matchOptions = (local, start) => ({
  seed: start.seed,
  fps: local.fps,
  ascii: local.ascii,
  color: local.color,
  kitty: local.kitty,
  log: local.log,
  sound: local.sound,
  volume: local.volume,
  connect: local.connect,
  name: local.name,
  start: false,
  sandbox: false,
  cheats: false,
  wave: start.options.wave,
  god: start.options.god,
  noSpawn: start.options.noSpawn,
  give: start.options.give.map((id) => id),
  roster: start.roster.map((entry) => ({ slot: entry.slot, name: entry.name })),
  localSlot: start.slot,
})

const startMatch = (game, message) => {
  const { net } = game
  if (net.match) return dropConnection(game, 'state')
  net.serverState = 'running'
  net.notice = null
  net.queue.length = 0
  logNet(game, { type: 'start', seed: message.seed, slot: message.slot, players: message.roster.length })
  // 대기(slot null): 로비 화면에 남아 다음 판을 기다린다. 서버는 판을 시작할 때 roster 를 다시 보내지 않으므로
  // 판에 들어간 이름(로비 · 대기에서 같은 이름은 서버가 거절한다)을 이 터미널의 로비 인원에서 뺀다
  if (message.slot == null) {
    net.lobby = net.lobby.filter((entry) => !message.roster.some((player) => player.name == entry.name))
    game.status = 'lobby'
    return
  }
  resetGame(game, matchOptions(game.options, message))
  game.status = 'playing'
  game.controls.fireBlocked = game.input.mouse.left
  net.match = { rosterSize: message.roster.length, lastTick: 0, leftSlots: new Set(), overSent: false }
}

// 판 끝. 시뮬레이션이 over 가 되어 over 를 보낸 판이 'over' 로 끝나면 판 끝 화면에 남고(Enter: 다음 판), 그 밖은 로비로
const endMatch = (game, message) => {
  const { net } = game
  const finished = net.match?.overSent == true && message.reason == 'over'
  net.serverState = 'lobby'
  net.match = null
  net.queue.length = 0
  net.notice = message.reason == 'desync' ? { kind: 'desync', t: message.t } : null
  if (!finished) game.status = 'lobby'
  logNet(game, { type: 'lobby', reason: message.reason, t: message.t })
}

const receiveTick = (game, tick) => {
  const { net } = game
  const { match } = net
  if (!match) return dropConnection(game, 'state')
  if (!checkTick(tick, match)) return dropConnection(game, 'tick')
  match.lastTick = tick.t
  for (const slot of tick.leave) match.leftSlots.add(slot)
  // over 를 보낸 뒤의 틱은 돌리지 않고 버린다(8절 「끝」)
  if (match.overSent) return
  net.queue.push(tick)
  net.queueMax = Math.max(net.queueMax, net.queue.length)
  if (net.queue.length > LIMITS.queuedTicks) dropConnection(game, 'queue')
}

const handleLine = (game, line) => {
  const { net } = game
  const message = parseServerMessage(line)
  if (!message) return dropConnection(game, 'format')
  if (message.type == 'tick') return receiveTick(game, message)
  if (message.type == 'start') return startMatch(game, message)
  if (message.type == 'lobby') return endMatch(game, message)
  if (message.type == 'roster') {
    net.lobby = message.list
    net.serverState = message.state
    return
  }
  // challenge · welcome · reject 는 인증 뒤에 올 수 없다
  dropConnection(game, 'state')
}

const receive = (game, chunk) => {
  const { net } = game
  if (!net.connected) return
  net.bytes += chunk.length
  const { lines, error } = net.reader.push(chunk)
  for (const line of lines) {
    handleLine(game, line)
    if (!net.connected) return
  }
  if (error) dropConnection(game, error)
}

// 터미널을 열고 game.net 에 넣은 뒤 부른다. 인증 뒤 이때까지 받은 줄 · 끊김을 차례대로 처리한다
export const attachNet = (game) => {
  const { net } = game
  const { socket, early } = net
  net.early = null
  for (const event of ['data', 'error', 'close']) socket.removeAllListeners(event)
  socket.on('error', () => dropConnection(game, 'error'))
  socket.on('close', () => dropConnection(game, 'eof'))
  socket.on('data', (chunk) => receive(game, chunk))
  for (const row of early.logRows) logNet(game, row)
  for (const line of early.lines) {
    if (!net.connected) return
    handleLine(game, line)
  }
  if (early.error) dropConnection(game, early.error)
  if (early.closed) dropConnection(game, early.closed)
}

// 로컬 1/60초 틱마다(루프가 applyInput 뒤에 부른다). 판 중에는 이 터미널의 조작 값을, 그 밖에는 2초마다 ping 을 보낸다
export const sendLocalTick = (game, nowMs) => {
  const { net } = game
  if (!net.connected) return
  if (game.status == 'playing' && net.match && !net.match.overSent) {
    write(net, { type: 'input', c: encodeSimControls(toSimControls(game.controls)) })
    return
  }
  if (nowMs - net.lastSentMs >= PING_MS) write(net, { type: 'ping' })
}

// 이번 루프에 돌릴 틱. 큐에서 꺼낸다
export const takeTicks = (net) => {
  const { queue } = net
  const count = queue.length <= DRAIN_ALL_TICKS ? queue.length : Math.min(MAX_TICKS_PER_STEP, queue.length)
  return queue.splice(0, count)
}

// tick 을 tickGame 에 넣은 직후. 120틱마다 상태 hash, 시뮬레이션이 over 가 된 틱이면 over 를 보낸다(9절 · 8절 「끝」)
export const finishTick = (game, tick) => {
  const { net } = game
  const { match } = net
  if (!match) return
  if (tick.t % HASH_INTERVAL == 0) write(net, { type: 'hash', t: tick.t, h: stateHash(game) })
  if (game.status != 'over' || match.overSent) return
  match.overSent = true
  net.queue.length = 0
  write(net, { type: 'over', t: tick.t })
  logNet(game, { type: 'over', t: tick.t })
}

// 로비 · 판 끝 화면의 Enter(controls.mjs). 서버가 로비일 때만 보낸다. 판 중에 보낸 start 는 서버가 버린다
export const sendStart = (game) => {
  const { net } = game
  if (net.serverState != 'lobby') return
  write(net, { type: 'start' })
}

// 끝내기(main.mjs). 그 뒤 소켓의 close 가 끊김 화면을 만들지 않게 먼저 connected 를 내린다
export const closeNet = (net) => {
  net.connected = false
  net.socket.destroy()
}
