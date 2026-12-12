// 틱 순서(architecture.md 4절). 뒤 카드는 이 파일을 고치지 않고 자기 모듈의 본문만 채운다.
// 예외: 2026-12-11 추가 요청의 k14 가 차례 13a(playSounds)를 더했다(audio.md 5절).
// k17 이 frame 인자와 차례 1b(플레이어마다 시뮬레이션 조작 값을 두기)를 더했다(network.md 3절).

import { playSounds } from '../audio/sound.mjs'
import { writeEvents } from '../core/log.mjs'
import { applyEffects } from '../fx/effects.mjs'
import { updateSandbox } from '../ui/sandbox.mjs'
import { updateCamera } from '../world/camera.mjs'
import { applyInput } from './controls.mjs'
import { updateEnemies } from './enemies.mjs'
import { updateExplosions } from './explosions.mjs'
import { updateOrdnance } from './ordnance.mjs'
import { updatePickups } from './pickups.mjs'
import { removePlayer, updatePlayer } from './player.mjs'
import { updateProjectiles } from './projectiles.mjs'
import { emptySimControls, toSimControls } from './sim-controls.mjs'
import { updateSpawner } from './spawner.mjs'
import { localPlayer } from './teams.mjs'
import { updateWeapons } from './weapons.mjs'

// 차례 1b. 단일 판은 이 터미널의 입력에서 만든 값을 그 플레이어에 둔다.
// 네트워크 판(frame = { controls: [slot 마다 값 또는 null], leave: [slot…] })은 빠질 플레이어를 먼저 빼고
// 서버가 보낸 값을 slot 마다 둔다. 자기 조작도 서버가 돌려준 값으로 돈다(network.md 9절).
const applyFrame = (game, frame) => {
  if (!frame) {
    localPlayer(game).controls = toSimControls(game.controls)
    return
  }
  for (const slot of frame.leave ?? []) removePlayer(game, slot)
  for (const player of game.players) player.controls = frame.controls[player.slot] ?? emptySimControls()
}

// frame 이 있으면(네트워크 판) applyInput 을 부르지 않는다. 루프가 로컬 1/60초 틱마다 한 번 부른다(network.md 8절).
export const tickGame = (game, dt, frame) => {
  if (!frame) applyInput(game)
  applyFrame(game, frame)
  if (game.options.sandbox) updateSandbox(game)
  // 차례 2: 제목 · 일시 정지 · 게임 오버 · 도움말에서는 효과만 흘러가고 게임 시간은 멈춘다.
  // 이벤트는 「이번 틱의 이벤트」이므로 여기서도 지워 다음 틱에 다시 처리되지 않게 한다.
  if (game.status != 'playing') {
    applyEffects(game, dt)
    game.events.length = 0
    return
  }
  updatePlayer(game, dt)
  updateWeapons(game, dt)
  updateEnemies(game, dt)
  updateProjectiles(game, dt)
  updateOrdnance(game, dt)
  updateExplosions(game, dt)
  updateSpawner(game, dt)
  updatePickups(game, dt)
  applyEffects(game, dt)
  updateCamera(game, dt)
  writeEvents(game)
  playSounds(game)
  // 차례 14. 같은 틱의 뒤 차례가 앞 차례의 이벤트를 읽을 수 있도록 마지막에 지운다
  game.events.length = 0
  game.time += dt
  game.tick += 1
}
