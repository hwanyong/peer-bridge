// 편 표(gameplay.md 10절). list 는 표의 객체 배열, byId 는 id → 객체.
// mark: 그 편 개체가 선 칸의 배경색. shot: 그 편 탄환 · 로켓의 색.
// members: 플레이어 slot 마다의 글자색(플레이어가 없는 편은 빈 배열).
// 행을 더하면 편이 늘어난다. 명중 · 폭발 · 화면은 game/teams.mjs 의 함수만 읽으므로 다른 곳을 고치지 않는다.

const list = [
  { id: 'squad', name: '분대', mark: 0x0a4a40, shot: 0xfff4a0, members: [0x40e0ff, 0x7cff6a, 0xffd84a, 0xff8cf0] },
  { id: 'horde', name: '적', mark: 0x5a0a18, shot: 0xff5040, members: [] },
]

export const TEAMS = { list, byId: new Map(list.map((team) => [team.id, team])) }
