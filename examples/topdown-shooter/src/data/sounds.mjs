// 소리 표(audio.md 3절). list 는 표의 객체 배열, byId 는 id → 객체, byWeapon 은 무기 id → 소리 id.
// 칸 이름: file(src/data/sounds/ 의 원본 파일 이름) · event(이 소리를 내는 이벤트 type. 조건은 src/audio/sound.mjs) ·
// minInterval(같은 소리 id 를 다시 내기까지의 실제 시간 초) · priority(동시 재생 수가 찼을 때 교체 판정) ·
// bell(bell backend 에서 BEL 을 내는가) · clip(start · seconds · fadeOut 은 초, gain 은 0 보다 큰 배율).
// clip 은 2026-12-11 node tools/measure-sounds.mjs 출력으로 정했다. start 는 앞 무음(최댓값의 5% 를 처음 넘는 시각)에서
// 0.005초 앞이고, 앞 무음이 없는데 최댓값이 늦게 오는 shot.smg 는 seconds 위 끝 0.15초 안에 최댓값(0.160초)이 들게
// 0.135초다. gain 은 자른 구간 최댓값을 12000 에 맞추는 값이고 1 로 자르지 않는다(D-88). 자른 구간 최댓값 × gain 이
// 32767 을 넘으면 clipWav 가 던진다. 원본을 다시 생성하면 다시 잰다.

import { WEAPONS } from './weapons.mjs'

// 살아 있는 재생 프로세스 수의 위 끝(audio.md 2절). openAudio 가 audio.maxVoices 에 넣는다.
export const MAX_VOICES = 8
// bell backend 에서 BEL 사이의 최소 간격(초, audio.md 2절)
export const BELL_INTERVAL = 0.5
// 이 횟수만큼 재생이 잇달아 실패하면 backend 를 바꾼다(audio.md 5절 실패 표)
export const FAIL_LIMIT = 5
// 원본과 만드는 WAV 의 형식(audio.md 4절)
export const SAMPLE_RATE = 22050

const shot = (weapon, minInterval, clip) => ({
  id: `shot.${weapon}`, event: 'shot', weapon, minInterval, priority: 3, bell: false, clip,
})

const list = [
  shot('pistol', 0, { start: 0, seconds: 0.3, fadeOut: 0.12, gain: 7.05 }),
  shot('smg', 0.1, { start: 0.135, seconds: 0.15, fadeOut: 0.05, gain: 24.95 }),
  shot('shotgun', 0, { start: 0, seconds: 0.6, fadeOut: 0.25, gain: 0.66 }),
  shot('rifle', 0.1, { start: 0, seconds: 0.15, fadeOut: 0.04, gain: 6.9 }),
  shot('sniper', 0, { start: 0, seconds: 0.9, fadeOut: 0.35, gain: 2.76 }),
  shot('flamer', 0.35, { start: 0, seconds: 0.4, fadeOut: 0.08, gain: 1.59 }),
  shot('minigun', 0.1, { start: 0, seconds: 0.15, fadeOut: 0.05, gain: 0.6 }),
  { id: 'enemyShot', event: 'shot', minInterval: 0.15, priority: 1, bell: false, clip: { start: 0, seconds: 0.2, fadeOut: 0.08, gain: 8.81 } },
  { id: 'explosion', event: 'explosion', minInterval: 0.08, priority: 5, bell: true, clip: { start: 0, seconds: 1.4, fadeOut: 0.5, gain: 1.24 } },
  { id: 'hurt', event: 'damage', minInterval: 0.25, priority: 4, bell: true, clip: { start: 0.135, seconds: 0.28, fadeOut: 0.08, gain: 0.91 } },
  { id: 'kill', event: 'death', minInterval: 0.08, priority: 2, bell: false, clip: { start: 0, seconds: 0.2, fadeOut: 0.08, gain: 11.46 } },
  { id: 'pickup', event: 'pickup', minInterval: 0, priority: 3, bell: false, clip: { start: 0, seconds: 0.25, fadeOut: 0.06, gain: 0.45 } },
  { id: 'reload', event: 'reload', minInterval: 0, priority: 2, bell: false, clip: { start: 0.268, seconds: 0.16, fadeOut: 0.03, gain: 0.82 } },
  { id: 'throw', event: 'throw', minInterval: 0, priority: 2, bell: false, clip: { start: 0, seconds: 0.2, fadeOut: 0.08, gain: 6.08 } },
  { id: 'rocket', event: 'rocketLaunch', minInterval: 0, priority: 3, bell: false, clip: { start: 0, seconds: 0.75, fadeOut: 0.3, gain: 0.64 } },
  { id: 'dash', event: 'dash', minInterval: 0, priority: 2, bell: false, clip: { start: 0.1, seconds: 0.16, fadeOut: 0.06, gain: 0.97 } },
  { id: 'wave', event: 'waveStart', minInterval: 0, priority: 4, bell: true, clip: { start: 0, seconds: 0.65, fadeOut: 0.15, gain: 0.42 } },
  // 원본 파일 이름은 소리 id 에서 만들므로 모든 id 에 늘 있다. 파일을 읽는 것은 openAudio 다(audio.md 3절)
].map((sound) => ({ ...sound, file: `${sound.id}.wav` }))

const byId = new Map(list.map((sound) => [sound.id, sound]))
const byWeapon = new Map(list.filter((sound) => sound.weapon).map((sound) => [sound.weapon, sound.id]))

// 무기가 늘었는데 이 표에 적지 않으면 그 무기가 소리 없이 쏜다. 로켓은 rocketLaunch 로만 소리를 낸다(D-68).
for (const weapon of WEAPONS.list) {
  if (weapon.kind == 'rocket') continue
  if (!byId.has(`shot.${weapon.id}`)) throw new Error(`소리 표에 shot.${weapon.id} 가 없다(src/data/sounds.mjs)`)
}

export const SOUNDS = { list, byId, byWeapon }
