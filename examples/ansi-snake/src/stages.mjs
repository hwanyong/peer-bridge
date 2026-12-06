// 5 stages on a 30x18 playfield. Cells outside 0..width-1 / 0..height-1 are the border wall.
// `start` is the snake head cell and direction; the body extends opposite to `dir`.

const W = 30
const H = 18

const stage = (def) => Object.freeze({ width: W, height: H, obstacles: [], portals: [], hazards: [], ...def })

export const STAGES = Object.freeze([
  stage({
    id: 1, name: 'Neon Meadow', subtitle: 'Open field. Learn the moves.',
    tickMs: 140, targetScore: 100, start: { x: 6, y: 9, dir: 'right' },
    palette: { border: '#39ff14', snakeHead: '#b6ff6b', snakeBody: '#3ddc84', snakeTail: '#1b7f4b', wall: '#2e8b57', bgTint: '#06140a' },
  }),
  stage({
    id: 2, name: 'Twin Pillars', subtitle: 'Weave between the monoliths.',
    tickMs: 125, targetScore: 150, start: { x: 4, y: 2, dir: 'right' },
    palette: { border: '#00e5ff', snakeHead: '#9ff6ff', snakeBody: '#22b8cf', snakeTail: '#0b5f73', wall: '#4b6cb7', bgTint: '#050d18' },
    obstacles: [{ x: 9, y: 4, w: 2, h: 10 }, { x: 19, y: 4, w: 2, h: 10 }],
  }),
  stage({
    id: 3, name: 'Portal Labyrinth', subtitle: 'Step in one gate, out the other.',
    tickMs: 115, targetScore: 200, start: { x: 6, y: 9, dir: 'right' },
    palette: { border: '#b388ff', snakeHead: '#e1c4ff', snakeBody: '#9c6bff', snakeTail: '#4a2a8a', wall: '#6a1b9a', bgTint: '#0d0618' },
    obstacles: [
      { x: 0, y: 6, w: 12, h: 1 }, { x: 18, y: 6, w: 12, h: 1 },
      { x: 0, y: 11, w: 12, h: 1 }, { x: 18, y: 11, w: 12, h: 1 },
    ],
    portals: [
      { id: 'A', a: { x: 2, y: 2 }, b: { x: 27, y: 15 }, color: '#ff4fd8' },
      { id: 'B', a: { x: 27, y: 2 }, b: { x: 2, y: 15 }, color: '#4fd1ff' },
    ],
  }),
  stage({
    id: 4, name: 'Magma Crossfire', subtitle: 'Fireballs patrol the cross.',
    tickMs: 105, targetScore: 250, start: { x: 4, y: 12, dir: 'right' },
    palette: { border: '#ff6d00', snakeHead: '#ffd180', snakeBody: '#ff9100', snakeTail: '#8d2b00', wall: '#bf360c', bgTint: '#180602' },
    obstacles: [
      { x: 14, y: 3, w: 2, h: 4 }, { x: 14, y: 11, w: 2, h: 4 },
      { x: 5, y: 8, w: 4, h: 2 }, { x: 21, y: 8, w: 4, h: 2 },
    ],
    hazards: [
      { x: 3, y: 3, dx: 1, dy: 0, everyTicks: 2 },
      { x: 26, y: 15, dx: -1, dy: 0, everyTicks: 2 },
      { x: 11, y: 1, dx: 0, dy: 1, everyTicks: 3 },
    ],
  }),
  stage({
    id: 5, name: 'Cyber Core', subtitle: 'Portals, drones and a sealed core.',
    tickMs: 95, targetScore: 320, start: { x: 4, y: 9, dir: 'right' },
    palette: { border: '#ff1744', snakeHead: '#ffffff', snakeBody: '#00e676', snakeTail: '#00695c', wall: '#37474f', bgTint: '#02080c' },
    obstacles: [
      { x: 12, y: 7, w: 6, h: 4 },
      { x: 4, y: 3, w: 3, h: 1 }, { x: 23, y: 3, w: 3, h: 1 },
      { x: 4, y: 14, w: 3, h: 1 }, { x: 23, y: 14, w: 3, h: 1 },
    ],
    portals: [
      { id: 'A', a: { x: 1, y: 1 }, b: { x: 28, y: 16 }, color: '#ffea00' },
      { id: 'B', a: { x: 28, y: 1 }, b: { x: 1, y: 16 }, color: '#18ffff' },
    ],
    hazards: [
      { x: 8, y: 5, dx: 1, dy: 1, everyTicks: 3 },
      { x: 22, y: 12, dx: -1, dy: -1, everyTicks: 3 },
    ],
  }),
])

export const getStage = (id) => STAGES.find((s) => s.id == Number(id)) ?? STAGES[0]
