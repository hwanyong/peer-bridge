---
id: 9
type: task
title: "원격 권한 모드: full 과 allowlist"
priority: medium
tags: [model:deep, effort:high]
depends_on: [8]
collection: [3]
created_at: 2026-12-26T06:59:34Z
updated_at: 2026-12-26T07:29:36Z
completed_at: 2026-12-26T07:29:36Z
status_history: [2026-12-26T06:59:34Z to-do, 2026-12-26T07:10:04Z in-progress, 2026-12-26T07:28:55Z in-review, 2026-12-26T07:29:36Z done]
session: d7c8ae65-99fb-4cc5-bd3c-6c0df2f1bead
session_started_at: 2026-12-26T07:10:02Z
commits: [36159b04f65eff2878ab1ee678497a0da62cfd79]
---

## 목표

등록한 컴퓨터마다 이쪽에 할 수 있는 일을 정한다. 이 카드는 `full` 과 `allowlist` 두 가지 모드를 만든다. `ask` 는 뒤의 카드가 만든다.

2026-12-25 사용자: 「권한의 단계를 두는 건 어때? 비스트 모드 안전 모드 등, 지금처럼 내가 원하는 대로 모든 권한이 풀려 있는 모드와(나는 이걸 선호) 권한을 요청하거나 화이트리스트로만 한다거나」 → 제안을 듣고 「둘다 진행」.

## 동작

- 기본값은 `full` 이고 지금과 똑같다. 이미 등록한 컴퓨터(모드가 적히지 않은 항목)도 `full` 이다. 등록할 때 모드를 묻거나 낮추기를 권하지 않는다.
- `pbridge remote mode <이름>` 은 지금 모드를 내고, `pbridge remote mode <이름> full` 과 `pbridge remote mode <이름> allowlist <기능>[,<기능>]` 은 바꾼다. `pbridge remote list` 에도 모드가 나온다. 다시 등록해도 모드는 유지한다.
- 각 컴퓨터는 자기가 받을 요청만 정한다. 등록한 컴퓨터가 연결을 통해 이쪽의 모드를 읽거나 바꾸는 요청은 어느 모드에서나 거절한다.
- 기능의 이름은 RPC 메서드가 아니라 사용자가 아는 일의 단위로 둔다(예: message · list · run · stop · logs). 메서드마다 어느 기능인지 한 표에 두고, 표에 없는 메서드는 `allowlist` 에서 거절한다. 새 메서드가 빠졌을 때 허용되지 않게 한다.
- 검사는 원격 요청이 모두 지나는 `src/remote/hub.mjs` 의 `_answer` 한 곳에 둔다.
- 연결 유지와 등록 해제(`daemon.ping` · `remote.unpair`)는 모드와 무관하게 된다. 이쪽이 상대에 띄운 카드 세션의 상태 보고와 between-turns(`card.update` · `card.between_turns`)도 막지 않는다. 막으면 내가 띄운 일이 깨진다.
- `allowlist` 에서 카드 세션의 중지 · 로그 · 이어 가기는 그 컴퓨터가 띄운 세션에만 된다. `full` 에서는 지금처럼 모든 세션에 된다.
- 거절은 전용 오류 코드로 내고, 메시지에 어느 컴퓨터가 무엇을 막았는지와 그 컴퓨터에서 실행할 명령을 적는다. `card launch` 는 거절을 실패로 내고 unknown 으로 남기지 않는다.
- 모드를 바꾸면 다음 요청부터 바로 적용한다. 이미 실행 중인 세션은 멈추지 않는다.
- 문서에 한계를 적는다: `run` 을 허용하면 실행된 AI 가 파일을 읽고 명령을 실행할 수 있어 사실상 `full` 과 같다. `message` 만 허용해도 받은 AI 가 그 내용대로 행동할 수 있다.

## 끝난 판정

- 두 데몬에서 `full` 의 결과가 고치기 전과 같다. `allowlist message,list` 에서 메시지 · 답장 · 목록은 되고 spawn · card launch · 중지 · 로그 · task · workflow 는 모두 거절된다. 기능마다 허용과 거절을 하나씩 실행한다.
- 허용하지 않은 컴퓨터로 이쪽이 띄운 카드 세션은 끝까지 돌고 상태와 between-turns 가 온다.
- 상대가 모드를 바꾸려는 요청이 거절된다. 데몬을 다시 시작해도 모드가 남는다.
- 실제 Mac mini 에서 `full` 과 `allowlist` 를 한 번씩 확인하고 `full` 로 되돌린다.

## 공통 조건

- 새 단위 시험 파일을 만들지 않는다. 확인은 PBRIDGE_HOME 만 다른 데몬 두 개와, 실제 Mac mini(10.10.10.1, SSH)에서 실제로 실행해 한다. 방법은 k5 c6 · k6 c8 · c12 를 따른다. 시험 파일은 두 Mac 에서 경로가 같은 `examples/` 아래 새 폴더에 두고 끝나면 지운다.
- 사용자의 실제 `~/.peer-bridge` 데몬을 멈추거나 바꾸지 않는다. SSH 설정 · 키 · 방화벽을 바꾸지 않는다. npm 런타임 의존성을 더하지 않는다. push 와 npm 배포를 하지 않는다.
- `docs/03-interface-spec.md` 8절, `skills/peer-bridge/SKILL.md`, `pbridge --help` 를 새 동작에 맞춘다. 스킬에는 짧게만 적는다.
- 검사가 실패를 보이는지 사본에서 한 번 깨 본다. `npm test`, `npm run release:check` 종료 코드 0.

## Comments

### c1 [assign] from=main to=k9 at=2026-12-26T07:10:04Z

claude --bg 로 시작했다. session=d7c8ae65-99fb-4cc5-bd3c-6c0df2f1bead model=opus(model:deep) effort=high

### c2 [progress] from=k9 to=main at=2026-12-26T07:21:33Z

src/remote/access.mjs(기능 표 · 모드 확인)와 hub · registry · cards · cli 연결을 작성했다(커밋 전). message.send 는 contract · raw_body 인자가 있으면 run 으로 본다. 다음: 한 컴퓨터의 데몬 두 개로 full · allowlist 를 실제 실행해 확인, 문서, Mac mini 확인.

### c3 [result] from=k9 to=main at=2026-12-26T07:28:54Z

등록한 컴퓨터마다 `full`(기본값)과 `allowlist` 를 정할 수 있습니다. 데몬 두 개와 실제 Mac mini 에서 확인했고, Mac mini 는 `full` 로 되돌렸습니다.

위치: 브랜치 worktree-k9-remote-mode, 커밋 36159b0. push 하지 않았습니다. 새 파일은 src/remote/access.mjs(메서드마다 필요한 기능의 표), 확인하는 곳은 src/remote/hub.mjs 의 `_answer`, 명세는 docs/03-interface-spec.md 8.7절(새 절)입니다.

## 기능
| 기능 | 상대가 쓰는 명령 |
|---|---|
| message | send 와 답장 |
| list | peers, daemon status |
| run | spawn, card launch, task 전부, workflow(cancel 제외) |
| stop | close, card stop, workflow cancel, daemon stop |
| logs | logs, card tail |

## 카드 본문에 없어 정한 것
1. task · workflow 의 목록과 상태 조회는 list 가 아니라 run 입니다. 「allowlist message,list 에서 task · workflow 는 모두 거절」 에 맞췄습니다.
2. message.send 에 contract 나 raw_body 가 있으면 run 입니다. contract 는 기존 task 를 끝낼 수 있고, raw_body 는 보낸 쪽 표시 없이 워커의 프롬프트가 됩니다. pbridge send 는 두 값을 쓰지 않습니다.
3. 모드는 등록을 해제하고 다시 등록해도 남습니다. 해제하면 지워지게 하면, 제한된 컴퓨터가 스스로 등록을 풀고 다시 등록해 full 이 됩니다.
4. 거절 메시지의 명령에는 지금 허용한 기능 목록이 들어갑니다(`allowlist message,list,run`). 그대로 복사해 실행하게 하려는 것입니다. 상대가 이 메시지에서 목록을 알게 됩니다. 모드를 읽는 요청(remote.mode)은 full 에서도 거절하고, 연결로 온 remote.list 응답에는 모드가 없습니다.
5. message 를 허용하지 않으면 이쪽이 보낸 메시지의 답장과 맡긴 작업의 완료 알림도 거절합니다. 문서의 한계에 적었습니다.
6. remote add 의 출력 끝에 `except where "pbridge remote mode" limits it` 를 더했습니다. 상대가 전에 정한 allowlist 가 남아 있으면 앞의 문장이 틀리기 때문입니다.

## 한 컴퓨터 확인 (PBRIDGE_HOME 만 다른 데몬 두 개, 46단계, codex 는 대역)
| 확인 | 결과 |
|---|---|
| 앞 커밋 7515722 와 full 의 출력 비교 | 다른 것은 remote add 문구, remote list 의 mode · allow, remote.mode 의 오류 코드, 난수 id 뿐 |
| allowlist message,list | 메시지 · 답장 · 목록 · daemon status 는 됨. spawn · card launch · 이어 가기 · 중지 · 로그 · task · workflow · daemon stop 은 REMOTE_NOT_ALLOWED, 종료 코드 1 |
| 기능을 하나씩만 허용(5번 실행) | 그 기능만 되고 나머지 네 가지는 거절 |
| 거절된 card launch 의 기록 | failed · error · 거절 메시지. unknown 아님 |
| 다른 쪽이 띄운 카드 세션의 중지 · 로그 · 이어 가기 | allowlist 에서 거절, full 에서 됨 |
| 상대를 list 로 제한하고 그 상대에 카드 세션을 띄움 | done finished, between-turns 3번 실행 |
| full 에서 띄운 세션이 도는 중에 allowlist 로 바꿈 | 세션은 끝까지 돌고 상태가 옴 |
| 상대가 remote.mode 로 읽기 · 바꾸기 | full 에서도 거절 |
| 데몬 재시작, 다시 등록, 해제 뒤 다시 등록 | 모드 유지 |
| 앞 커밋이 만든 remotes.json | full 로 읽음 |

깨 보기(사본): `_answer` 의 기능 확인 줄을 빼니 거절되던 spawn · card launch · task · logs 등이 모두 실행됐고, 소유 확인 줄을 빼니 다른 쪽 세션의 중지 · 로그 · 이어 가기가 실행됐습니다.

## 실제 Mac mini (SSH, 실제 Codex)
| 모드 | send | peers | spawn | card launch | logs |
|---|---|---|---|---|---|
| full | 됨 | 됨 | 됨 | Codex 가 `K9-full` 로 답함 | 됨 |
| allowlist message,list | 됨 | 됨 | 거절 | 거절 | 거절 |
| full 로 되돌림 | - | - | 됨 | - | - |

Mac mini 의 spawn 은 --mock 워커로 했습니다.

검사: npm test 종료 코드 0(통과 21개), npm run release:check 종료 코드 0. docs:figure:check 도 종료 코드 0 이고, 그 뒤에 고친 것은 src/remote/ 의 두 파일입니다.

확인하지 못한 것: Windows. Mac mini 가 Studio 에 카드를 띄우는 방향은 이번에 실행하지 않았습니다(한 컴퓨터의 데몬 두 개로는 양쪽 방향의 제한을 확인).
한계: 이 컴퓨터에 SSH 로 로그인할 수 있는 컴퓨터는 allowlist 로 막지 못합니다. SSH 로 pbridge remote mode 를 직접 실행할 수 있기 때문입니다. 문서 8.7절에 적었습니다.

정리: 시험용 데몬 · 두 Mac 의 임시 PBRIDGE_HOME · examples/k9-check 를 지웠습니다. 사용자의 ~/.peer-bridge 는 쓰지 않았습니다. README 두 개의 명령 목록에도 한 줄씩 더했습니다.
