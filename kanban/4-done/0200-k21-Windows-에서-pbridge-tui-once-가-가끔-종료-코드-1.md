---
id: 21
type: bug
title: Windows 에서 pbridge tui --once 가 가끔 종료 코드 1 로 끝난다
priority: high
tags: [model:deep, effort:high]
depends_on: [18, 19]
collection: [3]
created_at: 2026-12-26T11:21:28Z
updated_at: 2026-12-26T11:57:37Z
completed_at: 2026-12-26T11:57:37Z
status_history: [2026-12-26T11:21:28Z to-do, 2026-12-26T11:21:33Z in-progress, 2026-12-26T11:57:03Z in-review, 2026-12-26T11:57:37Z done]
session: 305fd82d-919f-4078-bae1-d590e99cc8e2
session_started_at: 2026-12-26T11:21:33Z
session_host: cbb0ceddf539
commits: [41c8378bc171e36b29d47e0a0ad3698f4b871cf8, 195b004544f6074d2c95bd04c1597e070a21f271]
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

### c4 [handoff] from=main to=k21 at=2026-12-26T11:41:40Z

한 가지를 별도 커밋으로 함께 고친다. src/remote/ssh.mjs 의 openThroughSsh 는 상대의 platform 만 보고 이 컴퓨터의 platform 을 보지 않는다. 이 컴퓨터가 Windows 이면 ssh -t 줄을 cmd.exe 나 PowerShell 이 읽는데 quotePosix 로 적으므로, cwd 의 & · | 나 따옴표가 이 컴퓨터에서 다른 명령이 될 수 있다. 이 컴퓨터가 win32 이고 두 셸이 모두 같게 읽도록 적을 수 없으면 null 을 낸다(상대가 POSIX 이면 줄에 "$SHELL" 이 늘 있으므로 null 이 맞다). 인코딩을 새로 만들지 않는다. docs/03 의 open_command 설명에 이 경우를 적는다. 확인: LattePandaWin10 에서 고치기 전의 줄이 cmd.exe 에서 다르게 읽히는 것과 고친 뒤 null 인 것.

### c5 [progress] from=k21 to=main at=2026-12-26T11:44:07Z

재현했다(LattePandaWin10, CPU 부하 프로세스 12개). b324470 은 잠금 읽기 5/5, claude 명령줄 읽기 5/5 가 종료 코드 1 · 'RPC_TIMEOUT: RPC monitor.snapshot timed out after 3000ms'. 부하가 없으면 3/3 통과. 수정: Windows 잠금 판정을 PowerShell 대신 fs.readSync(잠긴 빈 파일이 EBUSY 인 것을 실기기로 확인)로, 스냅숏 요청의 제한 시간은 도구의 제한(15초)보다 길게. macOS npm test · release:check 통과. 지금 고친 판을 같은 부하로 확인하는 중이고, 다음은 Windows 의 npm test · release:check 다.

### c6 [result] from=k21 to=main at=2026-12-26T11:57:03Z

원인을 찾아 고쳤다. 브랜치 worktree-k21-windows-tui-once, 커밋 2개(main 9014368 위로 rebase 함, push 안 함).

원인: pbridge tui 는 monitor.snapshot 요청을 3000 ms 에 포기하는데, pbridged 는 그 요청에 답하면서 PowerShell 을 띄우고 15초까지 기다린다. PowerShell 이 늦게 뜨면 RPC_TIMEOUT 으로 종료 코드 1 이다. k18 · k19 의 새 코드가 아니라 전부터 있던 드문 실패다. CI 의 실패 로그에는 이유가 없으므로, 그 실행도 이 원인이라는 것은 3134 ms(= 3000 + 134)와 재현한 오류로 판단한 것이다.

41c8378 fix(windows)
- Windows 의 presence lock 판정을 PowerShell 대신 1바이트 읽기로 바꿨다. 잠긴 파일은 빈 파일이어도 EBUSY 다. 쓰지 않게 된 비동기 함수 2개는 지웠다.
- 스냅숏 요청은 callRpc 의 기본 제한 60초를 쓴다. claude 프로세스의 명령줄은 지금도 PowerShell 로 읽기 때문이다.
- release-check 의 tui 확인 2개가 실패 이유를 낸다. --json 명령의 오류는 stdout 에 있어 stdout 의 오류와 stderr 마지막 줄을 함께 낸다. 제한 시간을 1 ms 로 망가뜨려 출력에 나오는 것을 확인했다.

195b004 fix(remote), c4
- 이 컴퓨터가 Windows 이면 quoteWindows 로 적고, 적을 수 없으면 null 이다. 상대가 POSIX 이면 늘 null, 명령이 역슬래시로 끝나도 null 이다. docs/03 에 적었다.
- 고치기 전의 줄은 cmd.exe 가 폴더 이름 속 echo INJECTED 를 실행했고, 고친 뒤에는 null 이다(ssh 는 대역).

재현(LattePandaWin10, 매번 새 pbridged, 괄호는 CPU 부하 프로세스 수, 통과/실행)
- 잠금 읽기(12): 고치기 전 0/5, 잠금 수정만 5/5, 두 수정 10/10
- claude 명령줄 읽기(6): 고치기 전 0/5, 고친 뒤 5/5
- claude 명령줄 읽기(12): 고치기 전 0/5, 고친 뒤 종료 코드 0 은 5/5 이지만 provider 가 비었다. PowerShell 이 자체 제한 15초를 넘겼다.
- 부하 없음: 고치기 전에도 3/3 통과

검사: npm test 와 npm run release:check 가 macOS 와 LattePandaWin10(Windows 10, Node 22) 에서 통과했다.
c3: 역따옴표 · $ · % 가 든 폴더의 open_command 는 Windows 에서 null 이고, 공백이 든 폴더는 명령이 나온다.

남은 것
- Windows 에서 실제 agy 로는 확인하지 않았다(그 컴퓨터에 agy 가 없다). macOS 의 agy 가 배타 잠금을 거는 것만 확인했다. Windows 의 agy 가 공유 잠금을 쓴다면 새 판정은 그것을 놓친다.
- pbridged 는 claude 명령줄을 동기로 읽어 그동안(최대 15초) 다른 요청에 답하지 못한다. 전부터 있던 문제이고 이 카드에서는 고치지 않았다. 별도 카드를 권한다(runPowerShellAsync 로 먼저 읽어 캐시를 채운다).
