// RIFF WAV 읽기 · 자르기 · 음량(audio.md 4절). 파일 입출력은 하지 않는다. Buffer 를 받고 Buffer 를 낸다.

const HEADER_BYTES = 44
const PCM_FORMAT = 1
const BITS = 16
const MAX_SAMPLE = 32767
// 파형 중간에서 잘라 생기는 클릭 잡음을 막는 앞쪽 fade-in(audio.md 3절)
const FADE_IN_SECONDS = 0.002

// afconvert 는 fmt 와 data 사이에 FLLR chunk 를 넣으므로 머리 44바이트를 가정하지 않고 chunk 를 차례로 읽는다.
// 크기가 홀수인 chunk 뒤에는 채움 바이트 1개가 있다.
export const readWav = (buffer) => {
  if (buffer.length < 12 || buffer.toString('latin1', 0, 4) != 'RIFF' || buffer.toString('latin1', 8, 12) != 'WAVE') {
    throw new Error('RIFF WAVE 가 아니다')
  }
  let fmt = null
  let data = null
  let offset = 12
  while (offset + 8 <= buffer.length && !(fmt && data)) {
    const id = buffer.toString('latin1', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const body = offset + 8
    if (body + size > buffer.length) throw new Error(`chunk ${id} 가 파일 끝을 넘는다`)
    if (id == 'fmt ') fmt = { format: buffer.readUInt16LE(body), channels: buffer.readUInt16LE(body + 2), sampleRate: buffer.readUInt32LE(body + 4), bits: buffer.readUInt16LE(body + 14) }
    if (id == 'data') data = { body, size }
    offset = body + size + (size & 1)
  }
  if (!fmt) throw new Error('fmt chunk 가 없다')
  if (!data) throw new Error('data chunk 가 없다')
  if (fmt.format != PCM_FORMAT || fmt.bits != BITS) throw new Error(`PCM ${BITS}비트가 아니다(format ${fmt.format}, ${fmt.bits}비트)`)
  const samples = new Int16Array(Math.floor(data.size / 2))
  for (let i = 0; i < samples.length; i++) samples[i] = buffer.readInt16LE(data.body + i * 2)
  return { sampleRate: fmt.sampleRate, channels: fmt.channels, bits: fmt.bits, samples }
}

const writeHeader = (out, sampleRate, dataBytes) => {
  out.write('RIFF', 0, 'latin1')
  out.writeUInt32LE(HEADER_BYTES - 8 + dataBytes, 4)
  out.write('WAVEfmt ', 8, 'latin1')
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(PCM_FORMAT, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(sampleRate, 24)
  out.writeUInt32LE(sampleRate * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(BITS, 34)
  out.write('data', 36, 'latin1')
  out.writeUInt32LE(dataBytes, 40)
}

// clip = { start, seconds, fadeOut, gain }(초 · 초 · 초 · 배율), volume 은 0~100.
// volume / 100 은 1 이하이고 자른 구간 최댓값 × gain 을 32767 이하로 막으므로 곱한 값은 16비트 범위를 넘지 않는다(D-88).
export const clipWav = (samples, clip, { sampleRate, volume }) => {
  const first = Math.round(clip.start * sampleRate)
  const count = Math.round(clip.seconds * sampleRate)
  if (first + count > samples.length) {
    throw new Error(`start + seconds(${clip.start} + ${clip.seconds}초)가 원본 길이 ${(samples.length / sampleRate).toFixed(3)}초를 넘는다`)
  }
  let peak = 0
  for (let i = first; i < first + count; i++) peak = Math.max(peak, Math.abs(samples[i]))
  if (peak * clip.gain > MAX_SAMPLE) {
    throw new Error(`자른 구간 최댓값 ${peak} × gain ${clip.gain} = ${Math.round(peak * clip.gain)} 이 ${MAX_SAMPLE} 을 넘는다`)
  }
  const scale = (volume / 100) * clip.gain
  const fadeIn = Math.max(1, Math.round(FADE_IN_SECONDS * sampleRate))
  const fadeOut = Math.max(1, Math.round(clip.fadeOut * sampleRate))
  const out = Buffer.alloc(HEADER_BYTES + count * 2)
  writeHeader(out, sampleRate, count * 2)
  for (let i = 0; i < count; i++) {
    const envelope = Math.min(1, (i + 1) / fadeIn, (count - i) / fadeOut)
    out.writeInt16LE(Math.round(samples[first + i] * scale * envelope), HEADER_BYTES + i * 2)
  }
  return out
}
