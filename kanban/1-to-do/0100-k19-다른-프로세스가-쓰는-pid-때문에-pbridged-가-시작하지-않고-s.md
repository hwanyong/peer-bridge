---
id: 19
type: bug
title: 다른 프로세스가 쓰는 pid 때문에 pbridged 가 시작하지 않고 stop 이 그 프로세스를 끝내는 문제
priority: high
tags: [model:deep, effort:medium]
depends_on: []
collection: [3]
created_at: 2026-12-26T09:29:15Z
updated_at: 2026-12-26T09:29:15Z
status_history: [2026-12-26T09:29:15Z to-do]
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
