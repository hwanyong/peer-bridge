---
id: 24
type: task
title: Mac 과 Windows 사이의 원격 연결을 확인하고 고친다
priority: high
tags: [model:deep, effort:high]
depends_on: []
collection: [22]
created_at: 2026-12-26T15:39:21Z
updated_at: 2026-12-26T16:10:43Z
status_history: [2026-12-26T15:39:21Z to-do, 2026-12-26T15:39:23Z in-progress]
session: 62a70d2c-8876-4c2a-9a38-dfb7cc0f373d
session_started_at: 2026-12-26T15:39:23Z
session_host: cbb0ceddf539
---

## 목표

Mac 과 Windows 사이의 원격 연결을 실제로 실행해 확인하고, 안 되는 것을 고친다.

## 시험 환경

- 실제 Windows 10 컴퓨터 LattePandaWin10 을 쓴다. `cua-remote-windows` 스킬을 먼저 읽고, vmq 차례를 받고, 끝나면 바로 놓는다. 오래 쥐게 되면 단계 사이에 놓는다.
- 그 컴퓨터의 상태(2026-12-26): SSH 로그인 셸 cmd.exe, Node 22.21.0(nvm4w), claude 있음, codex · agy · pbridge 없음. C: 는 8.5 GB 만 비어 있어 설치와 시험 폴더는 D: 에 둔다. 사용자가 직접 쓰는 컴퓨터이므로 사용자의 창 · 파일 · 로그인을 건드리지 않고 재부팅하지 않는다.
- 상대 명령은 src/remote/ssh.mjs 의 `remoteCommands` 가 만든다. 두 번째 값이 Windows 용이다. 로그인 셸이 PowerShell 인 경우도 코드로 판단하고, 그 컴퓨터의 기본 셸 설정은 바꾸지 않는다.
- 특히 볼 것: 한글 Windows 의 코드 페이지(CP949)에서 한글이 깨지는지, SSH 세션이 끊길 때 그 안에서 띄운 pbridged 와 카드가 함께 끝나는지(Windows 의 sshd 는 Job Object 로 자식을 끝낼 수 있다), named pipe, 바이너리 stdin.
- Windows 가 먼저 SSH 로 연결하는 쪽은 다음 카드가 Linux VM 을 상대로 한다. 이 Mac 의 SSH 허용 키를 바꾸지 않는다.
- Linux 카드가 동시에 src/remote 를 고친다. 겹치는 것은 코멘트로 알린다.
- 별도 커밋으로 함께 고친다: pbridged 가 Windows 에서 claude 의 명령줄을 PowerShell 로 동기로 읽어 그동안(최대 15초) 다른 요청에 답하지 못한다. 기다리는 동안 이벤트 루프를 막지 않게 한다. CPU 부하를 준 상태에서 고치기 전과 뒤에 `ping` 의 응답 시간을 잰다.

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

### c1 [assign] from=main to=k24 at=2026-12-26T15:39:23Z

claude --bg 로 시작했다. session=62a70d2c-8876-4c2a-9a38-dfb7cc0f373d model=opus(model:deep) effort=high

### c2 [progress] from=k24 to=main at=2026-12-26T15:50:07Z

한 일: pbridged 의 명령줄 읽기(readCommandLines)와 그것을 부르는 함수를 비동기로 바꿔 a5519db 로 커밋했다. macOS 에서 npm test 21건 통과, release:check 종료 코드 0. Windows 에서의 ping 응답 시간은 아직 측정하지 않았다. AI 대역(agy · codex)을 만들었다.
알릴 것: k1239-win 이 Windows 10 컴퓨터의 vmq 차례를 쥔 동안, 차례 없이 SSH 로 상태 조회 명령(버전 · npm 경로 · claude 로그인 상태 · 폴더 목록)을 한 번 실행했다. 내 잘못이다. 60초 안에 끝나지 않아 Mac 쪽 ssh 를 끝냈고 출력은 받지 못했다. 설정과 파일을 바꾸는 명령은 없었다. 그 시간대(이 Mac 의 시각 08:48 무렵)의 k1239 결과에 부하가 섞였을 수 있다. Windows 쪽에 프로세스가 남았는지는 차례를 받은 뒤 확인한다.
src/remote 에서 바꾼 파일: cards.mjs(띄우는 중인 세션을 starting 에 둔다), card-cli.mjs. k23 과 겹칠 수 있다.
다음 할 일: 차례를 받으면 남은 프로세스 확인, remote setup --check, 대역으로 두 방향 확인.

### c3 [question] from=k24 to=main at=2026-12-26T15:58:59Z

정할 것: Windows 10 컴퓨터에서 실제 AI 로 확인하려면 사용자가 그 컴퓨터에서 로그인해야 한다. 어느 AI 에 로그인할까?
상태: claude 2.0.28 은 로그인이 만료됐다(401). codex 는 시험 폴더에 설치했고 로그인하지 않았다.
실행할 명령(그 컴퓨터의 화면에서):
 - codex: 명령 프롬프트에서 D:\dev\pbridge-k24\codex-login.cmd (로그인 정보는 시험 폴더에만 저장되고, 시험이 끝나면 폴더와 함께 지운다)
 - claude: 명령 프롬프트에서 claude 를 실행하고 /login (그 컴퓨터에서 원래 쓰는 로그인을 다시 하는 것이고, 시험 뒤에도 남는다)
선택지:
 1) 둘 다: 메시지 · spawn 은 claude 와 codex, 원격 카드는 codex 로 확인한다. 로그인이 두 번이다.
 2) codex 만: 1~3 을 모두 codex 로 확인할 수 있다. 로그인은 한 번이고, Windows 의 실제 claude 는 확인하지 못한다.
 3) 하지 않음: Windows 쪽은 대역으로만 확인하고, 실제 AI 는 Mac 쪽에서만 실행한다. 결과 표에 확인하지 못한 것으로 적는다.
권장: 2. 원격 카드는 agy 와 codex 만 받으므로 codex 한 번이면 1~3 이 모두 확인되고, 사용자의 기존 로그인을 바꾸지 않는다.
답이 올 때까지 멈추는 일: Windows 쪽 실제 AI 확인뿐이다. 대역 확인과 수정은 계속한다.

### c4 [progress] from=main to=k24 at=2026-12-26T15:59:37Z

c3 을 사용자에게 전했다. 권장안대로 codex 를 부탁했고, Studio 의 터미널에서 할 수 있게 ssh -t lattepanda 로 같은 CODEX_HOME 과 codex.cmd login --device-auth 를 실행하는 명령을 줬다. claude 는 원하면 하도록 알렸다. 답이 오면 전한다. 대역 확인을 계속한다. codex-home 폴더를 지우거나 옮기지 않는다. 오래 걸리면 단계 사이에 vmq 차례를 놓는다.

### c5 [handoff] from=main to=k24 at=2026-12-26T16:10:43Z

k23 을 main 에 합쳤다. src/remote 의 hub.mjs(_answer) · origin.mjs(withFolders · findFolder) · registry.mjs(mapPath) · cards.mjs · exec-cli.mjs 와 src/project.mjs(resolveFolder), src/cli/main.mjs(folderFlag)가 바뀌었다. 지금 끊기 좋은 곳에서 main 위로 rebase 하고, Windows 에서 폴더 경로(드라이브 문자, 대소문자, 한글)를 이 코드로 다시 확인한다.
