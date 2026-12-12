// --log JSONL 기록(verification.md 2절). 줄 종류는 start · event · move · second · sound · net 여섯 가지다.
// 쓰기는 동기다. 끝내기(process.exit)와 예외 경로에서도 앞 줄을 잃지 않는다.

import { openSync, writeSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

// audio 는 openAudio 가 만든 game.audio 다(audio.md 5절). second 줄이 1초마다 그 counts 를 읽고 비운다.
// net 은 --connect 판의 game.net(net/client.mjs), 단일 판은 null. second 줄이 1초마다 큐 최대 길이 · 받은 바이트를 읽고 비운다.
export const createLog = (path, audio, net = null) => ({ fd: openSync(path, 'w'), moveX: 0, moveY: 0, audio, net })

const writeLine = (log, row) => writeSync(log.fd, `${JSON.stringify(row)}\n`)

export const writeStart = (log, fields) => writeLine(log, { kind: 'start', ...fields })

const takeSoundCounts = (audio) => {
  if (!audio) return { soundPlayed: 0, soundDropped: 0, soundEvicted: 0, soundFailed: 0, soundVoicesMax: 0 }
  const { counts } = audio
  const fields = {
    soundPlayed: counts.played,
    soundDropped: counts.dropped,
    soundEvicted: counts.evicted,
    soundFailed: counts.failed,
    soundVoicesMax: counts.voicesMax,
  }
  Object.assign(counts, { played: 0, dropped: 0, evicted: 0, failed: 0, voicesMax: audio.voices.length })
  return fields
}

// network.md 8절 「로그」: netQueue 는 그 1초 동안 받아 두고 아직 돌리지 않은 틱 수의 최댓값, netBytes 는 그 1초에 받은 바이트
const takeNetCounts = (net) => {
  if (!net) return { netQueue: 0, netBytes: 0 }
  const fields = { netQueue: net.queueMax, netBytes: net.bytes }
  net.queueMax = net.queue.length
  net.bytes = 0
  return fields
}

export const writeSecond = (log, fields) =>
  writeLine(log, { kind: 'second', ...fields, ...takeSoundCounts(log.audio), ...takeNetCounts(log.net) })

// 네트워크 판의 연결 · 인증 · 시작 · 끝 · 끊김(network.md 8절 「로그」)
export const writeNet = (log, fields) => writeLine(log, { kind: 'net', ...fields })

// 소리 backend 가 실행 중 바뀔 때(audio.md 5절 실패 표)
export const writeSound = (log, fields) => writeLine(log, { kind: 'sound', ...fields })

// 틱 차례 13. move 줄의 wallMs 는 controls.lastMoveKeyMs 와 같은 시계(performance.now)다.
export const writeEvents = (game) => {
  const { log } = game
  if (!log) return
  // death 이벤트의 kind(개체 종류 'enemy' · 'player')가 줄 종류 kind 를 덮지 않게 줄 종류를 마지막에 다시 쓴다.
  // 개체 종류는 같은 줄의 entityType 으로 가린다(플레이어는 'player')
  for (const event of game.events) writeLine(log, { kind: 'event', tick: game.tick, t: event.t, ...event, kind: 'event' })
  const { controls, input } = game
  if (controls.moveX == log.moveX && controls.moveY == log.moveY) return
  log.moveX = controls.moveX
  log.moveY = controls.moveY
  writeLine(log, {
    kind: 'move',
    tick: game.tick,
    wallMs: performance.now(),
    moveX: controls.moveX,
    moveY: controls.moveY,
    lastKeyMs: controls.lastMoveKeyMs,
    repeat: [input.repeat.delayMs, input.repeat.intervalMs],
  })
}
