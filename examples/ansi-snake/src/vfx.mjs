// Visual effects driven by engine events. Positions are in board cell units (floats).
// Call handleEvents(events, snapshot) after each engine step and update() once per rendered frame.
import { hslToRgb, lerpRgb, toRgb } from './ansi.mjs'
import { ITEM_TYPES } from './items.mjs'

const GLYPHS = ['*', '+', '·', '✦', '°']
const CHOMP_FRAMES = 6
const WAVE_SPEED = 1.5 // segments per frame
const WAVE_SPAN = 3 // segments lit on each side of the front

export class VfxEngine {
  constructor({ rng = Math.random, particles = true, colorWave = true } = {}) {
    this.rng = rng
    this.settings = { particles, colorWave }
    Object.assign(this, { frame: 0, chomp: 0, wave: null, particles: [], popups: [], flash: null, shake: null })
  }

  burst(x, y, color, count = 18, { speed = 0.6, life = 14 } = {}) {
    if (!this.settings.particles) return
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (this.rng() - 0.5) * 0.4
      const v = speed * (0.6 + this.rng() * 0.7)
      const maxLife = Math.round(life * (0.7 + this.rng() * 0.6))
      this.particles.push({
        x: x + 0.5, y: y + 0.5, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v * 0.6, drag: 0.86,
        life: maxLife, maxLife, glyph: GLYPHS[i % GLYPHS.length], color: toRgb(color),
      })
    }
  }

  swirl(x, y, color) {
    if (!this.settings.particles) return
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2
      this.particles.push({
        x: x + 0.5 + Math.cos(angle) * 2, y: y + 0.5 + Math.sin(angle) * 1.2,
        vx: -Math.sin(angle) * 0.35 - Math.cos(angle) * 0.15, vy: Math.cos(angle) * 0.25 - Math.sin(angle) * 0.1,
        drag: 0.9, life: 12, maxLife: 12, glyph: i % 2 ? '°' : '·', color: toRgb(color),
      })
    }
  }

  startWave(rainbow, snapshot) {
    if (this.settings.colorWave) this.wave = { front: 0, rainbow, length: snapshot?.snake?.length ?? 3 }
  }

  popup(x, y, text, color, life = 18) { this.popups.push({ x, y, text, color: toRgb(color), life, maxLife: life }) }
  flashBorder(color, life = 8) { this.flash = { color: toRgb(color), life, maxLife: life } }
  shakeScreen(magnitude, life) { this.shake = { magnitude, life } }

  handleEvents(events = [], snapshot = null) {
    const head = snapshot?.snake?.[0] ?? { x: 0, y: 0 }
    const portalColor = (id) => snapshot?.stage?.portals?.find((p) => p.id == id)?.color ?? '#ff4fd8'
    for (const ev of events) {
      if (ev.type == 'eat') {
        const type = ITEM_TYPES[ev.item]
        this.chomp = CHOMP_FRAMES
        this.startWave(ev.item == 'golden_star', snapshot)
        this.burst(ev.x, ev.y, type.color, ev.item == 'golden_star' ? 28 : 18)
        this.popup(ev.x, ev.y - 1, `+${ev.points}`, type.color)
        this.flashBorder(type.color, 5)
      }
      if (ev.type == 'combo') {
        this.popup(head.x - 2, head.y - 2, `COMBO x${ev.combo}!`, hslToRgb(this.frame * 20, 1, 0.6), 24)
        this.burst(head.x, head.y, '#ffffff', 16, { speed: 0.9, life: 10 })
      }
      if (ev.type == 'portal') {
        this.swirl(ev.x, ev.y, portalColor(ev.id))
        this.flashBorder(portalColor(ev.id), 6)
      }
      if (ev.type == 'shield_break') {
        this.burst(ev.x, ev.y, '#00ffa3', 20, { speed: 0.8 })
        this.popup(ev.x, ev.y - 1, 'SHIELD!', '#00ffa3')
        this.flashBorder('#00ffa3', 10)
        this.shakeScreen(1, 6)
      }
      if (ev.type == 'collision') {
        this.burst(ev.x, ev.y, '#ff1744', 24, { speed: 1, life: 18 })
        this.flashBorder('#ff1744', 14)
        this.shakeScreen(2, 14)
      }
      if (ev.type == 'stage_clear') {
        this.startWave(true, snapshot)
        for (const seg of snapshot?.snake?.filter((_, i) => i % 3 == 0) ?? []) this.burst(seg.x, seg.y, hslToRgb(this.rng() * 360, 1, 0.6), 16)
        this.flashBorder('#ffd700', 20)
      }
    }
  }

  update() {
    this.frame++
    this.chomp = Math.max(0, this.chomp - 1)
    if (this.wave) {
      this.wave.front += WAVE_SPEED
      if (this.wave.front > this.wave.length + WAVE_SPAN) this.wave = null
    }
    for (const p of this.particles) {
      p.x += p.vx
      p.y += p.vy
      p.vx *= p.drag
      p.vy *= p.drag
      p.life--
    }
    this.particles = this.particles.filter((p) => p.life > 0)
    for (const p of this.popups) { p.y -= 0.2; p.life-- }
    this.popups = this.popups.filter((p) => p.life > 0)
    if (this.flash && --this.flash.life <= 0) this.flash = null
    if (this.shake && --this.shake.life <= 0) this.shake = null
  }

  // Colour of segment `index` (0 = head) for a snake of `length` segments, as [r, g, b].
  getSegmentColor(index, length, palette) {
    const t = length > 1 ? index / (length - 1) : 0
    let color = index == 0 ? toRgb(palette.snakeHead) : lerpRgb(palette.snakeBody, palette.snakeTail, t)
    const lit = this.wave ? 1 - Math.abs(this.wave.front - index) / WAVE_SPAN : 0
    if (lit > 0) {
      const glow = this.wave.rainbow ? hslToRgb(this.frame * 15 + index * 28, 1, 0.62) : lerpRgb(palette.snakeHead, '#ffffff', 0.6)
      color = lerpRgb(color, glow, lit)
    }
    if (index == 0 && this.chomp > 0) color = lerpRgb(color, '#ffffff', Math.abs(Math.sin((this.chomp / CHOMP_FRAMES) * Math.PI)))
    return color
  }

  getChompLevel() { return this.chomp / CHOMP_FRAMES }

  getShakeOffset() {
    if (!this.shake) return { x: 0, y: 0 }
    const m = this.shake.magnitude
    return { x: Math.round((this.rng() * 2 - 1) * m * 2), y: Math.round((this.rng() * 2 - 1) * m * 0.5) }
  }

  getBorderColor(base) {
    if (!this.flash) return toRgb(base)
    return lerpRgb(base, this.flash.color, this.flash.life / this.flash.maxLife)
  }

  getStats() {
    return { frame: this.frame, particles: this.particles.length, popups: this.popups.length, wave: Boolean(this.wave), flash: Boolean(this.flash), shake: Boolean(this.shake) }
  }
}
