// 소리 원본마다 길이 · 최댓값(절댓값) · 앞 무음 길이를 잰다(audio.md 3절, D-71).
// src/data/sounds.mjs 의 clip 의 start · seconds · gain 은 이 출력으로 정한다. 원본을 다시 생성하면 다시 돌린다.
// 앞 무음 = 최댓값의 5% 를 처음 넘는 표본의 시각. 끝 = 최댓값의 5% 를 마지막으로 넘는 표본의 시각.
// 사용법: node tools/measure-sounds.mjs

import { readdirSync, readFileSync } from 'node:fs'
import { readWav } from '../src/audio/wav.mjs'

const DIR = new URL('../src/data/sounds/', import.meta.url)
const THRESHOLD = 0.05

const measure = (name) => {
  const { sampleRate, channels, bits, samples } = readWav(readFileSync(new URL(name, DIR)))
  let peak = 0
  let peakAt = 0
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i])
    if (value > peak) {
      peak = value
      peakAt = i
    }
  }
  const limit = peak * THRESHOLD
  const lead = samples.findIndex((s) => Math.abs(s) > limit)
  const tail = samples.findLastIndex((s) => Math.abs(s) > limit)
  const seconds = (i) => (i / sampleRate).toFixed(3)
  return {
    id: name.replace(/\.wav$/, ''),
    format: `${bits}bit ${channels}ch ${sampleRate}Hz`,
    length: seconds(samples.length),
    peak,
    peakAt: seconds(peakAt),
    lead: seconds(lead),
    tail: seconds(tail),
  }
}

const rows = readdirSync(DIR).filter((name) => name.endsWith('.wav')).sort().map(measure)
console.log('| 소리 id | 형식 | 길이(초) | 최댓값 | 최댓값 시각(초) | 앞 무음(초) | 5% 를 마지막으로 넘는 시각(초) |')
console.log('|---|---|---|---|---|---|---|')
for (const r of rows) console.log(`| ${r.id} | ${r.format} | ${r.length} | ${r.peak} | ${r.peakAt} | ${r.lead} | ${r.tail} |`)
