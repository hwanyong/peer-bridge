// 고정 간격(1/60초) 시뮬레이션 루프와 렌더 주기(architecture.md 4절, terminal.md 4절 「출력 밀림」).
// 네트워크 판(game.net)은 로컬 1/60초 틱마다 입력만 읽어 보내고, 시뮬레이션은 서버에서 받은 틱으로 돈다(network.md 8절 「틱」).

import { performance } from 'node:perf_hooks'
import { countParticles } from '../fx/particles.mjs'
import { applyInput } from '../game/controls.mjs'
import { localPlayer } from '../game/teams.mjs'
import { tickGame } from '../game/tick.mjs'
import { finishTick, sendLocalTick, takeTicks } from '../net/client.mjs'
import { renderFrame } from '../render/frame.mjs'
import { writeSecond } from './log.mjs'

const TICK_SECONDS = 1 / 60
const TICK_MS = 1000 * TICK_SECONDS
// 이보다 많이 밀린 틱은 따라잡지 않고 버린다. 네트워크 판에서는 로컬 입력 틱에만 쓰고, 받은 틱은 버리지 않는다
const MAX_CATCHUP_TICKS = 5
const SUMMARY_MS = 1000

const createMeter = () => ({
  frames: 0,
  frameMsSum: 0,
  frameMsMax: 0,
  ticks: 0,
  tickMsSum: 0,
  tickMsMax: 0,
  bytesSum: 0,
  bytesMax: 0,
  skippedFrames: 0,
})

const round = (v, digits) => Number(v.toFixed(digits))

// 1초 동안 잰 값을 디버그 줄(game.debug)과 --log 의 second 줄에 옮긴다.
const closeMeter = (game, meter) => {
  const frameMsAvg = meter.frames > 0 ? meter.frameMsSum / meter.frames : 0
  const tickMsAvg = meter.ticks > 0 ? meter.tickMsSum / meter.ticks : 0
  const bytesPerFrame = meter.frames > 0 ? meter.bytesSum / meter.frames : 0
  Object.assign(game.debug, {
    fps: meter.frames,
    frameMs: frameMsAvg,
    tickMs: tickMsAvg,
    bytesPerFrame,
    skippedFrames: meter.skippedFrames,
  })
  if (!game.log) return
  writeSecond(game.log, {
    t: round(game.time, 3),
    fps: meter.frames,
    frameMsAvg: round(frameMsAvg, 3),
    frameMsMax: round(meter.frameMsMax, 3),
    tickMsAvg: round(tickMsAvg, 4),
    tickMsMax: round(meter.tickMsMax, 4),
    bytesPerFrame: Math.round(bytesPerFrame),
    bytesMax: meter.bytesMax,
    skippedFrames: meter.skippedFrames,
    enemies: game.enemies.length,
    particles: countParticles(game.fx.particles),
    projectiles: game.projectiles.length,
    hp: localPlayer(game).hp,
    status: game.status,
    wave: game.wave.number,
  })
}

// pollInput(nowMs) 는 매 단계 틱보다 먼저 불린다(혼자 온 ESC 확정 · 기능 질의 시간 초과를 위해).
// game 은 처음 받은 참조를 끝까지 쓴다. resetGame 은 이 객체를 덮어쓰므로 새 판도 같은 참조로 돈다.
// 반환한 Promise 는 tickGame 뒤 status 가 'quit' 일 때 풀린다(architecture.md 6절). 그 틱 뒤로는 그리지 않는다.
export const runLoop = ({ game, screen, term, fps, pollInput }) => new Promise((finish) => {
  const frameInterval = 1000 / fps
  const start = performance.now()
  const clock = {
    lastStep: start,
    lagMs: 0,
    nextFrameAt: start,
    meterStart: start,
    meter: createMeter(),
  }

  const measureTick = (frame) => {
    const t0 = performance.now()
    tickGame(game, TICK_SECONDS, frame)
    const ms = performance.now() - t0
    const { meter } = clock
    meter.ticks++
    meter.tickMsSum += ms
    meter.tickMsMax = Math.max(meter.tickMsMax, ms)
  }

  const runTicks = (now) => {
    clock.lagMs += now - clock.lastStep
    clock.lastStep = now
    let ticks = 0
    while (clock.lagMs >= TICK_MS && ticks < MAX_CATCHUP_TICKS) {
      measureTick()
      clock.lagMs -= TICK_MS
      ticks++
      if (game.status == 'quit') return
    }
    if (clock.lagMs >= TICK_MS) clock.lagMs %= TICK_MS
  }

  // 네트워크 판. applyInput 은 로컬 틱마다 한 번(tickGame 은 frame 이 있으면 부르지 않는다), 받은 틱은 takeTicks 가 정한 수만큼.
  // 판 중이 아니게 되면(over · 로비 · 끊김) 꺼낸 나머지 틱은 돌리지 않는다. 그때 큐는 client.mjs 가 이미 비웠다
  const runNetTicks = (now) => {
    clock.lagMs += now - clock.lastStep
    clock.lastStep = now
    let ticks = 0
    while (clock.lagMs >= TICK_MS && ticks < MAX_CATCHUP_TICKS) {
      applyInput(game)
      if (game.status == 'quit') return
      sendLocalTick(game, now)
      clock.lagMs -= TICK_MS
      ticks++
    }
    if (clock.lagMs >= TICK_MS) clock.lagMs %= TICK_MS
    for (const tick of takeTicks(game.net)) {
      if (game.status != 'playing') return
      measureTick(tick)
      finishTick(game, tick)
    }
  }

  const runFrame = (now) => {
    if (now < clock.nextFrameAt) return
    clock.nextFrameAt += frameInterval
    // 멈췄다 돌아온 경우(디버거 · 절전) 밀린 프레임을 몰아서 그리지 않는다
    if (clock.nextFrameAt < now) clock.nextFrameAt = now + frameInterval
    const { meter } = clock
    if (term.pending() > 0) {
      meter.skippedFrames++
      return
    }
    const t0 = performance.now()
    renderFrame(game, screen)
    term.write(screen.flush())
    const ms = performance.now() - t0
    meter.frames++
    meter.frameMsSum += ms
    meter.frameMsMax = Math.max(meter.frameMsMax, ms)
    meter.bytesSum += screen.lastBytes
    meter.bytesMax = Math.max(meter.bytesMax, screen.lastBytes)
  }

  const runSummary = (now) => {
    if (now - clock.meterStart < SUMMARY_MS) return
    closeMeter(game, clock.meter)
    clock.meterStart += SUMMARY_MS
    if (now - clock.meterStart >= SUMMARY_MS) clock.meterStart = now
    clock.meter = createMeter()
  }

  const step = () => {
    const now = performance.now()
    pollInput(now)
    if (game.net) runNetTicks(now)
    else runTicks(now)
    if (game.status == 'quit') {
      finish()
      return
    }
    runFrame(now)
    runSummary(now)
    const nextTickAt = clock.lastStep + TICK_MS - clock.lagMs
    const wait = Math.min(nextTickAt, clock.nextFrameAt) - performance.now()
    setTimeout(step, Math.max(0, wait))
  }

  step()
})
