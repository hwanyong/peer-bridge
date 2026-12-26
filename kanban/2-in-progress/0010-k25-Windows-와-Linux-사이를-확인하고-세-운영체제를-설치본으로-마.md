---
id: 25
type: task
title: Windows 와 Linux 사이를 확인하고 세 운영체제를 설치본으로 마지막 확인
priority: high
tags: [model:deep, effort:high]
depends_on: [23, 24]
collection: [22]
created_at: 2026-12-26T15:39:21Z
updated_at: 2026-12-26T16:55:55Z
status_history: [2026-12-26T15:39:21Z to-do, 2026-12-26T16:55:55Z in-progress]
session: 78dba1e6-8e22-4616-8a31-3790fb2e9b86
session_started_at: 2026-12-26T16:55:54Z
session_host: cbb0ceddf539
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
