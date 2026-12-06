// JSON persistence for high scores, options and stage unlock progress.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

const MAX_SCORES = 10
const DEFAULT_OPTIONS = Object.freeze({ speed: 1, colorWave: true, particles: true, autoPilot: false })

const freshData = () => ({ version: 2, highScores: [], options: { ...DEFAULT_OPTIONS }, unlockedStage: 1 })

export class ScoreStore {
  constructor({ filePath = join(homedir(), '.ansi-snake.json') } = {}) {
    this.filePath = filePath
    this.data = freshData()
  }

  async load() {
    const raw = await readFile(this.filePath, 'utf8').catch((error) => {
      if (error.code == 'ENOENT') return null
      throw error
    })
    if (raw == null) return this
    const parsed = JSON.parse(raw)
    const base = freshData()
    this.data = {
      ...base,
      highScores: Array.isArray(parsed.highScores) ? parsed.highScores.slice(0, MAX_SCORES) : [],
      options: { ...base.options, ...parsed.options },
      unlockedStage: Number.isInteger(parsed.unlockedStage) ? parsed.unlockedStage : 1,
    }
    return this
  }

  async save() {
    await mkdir(dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.tmp`
    await writeFile(tmp, JSON.stringify(this.data, null, 2) + '\n', 'utf8')
    await rename(tmp, this.filePath)
    return this
  }

  // Returns the 1-based rank of the new entry, or 0 when it did not make the table.
  addScore({ name = 'PLAYER', score, stageId = 1, at = new Date().toISOString() }) {
    const entry = { name: String(name).slice(0, 12), score: Number(score) || 0, stageId, at }
    const list = [...this.data.highScores, entry].sort((a, b) => b.score - a.score)
    this.data.highScores = list.slice(0, MAX_SCORES)
    return this.data.highScores.indexOf(entry) + 1
  }

  getHighScores(limit = MAX_SCORES) {
    return this.data.highScores.slice(0, limit).map((entry) => ({ ...entry }))
  }

  getOptions() {
    return { ...this.data.options }
  }

  setOptions(patch = {}) {
    this.data.options = { ...this.data.options, ...patch }
    return this.getOptions()
  }

  unlockStage(stageId) {
    this.data.unlockedStage = Math.max(this.data.unlockedStage, Number(stageId) || 1)
    return this.data.unlockedStage
  }

  getUnlockedStage() {
    return this.data.unlockedStage
  }
}
