// 게임 화면 영역 · 범위 판정 · 칸 선 긋기(render.md 1절).
// 위 1줄과 아래 2줄은 HUD 자리이므로 게임 화면에서 뺀다.

const HUD_TOP_ROWS = 1
const HUD_BOTTOM_ROWS = 2

export const computeView = (cols, rows) => ({
  left: 0,
  top: HUD_TOP_ROWS,
  cols,
  rows: rows - HUD_TOP_ROWS - HUD_BOTTOM_ROWS,
})

export const inView = (game, sx, sy) => {
  const { view } = game
  return sx >= view.left && sy >= view.top && sx < view.left + view.cols && sy < view.top + view.rows
}

// Bresenham. 두 끝 칸을 포함한 칸 좌표 목록을 시작점부터 차례로 낸다.
export const lineCells = (x0, y0, x1, y1) => {
  const cells = []
  const dx = Math.abs(x1 - x0)
  const dy = -Math.abs(y1 - y0)
  const stepX = x0 < x1 ? 1 : -1
  const stepY = y0 < y1 ? 1 : -1
  let err = dx + dy
  let x = x0
  let y = y0
  for (;;) {
    cells.push({ x, y })
    if (x == x1 && y == y1) return cells
    const e2 = 2 * err
    if (e2 >= dy) {
      err += dy
      x += stepX
    }
    if (e2 <= dx) {
      err += dx
      y += stepY
    }
  }
}
