// 효과음(audio.md): 재생 수단(backend) 고르기 · WAV 보관 · 이벤트 → 소리 재생 · 음소거.
// 상태는 모두 openAudio 가 만든 audio 객체(game.audio)에 둔다. 난수를 쓰지 않는다(game.rng 도 부르지 않는다).

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants as fsConstants, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { writeSound } from '../core/log.mjs'
import { BELL_INTERVAL, FAIL_LIMIT, MAX_VOICES, SAMPLE_RATE, SOUNDS } from '../data/sounds.mjs'
import { localPlayer } from '../game/teams.mjs'
import { inView } from '../render/view.mjs'
import { worldToScreen } from '../world/camera.mjs'
import { clipWav, readWav } from './wav.mjs'

const SOURCE_DIR = new URL('../data/sounds/', import.meta.url)
const CACHE_DIR = 'peer-bridge-demo-shooter-sounds'
const HEADER_BYTES = 44
// 자르기 · 음량 처리를 바꾸면 올린다. 보관 폴더 이름(hash)에 들어가 옛 파일을 다시 쓰지 않게 한다(audio.md 4절)
const WAV_VERSION = 1

// 운영체제마다 PATH 에서 이 차례로 찾는다(audio.md 1절). Windows 는 PowerShell 밖에 없어 목록이 없다(bell).
const PLAYERS = {
  darwin: [{ backend: 'afplay', args: [] }],
  linux: [
    { backend: 'paplay', args: [] },
    { backend: 'pw-play', args: [] },
    { backend: 'aplay', args: ['-q'] },
  ],
}

// 이벤트 type → 그 이벤트로 낼 수 있는 소리 목록
const BY_EVENT = new Map(
  [...new Set(SOUNDS.list.map((sound) => sound.event))].map((type) => [type, SOUNDS.list.filter((sound) => sound.event == type)]),
)

// 원본을 읽지 못한 것과 보관 폴더를 쓰지 못한 것을 이 code 로 표시한다. 다른 예외(코드 결함)는 잡지 않는다.
const SOUND_ERROR = 'SOUND_BUILD'

const soundError = (message) => Object.assign(new Error(message), { code: SOUND_ERROR })

const findCommand = (name, env) => {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir == '') continue
    const path = join(dir, name)
    try {
      accessSync(path, fsConstants.X_OK)
      return path
    } catch {
      // 이 디렉터리에는 없다. 다음 디렉터리를 본다
    }
  }
  return null
}

const findPlayer = (env) => {
  for (const player of PLAYERS[process.platform] ?? []) {
    const command = findCommand(player.backend, env)
    if (command) return { ...player, command }
  }
  return null
}

const clipBytes = (sound) => HEADER_BYTES + Math.round(sound.clip.seconds * SAMPLE_RATE) * 2

// 원본 하나를 읽어 자른다. 원본이 없거나 형식이 다르거나 clip 이 원본 길이를 넘거나
// 자른 구간 최댓값 × gain 이 32767 을 넘으면 소리 id 가 든 이유로 던진다.
const loadSource = (sound, volume) => {
  let bytes
  try {
    bytes = readFileSync(new URL(sound.file, SOURCE_DIR))
  } catch (error) {
    throw soundError(`원본 ${sound.file} 를 읽지 못했다(${error.code ?? error.message})`)
  }
  let wav
  try {
    wav = readWav(bytes)
  } catch (error) {
    throw soundError(`원본 ${sound.file}: ${error.message}`)
  }
  if (wav.channels != 1 || wav.sampleRate != SAMPLE_RATE) {
    throw soundError(`원본 ${sound.file} 가 모노 ${SAMPLE_RATE}Hz 가 아니다(${wav.channels} ch, ${wav.sampleRate}Hz)`)
  }
  // clip 이 원본 길이를 넘거나 gain 이 16비트 범위를 넘게 하는 것은 sounds.mjs 의 데이터 결함이다(audio.md 4절)
  try {
    return { bytes, wav: clipWav(wav.samples, sound.clip, { sampleRate: SAMPLE_RATE, volume }) }
  } catch (error) {
    throw soundError(`소리 ${sound.id} 의 clip: ${error.message}`)
  }
}

// 다시 쓰는 판정: 폴더가 있는가가 아니라 모든 id 의 파일이 있고 크기가 맞는가(audio.md 4절)
const isComplete = (dir) =>
  SOUNDS.list.every((sound) => statSync(join(dir, `${sound.id}.wav`), { throwIfNoEntry: false })?.size == clipBytes(sound))

const writeCache = (parent, dir, clips) => {
  mkdirSync(parent, { recursive: true })
  const temp = mkdtempSync(join(parent, 'build-'))
  for (const { sound, wav } of clips) writeFileSync(join(temp, `${sound.id}.wav`), wav)
  rmSync(dir, { recursive: true, force: true })
  try {
    renameSync(temp, dir)
  } catch (error) {
    // 다른 게임이 같은 폴더를 먼저 옮겼다. 그 폴더를 판정한다
    if (error.code != 'EEXIST' && error.code != 'ENOTEMPTY') throw error
    rmSync(temp, { recursive: true, force: true })
  }
}

// 원본을 모두 읽고 잘라 보관 폴더에 둔다. 소리 id → WAV 경로를 낸다.
const buildFiles = (volume) => {
  const clips = SOUNDS.list.map((sound) => ({ sound, ...loadSource(sound, volume) }))
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ version: WAV_VERSION, sampleRate: SAMPLE_RATE, volume, sounds: SOUNDS.list }))
  for (const { bytes } of clips) hash.update(bytes)
  const parent = join(tmpdir(), CACHE_DIR)
  const dir = join(parent, hash.digest('hex').slice(0, 12))
  if (!isComplete(dir)) {
    try {
      writeCache(parent, dir, clips)
    } catch (error) {
      throw soundError(`WAV 를 ${parent} 에 쓰지 못했다(${error.code ?? error.message})`)
    }
    if (!isComplete(dir)) throw soundError(`${dir} 의 WAV 가 다시 판정해도 맞지 않는다`)
  }
  return Object.fromEntries(SOUNDS.list.map((sound) => [sound.id, join(dir, `${sound.id}.wav`)]))
}

const createAudio = (backend, fields) => ({
  backend,
  requested: 'auto',
  command: null,
  args: [],
  files: {},
  muted: false,
  voices: [],
  lastAt: {},
  bellAt: -Infinity,
  maxVoices: MAX_VOICES,
  buildMs: null,
  reason: null,
  failStreak: 0,
  counts: { played: 0, dropped: 0, evicted: 0, failed: 0, voicesMax: 0 },
  writeBell: null,
  ...fields,
})

// main.mjs 가 parseArgs 바로 뒤, openTerminal 전에 부른다(audio.md 5절).
// error 는 --sound player 에서 재생 명령이 없거나 WAV 를 만들지 못했을 때의 이유, 아니면 null 이다.
export const openAudio = (options, env) => {
  const requested = options.sound
  if (requested == 'off' || requested == 'bell') return { audio: createAudio(requested, { requested }), error: null }
  const fallBack = (reason) =>
    requested == 'player' ? { audio: null, error: reason } : { audio: createAudio('bell', { requested, reason }), error: null }

  // SSH 접속이면 재생 명령은 게임이 도는 컴퓨터에서 소리를 내므로 BEL 만 사용자 쪽에 전해진다(D-55)
  if (requested == 'auto' && (env.SSH_CONNECTION || env.SSH_TTY)) return fallBack('SSH 접속')
  const player = findPlayer(env)
  if (!player) return fallBack(`재생 명령(${(PLAYERS[process.platform] ?? []).map((p) => p.backend).join(' · ') || '이 운영체제에는 없음'})을 PATH 에서 찾지 못했다`)
  const started = performance.now()
  let files
  try {
    files = buildFiles(options.volume)
  } catch (error) {
    if (error.code != SOUND_ERROR) throw error
    return fallBack(error.message)
  }
  const buildMs = Number((performance.now() - started).toFixed(1))
  return { audio: createAudio(player.backend, { requested, command: player.command, args: player.args, files, buildMs }), error: null }
}

// 이 터미널의 플레이어 · 플레이어 누구든(network.md 3절 「효과 · 소리」: 다른 플레이어의 총소리도 난다)
const isLocal = (game, id) => id == localPlayer(game).id
const isAnyPlayer = (game, id) => game.players.some((p) => p.id == id)

const onScreen = (game, event) => {
  const { sx, sy } = worldToScreen(game, event.x, event.y)
  return inView(game, sx, sy)
}

// audio.md 3절 표의 「조건」 칸. 없으면 조건이 없다.
const CONDITIONS = {
  enemyShot: (game, event) => !isAnyPlayer(game, event.ownerId) && onScreen(game, event),
  hurt: (game, event) => isLocal(game, event.targetId),
  kill: (game, event) => event.kind == 'enemy' && onScreen(game, event),
  reload: (game, event) => isLocal(game, event.ownerId),
  rocket: (game, event) => isLocal(game, event.ownerId) || onScreen(game, event),
}

// 플레이어 사격은 무기마다 소리가 다르다. 로켓발사기는 표에 shot.rocket 이 없어 여기서 고르지 않는다(D-68)
const accepts = (game, event, sound) => {
  if (sound.weapon) return sound.weapon == event.weapon && isAnyPlayer(game, event.ownerId)
  return CONDITIONS[sound.id]?.(game, event) ?? true
}

const removeVoice = (audio, voice) => {
  const index = audio.voices.indexOf(voice)
  if (index >= 0) audio.voices.splice(index, 1)
}

const stopVoice = (voice) => {
  voice.stopped = true
  voice.child.kill('SIGTERM')
}

const switchBackend = (game, reason) => {
  const { audio } = game
  audio.backend = audio.requested == 'player' ? 'off' : 'bell'
  audio.command = null
  audio.reason = reason
  audio.failStreak = 0
  if (game.log) writeSound(game.log, { t: Number(game.time.toFixed(3)), backend: audio.backend, reason })
}

const countFailure = (game) => {
  const { audio } = game
  audio.counts.failed += 1
  audio.failStreak += 1
  if (audio.failStreak >= FAIL_LIMIT && audio.command) {
    switchBackend(game, `재생이 ${FAIL_LIMIT}번 잇달아 실패했다`)
  }
}

// exit 와 error 중 먼저 온 것 하나만 처리한다. 이 모듈이 보낸 SIGTERM 으로 끝난 것은 성공이다
const settleVoice = (game, voice, failed) => {
  if (voice.settled) return
  voice.settled = true
  removeVoice(game.audio, voice)
  if (failed) countFailure(game)
  else game.audio.failStreak = 0
}

// 동시 재생 수가 찼으면 priority 가 가장 낮은 것 중 가장 먼저 띄운 것을 끝내고 자리를 낸다. 낼 수 없으면 false
const makeRoom = (audio, sound) => {
  if (audio.voices.length < audio.maxVoices) return true
  const lowest = Math.min(...audio.voices.map((voice) => voice.priority))
  if (sound.priority <= lowest) return false
  const victim = audio.voices.find((voice) => voice.priority == lowest)
  stopVoice(victim)
  removeVoice(audio, victim)
  audio.counts.evicted += 1
  return true
}

const spawnVoice = (game, sound, nowMs) => {
  const { audio } = game
  if (!makeRoom(audio, sound)) {
    audio.counts.dropped += 1
    return
  }
  let child
  try {
    child = spawn(audio.command, [...audio.args, audio.files[sound.id]], { stdio: 'ignore' })
  } catch {
    // EAGAIN · EMFILE: 그 소리는 버리고 실패로 센다(audio.md 5절 실패 표)
    countFailure(game)
    return
  }
  const voice = { child, id: sound.id, priority: sound.priority, startedAt: nowMs, stopped: false, settled: false }
  audio.voices.push(voice)
  audio.counts.played += 1
  audio.counts.voicesMax = Math.max(audio.counts.voicesMax, audio.voices.length)
  child.once('error', () => settleVoice(game, voice, true))
  child.once('exit', (code, signal) => settleVoice(game, voice, !(code == 0 || (voice.stopped && signal != null))))
}

const ringBell = (audio, nowMs) => {
  if (nowMs - audio.bellAt < BELL_INTERVAL * 1000) return
  if (!audio.writeBell) return
  audio.bellAt = nowMs
  audio.writeBell()
  audio.counts.played += 1
}

const play = (game, sound, nowMs) => {
  const { audio } = game
  if (audio.backend == 'bell' && !sound.bell) return
  if (nowMs - (audio.lastAt[sound.id] ?? -Infinity) < sound.minInterval * 1000) return
  // 버린 소리도 낸 것처럼 시각을 남긴다. 남기지 않으면 꽉 찬 동안 틱마다 다시 시도해 버려진 수가 틱 수만큼 는다
  audio.lastAt[sound.id] = nowMs
  if (audio.backend == 'bell') ringBell(audio, nowMs)
  else spawnVoice(game, sound, nowMs)
}

// 틱 차례 13a(architecture.md 4절). 시각은 게임 시간이 아니라 실제 시간이다(audio.md 2절).
export const playSounds = (game) => {
  const { audio } = game
  if (!audio || audio.muted || audio.backend == 'off') return
  const nowMs = performance.now()
  const played = new Set()
  for (const event of game.events) {
    for (const sound of BY_EVENT.get(event.type) ?? []) {
      // 같은 틱의 같은 소리는 한 번(audio.md 2절)
      if (played.has(sound.id) || !accepts(game, event, sound)) continue
      played.add(sound.id)
      play(game, sound, nowMs)
    }
  }
}

export const toggleMute = (game) => {
  if (!game.audio) return
  game.audio.muted = !game.audio.muted
}

// main.mjs 가 루프가 끝난 뒤 term.close() 앞에서 부른다
export const closeAudio = (audio) => {
  if (!audio) return
  for (const voice of audio.voices) stopVoice(voice)
}
