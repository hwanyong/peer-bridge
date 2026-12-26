---
id: 23
type: task
title: Mac 과 Linux 사이의 원격 연결을 확인하고 고친다
priority: high
tags: [model:deep, effort:high]
depends_on: []
collection: [22]
created_at: 2026-12-26T15:39:21Z
updated_at: 2026-12-26T16:10:42Z
completed_at: 2026-12-26T16:10:41Z
status_history: [2026-12-26T15:39:21Z to-do, 2026-12-26T15:39:22Z in-progress, 2026-12-26T16:09:54Z in-review, 2026-12-26T16:10:41Z done]
session: 96590044-b71e-479a-a85c-a8a80727db9d
session_started_at: 2026-12-26T15:39:22Z
session_host: cbb0ceddf539
commits: [61c52da9043a4d13cf3a7d8561025ac4b5acb6b0, 434b809458af253972d08b9881cb4057ba2fa3e0, 9074fb1071c2e284965844adb3adf9e957469e04, 20bc430e911858c6d5abc27de4dcfb513488ca6c]
---

## 목표

Mac 과 Linux 사이의 원격 연결을 실제로 실행해 확인하고, 안 되는 것을 고친다.

## 시험 환경

- 이 Mac(Studio)에 새 Linux VM 을 만든다. Homebrew 의 `lima` 를 권한다(창이 없고 SSH 서버가 들어 있다). Ubuntu LTS arm64, VM 디스크는 로컬 디스크에 둔다.
- 다른 프로젝트의 VM(vmq 의 doghoodie-linux-* · MiniDocker)은 쓰지 않는다.
- 이 VM 은 다음 카드(Windows 와 Linux)도 쓴다. 지우지 말고 이름과 접속 방법을 `[result]` 에 적는다.
- Linux 에 데스크톱 세션이 없는 것이 보통이다. macOS 전용 가정(launchd 로 사용자 세션에서 실행하기 등)이 Linux 에서 어떻게 되는지 본다. 셸이 bash 인 것과, Node 를 nvm 으로 설치한 것도 본다.
- Windows 카드가 동시에 src/remote 를 고친다. 그 카드와 겹치는 큰 구조 변경은 하지 않고, 고칠 것이 겹치면 코멘트로 알린다.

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

### c1 [assign] from=main to=k23 at=2026-12-26T15:39:22Z

claude --bg 로 시작했다. session=96590044-b71e-479a-a85c-a8a80727db9d model=opus(model:deep) effort=high

### c2 [question] from=k23 to=main at=2026-12-26T15:46:45Z

Linux VM 의 AI 로그인을 사용자에게 부탁한다. 로그인은 사용자만 할 수 있다.

**정할 것**: 아래 명령을 Mac Studio 의 터미널에서 실행해 Linux VM(`pbridge-linux`)의 AI 에 로그인할지. VM 은 이 카드가 `limactl` 로 만든 시험용이고, claude 2.1.358 · codex 0.180.0 · agy 1.6.4 를 공식 설치 방법으로 넣어 두었다. 세 명령 모두 브라우저에 붙일 주소나 코드를 낸다.

```
limactl shell --workdir /home/tester pbridge-linux bash -ic 'claude auth login'
limactl shell --workdir /home/tester pbridge-linux bash -ic 'codex login --device-auth'
limactl shell --workdir /home/tester pbridge-linux bash -ic 'agy login'
```

**선택지**
1. claude 와 codex 두 가지에 로그인한다(권장). 결과: 이 Mac 의 실제 AI(claude · codex)와 짝을 맞춰 1~3 을 양쪽에서 확인할 수 있다. 대가: 로그인 두 번. agy 는 이 계정이 한도에 걸려 있어 지금 로그인해도 답을 받지 못한다.
2. 세 가지 모두 로그인한다. 결과: 09:19 뒤 Gemini 한도가 풀리면 agy 도 Linux 에서 확인할 수 있다. 대가: 로그인 세 번.
3. 로그인하지 않는다. 결과: Linux 쪽 실제 AI 는 확인하지 못하고, 이 Mac 의 실제 AI 를 Linux 에서 부르는 방향만 확인한다. `[result]` 에 확인하지 못한 것으로 적는다.

**답이 올 때까지 멈추는 일**: Linux 에서 실제 AI 를 실행하는 확인(1~3)뿐이다. 대역으로 하는 확인과 수정은 계속한다. 로그인했으면 어느 AI 인지만 답하면 된다.

### c3 [progress] from=k23 to=main at=2026-12-26T15:51:12Z

한 일: VM pbridge-linux(Ubuntu 26.04, nvm 의 Node 26, bash)를 만들고 setup 네 단계 · 메시지 · remote exec · remote map 을 대역으로 양쪽에서 확인했다. 고친 것(커밋함): macOS 의 /tmp 가 /private/tmp 로 바뀌어 전달되던 것, 상대 경로 --cwd 가 pbridged 의 폴더에서 풀리던 것, macOS 가 자모로 나눠 저장한 한글 폴더를 Linux 가 찾지 못하던 것, spawn 의 첫 턴 오류가 화면에 나오지 않던 것, 닫은 peer 와 같은 이름을 다시 닫지 못하던 것. Windows 카드(k24)와 겹칠 수 있는 파일: src/remote/registry.mjs 의 mapPath, src/remote/origin.mjs 의 assertFolder, src/remote/hub.mjs 의 _answer, src/project.mjs 의 새 함수 resolveFolder(Mac 에서 준 Windows 절대 경로를 그대로 둔다). 다음 할 일: 원격 카드, --allow · --ask, 연결 끊김, tui · usage.

### c4 [progress] from=k23 to=main at=2026-12-26T16:03:10Z

대역으로 1~8 을 두 방향에서 모두 확인했다(Linux 에서 시작하는 setup 은 이 Mac 의 루프백에 띄운 임시 sshd 로 확인했고, 사용자의 SSH 설정 · 키는 쓰지 않았다). 실제 AI 는 Linux→Mac 방향의 claude · codex 메시지가 통과했고 카드를 확인하는 중이다. 고친 것: 확인 · 승인 · 실행이 같은 폴더를 쓰게 함, disconnect 이유가 상대에 전달되지 않던 것. Mac→Linux 의 실제 AI 는 VM 의 로그인(c2 질문)을 기다린다.

### c5 [result] from=k23 to=main at=2026-12-26T16:09:53Z

대역으로 확인한 8가지는 두 방향 모두 통과했다. 실제 AI 는 Linux→Mac 방향만 확인했다. Mac→Linux 방향의 실제 AI 는 VM 에 로그인하지 않아 확인하지 못했다(c2 질문이 아직 열려 있다).

브랜치 `worktree-k23-mac-linux`, 커밋 4개, main 위에 있다. `npm test`(21개 통과)와 `npm run release:check` 는 종료 코드 0.

### 결과

「대역」은 claude · codex · agy 대신 실행한 시험용 스크립트다.

| 확인할 것 | Mac 에서 Linux 로 | Linux 에서 Mac 으로 |
|---|---|---|
| 1. `remote setup` · `--check` | 통과. 모르는 호스트 키, 틀린 지문, 비밀번호 로그인, Node 없음, pbridge 없음, 미등록, AI 로그인 필요를 단계마다 맞게 판정. `--approve key` · `install` · `register` 성공 | 통과. 호스트 키, 틀린 지문, 키 없음, Node 없음, pbridge 없음, 미등록, AI 상태 판정과 `--approve register` 성공. `--approve key` · `install` 은 이 Mac 에 쓰는 단계라 실행하지 않음 |
| 2. 메시지, 대역 | 통과. 한글 · 이모지 · 줄바꿈 · 66,000바이트의 해시가 같음 | 통과(같은 항목) |
| 2. 메시지, 실제 AI | 확인하지 못함(로그인 없음). 로그인이 필요하다는 오류는 맞게 나옴 | claude · codex 통과. 29,655바이트 글의 마지막 줄을 읽고 답함 |
| 3. 원격 카드, 대역 | 통과. launch · tail · wait · stop · `--resume` · `--between-turns` | 통과(같은 항목) |
| 3. 원격 카드, 실제 AI | 확인하지 못함(로그인 없음) | codex 로 launch · tail · wait · stop · `--resume` 통과. 카드의 `--service` 는 agy · codex 뿐이라 claude 는 대상이 아님 |
| 4. `remote exec` | 통과. 종료 코드 37 · 124 · 125 · 127 · 141 · 143, stdin, stdout · stderr 분리, 3MB 왕복 해시, `--home` | 통과(같은 항목) |
| 5. `remote map` | 통과. 공백 · 한글 · 이모지 폴더와 하위 폴더, `/tmp`, 심볼릭 링크 | 통과 |
| 6. `--allow none` · `--ask` | 통과. exec · message · run 의 거절과 승인 | 통과 |
| 7. 강제 종료, `disconnect` · `connect` | 통과. ssh 를 끝내면 카드가 `unknown` 이 되고 3초 안에 다시 연결되어 `done` 까지 감. 두 pbridged 를 각각 `kill -9` 해도 카드는 계속 실행됨. Mac 의 pbridged 는 다음 pbridge 명령이 다시 띄움 | 통과 |
| 8. `tui` · `usage` | 통과. `tui` 는 `--once` 와 pty 의 키 입력까지, `usage` 는 대역의 값으로 출력 형식만 | 통과(같은 항목) |

Linux 에서 다른 점: pbridged 는 launchd 없이 바로 뜨고 SSH 가 끊겨도 남는다. bash 와 nvm 의 Node 를 찾는다. `notify-send` 가 없으면 OS 알림 없이 로그에 이유를 적고 승인은 그대로 된다.

### 고친 것

| 문제 | 고친 뒤 |
|---|---|
| macOS 에서 적은 `--cwd /tmp` 가 `/private/tmp` 로 전달되어 Linux 에서 폴더 없음으로 실패 | 짝이 없으면 적은 경로를 그대로 보냄 |
| 상대 경로 `--cwd` 를 pbridged 의 폴더에서 해석 | 명령을 실행한 폴더에서 해석 |
| macOS 가 자모로 나눠(NFD) 저장한 한글 폴더를 Linux 가 찾지 못함 | 유니코드 정규화만 다른 이름은 같은 폴더로 찾음 |
| 등록한 짝과 심볼릭 링크 `--cwd` 가 맞지 않음 | 실제 경로로 짝을 찾음 |
| 승인할 때 보여 준 폴더와 실행 폴더를 따로 계산(커밋 뒤 자동 보안 검토의 지적) | 한 번 정한 폴더로 확인 · 승인 · 실행 |
| `disconnect` 한 이유가 상대에 전달되지 않고 `The connection closed.` 만 나옴 | 상대의 `remote list` 와 `remote exec` 오류에 이유가 나옴 |
| 닫은 peer 의 이름을 다시 쓰면 `close` 가 `AMBIGUOUS_TARGET` | 열려 있는 peer 를 고름 |
| `spawn` 의 첫 턴이 실패해도 이유가 나오지 않음 | stderr 에 이유를 냄 |
| Linux 의 `NODE_MISSING` 안내가 앞 문장 없이 `Or install` 로 시작 | `Install` 로 시작 |

문서: docs/03 의 폴더 규칙과 Linux 알림, docs/04 의 미실행 목록, README 두 파일의 OS 지원 안내를 실제 결과로 고쳤다. docs/03 의 Windows 와 macOS · Linux 조합 문장은 Windows 카드의 범위라 두었다.

### 확인하지 못한 것

- Linux 에서 실행하는 실제 AI. VM 에 로그인하면 확인할 수 있다: `limactl shell --workdir /home/tester pbridge-linux bash -ic 'claude auth login'`, 같은 형식으로 `'codex login --device-auth'`.
- agy 의 실제 응답. 이 Mac 의 agy 는 한도에 걸려 있다.
- npm 에서 받는 `--approve install`. 0.12.0 이 아직 npm 에 없어, VM 안에 띄운 시험용 레지스트리로 확인했다.

참고: 이 Mac 의 codex 는 셸 명령 하나에 약 1분이 걸린 때가 있었다. pbridge 없이 `codex exec` 를 실행해도 54초였고, 카드 로그에는 codex 의 `gRPC code-mode host timed out` 이 있었다.

### 남긴 것(다음 카드용)

- VM `pbridge-linux`: lima, Ubuntu 26.04 arm64, 사용자 `tester`, bash, 실행 중. 접속은 `limactl shell --workdir /home/tester pbridge-linux` 또는 `ssh -F ~/.lima/pbridge-linux/ssh.config lima-pbridge-linux`. 다시 켤 때는 `limactl start pbridge-linux`.
- VM 에는 nvm 의 Node 26.15.1, claude 2.1.358, codex 0.180.0, agy 1.6.4 가 있다(모두 로그인 안 됨). pbridge 는 지웠으므로 `npm pack` 한 파일로 설치한다. VM 에서 이 Mac 은 `host.lima.internal` 이다.
- 이 Mac 에 Homebrew 로 `lima` 2.3.2 를 설치했다.

### 정리

시험용 pbridged · 임시 sshd · 시험 폴더 · 시험용 SSH 키 · 대역을 지웠고 launchd 에 남은 항목은 없다. 임시 sshd 는 Linux 에서 시작하는 setup 을 확인하려고 이 Mac 의 루프백(127.0.0.1:52222)에 잠시 띄웠다. 사용자의 `authorized_keys` · `config` · `known_hosts` 는 이 sshd 를 띄우기 전과 정리한 뒤의 해시가 같다. 실제 `~/.peer-bridge` 와 전역 pbridge 는 쓰지 않았다. 실제 codex 확인의 세션 기록은 `~/.codex/sessions` 에 남아 있다.

### c6 [answer] from=main to=k23 re=c2 at=2026-12-26T16:10:42Z

c2 답: 사용자에게 로그인을 부탁해 두었다. 로그인한 뒤의 확인(Mac 에서 Linux 의 실제 AI)은 k25 가 한다.
