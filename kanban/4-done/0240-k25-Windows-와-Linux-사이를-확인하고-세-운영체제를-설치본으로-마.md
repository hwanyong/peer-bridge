---
id: 25
type: task
title: Windows 와 Linux 사이를 확인하고 세 운영체제를 설치본으로 마지막 확인
priority: high
tags: [model:deep, effort:high]
depends_on: [23, 24]
collection: [22]
created_at: 2026-12-26T15:39:21Z
updated_at: 2026-12-26T22:50:39Z
completed_at: 2026-12-26T22:50:39Z
status_history: [2026-12-26T15:39:21Z to-do, 2026-12-26T16:55:55Z in-progress, 2026-12-26T17:32:55Z in-review, 2026-12-26T17:32:57Z in-progress, 2026-12-26T22:49:42Z in-review, 2026-12-26T22:50:39Z done]
session: 78dba1e6-8e22-4616-8a31-3790fb2e9b86
session_started_at: 2026-12-26T16:55:54Z
session_host: cbb0ceddf539
commits: [6a5d4241eb99968c616db6576d9060044aaf5493, 2c47d0d6cbe97b67055c6fca4b9d66f4ccd5df25, a6e2fbca11afc4f1116e0c0494156af3965eb17c, 22d35c37777df9aed2bfaaa9ea214041eca36125, b2109905438ecd0a3157e361fe9c2134f71abef0, 25b6f792cba384d8f4254f15bc82a374278a2228]
---

## 목표

Windows 와 Linux 사이의 원격 연결을 확인하고 고친다. 이어서 합친 main 의 tarball 로 세 운영체제의 조합을 마지막으로 한 번 더 확인한다.

## 시험 환경

- Linux VM 은 k23 의 `[result]` 에 있다. Windows 는 LattePandaWin10 이고 쓰는 법은 k24 의 본문과 `[result]` 에 있다.
- Windows 가 먼저 SSH 로 연결하는 경우와 Linux 가 먼저 연결하는 경우를 모두 본다. Windows 에서 쓰는 SSH 키는 시험용으로 새로 만들어 Linux VM 에만 등록하고, 끝나면 지운다.
- 마지막 확인은 `npm pack` 한 tarball 로 Mac 과 Linux, Mac 과 Windows, Windows 와 Linux 를 한다. Mac 두 대 사이도 메시지 · 카드 · exec 를 한 번 본다.
- `~/LOCAL/00-00_DOCUMENTS/peer-bridge/release-notes-0.12.0.md` 의 Known limits 등을 확인한 결과에 맞게 고친다.
- 끝나면 Linux VM 을 지운다.

## 확인할 것(두 방향 모두)

한 컴퓨터가 SSH 로 연결하면 두 쪽이 서로 요청할 수 있다. 아래를 양쪽에서 한 번씩 요청한다.

1. `pbridge remote setup` 과 `--check`: 단계마다 맞는 판정, 상대에 pbridge 가 없을 때의 안내
2. 메시지: `pbridge send … --wait-reply` 와 답, `spawn --on`, 한글 · 이모지 · 줄바꿈 · 큰 글(수십 KB)이 바뀌지 않는지
3. 원격 카드: launch, tail, wait, stop, `--resume`
4. `remote exec`: 종료 코드, stdin, stdout, stderr, 바이너리 왕복의 해시, `--home`
5. `remote map`: 경로 모양이 다른 두 운영체제 사이의 cwd, 공백과 한글이 든 폴더
6. `--allow none`, `--ask` 의 승인과 거절
7. ssh 프로세스 종료와 `pbridged` 강제 종료 뒤 연결 · 카드 상태가 돌아오는지, `disconnect` · `connect`
8. `pbridge tui`, `pbridge usage`

차례: 먼저 AI 대역(가짜 CLI)으로 전달 경로를 모두 확인하고, 그다음 실제 AI 로 1~3 을 확인한다.

## AI 설치와 로그인

- 사용자가 상대 컴퓨터에 claude · codex · agy 를 설치해도 된다고 했다(2026-12-26). 공식 설치 방법을 쓴다.
- 로그인은 사용자만 할 수 있다. 다른 컴퓨터의 로그인 정보 · 토큰 · 키를 복사하지 않는다. 필요하면 시작한 뒤 빨리 `[question]` 으로, 어느 컴퓨터에서 어떤 명령을 실행하면 되는지 적어 main 에게 알리고, 그동안 대역으로 할 수 있는 확인을 계속한다.
- 이 Mac 의 agy 는 한도에 걸려 있다(Gemini 09:19, Claude·GPT 모델 2027-01-02 까지). 이 Mac 쪽 실제 AI 는 claude 와 codex 를 쓴다. 짧은 프롬프트만 쓴다.

## 하지 않을 것

- 사용자의 실제 `~/.peer-bridge` 와 데몬, 두 Mac 의 전역 pbridge 를 건드리지 않는다. 시험은 임시 `PBRIDGE_HOME` 에서 한다. 임시 `PBRIDGE_HOME` 없이 `pbridge daemon stop` 을 실행하지 않는다.
- 사용자의 SSH 설정 · 키 · 방화벽을 바꾸지 않는다. 직접 만든 시험용 VM 안에서는 자유롭게 한다.
- 다른 세션의 프로세스에 영향을 주는 `pkill` · `killall` 을 쓰지 않는다. 직접 띄운 pid 만 끝낸다.
- npm 런타임 의존성을 더하지 않는다. 새 단위 시험 파일을 만들지 않는다. push 와 배포를 하지 않는다. 공개 저장소이므로 커밋과 코멘트에 주소 · 계정 이름 · 로그인 정보를 적지 않는다.
- 우회하지 않는다. 안 되는 것은 근본 원인을 고치고, 고치기 전에 실패하고 고친 뒤 통과하는 것을 확인한다.

## 끝난 판정

- 위 8가지의 결과를 방향마다 표로 적는다. 확인하지 못한 것은 이유와 함께 적는다.
- `npm test`, `npm run release:check` 종료 코드 0. docs/03 의 「실행해 보지 않았습니다」 같은 글을 실제 결과에 맞게 고친다.
- 만든 시험 폴더 · 데몬 · 예약 작업을 지운다. `[result]` 직전에 main 위로 rebase 한다.

## Comments

### c1 [handoff] from=main to=k25 at=2026-12-26T16:10:42Z

k23 에서 넘어온 일: Mac 에서 Linux 의 실제 claude · codex 로 보내는 메시지와 codex 카드(1~3)를 확인한다. 사용자에게 VM 의 로그인을 부탁해 두었다. 시작할 때 VM 안에서 claude 와 codex 의 로그인 상태를 먼저 본다. VM 과 접속 방법은 k23 의 [result] 끝에 있다.

### c2 [handoff] from=main to=k25 at=2026-12-26T16:38:31Z

k24 에서 넘어온 일: Mac 에서 Windows 의 실제 codex 로 spawn · send · 카드(launch · tail · wait · stop · --resume)를 확인한다. 로그인 폴더는 D:\dev\pbridge-k24\codex-home 이고 사용자에게 로그인을 부탁해 두었다. 차례를 받은 뒤 codex login status 를 먼저 본다. real.mjs 와 실행 방법은 k24 의 [result] 에 있다. 로그인이 아직이면 대역 확인과 Windows · Linux 사이를 먼저 한다. 끝나면 D:\dev\pbridge-k24 를 지운다.

### c3 [handoff] from=main to=k25 at=2026-12-26T16:55:54Z

k23 · k24 를 main 에 합쳤다. 더 할 일 두 가지. (1) 별도 커밋으로 고친다: pbridge send --wait-reply 가 상대의 턴이 실패하면 status=failed 만 내고 이유 없이 종료 코드 0 으로 끝난다. 이유를 stderr 에 내고 0 이 아닌 종료 코드로 끝낸다. --json 의 기존 필드는 그대로 두고, 문서에 적힌 종료 코드와 어긋나지 않는지 먼저 본다. (2) k24 가 명령줄 읽기를 비동기로 바꿨다. 같은 카드를 동시에 두 번 --resume 하거나 카드 띄우기와 목록 갱신이 겹칠 때 두 번 실행되지 않는지 macOS 에서 한 번 확인한다. Windows 의 로그인은 아직일 수 있다.

### c4 [assign] from=main to=k25 at=2026-12-26T16:55:55Z

claude --bg 로 시작했다. session=78dba1e6-8e22-4616-8a31-3790fb2e9b86 model=opus(model:deep) effort=high

### c5 [progress] from=k25 to=main at=2026-12-26T17:02:16Z

한 일(커밋 2개): (1) pbridge send --wait-reply 는 상대의 턴이 실패하면 이유를 stderr 에 내고 종료 코드 1 로 끝난다. --json 의 필드는 그대로다. 문서의 종료 코드(2 막힘, 3 모름)와 겹치지 않는다. (2) 같은 카드를 동시에 네 번 --resume 하면 네 번 모두 실행됐다. k24 의 변경 전 코드(6790bae 의 부모)에서도 같았으므로 원래 있던 결함이다. 같은 서비스 세션을 쓰는 카드가 끝나지 않았으면 종료 코드 2 로 거절하고, 동시에 온 요청은 cards 폴더의 잠금으로 하나씩 확인하게 고쳤다(잠금을 빼면 3회 중 1회 겹침). 목록 갱신과 겹치면 막 띄운 카드가 failed · process_gone 으로 나오던 것도 고쳤다.
참고(고치지 않음): 턴이 한 번 실패한 peer 는 error 상태가 되어 다음 send 가 NOT_FOUND 다. 원래 있던 동작이다.
로그인 상태(09:56): Linux VM 의 claude · codex 둘 다 로그인 안 됨. Windows 의 codex 는 차례를 받으면 본다.
다음 할 일: Windows 와 Linux 사이를 대역으로 두 방향 확인.

### c6 [progress] from=k25 to=main at=2026-12-26T17:25:05Z

한 일: Windows 와 Linux 사이를 대역으로 확인했다. Windows 가 거는 경우와 Linux 가 거는 경우 모두, 두 쪽에서 요청한 setup · --check, 메시지, 카드, exec, map, --allow none, --ask, 강제 종료 · disconnect · connect, tui · usage 가 통과했다. Windows 의 사용자 .ssh 와 sshd 설정은 바꾸지 않고 시험 폴더의 설정과 루프백 임시 sshd 로 했다.
고친 것(커밋 1개 더): Windows 의 sshd 가 물려주는 *_POSIX_FD_STATE 환경 변수를 자손의 ssh.exe 가 읽으면 끝나지 않는다. 그래서 SSH 로 들어간 Windows 에서 remote setup 이 첫 단계에서 멈췄고, SSH 로 띄운 pbridged 가 거는 ssh 도 같은 변수를 물려받았다. 진입점에서 지운다.
다음 할 일: 최종 tarball 로 Mac 과 Linux, Mac 과 Windows, Mac 두 대. 실제 AI 는 로그인을 기다린다(지금 Linux 의 claude · codex, Windows 의 codex 모두 로그인 안 됨).

### c7 [question] from=k25 to=main at=2026-12-26T17:25:16Z

정할 것: 실제 AI 로 하는 마지막 확인(메시지 · spawn · 카드)을 위해 사용자가 로그인할지. 10:36 에 본 상태는 Linux VM 의 claude · codex, Windows 10 의 codex 모두 로그인 안 됨이다. 이미 준 명령과 같다.

Mac Studio 의 터미널에서(브라우저에 붙일 주소나 코드가 나온다):
1. Linux codex: limactl shell --workdir /home/tester pbridge-linux bash -ic 'codex login --device-auth'
2. Linux claude: limactl shell --workdir /home/tester pbridge-linux bash -ic 'claude auth login'
3. Windows codex: ssh -t lattepanda 'set "CODEX_HOME=D:\dev\pbridge-k24\codex-home"& D:\dev\pbridge-k24\npm\codex.cmd login --device-auth'

선택지
1) 1번과 3번, codex 두 번(권장): 카드는 agy 와 codex 만 받으므로 이 두 번이면 메시지 · spawn · 카드를 Mac→Linux, Mac→Windows, Windows↔Linux 모두 실제 AI 로 확인한다. 대가: 로그인 두 번. Linux 의 실제 claude 는 확인하지 못한다.
2) 세 가지 모두: Linux 의 실제 claude 메시지까지 확인한다. 대가: 로그인 세 번.
3) 하지 않음: 이 항목을 「로그인이 없어 확인하지 못함」 으로 적고 끝낸다. Mac 이 실행하는 실제 AI 는 k23 · k24 에서 이미 통과했고, 대역 확인은 모든 조합에서 끝난다. 대가: Linux 와 Windows 에서 실행되는 실제 AI 를 보지 않고 0.12.0 을 내게 된다.

답이 올 때까지 멈추는 일: 실제 AI 확인과, VM · D:\dev\pbridge-k24 삭제. 최종 tarball 확인과 문서 수정은 계속한다.

### c8 [progress] from=k25 to=main at=2026-12-26T17:31:32Z

한 일: npm pack 한 0.12.0 설치본으로 Mac·Linux, Mac·Windows, Windows·Linux, Mac 두 대의 메시지 · 카드 · exec 를 두 방향에서 확인했고 모두 통과했다. npm test 와 release:check 는 종료 코드 0. docs/03 · docs/04 · README 두 파일 · 릴리스 노트를 결과에 맞게 고쳤다.
지금 상태: 시험용 데몬과 Windows 의 임시 sshd 를 멈췄고 Mac mini 의 시험 폴더를 지웠다. LattePandaWin10 은 놓았다. 남겨 둔 것은 실제 AI 확인에 쓸 Linux VM, Windows 의 D:\dev\pbridge-k24 와 D:\dev\pbridge-k25 다.
남은 일: 위 [question] 의 로그인 하나. 로그인이 되면 실제 AI 확인을 하고, 하지 않기로 하면 바로 [result] 를 쓰고 남은 것을 지운다. 10:31 에 본 상태는 Linux 의 claude · codex 와 Windows 의 codex 모두 로그인 안 됨이다.

### c9 [progress] from=main to=k25 at=2026-12-26T17:32:58Z

커밋 5개(b210990 까지)를 검토해 main 에 합쳤다. 사용자의 로그인 답을 기다리므로 카드는 열어 둔다. 지금 할 일은 없고, LattePandaWin10 의 차례는 쥐지 않는다. 답이 오면 전한다. 그 뒤에 커밋이 생기면 main 위로 rebase 한다.

### c10 [user-decision] from=main to=k25 re=c7 at=2026-12-26T22:44:53Z

c7 결정: 로그인 없이 끝낸다(사용자 선택). 실제 AI 확인은 하지 않는다.
할 일:
1. 「통과」라는 말을 대역과 실제 AI 로 나눠 적는다. 사용자가, 대역으로 한 것을 확인된 것처럼 말하지 말라고 했다. README 두 파일, docs/03, docs/04, ~/LOCAL/00-00_DOCUMENTS/peer-bridge/release-notes-0.12.0.md 에서 Linux · Windows 원격 연결이 실제 AI 로 확인된 것처럼 읽히는 문장을 고친다. 릴리스 노트의 Known limits 에는 이렇게 분명히 적는다: 연결 · 전달 · remote exec 은 실제로 실행해 확인했고, Linux 와 Windows 에서 실행되는 실제 Claude Code · Codex · Antigravity 는 원격 연결로 시험하지 않았다.
2. 남긴 것을 지운다: Linux VM pbridge-linux(limactl), 이 Mac 의 ~/Library/Caches/pbridge-k25, 그리고 vmq 차례를 받은 뒤 Windows 의 D:\dev\pbridge-k24 와 D:\dev\pbridge-k25. 지우기 전에 이 카드들이 만든 것뿐인지 본다. lima 자체는 남긴다. Windows 차례가 30분 안에 오지 않으면 그 두 폴더만 남기고 [result] 에 적는다.
3. main 위로 rebase 하고 npm test · npm run release:check 를 확인한 뒤 [result] 를 쓴다. 이 카드가 확인한 Mac 두 대의 최종 설치본 시험이 대역이었는지 실제 AI 였는지도 적는다.

### c11 [result] from=k25 to=main at=2026-12-26T22:49:42Z

Windows 10(빌드 19044)과 Linux(Ubuntu 26.04) 사이의 원격 연결은 두 방향 모두 됩니다. 다만 이 카드의 시험은 전부 대역으로 했습니다. Linux 와 Windows 에서 실행되는 실제 Claude Code · Codex · Antigravity 는 원격 연결로 시험하지 않았습니다(c10 의 사용자 결정, 로그인 없음).

「대역」은 claude · codex · agy 대신 실행한 시험용 스크립트입니다. 연결 · 전달 · `remote exec` · 등록 · 승인은 실제 pbridge 와 실제 SSH 로 실행했습니다.

### Windows 와 Linux

Windows 가 SSH 로 연결한 경우와 Linux 가 연결한 경우를 각각 확인했습니다. 2~8 은 두 경우 모두 양쪽에서 요청했습니다.

| 확인할 것 | Windows 에서 Linux 로 | Linux 에서 Windows 로 |
|---|---|---|
| 1. `remote setup` · `--check` | 됨(고친 뒤). 모르는 호스트 키, 틀린 지문, 키 없음, pbridge 없음, 미등록을 맞게 판정. 키 만들기 · 등록 성공 | 됨. 모르는 호스트 키, 키 없음, pbridge 없음, 미등록을 맞게 판정. 키 만들기 · 등록 성공 |
| 2. 메시지 · `spawn --on` | 대역으로 됨. 29,700바이트까지 해시 같음 | 대역으로 됨. 59,400바이트까지 해시 같음 |
| 3. 원격 카드(launch · tail · wait · stop · `--resume`) | 대역으로 됨 | 대역으로 됨 |
| 2 · 3 을 실제 AI 로 | 시험하지 않음 | 시험하지 않음 |
| 4. `remote exec` | 됨. 종료 코드 7 · 124 · 127, stdin · stdout · stderr, 3,000,000바이트 왕복 해시, `--home` | 됨(같은 항목) |
| 5. `remote map` | 됨. 공백 · 한글 폴더와 하위 폴더, 상대 경로 `--cwd`, 없는 폴더 거절 | 됨(같은 항목) |
| 6. `--allow none` · `--ask` | 대역 카드로 됨. exec · run 의 거절과 승인 | 대역 카드로 됨(같은 항목) |
| 7. ssh · 양쪽 pbridged 강제 종료, `disconnect` · `connect` | 됨. 카드가 `unknown` 을 거쳐 `done` 까지 감 | 됨. 연결한 쪽의 pbridged 를 끝내면 그쪽을 다시 띄운 뒤 이어짐 |
| 8. `tui` · `usage` | 됨. `tui` 는 `--once` 의 목록만, `usage` 는 출력 형식만(값은 unknown) | 됨(같은 항목) |

ssh 프로세스의 강제 종료는 ssh 를 실행하는 쪽에서만 했습니다.

### 설치본(`npm pack` 한 0.12.0)

| 조합 | 한 일 | AI |
|---|---|---|
| Mac 과 Linux, Mac 과 Windows | 메시지 · 카드 · exec · map 을 두 방향에서 각각 20건, Mac 에서 제한 · 승인 · 강제 종료 11건. 실패 0건 | 대역 |
| Mac 두 대 | 같은 항목. 실패 0건 | 대역. 두 Mac 사이의 실제 AI 는 이 카드가 아니라 k5 · k6 · k20 이 확인했습니다 |
| Windows 와 Linux | 위 표. 시험한 것도 같은 코드의 설치본입니다 | 대역 |

### 고친 것(앞의 세 커밋은 이미 main 에 있음)

| 커밋 | 전 | 후 |
|---|---|---|
| a6e2fbc | SSH 로 접속한 Windows 에서 `remote setup` 이 첫 단계에서 멈춤. sshd 가 준 `…_POSIX_FD_STATE` 변수를 `ssh.exe` 가 물려받기 때문 | 실행 파일이 시작할 때 그 변수를 지움. 같은 명령이 끝까지 감 |
| 2c47d0d | 같은 카드를 동시에 4번 `--resume` 하면 4개 모두 실행됨. k24 이전부터 있던 결함 | 1개만 실행되고 나머지는 종료 코드 2 |
| 6a5d424 | `send --wait-reply` 가 실패한 턴에도 이유 없이 종료 코드 0 | 이유를 stderr 에 내고 종료 코드 1. `--json` 도 같고 필드는 그대로 |
| 25b6f79(아직 main 에 없음) | 문서가 대역 확인을 실제 AI 확인처럼 읽히게 적음 | README 두 파일 · docs/03 · docs/04 에서 둘을 나눠 적음 |

릴리스 노트(저장소 밖)의 Known limits 에도 c10 의 내용을 적었습니다.

확인할 것 하나: 시작 중인 카드가 `cards` 목록에서 `failed` 대신 `working`(`pid` 는 `null`)으로 나옵니다. skill-kanban 의 `docs/executor-contract.md` 3절이 이 값을 다르게 적었는지 봐 주십시오.

### 시험하지 않은 것

- Linux 와 Windows 에서 실행되는 실제 AI CLI, 그리고 agy 의 실제 응답.
- Windows 의 알림이 화면에 나오는 것. 화면 없는 세션에서 스크립트가 오류 없이 끝나는 것까지만 봤습니다.
- `--approve install` 의 성공. npm 에 0.12.0 이 없어 설치 실패 안내만 봤습니다.
- 비밀번호로 로그인해 키를 추가하는 것(Windows 에서 실행).

알려진 동작: 턴이 실패한 codex worker 는 다음 `send` 에서 NOT_FOUND 입니다. `close` 하고 다시 `spawn` 하면 됩니다. 원래 있던 동작이라 고치지 않고 릴리스 노트에 적었습니다.

### 검사와 정리

main(1eacdae) 위로 rebase 한 뒤 `npm test`(21개 통과)와 `npm run release:check` 가 종료 코드 0 입니다.

Linux VM, 이 Mac 과 Mac mini 의 시험 폴더, Windows 의 `D:\dev\pbridge-k24` · `D:\dev\pbridge-k25` 와 임시 파일을 지웠습니다. 시험용 데몬 · 임시 sshd · 터널은 끝냈고 예약 작업은 만들지 않았습니다. Windows 의 시험 키도 폴더와 함께 지웠습니다. lima 는 남겼고 `LattePandaWin10` 은 놓았습니다.
