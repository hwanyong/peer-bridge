---
id: 10
type: task
title: 등록한 컴퓨터에서 명령 실행하기 (remote exec)
priority: medium
tags: [model:deep, effort:medium]
depends_on: [9]
collection: [3]
created_at: 2026-12-26T06:59:35Z
updated_at: 2026-12-26T07:42:53Z
status_history: [2026-12-26T06:59:35Z to-do, 2026-12-26T07:29:52Z in-progress]
session: 85beb72c-1435-4717-9d47-545ce25932e5
session_started_at: 2026-12-26T07:29:50Z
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
