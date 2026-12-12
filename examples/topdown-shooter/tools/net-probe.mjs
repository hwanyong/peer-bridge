// 네트워크 확인 도구(verification.md T18-2 · T18-3 · T19-4 · T19-6). 서버에 시나리오대로 붙거나(클라이언트 모드),
// 가짜 서버로 클라이언트를 받는다(fakeserver). 본 것을 stdout 에 JSON 줄로 낸다.
// 사용법: node tools/net-probe.mjs <시나리오> [--port <정수>] [--password <암호>]
//        node tools/net-probe.mjs fakeserver <escname|bigline|skip|badgive|flood|extraopt> [--port <정수>]

import { connect, createServer } from 'node:net'
import { performance } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { emptySimControls, encodeSimControls, toSimControls } from '../src/game/sim-controls.mjs'
import { buildHash } from '../src/net/build-hash.mjs'
import {
  HASH_INTERVAL,
  LIMITS,
  PROTOCOL_VERSION,
  checkTick,
  computeProof,
  createLineReader,
  deriveKey,
  encodeMessage,
  parseClientMessage,
  parseServerMessage,
} from '../src/net/protocol.mjs'

const USAGE = `사용법: node tools/net-probe.mjs <시나리오> [--port <정수>] [--password <암호>]
  시나리오: ok badproof badbuild badversion nohello longline flood full pending idle badinput proto badname
            authban unknown merge player
  가짜 서버: fakeserver <escname|bigline|skip|badgive|flood|extraopt>`

const POLL_MS = 10
const HOST = '127.0.0.1'
const ZERO_PROOF = '0'.repeat(64)
const ZERO_BUILD = 'f'.repeat(64)
// verification.md T18-2 의 값. LIMITS 에서 읽지 않는다(위 끝을 바꾼 사본에서도 같은 바이트를 보내야 깨 보기가 된다)
const LONG_LINE_BYTES = 513

const emit = (row) => process.stdout.write(`${JSON.stringify(row)}\n`)

const elapsed = (since) => Math.round(performance.now() - since)

// 서버 쪽 연결 하나. 받은 줄은 parseServerMessage 로 검사해 둔다(서버가 형식을 지키는지도 함께 본다)
const openClient = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: HOST, port })
    const reader = createLineReader(LIMITS.serverLineBytes)
    const client = { socket, messages: [], invalid: [], closed: false, openedAt: performance.now(), closedAt: null }
    socket.on('data', (chunk) => {
      const { lines, error } = reader.push(chunk)
      if (error) client.invalid.push(error)
      for (const line of lines) {
        const message = parseServerMessage(line)
        if (message) client.messages.push(message)
        else client.invalid.push(line.slice(0, 80))
      }
    })
    socket.on('error', () => {})
    socket.on('close', () => {
      client.closed = true
      client.closedAt = performance.now()
      resolve(client)
    })
    socket.on('connect', () => resolve(client))
  })

// 처음 맞는 메시지를 꺼낸다. 끊기거나 시간이 지나면 null
const takeMessage = async (client, type, timeoutMs) => {
  const until = performance.now() + timeoutMs
  while (performance.now() < until) {
    const index = client.messages.findIndex((message) => message.type == type)
    if (index >= 0) return client.messages.splice(index, 1)[0]
    if (client.closed) return null
    await sleep(POLL_MS)
  }
  return null
}

// 끊길 때까지 기다린다. 끊긴 시각(연결 뒤 ms)이나 null
const waitClose = async (client, timeoutMs) => {
  const until = performance.now() + timeoutMs
  while (!client.closed && performance.now() < until) await sleep(POLL_MS)
  return client.closed ? Math.round(client.closedAt - client.openedAt) : null
}

const writeLine = (client, message) => {
  if (!client.closed) client.socket.write(encodeMessage(message))
}

// hello 를 보내고 welcome 이나 reject 를 기다린다. fields 로 v · build · name · proof 를 바꾼다
const sendHello = async (client, ctx, fields = {}) => {
  const challenge = await takeMessage(client, 'challenge', 2000)
  if (!challenge) return { challenge: false }
  const v = fields.v ?? PROTOCOL_VERSION
  const build = fields.build ?? ctx.build
  const name = fields.name ?? 'probe'
  const proof = fields.proof ?? computeProof(ctx.key, challenge.nonce, v, build, name)
  writeLine(client, { type: 'hello', v, build, name, proof })
  const until = performance.now() + 2000
  while (performance.now() < until && !client.closed) {
    const answer = client.messages.find((message) => message.type == 'welcome' || message.type == 'reject')
    if (answer) {
      client.messages.splice(client.messages.indexOf(answer), 1)
      return { challenge: true, answer }
    }
    await sleep(POLL_MS)
  }
  const answer = client.messages.find((message) => message.type == 'reject') ?? null
  return { challenge: true, answer }
}

const summary = (result) => (result.answer ? { type: result.answer.type, reason: result.answer.reason ?? null } : null)

const authedClient = async (ctx, name) => {
  const client = await openClient(ctx.port)
  const result = await sendHello(client, ctx, { name })
  return { client, welcome: result.answer?.type == 'welcome' ? result.answer : null, result }
}

// 인증 뒤 줄 하나를 보내고 끊기는지 본다
const sendAfterAuth = async (ctx, name, line) => {
  const { client, welcome } = await authedClient(ctx, name)
  const sentAt = performance.now()
  if (!client.closed) client.socket.write(line)
  const closedAt = await waitClose(client, 2000)
  client.socket.destroy()
  return { welcome: welcome != null, closed: closedAt != null, closedAfterSendMs: closedAt == null ? null : Math.round(client.closedAt - sentAt) }
}

const rejectScenario = (fieldsOf) => async (ctx) => {
  const client = await openClient(ctx.port)
  const result = await sendHello(client, ctx, fieldsOf(ctx))
  const closedAt = await waitClose(client, 2000)
  emit({ answer: summary(result), closedMs: closedAt })
}

const scenarios = {
  ok: async (ctx) => {
    const { client, welcome, result } = await authedClient(ctx, 'probe')
    emit({ answer: summary(result), welcome, invalid: client.invalid })
    client.socket.destroy()
  },
  badproof: rejectScenario(() => ({ proof: ZERO_PROOF })),
  badbuild: rejectScenario(() => ({ build: ZERO_BUILD })),
  badversion: rejectScenario(() => ({ v: PROTOCOL_VERSION + 1 })),
  nohello: async (ctx) => {
    const client = await openClient(ctx.port)
    const challenge = await takeMessage(client, 'challenge', 2000)
    const closedAt = await waitClose(client, 6000)
    emit({ challenge: challenge != null, closedMs: closedAt })
  },
  longline: async (ctx) => {
    const client = await openClient(ctx.port)
    await takeMessage(client, 'challenge', 2000)
    const sentAt = performance.now()
    client.socket.write('a'.repeat(LONG_LINE_BYTES))
    const closedAt = await waitClose(client, 2000)
    emit({ bytes: LONG_LINE_BYTES, newline: false, closed: closedAt != null, closedAfterSendMs: closedAt == null ? null : Math.round(client.closedAt - sentAt) })
    client.socket.destroy()
  },
  // 1초 동안 100ms 마다 30개씩 300개
  flood: async (ctx) => {
    const { client, welcome } = await authedClient(ctx, 'flood')
    const ping = encodeMessage({ type: 'ping' })
    const startedAt = performance.now()
    let sent = 0
    for (let burst = 0; burst < 10 && !client.closed; burst++) {
      client.socket.write(ping.repeat(30))
      sent += 30
      await sleep(100)
    }
    const closedAt = await waitClose(client, 1000)
    emit({ welcome: welcome != null, sent, durationMs: elapsed(startedAt), closed: closedAt != null })
    client.socket.destroy()
  },
  full: async (ctx) => {
    const clients = []
    const answers = []
    for (let i = 1; i <= LIMITS.authedConnections + 1; i++) {
      const { client, result } = await authedClient(ctx, `p${i}`)
      clients.push(client)
      answers.push({ n: i, ...summary(result) })
    }
    emit({ answers })
    for (const client of clients) client.socket.destroy()
  },
  pending: async (ctx) => {
    const clients = []
    for (let i = 0; i < 3; i++) clients.push(await openClient(ctx.port))
    await sleep(300)
    emit({
      after300ms: clients.map((client, index) => ({
        n: index + 1,
        challenge: client.messages.some((message) => message.type == 'challenge'),
        closedMs: client.closed ? Math.round(client.closedAt - client.openedAt) : null,
      })),
    })
    for (const client of clients) client.socket.destroy()
  },
  idle: async (ctx) => {
    const { client, welcome } = await authedClient(ctx, 'idle')
    const silentFrom = performance.now()
    await waitClose(client, 20000)
    emit({ welcome: welcome != null, closed: client.closed, silentMsAtClose: client.closed ? Math.round(client.closedAt - silentFrom) : null })
  },
  badinput: async (ctx) => {
    const cases = [
      ['moveX 5', [5, 0, 0, 0, 0, 0]],
      ['length 7', [0, 0, 0, 0, 0, 0, 0]],
      ['string', 'abc'],
      ['1e30', [1e30, 0, 0, 0, 0, 0]],
    ]
    for (const [label, c] of cases) {
      const result = await sendAfterAuth(ctx, 'bad', encodeMessage({ type: 'input', c }))
      emit({ case: label, ...result })
    }
  },
  proto: async (ctx) => {
    const client = await openClient(ctx.port)
    const challenge = await takeMessage(client, 'challenge', 2000)
    const name = 'proto'
    const proof = computeProof(ctx.key, challenge.nonce, PROTOCOL_VERSION, ctx.build, name)
    const line = `{"type":"hello","__proto__":{"x":1},"v":${PROTOCOL_VERSION},"build":"${ctx.build}","name":"${name}","proof":"${proof}"}\n`
    client.socket.write(line)
    const closedAt = await waitClose(client, 2000)
    emit({ welcome: client.messages.some((message) => message.type == 'welcome'), closed: closedAt != null })
  },
  badname: async (ctx) => {
    for (const [label, name] of [['esc', 'A\u001b[2J'], ['13자', 'abcdefghijklm'], ['빈 문자열', '']]) {
      const client = await openClient(ctx.port)
      const result = await sendHello(client, ctx, { name })
      await waitClose(client, 2000)
      emit({ case: label, answer: summary(result), closed: client.closed })
    }
  },
  unknown: async (ctx) => {
    const result = await sendAfterAuth(ctx, 'unknown', encodeMessage({ type: 'eval', code: 'process.exit(1)' }))
    emit(result)
  },
  // 실패 6번(5번째에서 5분 막힘) 뒤 올바른 암호
  authban: async (ctx) => {
    for (let i = 1; i <= 6; i++) {
      const client = await openClient(ctx.port)
      const result = await sendHello(client, ctx, { proof: ZERO_PROOF })
      await waitClose(client, 2000)
      emit({ attempt: i, challenge: result.challenge, answer: summary(result) })
    }
    const client = await openClient(ctx.port)
    const result = await sendHello(client, ctx, { name: 'after' })
    emit({ attempt: 'correct', challenge: result.challenge, answer: summary(result), closedMs: client.closed ? Math.round(client.closedAt - client.openedAt) : null })
    client.socket.destroy()
  },
  // T18-3: A 가 한 틱 사이에 input 두 개, B 는 침묵하다 끊음
  merge: async (ctx) => {
    const a = await authedClient(ctx, 'A')
    const b = await authedClient(ctx, 'B')
    writeLine(a.client, { type: 'start' })
    const startA = await takeMessage(a.client, 'start', 2000)
    const startB = await takeMessage(b.client, 'start', 2000)
    emit({ step: 'start', slotA: startA?.slot, slotB: startB?.slot, roster: startA?.roster })
    const firstTick = await takeMessage(a.client, 'tick', 2000)
    const first = { ...emptySimControls(), firePressed: true, switchTo: 3 }
    const second = { ...emptySimControls(), moveX: 1 }
    a.client.socket.write(encodeMessage({ type: 'input', c: encodeSimControls(first) }) + encodeMessage({ type: 'input', c: encodeSimControls(second) }))
    await sleep(1000)
    b.client.socket.destroy()
    const bClosedAtTick = a.client.messages.filter((message) => message.type == 'tick').at(-1)?.t
    await sleep(1000)
    const ticks = [firstTick, ...a.client.messages.filter((message) => message.type == 'tick')]
    a.client.socket.destroy()
    let ordered = firstTick?.t == 1
    const left = new Set()
    for (let i = 1; i < ticks.length; i++) {
      if (!checkTick(ticks[i], { lastTick: ticks[i - 1].t, rosterSize: 2, leftSlots: left })) ordered = false
      for (const slot of ticks[i].leave) left.add(slot)
    }
    const firstA = ticks.findIndex((tick) => tick.controls[0] != null)
    const view = (tick) => tick && { t: tick.t, a: tick.controls[0] && { moveX: tick.controls[0].moveX, firePressed: tick.controls[0].firePressed, switchTo: tick.controls[0].switchTo }, b: tick.controls[1], l: tick.leave }
    const leaveTick = ticks.find((tick) => tick.leave.length > 0)
    emit({
      step: 'ticks',
      count: ticks.length,
      lastT: ticks.at(-1).t,
      ordered,
      invalid: a.client.invalid,
      firstWithA: view(ticks[firstA]),
      next: view(ticks[firstA + 1]),
      bAlwaysNull: ticks.every((tick) => tick.controls[1] == null),
      lastTickBeforeBClose: bClosedAtTick,
      leaveTick: view(leaveTick),
    })
  },
  // T19-4: 세 번째 플레이어로 붙어 남이 start 하기를 기다리고, t 120 에 틀린 hash 를 보낸다
  player: async (ctx) => {
    const { client, welcome } = await authedClient(ctx, 'probe')
    emit({ step: 'welcome', ok: welcome != null })
    const idle = encodeMessage({ type: 'input', c: encodeSimControls(toSimControls(emptySimControls())) })
    const ping = encodeMessage({ type: 'ping' })
    let start = null
    while (!client.closed && !start) {
      writeLine(client, { type: 'ping' })
      start = await takeMessage(client, 'start', 2000)
    }
    emit({ step: 'start', slot: start?.slot ?? null, players: start?.roster.length ?? null })
    let hashSent = false
    let lobby = null
    while (!client.closed && !lobby) {
      client.socket.write(start?.slot == null ? ping : idle)
      const lastTick = client.messages.filter((message) => message.type == 'tick').at(-1)
      if (!hashSent && lastTick && lastTick.t >= HASH_INTERVAL) {
        writeLine(client, { type: 'hash', t: HASH_INTERVAL, h: 'deadbeef' })
        hashSent = true
        emit({ step: 'hash', t: HASH_INTERVAL, h: 'deadbeef' })
      }
      client.messages = client.messages.filter((message) => message.type != 'tick' || message === lastTick)
      lobby = client.messages.find((message) => message.type == 'lobby') ?? null
      await sleep(1000 / 60)
    }
    emit({ step: 'lobby', reason: lobby?.reason ?? null, t: lobby?.t ?? null, closed: client.closed })
    client.socket.destroy()
  },
}

// 가짜 서버(T19-6). 클라이언트 하나를 받아 challenge · welcome 뒤 시나리오의 메시지를 보내고, 클라이언트가 끊는지 본다
const VALID_OPTIONS = { wave: 1, god: false, noSpawn: false, give: [] }
const startMessage = (options) => ({ type: 'start', seed: 1, options, roster: [{ slot: 0, name: 'C' }], slot: 0 })
const tickLine = (t) => encodeMessage({ type: 'tick', t, c: [null] })

const fakeScenarios = {
  escname: () => [encodeMessage({ type: 'roster', list: [{ id: 1, name: 'C' }, { id: 2, name: 'A\u001b[2J' }], state: 'lobby' })],
  bigline: () => [`${JSON.stringify({ type: 'roster', list: [], state: 'lobby', pad: 'x'.repeat(70 * 1024) })}\n`],
  skip: () => [encodeMessage(startMessage(VALID_OPTIONS)), tickLine(1), tickLine(2), tickLine(4)],
  badgive: () => [encodeMessage(startMessage({ ...VALID_OPTIONS, give: ['nuke'] }))],
  flood: () => [encodeMessage(startMessage(VALID_OPTIONS)) + Array.from({ length: 1000 }, (_, i) => tickLine(i + 1)).join('')],
  extraopt: () => [encodeMessage(startMessage({ ...VALID_OPTIONS, cheats: true }))],
}

const runFakeServer = async (name, port) => {
  const lines = fakeScenarios[name]
  if (!lines) failUsage(`모르는 가짜 서버 시나리오: ${name}`)
  const listener = createServer()
  await new Promise((resolve) => listener.listen(port, HOST, resolve))
  emit({ fakeserver: name, listening: `${HOST}:${port}` })
  const socket = await new Promise((resolve) => listener.once('connection', resolve))
  listener.close()
  const connectedAt = performance.now()
  const reader = createLineReader(LIMITS.clientLineBytes)
  let closedAt = null
  let hello = null
  socket.on('error', () => {})
  socket.on('close', () => {
    closedAt = performance.now()
  })
  socket.on('data', (chunk) => {
    for (const line of reader.push(chunk).lines) {
      const { message } = parseClientMessage(line)
      if (message?.type == 'hello') hello = message
    }
  })
  socket.write(encodeMessage({ type: 'challenge', v: PROTOCOL_VERSION, nonce: '0'.repeat(32) }))
  while (!hello && closedAt == null && performance.now() - connectedAt < 10000) await sleep(POLL_MS)
  emit({ step: 'hello', received: hello != null })
  socket.write(encodeMessage({ type: 'welcome', id: 1, state: 'lobby', roster: [{ id: 1, name: 'C' }] }))
  await sleep(500)
  const sentAt = performance.now()
  for (const line of lines()) {
    if (closedAt != null) break
    socket.write(line)
    await sleep(1000 / 60)
  }
  while (closedAt == null && performance.now() - sentAt < 10000) await sleep(POLL_MS)
  emit({ step: 'result', clientClosed: closedAt != null, closedAfterSendMs: closedAt == null ? null : Math.round(closedAt - sentAt) })
  socket.destroy()
}

const failUsage = (message) => {
  process.stderr.write(`${message}\n${USAGE}\n`)
  process.exit(2)
}

const parseArgs = (argv, env) => {
  const args = { scenario: argv[0], sub: null, port: 48620, password: env.SHOOTER_PASSWORD ?? null }
  let i = 1
  if (args.scenario == 'fakeserver') {
    args.sub = argv[1]
    i = 2
  }
  for (; i < argv.length; i += 2) {
    const value = argv[i + 1]
    if (value == null) failUsage(`${argv[i]} 의 값이 없다`)
    if (argv[i] == '--port' && /^[1-9]\d*$/.test(value)) args.port = Number(value)
    else if (argv[i] == '--password') args.password = value
    else failUsage(`모르는 인자 또는 맞지 않는 값: ${argv[i]} ${value}`)
  }
  return args
}

const run = async () => {
  const args = parseArgs(process.argv.slice(2), process.env)
  if (args.scenario == 'fakeserver') return runFakeServer(args.sub, args.port)
  const scenario = scenarios[args.scenario]
  if (!scenario) failUsage(`모르는 시나리오: ${args.scenario}`)
  if (!args.password) failUsage('암호가 없다. SHOOTER_PASSWORD 또는 --password 를 준다')
  const ctx = { port: args.port, key: await deriveKey(args.password), build: buildHash() }
  const startedAt = performance.now()
  await scenario(ctx)
  emit({ scenario: args.scenario, done: true, ms: elapsed(startedAt) })
}

await run()
