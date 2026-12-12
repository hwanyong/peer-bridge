// 상태 hash(network.md 9절). 서버 t 가 120 의 배수인 틱을 tickGame 에 넣은 직후 계산해 서버에 보낸다(k19).
// 같은 시드 · 같은 조작 값이면 클라이언트마다 같아야 하는 칸만 넣는다. 이 터미널 몫만 세는 stats.shotsFired · shotsHit,
// 화면에만 쓰는 칸(messages · fx · camera · view)은 넣지 않는다.

import { WEAPONS } from '../data/weapons.mjs'

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

// FNV-1a 32비트. 수는 Float64Array 의 바이트로, 글자는 UTF-8 바이트와 그 길이로 넣는다.
const createDigest = () => {
  const number = new Float64Array(1)
  const numberBytes = new Uint8Array(number.buffer)
  const encoder = new TextEncoder()
  let hash = FNV_OFFSET
  const bytes = (list) => {
    for (const b of list) hash = Math.imul(hash ^ b, FNV_PRIME) >>> 0
  }
  const num = (value) => {
    number[0] = value
    bytes(numberBytes)
  }
  const text = (value) => {
    const encoded = encoder.encode(value)
    num(encoded.length)
    bytes(encoded)
  }
  return { num, text, hex: () => hash.toString(16).padStart(8, '0') }
}

// 무기는 무기 표 차례로 센다(loadout.slots 의 키 차례에 기대지 않는다)
const addLoadout = (digest, loadout) => {
  digest.text(loadout.current)
  digest.num(loadout.grenades)
  for (const spec of WEAPONS.list) {
    const ammo = loadout.slots[spec.id]
    if (!ammo) continue
    digest.text(spec.id)
    digest.num(ammo.mag)
    digest.num(ammo.reserve)
  }
}

const countKind = (list, kind) => list.reduce((n, o) => n + (o.kind == kind ? 1 : 0), 0)

export const stateHash = (game) => {
  const digest = createDigest()
  digest.num(game.tick)
  digest.num(game.rng.state())
  digest.num(game.players.length)
  for (const p of game.players) {
    digest.num(Number(p.alive))
    digest.num(p.x)
    digest.num(p.y)
    digest.num(p.hp)
    digest.num(p.armor)
    addLoadout(digest, p.weapons)
  }
  digest.num(game.enemies.length)
  for (const e of game.enemies) {
    digest.num(e.id)
    digest.num(e.x)
    digest.num(e.y)
    digest.num(e.hp)
  }
  digest.num(game.projectiles.length)
  digest.num(countKind(game.ordnance, 'grenade'))
  digest.num(countKind(game.ordnance, 'rocket'))
  digest.num(game.pickups.length)
  digest.num(game.wave.number)
  digest.num(game.stats.score)
  return digest.hex()
}
