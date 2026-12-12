// 벡터 · 각도 계산 함수. 각도는 라디안, 0 이 오른쪽(+x), π/2 가 아래(+y)다(world.md 1절).

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v)

// 길이가 0 이면 { x: 0, y: 0 } 을 돌려준다(멈춰 있는 이동 입력).
export const norm = (x, y) => {
  const l = Math.hypot(x, y)
  if (l == 0) return { x: 0, y: 0 }
  return { x: x / l, y: y / l }
}

export const angleTo = (x0, y0, x1, y1) => Math.atan2(y1 - y0, x1 - x0)
