// 좌표 단위(world.md 1절). 칸 하나는 가로 1단위 × 세로 2단위다.

export const ASPECT = 2

export const cellOf = (x, y) => ({ tx: Math.floor(x), ty: Math.floor(y / ASPECT) })

export const tileCenter = (tx, ty) => ({ x: tx + 0.5, y: (ty + 0.5) * ASPECT })
