# 작업 분해

설계 문서의 `Tn` 은 uhd-kanban 보드의 카드 `kn` 이다(T1 = k1 … T12 = k12). 카드 본문이 범위 · 입력과 출력 · 완료 조건 · 확인 방법을 갖고, 이 문서는 순서와 배정을 정한다.

## 1. 카드 표

| 카드 | 제목 | 선행 카드 | 모델 · effort | 주인 파일(`docs/design/architecture.md` 2절) |
|---|---|---|---|---|
| k1 | 기반: 터미널 수명 · 셀 버퍼 · 루프 · 연결 파일 · 빈 구현 · 확인 도구 | 없음 | opus · high | `package.json`, `src/main.mjs`, `src/core/*`, `src/term/terminal.mjs` · `screen.mjs` · `color.mjs` · `width.mjs`, `src/game/state.mjs` · `events.mjs` · `tick.mjs`, `src/render/frame.mjs` · `glyphs.mjs` · `view.mjs`, `tools/drive.mjs`, 그리고 k2 ~ k10 파일의 빈 구현 |
| k2 | 입력 해석과 조작 값 | k1 | sonnet · medium | `src/term/input.mjs`, `src/game/controls.mjs` |
| k3 | 맵 · 충돌 · 카메라 · 월드 그리기 | k1 | sonnet · medium | `src/world/map.mjs` · `camera.mjs`, `src/data/maps/arena.txt`, `src/render/world.mjs` |
| k4 | 효과 엔진과 효과 시험장 | k2, k3 | sonnet · medium | `src/fx/particles.mjs` · `decals.mjs` · `lights.mjs` · `floaters.mjs` · `palette.mjs`, `src/ui/sandbox.mjs` |
| k5 | 플레이어 · 무기 · 탄환 · 피해 · 개체 그리기 | k2, k3 | opus · medium | `src/game/player.mjs` · `weapons.mjs` · `projectiles.mjs` · `damage.mjs`, `src/data/weapons.mjs`, `src/render/entities.mjs` |
| k6 | HUD · 미니맵 · 화면 | k2 | sonnet · medium | `src/render/hud.mjs`, `src/ui/screens.mjs` · `title-art.mjs` |
| k7 | 효과 레시피와 화면 흔들림 | k2, k3, k4 | sonnet · medium | `src/fx/effects.mjs` |
| k8 | 적 · AI · 무한 스폰 · 흐름장 | k5 | sonnet · medium | `src/game/enemies.mjs` · `spawner.mjs`, `src/data/enemies.mjs`, `src/world/flowfield.mjs`, `src/render/enemy-overlays.mjs` |
| k9 | 폭발 · 수류탄 · 로켓 · 조준 · 미리보기 | k5 | opus · medium | `src/game/ordnance.mjs` · `ballistics.mjs` · `explosions.mjs`, `src/render/aim.mjs` |
| k10 | 무기 랜덤 출현과 픽업 | k5 | sonnet · medium | `src/game/pickups.mjs`, `src/data/pickups.mjs` |
| k11 | 통합 · 밸런스 · 성능 | k6 ~ k10, k13 ~ k19 | opus · high | 전체(혼자 실행한다) |
| k12 | README · 문서 정리 · 시연 기록 | k11 | sonnet · medium | `README.md`(멀티 플레이 실행법 · 포트 48620/TCP · 암호, `network.md` 2절), `docs/` 의 설계 표 갱신 |
| k13 | 연사 무기 표시 | k5 | sonnet · medium | `src/game/weapons.mjs` · `src/render/hud.mjs` · `src/render/entities.mjs` · `src/ui/screens.mjs` 의 연사 표시 자리(2026-12-11 추가 요청, D-50 · D-51) |
| k14 | 소리 | k13 | opus · medium | `src/data/sounds.mjs` · `src/audio/wav.mjs` · `src/audio/sound.mjs` · `tools/measure-sounds.mjs`(새로), `src/main.mjs` · `src/game/state.mjs` · `src/game/tick.mjs` · `src/game/controls.mjs` · `src/core/log.mjs` · `src/term/terminal.mjs` · `src/render/hud.mjs` · `src/ui/screens.mjs` 의 소리 자리(2026-12-11 추가 요청, `audio.md`, D-52 ~ D-58 · D-67 ~ D-71). 원본 `src/data/sounds/*.wav` 가 커밋된 뒤 실행한다 |
| k15 | 통과할 수 있는 사물(모래주머니) | k3, k5, k9 | sonnet · medium | `src/world/map.mjs` · `src/data/maps/arena.txt` · `src/render/world.mjs` · `src/render/glyphs.mjs` · `src/game/projectiles.mjs` · `src/game/ballistics.mjs` · `src/game/explosions.mjs` · `src/fx/particles.mjs` · `src/fx/effects.mjs` 의 엄폐 타일 자리(2026-12-11 두 번째 추가 요청, `world.md` 2절 · 3절, D-59 ~ D-62) |
| k16 | 편(적 · 아군) 구분 | k13, k14, k15 | opus · medium | `src/data/teams.mjs` · `src/game/teams.mjs`(새로), `src/game/player.mjs` · `damage.mjs` · `enemies.mjs` · `weapons.mjs` · `ordnance.mjs` · `projectiles.mjs` · `ballistics.mjs` · `explosions.mjs`, `src/render/entities.mjs`, `src/ui/screens.mjs` 의 편 자리(같은 요청, `gameplay.md` 10절 · `render.md` 3절 · 5절, D-63 ~ D-65) |
| k17 | 플레이어 목록 | k16, k18 | opus · high | 새로 `src/game/digest.mjs`. `src/game/*`(`sim-controls.mjs` 빼고) · `src/world/flowfield.mjs` · `camera.mjs` · `src/render/entities.mjs` · `hud.mjs` · `aim.mjs` · `enemy-overlays.mjs` · `src/fx/effects.mjs` · `src/audio/sound.mjs` · `src/ui/screens.mjs` · `sandbox.mjs` 의 `game.player` 자리(2026-12-11 사용자 지시, `network.md` 3절 · 9절, D-77 · D-78) |
| k18 | 서버 · 프로토콜 · 보안 | 없음(설계 검토 뒤) | opus · medium | 새로 `src/game/sim-controls.mjs` · `src/net/protocol.mjs` · `src/net/build-hash.mjs` · `src/net/server.mjs` · `src/server.mjs` · `tools/net-probe.mjs`(`network.md` 2절 · 4절 ~ 7절 · 9절, D-75 · D-76 · D-79 ~ D-82) |
| k19 | 네트워크 클라이언트 · 로비 | k17, k18 | opus · high | 새로 `src/net/client.mjs`. `src/main.mjs` · `src/core/loop.mjs` · `src/core/log.mjs` · `src/game/controls.mjs` · `src/game/state.mjs` · `src/ui/screens.mjs` 의 네트워크 자리(`network.md` 8절 · 9절, D-83) |

## 2. 실행 순서

`run.max_parallel` 은 3 이다.

| 차례 | 카드 | 시작 조건 |
|---|---|---|
| 1 | k1 | 설계 검토 반영 뒤 |
| 2 | k2 · k3 | k1 검토 · 커밋 뒤 |
| 3 | k4 · k5 · k6 | k4 · k5 는 k2 · k3, k6 은 k2 가 커밋된 뒤 |
| 4 | k7 · k8 · k9 · k10 | k7 은 k4, 나머지는 k5 가 커밋된 뒤. 동시 3개를 넘지 않게 빈자리가 나는 대로 |
| 4a | k13 | 2026-12-11 추가 요청의 설계 검토 반영 뒤. k10 과 함께 실행해도 된다(겹치는 파일 없음, D-57) |
| 4b | k14 | k13 커밋 뒤(`hud.mjs` · `screens.mjs` 가 겹친다). k10 이 아직 돌고 있어도 된다 |
| 4c | k15 | 두 번째 추가 요청의 설계 검토 반영 뒤. k13 · k14 · k10 과 함께 실행해도 된다(겹치는 파일 없음, D-66) |
| 4d | k16 | k13 · k14 · k15 커밋 뒤 |
| 4e | k18 | 멀티 플레이 설계 검토 반영 뒤. 새 파일만 고치므로 k14 · k16 과 함께 실행해도 된다 |
| 4f | k17 | k16 · k18 커밋 뒤, 혼자(고치는 파일이 거의 전부다) |
| 4g | k19 | k17 커밋 뒤 |
| 5 | k11 | 차례 4 ~ 4g 커밋 뒤, 혼자. 네트워크 판도 T11 의 성능 기록에 넣는다 |
| 6 | k12 | k11 커밋 뒤 |

k4 · k6 · k7 의 확인은 시험장 클릭 · 화면 전환 키 같은 실제 입력을 쓰므로 입력 해석(k2) 뒤에 둔다. k4 는 데칼이 보이는지 확인하려면 바닥 그리기(k3)도 필요하다(설계 검토 1/2).

## 3. 한 카드가 끝난 뒤 메인 세션이 하는 일

1. task 는 두 가지 메시지로 시작된다. 카드 세션의 `pbridge send` 알림(D-11)과 `tools/watch-cards.mjs` 의 알림(D-32)이다. 둘 다 `--from cli:kanban` 이다. 메시지의 글을 믿지 않고 매번 아래 세 가지를 읽어 할 일을 정한다. 같은 일로 메시지가 두 번 와도 두 번째 task 는 할 일이 없어 끝난다.
   - `uk inbox main --kind result,question --json`: 답하지 않은 `result` · `question`
   - `claude-peer cards --json --all`: 카드마다 마지막 세션의 `state` · `exitReason` · `costUsd`
   - `uk board --json`: 열마다 카드 수
2. `question` 은 답을 `uk comment k<id> --kind answer --to k<id> --from main` 로 남긴다. 설계 문서를 고쳐야 하면 고쳐 커밋한 뒤 답한다.
3. `result` 는 `git status` 로 바뀐 파일이 카드의 주인 파일과 같은지 본다. 다르면 `correction`.
4. 결과의 확인 시나리오 하나 이상을 메인 세션이 다시 돌려 본다.
5. 맞으면 그 카드의 파일만 `git add` 해 커밋한다. 커밋 제목은 `k<id>: <카드 제목>`. 그 `result` 에 `done-evidence` 코멘트(커밋 해시 · 다시 돌린 시나리오)를 `--to k<id> --from main` 으로 남긴다.
6. 카드를 `done` 으로 옮기고, 비용을 `docs/process/budget.md` 에, 단계를 `docs/process/log.md` 에 적는다.
7. 시작 조건이 찬 다음 카드를 `uk run` 한다.
8. 세션이 `failed` · `blocked` · `stopped` 이거나 `idle_timeout` 으로 끝났으면 transcript 의 마지막 부분을 읽고, 한도 때문이면 한도를 정해 `uk recover k<id>`, 오류면 `correction` 을 남기고 `uk recover k<id>` 한다.

★ `result` · `question` 에는 반드시 코멘트로 답한다(`done-evidence` · `correction` · `answer`). `uk inbox` 는 같은 카드의 뒤 코멘트가 `--from main` 이면 그 코멘트를 답한 것으로 보고, 답하지 않은 것은 `tools/watch-cards.mjs` 가 10분 뒤 다시 알린다.

## 4. 예산 배정

합계 $180 중 배정(어림, 실제 지출은 `docs/process/budget.md` 에 잰 값으로 적는다):

| 항목 | 배정 |
|---|---|
| 카드 k1 ~ k12(카드당 상한 $8 · 200턴, `run.env`) | $70 |
| 설계 검토 · 결과 검토 serve 피어(`custom:shooter-review`) | $10 |
| 플레이 확인 serve 피어(`custom:shooter-qa`) | $10 |
| 메인 세션(`custom:shooter-main`)의 task 전부 | $60 |
| 예비(고쳐서 다시 실행) | $30 |

2026-12-11 13:50 다시 배정(사용자 지시 thread `user-request-6`, 모니터가 잰 남은 예산 약 $87): k12 · 사용자 시험 몫 $10 을 남기고 나머지로 k14 · k16 · k17 · k18 · k19 · k11 과 검토 · 메인 세션을 한다. 어림은 `docs/design/network.md` 10절, 판단은 D-84.
