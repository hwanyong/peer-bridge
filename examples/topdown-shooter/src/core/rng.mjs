// 시드 난수(mulberry32). 반환한 함수를 부를 때마다 [0, 1) 의 수를 낸다.
// 내부 상태는 반환한 함수가 갖고, 그 함수는 game.rng · game.fx.rng 에 둔다.
// next.state() 는 지금 상태(32비트 정수)를 읽기만 한다. 상태 hash(game/digest.mjs)가 쓴다(network.md 9절).

export const createRng = (seed) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  next.state = () => state
  return next
}
