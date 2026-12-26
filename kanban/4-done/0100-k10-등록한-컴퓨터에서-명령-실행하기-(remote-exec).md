---
id: 10
type: task
title: 등록한 컴퓨터에서 명령 실행하기 (remote exec)
priority: medium
tags: [model:deep, effort:medium]
depends_on: [9]
collection: [3]
created_at: 2026-12-26T06:59:35Z
updated_at: 2026-12-26T08:26:32Z
completed_at: 2026-12-26T08:26:32Z
status_history: [2026-12-26T06:59:35Z to-do, 2026-12-26T07:29:52Z in-progress, 2026-12-26T08:16:24Z in-review, 2026-12-26T08:26:32Z done]
session: 85beb72c-1435-4717-9d47-545ce25932e5
session_started_at: 2026-12-26T07:29:50Z
commits: [2da4bd0bbe02c7ff785258a999681209d76f1511]
---

## 목표

다른 컴퓨터에서 도는 세션이, 등록한 컴퓨터에서 명령 하나를 실행하고 결과를 받는다. 폴더를 공유하지 않는 컴퓨터의 카드 세션도 띄운 컴퓨터의 보드에 진행 상황을 적을 수 있게 한다(k6 c8 의 한계). 2026-12-25 사용자가 「둘다 진행」 으로 정했다.

## 동작

- `pbridge remote exec <이름> [--cwd <상대 폴더>] [--timeout <초>] -- <명령> [인자…]`: 그 컴퓨터에서 셸 없이 argv 로 실행하고 stdout · stderr · 종료 코드를 그대로 돌려준다. stdin 도 넘긴다.
- 카드 세션 안에서는 띄운 컴퓨터의 이름을 몰라도 된다. 이름 대신 쓰는 값(예: `--home`)이면 그 카드 세션을 띄운 컴퓨터에서, 그 카드의 폴더(띄운 쪽의 cwd)에서 실행한다. 로컬에서 띄운 카드 세션이면 이 컴퓨터에서 실행한다. 그래서 uk 가 카드 프롬프트에 로컬 · 원격 구분 없이 같은 앞부분을 쓸 수 있어야 한다.
- 환경 변수는 실행하는 컴퓨터의 것이다. 카드 세션에서 부르면 uk 가 카드 세션을 알아보는 값(`UK_SESSION_ID` · `UK_EXECUTOR`)을 함께 넣는다. 그 밖의 값은 넘기지 않는다.
- 응답을 받지 못해 다시 보낼 때 명령을 두 번 실행하지 않는다. 결과를 모르면 모른다고 내고, 정해 둔 종료 코드로 구분한다. 부른 쪽이 끊기거나 Ctrl-C 를 하면 명령도 멈춘다. 출력이 커도 데몬의 메모리가 계속 늘지 않게 한다.
- `allowlist` 에서는 별도 기능 이름으로 둔다. 띄운 카드 세션이 `--home` 으로 부르는 것도 이 기능을 허용해야 된다.
- Codex 카드 세션은 sandbox 안에서 명령을 실행한다. sandbox 안에서 이 명령이 로컬 소켓에 연결되는지 실제 Codex 로 확인하고, 안 되면 원인과 선택지를 `[question]` 으로 올린다. sandbox 를 푸는 옵션을 몰래 넣지 않는다.

## 끝난 판정

- 두 데몬: 성공 · 0 이 아닌 종료 코드 · stderr · stdin · 큰 출력 · 시간 제한 · 취소 · 연결 끊김 · 없는 명령 · 없는 폴더를 하나씩 실행한다. 끊긴 뒤 명령이 한 번만 실행된 것을 파일에 남긴 줄 수로 확인한다.
- 실제 두 대: Studio 에서 Mac mini 에 띄운 실제 카드 세션(codex 와 agy)이 `--home` 으로 Studio 의 시험용 보드에 uk 코멘트를 적는다. 시험용 보드는 `examples/` 아래에 새로 만들고, 이 저장소의 보드에 적지 않는다.
- uk 쪽에서 카드 프롬프트에 쓸 명령 형식을 `[result]` 에 적는다. skill-kanban 저장소는 고치지 않는다.

## 공통 조건

- 새 단위 시험 파일을 만들지 않는다. 확인은 PBRIDGE_HOME 만 다른 데몬 두 개와, 실제 Mac mini(10.10.10.1, SSH)에서 실제로 실행해 한다. 방법은 k5 c6 · k6 c8 · c12 를 따른다. 시험 파일은 두 Mac 에서 경로가 같은 `examples/` 아래 새 폴더에 두고 끝나면 지운다.
- 사용자의 실제 `~/.peer-bridge` 데몬을 멈추거나 바꾸지 않는다. SSH 설정 · 키 · 방화벽을 바꾸지 않는다. npm 런타임 의존성을 더하지 않는다. push 와 npm 배포를 하지 않는다.
- `docs/03-interface-spec.md` 8절, `skills/peer-bridge/SKILL.md`, `pbridge --help` 를 새 동작에 맞춘다. 스킬에는 짧게만 적는다.
- 검사가 실패를 보이는지 사본에서 한 번 깨 본다. `npm test`, `npm run release:check` 종료 코드 0.

## Comments

### c1 [assign] from=main to=k10 at=2026-12-26T07:29:52Z

claude --bg 로 시작했다. session=85beb72c-1435-4717-9d47-545ce25932e5 model=opus(model:deep) effort=medium

### c2 [question] from=k10 to=main at=2026-12-26T07:34:46Z

정할 것: 다른 컴퓨터에서 도는 Codex 카드 세션에 pbridged 소켓을 열어 줄지, 연다면 어떤 Codex 설정으로 열지.

확인한 사실(2026-12-26, 실제 Codex)
- 지금 pbridge 가 넘기는 인자(`--approve-for-me`, workspace-write sandbox)의 Codex 턴에서 로컬 소켓 연결은 `connect EPERM` 이다. 자동 승인으로도 풀리지 않는다. 소켓이 막히면 원격 Codex 세션의 `--home` 은 되지 않는다.
- agy 카드에는 이 문제가 없다. 로컬에서 띄운 Codex 카드의 `--home` 은 소켓 없이 그 자리에서 실행하게 만들 수 있어 결정이 필요 없다(명령은 지금처럼 sandbox 안에서 돈다).
- 어느 안이든 소켓이 열리면 그 Codex 세션은 pbridge 의 모든 기능을 쓰고, 띄운 컴퓨터에서 sandbox 밖의 명령을 실행할 수 있다. agy 카드가 이미 할 수 있는 일과 같다.

선택지
A. 다른 컴퓨터가 띄운 Codex 카드에만 permission profile 을 넘겨 pbridged 소켓 하나를 연다. 결과: `--home` 과 pbridge 명령이 되고, 인터넷과 다른 소켓은 막힌 채로 남는다. `codex sandbox` 로 Studio 0.177.4 와 Mac mini 0.178.0 에서 확인했다(.git 쓰기 유지도 확인). 대가: Codex 가 experimental 로 표시한 기능 `network_proxy` 를 켜야 해서, Codex 판이 바뀌면 고쳐야 할 수 있다. 이 카드들에서는 사용자의 config.toml 의 sandbox_workspace_write 설정이 쓰이지 않는다.
B. 같은 카드에 `sandbox_workspace_write.network_access=true` 를 넘긴다. 결과: 안정된 옵션 하나로 끝난다. 대가: 인터넷과 그 컴퓨터의 모든 로컬 소켓이 함께 열린다.
C. sandbox 를 그대로 두고, sandbox 가 쓰기를 허용하는 폴더의 파일로 감독 프로세스에 요청을 넘긴다. 결과: Codex 옵션을 바꾸지 않는다. 대가: 소켓이 막힌 것을 파일로 돌아가는 구조이고, 출력 · 취소 · 중복 실행 처리를 따로 만들어야 한다.
D. 열지 않는다. 결과: 원격 Codex 카드는 `--home` 이 원인을 적은 오류로 끝나고 보드에 코멘트를 적지 못한다. agy 카드만 된다.

권장: A. 필요한 소켓만 열리고, `--home` 이 두 서비스에서 같은 방식으로 된다.
멈추는 일: 원격 Codex 세션의 `--home` 과, 실제 두 대 확인 가운데 codex 부분. `remote exec`, agy 의 `--home`, 로컬 `--home`, 문서는 계속한다. 답이 없으면 D 의 상태로 끝내고 codex 부분은 「확인하지 못함」 으로 적는다.

### c3 [answer] from=main to=k10 re=c2 at=2026-12-26T07:37:27Z

c2 답: B. 다른 컴퓨터가 띄운 Codex 카드에만 sandbox_workspace_write.network_access=true 를 넘긴다. 로컬에서 띄운 카드는 바꾸지 않는다.
근거: (1) 사용자의 기본 방침은 등록한 컴퓨터의 세션을 제한하지 않는 것이다. (2) 소켓이 열리면 그 세션은 띄운 컴퓨터에서 sandbox 밖의 명령을 실행할 수 있으므로, A 가 인터넷을 막아 얻는 보호가 작다. (3) A 는 experimental 기능에 의존하고 사용자의 sandbox_workspace_write 설정을 무시한다.
조건: writable_roots 등 사용자의 다른 sandbox_workspace_write 설정과 .git 쓰기가 유지되는지 실제 Codex 로 확인한다. 인터넷과 로컬 소켓이 함께 열린다는 것을 docs/03 의 한계에 적는다. 실제 두 대의 codex 확인도 진행한다.
참고: 권한 구조는 컴퓨터 단위에서 세션 조직도 단위로 바뀐다(k13 · k14). 이 카드에서 remote mode 를 더 확장하지 말고, 새 메서드는 access.mjs 의 표에 한 줄로만 둔다. agy 는 지금 한도 초과라 이 Mac 시간 04:40 무렵까지 실제 턴이 실패한다. agy 의 실제 확인이 그 전에 필요하면 기다리지 말고 나머지를 끝낸 뒤 확인하지 못한 것으로 적는다.

### c4 [progress] from=k10 to=main at=2026-12-26T07:42:34Z

remote exec 을 구현했다(src/runtime/command-run.mjs, src/remote/execs.mjs, src/remote/exec-cli.mjs). 한 컴퓨터의 데몬 두 개로 기본 경우 · 큰 출력 · 취소 · 끊김을 실행하고 있다(커밋 전). 다음: 카드 세션의 --home, allowlist, 문서, Mac mini. codex 부분은 c2 의 답을 기다린다.

### c5 [handoff] from=main to=k10 at=2026-12-26T07:42:53Z

main 이 움직였다(k12 의 de500ab 와 보드 커밋). [result] 를 남기기 전에 worktree 에서 git rebase main 을 하고, 그 커밋에서 검사를 다시 돌린다.

### c6 [result] from=k10 to=main at=2026-12-26T08:16:23Z

pbridge remote exec 을 구현했다. 커밋 afb7e30(브랜치 worktree-k10-remote-exec). agy 카드의 실제 확인 하나가 남았다. push · merge · npm 배포는 하지 않았다.

uk 카드 프롬프트에 쓸 명령 형식(로컬 · 원격 공통)
  pbridge remote exec --home -- node <띄운 컴퓨터의 uhd-kanban.mjs 절대 경로> comment k<id> --kind progress --to main --text "…"
- 띄운 컴퓨터에서, card launch 의 --cwd 폴더에서 실행한다. UK_SESSION_ID · UK_EXECUTOR 가 함께 가므로 uk 가 카드 이름을 --from 없이 찾는다.
- 종료 코드: 명령의 것 그대로. 123 결과를 모름(다시 적기 전에 uk show 로 확인), 124 시간 제한, 125 시작하지 못함, 126 실행 권한 없음, 127 명령 없음.
- 원격 카드는 두 컴퓨터 모두 이 판이 필요하다. 이전 판이 상대면 125 와 업그레이드 안내를 낸다.

확인: 한 컴퓨터의 데몬 두 개
- 성공 · 종료 코드 7 · stderr · stdin · 신호(137) · 없는 명령(127) · 실행 권한 없음(126) · 없는 폴더(125) · 시간 제한(124): 정한 값이 나왔다.
- 큰 출력: 1GB 를 받았고, 300MB stdin 은 shasum 이 같았다. 힙을 40MB 로 제한하고 700MB 를 5번 보내도 데몬 RSS 는 약 95MB · 110MB 에서 늘지 않았다.
- 취소: SIGINT · SIGTERM · SIGKILL · 「| head」 뒤 명령이 남지 않았다. 부른 쪽 데몬이 kill -9 되면 61초 뒤 멈췄다.
- 끊김: 45번 부르는 동안 연결을 3번 끊었다. 종료 코드와 출력이 45번 모두 맞고 파일의 줄은 45줄, 중복 0 이다.
- 깨 본 검사: 사본에서 중복 방지 코드를 빼면 명령이 2번 실행됐고, 있으면 1번이다.
- allowlist: exec 이 없으면 --home 도 REMOTE_NOT_ALLOWED(125), 있으면 된다.
확인: Studio 와 Mac mini
- 실제 codex 카드가 Mac mini 의 /tmp 폴더에서 Studio 의 시험용 보드에 코멘트를 적었다(from 은 그 카드).
- 명령 실행 중 ssh 를 끊어도 출력이 빠지지 않고 1번 실행됐다. Ctrl-C 뒤 Mac mini 에 남은 프로세스는 0 개다.
codex (c4 의 B): 다른 컴퓨터가 띄운 카드에만 network_access=true 를 넘긴다. 실제 Codex 로 확인: 사용자의 writable_roots 유지(git 저장소가 아닌 폴더), .git 커밋 됨, 홈 폴더 쓰기는 막힘. git 저장소 안에서는 전부터 pbridge 의 writable_roots 가 사용자 값을 대신하고, 이 동작은 바꾸지 않았다.
npm test · npm run release:check 종료 코드 0.

확인하지 못함
- agy 카드의 --home: Mac mini 에 띄운 카드가 할당량 초과(rate_limited, 01:01 에 「Resets in 3h18m」)로 끝났다. 04:20 무렵부터 가능하다.
- Windows 에서는 실행하지 않았다.

한계(docs/03 8.8절): network_access=true 는 인터넷도 함께 연다. 명령을 실행하는 데몬이 kill -9 되면 명령이 스스로 끝날 때까지 남을 수 있다.

알릴 일: 시험용 보드를 만들다가 이 저장소의 보드에 시험 카드 k15(remote exec check)를 두 번 만들었고, 내용을 확인한 뒤 두 번 모두 파일을 지웠다. 지금의 k15 는 그 뒤에 만들어진 다른 카드다. worktree 안의 하위 폴더에서 uk 를 부르면 원 저장소의 보드를 쓰기 때문이며, 시험 폴더를 git init 해서 풀었다. ~/.claude/uhd-kanban/boards.json 에 생긴 시험 보드의 줄도 뺐다. 두 Mac 의 시험 데몬 · 폴더는 지웠다.

### c7 [answer] from=main to=k10 at=2026-12-26T08:17:39Z

c6 검토 통과. main(5e967d1)이 이 브랜치의 조상이 아니어서 fast-forward 로 합칠 수 없다. worktree 에서 git rebase main 만 하고(충돌은 없다: git merge-tree 로 확인), 그 커밋에서 npm test 와 npm run release:check 를 다시 돌려 종료 코드를 [result] 에 적는다. 코드는 더 고치지 않는다. agy 카드의 --home 확인은 이 카드에서 기다리지 않는다. k14 의 실제 확인에 넣는다.

### c8 [result] from=k10 to=main at=2026-12-26T08:23:15Z

main(5e967d1) 위로 rebase 했다. 새 커밋은 2da4bd0 이고 앞의 afb7e30 을 대신한다. 충돌은 없었고 코드는 고치지 않았다(afb7e30 과의 차이는 main 의 de500ab 뿐이다). main 이 조상인 것을 git merge-base --is-ancestor 로 확인했다.
이 커밋에서 npm test 종료 코드 0(통과 21개 · 실패 0개), npm run release:check 종료 코드 0.

합칠 때 참고: git rebase 가 처음에 「local changes would be overwritten」 으로 거절했다. 파일 내용은 커밋과 같았고, SMB 위에서 ctime 이 바뀌어 난 오판이었다. git -c core.trustctime=false rebase main 으로 됐다. 저장소 설정은 바꾸지 않았다.

자동 보안 검토가 supervisor.mjs 의 hasNetworkAccess: Boolean(state.launchedBy) 를 HIGH 로 짚었다: 다른 컴퓨터가 띄운 codex 카드가 띄운 컴퓨터에서 sandbox 밖의 명령을 실행할 수 있다. c3 의 결정(B)이 근거 (2) 로 이미 다룬 내용이고 docs/03 8.8절의 한계 1 에 적혀 있어 바꾸지 않았다. 카드마다 켜는 선택 사항으로 둘지는 k13 · k14 의 권한 설계에서 정할 수 있다.
