// Item catalogue. `weight` drives pickItemType; `minStage` gates rarer items to later stages.
// `effect` is applied by the engine: turbo/frost last `durationTicks`, shield adds one charge.

export const ITEM_TYPES = Object.freeze({
  apple: Object.freeze({
    id: 'apple', name: 'Apple', glyph: '●', color: '#ff3b3b',
    points: 10, grow: 1, weight: 60, minStage: 1, effect: null, durationTicks: 0, ttlTicks: 0,
  }),
  golden_star: Object.freeze({
    id: 'golden_star', name: 'Golden Star', glyph: '★', color: '#ffd700',
    points: 50, grow: 2, weight: 8, minStage: 1, effect: null, durationTicks: 0, ttlTicks: 60,
  }),
  turbo_chili: Object.freeze({
    id: 'turbo_chili', name: 'Turbo Chili', glyph: '♨', color: '#ff6a00',
    points: 20, grow: 1, weight: 12, minStage: 2, effect: 'turbo', durationTicks: 40, ttlTicks: 90,
  }),
  frost_berry: Object.freeze({
    id: 'frost_berry', name: 'Frost Berry', glyph: '❄', color: '#7fdbff',
    points: 15, grow: 1, weight: 12, minStage: 2, effect: 'frost', durationTicks: 40, ttlTicks: 90,
  }),
  shield_gem: Object.freeze({
    id: 'shield_gem', name: 'Shield Gem', glyph: '◆', color: '#00ffa3',
    points: 5, grow: 0, weight: 8, minStage: 3, effect: 'shield', durationTicks: 0, ttlTicks: 80,
  }),
})

// rng: () => [0, 1). Returns an ITEM_TYPES entry allowed on stageId, chosen by weight.
export const pickItemType = (rng, stageId = 1) => {
  const pool = Object.values(ITEM_TYPES).filter((t) => t.minStage <= stageId)
  const total = pool.reduce((sum, t) => sum + t.weight, 0)
  let roll = rng() * total
  for (const type of pool) {
    roll -= type.weight
    if (roll < 0) return type
  }
  return pool[pool.length - 1]
}
