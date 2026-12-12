// 싸우는 개체 목록 · 상대 편 판정 · 편 찾기 · 플레이어 slot 색 · 이 터미널의 플레이어(gameplay.md 10절, network.md 3절).
// 개체 목록을 만드는 곳과 「상대 편인가」를 판정하는 곳은 이 파일 하나다. 명중 · 폭발 · 화면은 이 함수들만 읽는다.

import { TEAMS } from '../data/teams.mjs'

// 싸우는 개체 전부. 죽었거나 끊겨 빠진(left) 플레이어는 넣지 않는다.
export const combatants = (game) => [...game.players.filter((p) => p.alive && !p.left), ...game.enemies]

// 동맹 · 개인전 같은 관계가 생기면 이 함수 하나를 고친다.
export const isHostile = (teamA, teamB) => teamA != teamB

export const hostilesOf = (game, team) => combatants(game).filter((e) => e.alive && isHostile(team, e.team))

// entity 에서 가장 가까운 살아 있는 상대 편 개체. 거리가 같으면 목록 앞(플레이어는 slot 이 작은 쪽)이다. 없으면 null.
// 적 AI(enemies.mjs)의 목표와 예고선(render/enemy-overlays.mjs)이 같은 판정을 쓴다. 적 AI 는 틱마다 편별로 한 번 만든
// hostiles 를 넘기고, 그 틱 안에서 죽은 개체는 alive 로 거른다.
export const nearestHostile = (game, entity, hostiles = hostilesOf(game, entity.team)) => {
  let best = null
  let bestDistance = Infinity
  for (const target of hostiles) {
    if (!target.alive) continue
    const distance = (target.x - entity.x) ** 2 + (target.y - entity.y) ** 2
    if (distance < bestDistance) {
      best = target
      bestDistance = distance
    }
  }
  return best
}

// 이 터미널의 플레이어. localSlot 은 클라이언트마다 다르므로 시뮬레이션은 이 함수를 부르지 않는다.
// 예외는 이 터미널 몫만 세는 통계 shotsFired · shotsHit 이다(network.md 3절, 상태 hash 에 넣지 않는다).
export const localPlayer = (game) => game.players[game.localSlot]

export const teamOf = (id) => {
  const team = TEAMS.byId.get(id)
  if (!team) throw new Error(`편 표에 없는 id: ${id}`)
  return team
}

// slot 이 members 길이 이상이면 편 표에 색을 더해야 한다.
export const memberColor = (entity) => {
  const { members } = teamOf(entity.team)
  if (entity.slot >= members.length) throw new Error(`편 ${entity.team} 의 members 에 slot ${entity.slot} 의 색이 없다(${members.length}개)`)
  return members[entity.slot]
}
