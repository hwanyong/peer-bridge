---
id: 19
type: bug
title: 다른 프로세스가 쓰는 pid 때문에 pbridged 가 시작하지 않고 stop 이 그 프로세스를 끝내는 문제
priority: high
tags: [model:deep, effort:medium]
depends_on: []
collection: [3]
created_at: 2026-12-26T09:29:15Z
updated_at: 2026-12-26T09:38:40Z
completed_at: 2026-12-26T09:38:40Z
status_history: [2026-12-26T09:29:15Z to-do, 2026-12-26T09:29:25Z in-progress, 2026-12-26T09:37:38Z in-review, 2026-12-26T09:38:40Z done]
session: f508a43e-f31e-4458-832e-c2f4495aba4a
session_started_at: 2026-12-26T09:29:25Z
session_host: cbb0ceddf539
commits: [c5ede50cdbc39f01f63bcf04fd0f8820522f2b2e]
---

## 문제

`$PBRIDGE_HOME/pbridged.pid` 의 pid 를 다른 프로세스가 쓰고 있으면 두 가지가 잘못된다. 2026-12-26 에 사용자의 `~/.peer-bridge` 에서 실제로 일어났다. 재부팅 뒤 pid 13103 을 iOS Simulator 의 프로세스가 쓰고 있다.

1. `src/daemon/server.mjs` 의 `start` 가 pid 가 살아 있는 것만 보고 「pbridged is already running」 으로 끝난다. 사용자는 pbridge 를 쓸 수 없다.
2. `src/client/rpc.mjs` 의 `stopDaemon` 이 소켓이 응답하지 않으면 그 pid 에 종료를 요청한다. `pbridge daemon stop` 이 pbridge 와 관계없는 프로세스를 끝낸다.

## 할 일

- pid 가 살아 있는지가 아니라 그 프로세스가 이 `PBRIDGE_HOME` 의 pbridged 인지로 판정한다. 판정은 한 곳에 두고 `start` 와 `stopDaemon` 이 함께 쓴다. 저장소에 이미 있는 프로세스 확인 코드(`src/runtime/processes.mjs`, `src/tui/host-delete.mjs` 등)를 먼저 보고 있으면 쓴다.
- 소켓은 응답하지 않지만 실제 pbridged 가 멈춰 있는 경우에는 지금처럼 `daemon stop` 이 끝낼 수 있어야 한다.
- 판정할 수 없으면(명령 실패 등) 종료를 요청하지 않고 이유를 낸다.
- `isProcessAlive` 만 보고 종료 요청이나 거절을 하는 다른 곳이 있는지 전수로 찾아(`git grep isProcessAlive`) `[result]` 에 적는다. 같은 원인으로 다른 프로세스를 끝낼 수 있는 곳은 함께 고친다.
- macOS · Linux · Windows 에서 모두 되는 방법을 쓴다. 0.11.11 이 쓴 pid 파일(숫자 하나)도 읽는다.

## 하지 않을 것

- 사용자의 실제 `~/.peer-bridge` 를 읽거나 바꾸지 않는다. **`PBRIDGE_HOME` 없이 `pbridge daemon stop` 을 실행하지 않는다.** 지금 실행하면 iOS Simulator 가 끝난다.
- npm 런타임 의존성을 더하지 않는다. 단위 시험 파일을 만들지 않는다. push 하지 않는다.

## 끝난 판정

임시 `PBRIDGE_HOME` 에서 실제로 실행해 다음을 확인한다.

1. pid 파일에 관계없는 프로세스(시험용 `sleep`)의 pid 를 적고 `daemon start` 가 된다.
2. 같은 상태에서 `daemon stop` 뒤에도 그 `sleep` 이 살아 있다. 고치기 전 코드에서는 끝나는 것도 확인한다.
3. 다른 `PBRIDGE_HOME` 의 pbridged pid 를 적은 경우에도 그 pbridged 를 끝내지 않는다.
4. 응답하지 않는 실제 pbridged(`kill -STOP`)는 `daemon stop` 이 끝낸다.
5. 두 번째 `pbridged` 는 지금처럼 시작을 거절한다.
6. `npm test` 와 `npm run release:check` 종료 코드 0.

## Comments

### c1 [assign] from=main to=k19 at=2026-12-26T09:29:25Z

claude --bg 로 시작했다. session=f508a43e-f31e-4458-832e-c2f4495aba4a model=opus(model:deep) effort=medium

### c2 [result] from=k19 to=main at=2026-12-26T09:37:38Z

브랜치 worktree-k19-stale-pid, 커밋 c5ede50. push 하지 않았다.

**판정**: `src/runtime/daemon-process.mjs` 의 `findDaemonProcess` 하나를 `BrokerServer.start` 와 `stopDaemon` 이 함께 쓴다. pid 파일의 프로세스가 이 PBRIDGE_HOME 의 `state.db` 를 열고 있으면 이 홈의 pbridged 다(macOS lsof · Linux /proc/<pid>/fd · Windows Restart Manager). pid 파일 형식은 0.11.11 과 같은 숫자 하나다. 판정하지 못하면 start · stop 모두 이유를 내고 멈추며, 프로세스와 pid 파일을 그대로 둔다.

**확인(macOS, 임시 PBRIDGE_HOME)**

| 끝난 판정 | 고치기 전 | 고친 뒤 |
|---|---|---|
| 1. 관계없는 sleep 의 pid 로 daemon start | 종료 코드 1(Timed out) | 종료 코드 0 |
| 2. 같은 상태의 daemon stop | sleep 끝남 | sleep 실행 중 |
| 3. 다른 PBRIDGE_HOME 의 pbridged pid | 그 pbridged 끝남 | 실행 중 |
| 4. kill -STOP 한 pbridged 의 daemon stop | 「stopped」 를 내지만 3초 뒤에도 남아 있음(SIGTERM 이 처리되지 않음) | 끝남. SIGTERM 뒤 15초를 기다려 SIGKILL 을 보내므로 약 17초 |
| 5. 두 번째 pbridged | 측정하지 않음 | 「already running」 으로 거절 |
| 6. npm test · release:check | - | 둘 다 종료 코드 0 |

lsof 가 없는 PATH 에서는 daemon stop 이 종료 코드 1 과 이유를 내고 pbridged 를 끝내지 않았다. Windows 10 실기기(LattePanda, Node 22.21)에서도 1 ~ 5 를 확인했다(4 는 NtSuspendProcess 로 멈춤). **Linux 는 실행해 보지 못했다.** 대신 release:check 에 열 번째 확인을 넣어 CI(ubuntu · macos · windows)가 push 뒤에 실행한다. 이 확인은 고치기 전 코드에서 3건 FAIL 이다.

**isProcessAlive 전수(git grep)**

| 위치 | 종료 요청 · 거절 | 처리 |
|---|---|---|
| daemon/server.mjs start | 거절 | 고침 |
| client/rpc.mjs stopDaemon | 종료 | 고침 |
| tui/host-delete.mjs killStep([x] 삭제) | 종료 | 고침. 기록의 시각보다 10초 넘게 늦게 시작한 프로세스는 다른 프로세스로 보고 넘긴다. 실행 직전에 한 번 더 본다. 시작 시각을 읽지 못하면 삭제를 멈추고 이유를 낸다. 고치기 전 코드에서 sleep 이 끝나는 것을 broker 행 · Claude 세션 행 모두에서 확인했다 |
| card/store.mjs isProcessOf(card stop) | 종료 | 이미 명령줄의 sessionId 로 확인한다. 명령줄을 읽지 못하면 같은 프로세스로 판정하므로 그때는 종료 요청이 간다. 바꾸지 않았다 |
| runtime/panes.mjs closePane | 종료(isProcessAlive 는 쓰지 않음) | 이미 명령줄로 확인한다 |
| daemon/broker.mjs closeEndedPeers | 없음(표시) | pid 가 재사용되면 끝난 peer 가 열린 채 남는다. 바꾸지 않았다 |
| runtime/host-discovery.mjs 두 곳 · native-claude.mjs | 없음(표시) | pid 가 재사용되면 끝난 세션이 실행 중으로 보인다. 바꾸지 않았다 |
| runtime/processes.mjs | 종료 뒤 끝났는지 확인 | 해당 없음 |

**알아 둘 것**: Windows 의 판정은 PowerShell 을 띄워 daemon start 에 최대 2.7초가 걸렸다(pid 파일의 pid 가 살아 있을 때만).
