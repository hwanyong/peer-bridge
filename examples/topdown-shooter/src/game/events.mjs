// 이벤트(architecture.md 5절). 시스템 사이의 결합은 game.events 로만 한다.
// 표에 없는 type 은 예외로 막는다. 오타 난 type 은 아무도 읽지 않아 조용히 사라지기 때문이다.

const EVENT_TYPES = new Set([
  'shot',
  'bulletHitWall',
  'damage',
  'death',
  'explosion',
  'throw',
  'bounce',
  'rocketLaunch',
  'pickup',
  'itemSpawn',
  'enemySpawn',
  'waveStart',
  'reload',
  'dash',
  'tileDestroyed',
  'ignite',
  'telegraph',
])

// 필드에 type · t 가 있으면 뒤에 펼친 값이 이벤트 type · 시각을 덮어 그 이벤트를 아무도 찾지 못한다(D-45).
// 개체 종류는 entityType 으로 넣는다.
const RESERVED_FIELDS = ['type', 't']

export const emit = (game, type, fields) => {
  if (!EVENT_TYPES.has(type)) throw new Error(`이벤트 표에 없는 type: ${type}`)
  const reserved = RESERVED_FIELDS.find((name) => Object.hasOwn(fields, name))
  if (reserved) throw new Error(`이벤트 ${type} 의 필드 이름 ${reserved} 는 쓸 수 없다(entityType 을 쓴다)`)
  const event = { type, t: game.time, ...fields }
  game.events.push(event)
  return event
}
