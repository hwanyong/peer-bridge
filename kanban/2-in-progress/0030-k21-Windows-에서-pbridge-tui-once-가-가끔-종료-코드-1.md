---
id: 21
type: bug
title: Windows 에서 pbridge tui --once 가 가끔 종료 코드 1 로 끝난다
priority: high
tags: [model:deep, effort:high]
depends_on: [18, 19]
collection: [3]
created_at: 2026-12-26T11:21:28Z
updated_at: 2026-12-26T11:39:41Z
status_history: [2026-12-26T11:21:28Z to-do, 2026-12-26T11:21:33Z in-progress]
session: 305fd82d-919f-4078-bae1-d590e99cc8e2
session_started_at: 2026-12-26T11:21:33Z
session_host: cbb0ceddf539
---

## 목표

Windows CI 에서 `pbridge tui --once --json` 이 종료 코드 1 로 끝난 원인을 찾아 고친다.

## 증거

- main b324470 의 CI run 51939638358, job `test (windows-latest, Node.js 22.13.0)`: `FAIL pbridge tui 가 presence lock 에 잠금이 걸린 agy 대화를 열린 대화로 본다 (잠금 건 대화 행 없음 · 잠금 없는 대화 행 없음 · tui 종료 코드 1 · 3134 ms)`.
- 같은 run 의 Node.js lts/* Windows job 과, a109d0a 의 run 51933340893 의 Windows job 두 개는 통과했다.
- a109d0a 와 b324470 사이에서 바뀐 것은 k18 이다: src/tui/viewer.mjs, src/runtime/host-discovery.mjs, src/runtime/open-command.mjs, src/daemon/broker.mjs(CardWatcher 의 fs.watch), src/daemon/server.mjs. 그 앞의 k19 는 데몬 판정에 Windows Restart Manager 를 쓰게 했다.
- 검사가 tui 의 stderr 를 내지 않아 이유를 모른다. 원인이 새 코드인지, 전부터 있던 드문 실패인지 정해지지 않았다.

## 할 일

1. `tools/release-check.mjs` 의 tui 확인이 실패하면 stderr 의 마지막 줄을 함께 내게 한다.
2. tui 가 종료 코드 1 을 내는 경로를 코드에서 모두 찾고, 3초쯤에서 끝날 수 있는 것을 추린다.
3. Windows 에서 재현한다. 실기기 LattePandaWin10 은 `cua-remote-windows` 스킬과 vmq 차례로 쓴다. 다른 세션이 쥐고 있으면 기다리는 동안 2 를 한다. 그 확인을 되풀이하고, CPU 가 바쁠 때도 본다.
4. 근본 원인을 고친다. 제한 시간만 늘리거나 재시도로 덮지 않는다.

## 끝난 판정

- 실패의 이유가 출력이나 코드로 설명되고, 고치기 전에는 재현되고 고친 뒤에는 되풀이해도 나지 않는다. 재현하지 못했으면 되풀이한 횟수와 남은 가설을 적는다.
- `npm test`, `npm run release:check` 종료 코드 0(macOS, 가능하면 Windows).

## 공통 조건

- 새 단위 시험 파일을 만들지 않는다. 사용자의 실제 `~/.peer-bridge` 와 데몬을 건드리지 않는다. push 와 배포를 하지 않는다.
- k20 이 동시에 src/runtime/open-command.mjs · src/remote/ssh.mjs · package.json 을 고친다. 그 파일은 고치지 않는다.
- 사용자는 자고 있다. 권한 창이 뜨지 않게 명령을 짧게 나누고, 되돌릴 수 있는 선택은 스스로 정한다.

## Comments

### c1 [assign] from=main to=k21 at=2026-12-26T11:21:33Z

claude --bg 로 시작했다. session=305fd82d-919f-4078-bae1-d590e99cc8e2 model=opus(model:deep) effort=high

### c2 [progress] from=k21 to=main at=2026-12-26T11:24:54Z

코드와 CI 로그로 본 것: tui 의 종료 코드 1 은 monitor.snapshot RPC 의 제한 시간 3000 ms(src/tui/viewer.mjs collectMonitorSnapshot)로 보인다. 실패는 3134 ms, 통과한 Windows 실행은 406~740 ms 다. 그 요청 안에서 pbridged 가 PowerShell 을 띄워 presence lock 을 읽고(제한 15초), 실패한 실행은 바로 앞의 PowerShell 도 약 1.1초(보통 0.3초)였다. k18 의 코드는 이 경로를 바꾸지 않았다. --json 이면 오류가 stderr 가 아니라 stdout 의 JSON 에 나온다. 다음: 검사 출력 추가, LattePandaWin10 차례를 기다려 재현, 근본 수정.

### c3 [handoff] from=main to=k21 at=2026-12-26T11:39:41Z

k20 을 main 에 합쳤다(0ea9ce3, 판 0.12.0). open-command.mjs · ssh.mjs · package.json 을 이제 고쳐도 된다. release-check.mjs 에 13번 · 14번 확인이 들어갔다. [result] 직전에 rebase 한다. 다시 돌린 CI(attempt 2)는 통과했으므로 가끔 나는 실패다. Windows 에서 재현할 때, open_command 가 역따옴표 · $ · % 가 든 폴더에서 null 인지도 한 번 본다(quoteWindows, 실행 확인이 없다).
