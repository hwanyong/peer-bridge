# peer-bridge (`pbridge`)

[English](README.md) | **한국어**

**Claude Code 가 짠 코드를 복사해 Codex 에 붙여 넣고 리뷰받는 일을 없앱니다.** 프롬프트에 `peer-bridge` 를 언급하면 **Claude Code**, **Codex CLI**, Google **Antigravity** 가 이미 해 둔 로그인 그대로 서로 작업을 넘기고 서로의 코드를 리뷰합니다.

![Claude Code 에 프롬프트 하나를 입력한 녹화: Antigravity 가 src/duration.mjs 와 테스트를 작성하고, Codex CLI 가 리뷰해 1 라운드에서 승인하고, node --test 가 3개 중 3개를 통과한다](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/05-cross-review-demo.gif)

*macOS 에서 peer-bridge 0.11.1 을 실시간으로 녹화했습니다. Claude Code 에 프롬프트 하나를 입력하자 Antigravity 가 코드와 테스트를 작성했고, Codex CLI 가 1 라운드에서 승인했고, 프롬프트 입력 37초 뒤 `node --test` 가 3개 중 3개를 통과했습니다. 녹화 방법: [`docs/promo/demo/`](docs/promo/demo/README.md).*

**한 번 설치합니다** (Node.js 22.13 이상):

```bash
npm install -g peer-bridge
pbridge skills install
```

**그다음 평소처럼 말로 지시합니다.** Claude Code 에서의 예:

```text
peer-bridge 써서 Codex CLI 에게 src/auth.mjs 리뷰를 맡기고, 지적한 것을 고쳐 줘.
```

**다른 컴퓨터의 Codex 에도 맡길 수 있습니다.** `pbridge remote setup mini <계정>@<주소>` 로 SSH 연결을 한 번 해 두고 똑같이 말로 지시합니다([자세한 방법](#다른-컴퓨터의-codex-에-작업을-맡기려면-어떻게-하나요)).

```text
peer-bridge 써서 mini 의 Codex CLI 에게 src/auth.mjs 리뷰를 맡겨 줘.
```

편집할 설정 파일은 없습니다. 다른 프롬프트 예시와 설치 참고 사항: [빠른 시작](#빠른-시작-2단계--설정-0개).

- **만든 예:** [터미널에서 실행하는 탑뷰 슈팅 게임](examples/topdown-shooter/). claude-peer 세션들이 `peer-bridge` 로 메시지를 주고받으며 만들었습니다.
- **지원 OS:** 실사용 확인은 macOS 에서만 했습니다. 컴퓨터 사이의 연결도 실제 AI CLI 로는 그 CLI 가 Mac 에서 실행되는 경우만 시험했습니다. Linux · Windows 는 [데스크탑 OS 지원 현황](#데스크탑-os-지원-현황)을 보세요.

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

---

## 접근 방식: 공식 도구를 조합한다

peer-bridge 는 모든 기능을 한곳에 담은 에이전트 앱이 아닙니다. 세 회사는 자기 에이전트용 원격 접속 · 모바일 클라이언트 · worktree · 클라우드 실행을 이미 공식으로 제공하고, Cua Driver 는 어느 에이전트에서든 데스크톱 GUI 앱을 조작하게 합니다. OpenAI 의 [Claude Code 용 Codex 플러그인](https://github.com/openai/codex-plugin-cc)은 같은 컴퓨터에서 Claude Code 가 Codex 에 리뷰와 작업을 맡기게 합니다. peer-bridge 는 Claude Code · Codex · Antigravity 가 어느 방향으로든 서로 작업을 맡기게 하고, 이것은 한 컴퓨터 안에서도 내 컴퓨터들 사이에서도 됩니다. 나머지는 공식 도구에 맡깁니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/06-official-tools-architecture.ko.dark.svg">
  <img alt="공식 도구 사이에서 peer-bridge 가 차지하는 자리를 영역 세 곳으로 나눠 그린 구성도. 각 회사의 클라우드(노트북을 닫아도 계속 도는 작업): Claude Code cloud sessions, Codex cloud tasks, Antigravity Remote Agents. Claude 앱이나 claude.ai/code, ChatGPT 앱, antigravity.google.com 이 각 회사의 클라우드 작업을 조작한다. 폰 · 브라우저: 같은 클라이언트 세 개가 Remote Control(claude remote-control), ChatGPT 앱의 Codex(ChatGPT 데스크톱 앱과 연결), Antigravity Remote Control(agy --remote-control)로 내 컴퓨터의 에이전트를 조작한다. 내 컴퓨터: Claude Code(claude, --worktree 로 git worktree), Codex(codex), Antigravity(agy). 이 가운데 어느 것이든 peer-bridge 스킬로 pbridge spawn · send · workflow 를 호출하고, peer-bridge 데몬 pbridged 는 다른 회사의 헤드리스 worker(claude -p, codex exec, stream-json 입출력의 agy)를 실행해 응답을 호출한 쪽에 돌려준다. 강조한 경로는 한 가지 예로, Claude Code 가 Codex worker 에게 리뷰를 넘긴다. pbridge tui --all 은 pbridged 와 ~/.claude/sessions · ~/.codex/sessions · ~/.gemini/antigravity* 의 세션 파일을 읽어 모든 에이전트 세션을 LLM 토큰 0 으로 보여 준다. 어느 에이전트든 Cua Driver(cua-driver mcp 또는 CLI)를 호출하고, Cua Driver 는 데스크톱 GUI 앱을 조작한다. 파란 상자와 화살표가 peer-bridge 가 더하는 것이다: pbridged 와 그 호출 · 실행 · 읽음, pbridge tui --all. 회색 상자는 헤드리스 worker 를 포함해 모두 그대로 쓰는 공식 도구다." src="https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/06-official-tools-architecture.ko.light.svg">
</picture>

| 필요한 것 | 제공하는 곳 |
| :--- | :--- |
| 내 컴퓨터의 Claude Code 세션을 폰 · 브라우저에서 조작 | Claude Code [Remote Control](https://code.claude.com/docs/en/remote-control) (`claude remote-control`, `/remote-control`) 과 iOS · Android 용 Claude 앱, 또는 claude.ai/code |
| 내 컴퓨터의 Codex 를 폰에서 조작 | iOS · Android 용 [ChatGPT 앱의 Codex](https://developers.openai.com/codex/remote). 그 컴퓨터의 ChatGPT 데스크톱 앱과 연결합니다 |
| Antigravity 를 폰이나 브라우저에서 조작 | [Antigravity Remote Control](https://antigravity.google/docs/remote-control) (`agy --remote-control`, `agy remote-control start`), 접속은 antigravity.google.com |
| 노트북을 닫아도 계속 도는 작업 | Claude Code [cloud sessions](https://code.claude.com/docs/en/claude-code-on-the-web), Codex cloud tasks, Antigravity [Remote Agents](https://antigravity.google/docs/remote-agents) |
| 세션마다 git worktree | `claude --worktree`, `claude remote-control --spawn worktree` |
| 데스크톱 GUI 앱 조작 | [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) (`cua-driver mcp` 또는 CLI), 어느 에이전트에서나 |
| 같은 컴퓨터에서 Claude Code 가 Codex 에 변경 사항의 리뷰나 작업을 맡김 | OpenAI 의 [Claude Code 용 Codex 플러그인](https://github.com/openai/codex-plugin-cc) (`/codex:review`, `/codex:rescue`), 또는 **peer-bridge** ([차이](#openai-의-공식-codex-플러그인과-무엇이-다른가요)) |
| Claude Code · Codex · Antigravity 가 어느 방향으로든 서로 작업을 맡김: 교차 리뷰, `fanout` | **peer-bridge** |
| 내 컴퓨터들의 AI 세션을 서로 연결: 상대 컴퓨터의 세션에 메시지 보내기, 상대 컴퓨터에서 작업 실행 | **peer-bridge** ([`pbridge remote setup`](docs/03-interface-spec.md)), SSH 로 연결 |
| 회사 · 프로젝트를 가리지 않고 모든 에이전트 세션을 한 목록으로(LLM 토큰 0) | **`pbridge tui --all`** |

**지금 쓰는 터미널에서 그대로 실행됩니다.** `pbridge` 와 `pbridge tui` 는 기본 셸, tmux, Windows Terminal · PowerShell 에서 실행됩니다. 폰에서 Remote Control 로 조작하는 Claude Code 세션도 내 컴퓨터에서 실행되므로 그 세션 안에서도 쓸 수 있습니다. peer-bridge 가 띄우는 worker 는 헤드리스라 창이 필요 없습니다. 더하는 것은 의존성 0개인 286 kB 패키지(0.12.0, CLI · 터미널 UI · 선택형 MCP 서버)와 데몬 프로세스 1개이고, 이 데몬은 대기 상태에서 메모리를 18 MiB, `pbridge tui` 를 켜면 42 MiB 썼습니다(0.11.1, physical footprint, Mac mini M1).

---

## 빠른 시작 (2단계 · 설정 0개)

**Node.js `>= 22.13.0`** 이 필요합니다(내장 `node:sqlite` 사용, 외부 npm 의존성 `0개`).

### 1단계 — 전역 설치 (최초 1회)
```bash
npm install -g peer-bridge
pbridge skills install
```
첫 번째 명령은 `pbridge` CLI를 설치하며 설치 스크립트를 실행하지 않습니다. 두 번째 명령은 `peer-bridge` AI 스킬을 `~/.agents/skills`, `~/.claude/skills`, 그리고 폴더가 있을 경우 `~/.codex/skills`에 씁니다. *(기존 훅·설정 파일 무변경)*

*(패키지를 업그레이드한 뒤에는 `pbridge skills install` 을 다시 실행해 스킬을 새 판본에 맞춰 주세요. 스킬을 지우려면 `npm uninstall -g peer-bridge` 전에 `pbridge skills uninstall` 을 실행해 주세요. 패키지를 제거해도 스킬은 남습니다.)*

### 2단계 — 평소 쓰는 AI 프롬프트에 `peer-bridge`만 언급
어느 프로젝트 폴더에서든 **Claude Code**, **Antigravity**, **Codex CLI**를 열고 자연어로 지시하세요:

> *"peer-bridge 써서 Antigravity로 `src/widget.mjs` 구현하고, Claude Code로 교차 리뷰해 줘."*

> *"peer-bridge 데몬 띄우고 Codex와 Antigravity에게 성능·보안 점검을 병렬로 맡긴 뒤 종합해 줘."*

AI 마다 맡길 일을 한 번 기록해 두려면 [AI 마다 맡길 일 기록하기](#ai-마다-맡길-일-기록하기-preferencesmd-선택) 를 보세요.

데몬을 직접 띄워두거나 옆 터미널에서 실시간 진행 상황을 보고 싶을 때만 아래 명령을 쓰면 됩니다:
```bash
pbridge daemon start   # 선택: 공유 로컬 데몬 직접 시작
pbridge tui            # 선택: 전체 피어 실시간 모니터링 (LLM 토큰 소비 0)
```

---

## AI 마다 맡길 일 기록하기 (`preferences.md`, 선택)

`preferences.md` 가 없으면 AI 는 쓸 AI 와 그 역할을 매번 그 프롬프트만 보고 정합니다. 그래서 "구현은 Codex, 리뷰는 Claude Code" 같은 말을 프롬프트마다 되풀이하게 됩니다. Claude Code, Antigravity, Codex CLI 가운데 하나에 아래 프롬프트를 한 번 붙여 넣으세요.

```text
peer-bridge 설정을 도와줘. 내가 쓰는 AI, AI 마다 맡길 일, 우선순위를 한 번에 하나씩 물어보고 답을 저장해 줘.
```

`peer-bridge` 스킬에 적힌 대로 AI 는 먼저 `pbridge doctor --json` 을 실행해 어느 CLI 가 설치되어 있고 지금 일을 받을 수 있는지 확인하고, 그다음 아래 질문을 제안 답과 함께 하나씩 묻습니다.

| 질문 | 답 예시 |
| :--- | :--- |
| peer-bridge 가 쓸 AI 는 무엇이고, 평소 대화하는 AI 는 무엇인가요? | Claude Code, Codex CLI, Antigravity. 대화는 Claude Code 와 한다 |
| AI 마다 맡길 일은 무엇인가요? | Codex CLI: 구현과 테스트. Claude Code: 리뷰와 최종 정리. Antigravity: UI 초안 |
| 여러 AI 가 맞는 작업이면 무엇을 먼저 쓰나요? 일을 받을 수 없는 AI(할당량 · 로그인)는 무엇으로 바꾸나요? | Codex CLI, 그다음 Antigravity, 그다음 Claude Code |
| 선택: 모델과 effort, 교차 리뷰 라운드 수, worker 를 띄우기 전에 물을지, peer 가 하면 안 되는 일 | Codex CLI 는 `--effort high`, 2 라운드, 커밋 · push 금지 |

AI 는 초안을 보여 주고, 확인을 받은 뒤 `pbridge preferences save` 로 `~/.peer-bridge/preferences.md`(`PBRIDGE_HOME` 을 정했으면 `$PBRIDGE_HOME/preferences.md`)에 저장합니다. 그 뒤로는 peer-bridge 를 언급할 때마다 AI 가 스킬에 적힌 대로 `pbridge preferences --json` 으로 이 파일을 읽고, 이 파일에 따라 쓸 AI · 역할 · `--model` · `--effort` · `--rounds` 를 고릅니다. 지금 프롬프트와 프로젝트의 `CLAUDE.md` · `AGENTS.md` 가 이 파일보다 우선합니다.

<details>
<summary>위 답 예시로 만든 <code>preferences.md</code> 의 예</summary>

```markdown
# peer-bridge preferences

## Primary AI
cc: 대화는 Claude Code 와 하고, Claude Code 가 일을 나눠 맡긴다.

## AIs and roles
| Runtime | Use for | Model · effort |
| --- | --- | --- |
| codex | 구현, 테스트 | 기본 · high |
| cc | 코드 리뷰, 최종 정리 | 기본 |
| agy | UI 초안 | 기본 |

## Priority
1. codex
2. agy
3. cc
If an AI cannot take work, use the next one in this list.

## Workflows
- 교차 리뷰: 2 라운드

## Rules for peers
- 커밋 · push 금지
```

제목은 스킬의 서식 그대로 영어로 두고, 값은 사용자가 답한 말로 적습니다.

</details>

설정을 마친 뒤에는 프롬프트가 짧아도 됩니다.

| 하려는 일 | 프롬프트 |
| :--- | :--- |
| 한 AI 가 구현하고 다른 AI 가 리뷰 | *"peer-bridge 로 `src/auth.mjs` 구현하고 리뷰해 줘."* |
| 여러 AI 가 병렬로 점검하고 하나로 정리 | *"peer-bridge 로 모든 AI 에게 이 저장소의 보안 · 성능 점검을 맡기고 정리해 줘."* |
| 계획에 대한 다른 AI 의 의견 | *"peer-bridge 로 리뷰 맡은 AI 에게 이 계획의 문제점을 물어봐 줘."* |
| 지금 일을 받을 수 있는 AI 확인 | *"peer-bridge 로 지금 일을 받을 수 있는 AI 를 확인해 줘."* |
| 설정 한 가지 바꾸기 | *"peer-bridge 설정 바꿔 줘: 이번 주는 Antigravity 할당량이 없어."* |

`pbridge preferences` 가 이 파일을 출력합니다. 파일을 직접 고쳐도 되고, AI 에게 바꿔 달라고 해도 됩니다.

---

## 실제 동작 화면 및 워크플로우 가이드

### 1. 설치 → 프롬프트 한 줄 → 자동 멀티 AI 교차 리뷰 (설정 0개)

복잡한 CLI 플래그를 외우거나 `.mcp.json`을 편집할 필요가 없습니다. 프롬프트에 `peer-bridge`만 언급하면 설치한 스킬이 작동해 데몬 실행, 프로젝트별 워커 스폰, 산출물 디스크 검증(`verifyArtifacts`), `cross-review` 승인 루프, 임시 워커 정리까지 한 번에 처리합니다.

![설치 후 프롬프트 한 줄로 자동 교차 리뷰가 동작하는 화면](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/03-live-workflow-walkthrough.png)

```mermaid
sequenceDiagram
    autonumber
    participant User as 개발자 프롬프트
    participant Agent as 메인 AI (Skill: peer-bridge)
    participant Broker as pbridged (SQLite WAL)
    participant Author as agy:ui-author (헤드리스)
    participant Reviewer as cc:code-reviewer (헤드리스)
    participant TUI as pbridge tui (0 LLM 토큰)

    User->>Agent: "peer-bridge로 src/widget.mjs 만들고 Claude로 교차 리뷰해 줘"
    Agent->>Broker: pbridge daemon start & workflow cross-review
    Broker->>TUI: monitor.push (Working)
    Broker->>Author: <task-contract> src/widget.mjs 구현
    Author-->>Broker: src/widget.mjs 생성 + 요약
    Broker->>Broker: verifyArtifacts(["src/widget.mjs"]) ✔
    Broker->>Reviewer: <task-contract> src/widget.mjs 교차 리뷰
    Reviewer-->>Broker: VERDICT: APPROVED
    Broker->>TUI: monitor.push (Done · approved=true)
    Broker-->>Agent: { status: "completed", rounds: 1, approved: true }
    Agent-->>User: 완료! src/widget.mjs 구현 및 교차 리뷰 승인.
```

### 2. 전체 프로젝트 · 멀티 런타임 실시간 통합 모니터 (`pbridge tui --all`)

`pbridge tui`(별칭 `pbridge-tui`)는 **브로커 스폰 워커**(`[cc+]`, `[agy+]`, `[codex+]`), **연결된 대화형 세션**, **로컬 호스트 세션**(Claude Code `~/.claude`, Google Antigravity CLI `~/.gemini/antigravity-cli`, Codex CLI `~/.codex`), 그리고 **claude-peer 카드 세션**(`claude-peer card`. `claude-peer cards --json` 을 실행해 읽고 배지는 `[claude-peer]`)을 한 화면에 보여줍니다. **LLM 토큰 소비는 `0`** 이며, 삭제된 트랜스크립트·종료된 잔존 작업·고아 Claude `team-lead` 스텁·삭제된 작업 디렉터리를 자동 필터링해 **기본적으로 실제 활성 세션만 깔끔하게 표시**합니다.

![pbridge tui --all 멀티 런타임 통합 터미널 모니터](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

**TUI 주요 단축키 및 기능:**

| 단축키 / 플래그 | 동작 |
| :--- | :--- |
| `[p]` / `--all` | **현재 프로젝트** ↔ **전체 프로젝트** 전환 (현재 프로젝트 최상단 고정) |
| `[a]` / `--history` | **활성 세션 전용**(기본값) ↔ **종료된 히스토리 세션 포함** 전환 |
| `[c]` / `[y]` / `[Enter]` | **세션 직접 열기/재개 명령어 클립보드 복사** (`claude attach`, `cd <cwd> && claude --resume`, `cd <cwd> && agy --resume`, `cd <cwd> && codex resume`, 도는 claude-peer 카드의 `claude-peer attach <sessionId>`, `tmux select-pane` 등, `pbcopy`/`wl-copy`/`xclip`/`xsel`/`clip`/OSC 52 자동 지원 · `pbridge tui --json`의 `open_command` 필드로도 제공) |
| `[x]` / `Del` | **세션 종료 및 정리/삭제**: 먼저 삭제 계획(SIGTERM 을 보낼 프로세스, 지울 파일 · 디렉터리, 실행할 CLI 명령)을 보여 주고 **`Shift+Y`** 를 눌러야 삭제한다. 다른 키는 취소다. `peer-bridge` 스폰 워커(`[cc+]`, `[agy+]` 등)를 종료하고, 외부 세션이나 종료된 호스트 세션(`cc`, `agy`, `codex`)을 명시적으로 영구 삭제한다. 카드 세션(`pbridge card launch`)의 행에서는 지우지 않고 아카이브한다. 행을 숨기기만 하고 파일은 남기며(`pbridge card unarchive <id>` 로 다시 보임), 도는 카드는 거절한다. claude-peer 카드의 행은 거절한다. 그 기록은 claude-peer 의 것이고 `pbridge card archive` 는 `pbridge card launch` 로 띄운 카드만 숨기기 때문이다 |
| `[d]` / `[r]` / `[q]` | 컴팩트 레이아웃 전환 / 즉시 새로고침 / 뷰어 종료 |

### 3. 단일 중앙 데몬 + 프로젝트별 스코프 분리 (`[p]` 키 전환)

머신 전체에서 **`pbridged` 데몬 단 1개**(`~/.peer-bridge`)만 공유하면서도 각 Git/프로젝트 폴더 안에서 실행하면 자동으로 해당 프로젝트 피어와 이름(`cc:reviewer`)을 격리합니다. 뷰어에서 **`p` 키** 하나로 `Current Project` ↔ `All Projects`를 즉시 전환할 수 있습니다.

![pbridge tui 프로젝트별 스코프 분리 화면](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/02-tui-project-scope.png)

### 4. `peer-bridge` 멀티 에이전트로 완성한 실제 쇼케이스 (`examples/ansi-snake`)

[`examples/ansi-snake/`](examples/ansi-snake/)는 `peer-bridge` 멀티 에이전트 협업으로 제작·교차 리뷰한 Zero-Dependency Truecolor 터미널 스네이크 게임입니다(5개 테마 스테이지, 5종 아이템, 포털, 이동 장애물, 콤보, 방향성 파티클, 컬러 웨이브, 하이스코어, 오토파일럿 데모).

![peer-bridge로 개발한 examples/ansi-snake Truecolor 터미널 게임](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/04-ansi-snake-showcase.png)

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

### 5. claude-peer · `peer-bridge` · uhd-kanban 으로 만든 터미널 탑뷰 슈팅 게임 (`examples/topdown-shooter`)

[`examples/topdown-shooter/`](examples/topdown-shooter/)는 터미널의 글자와 색만으로 그리는 탑뷰(위에서 내려다보는 시점) 슈팅 게임입니다. 키보드로 `@` 를 움직이고 마우스로 조준해 끝없이 나오는 적을 쏩니다. 무기 8종과 무작위 무기 출현, 수류탄 · 로켓의 궤적과 폭발 반경 미리 보기, 출혈 · 피격 · 파티클 효과, 효과음 17개, TCP 협동 멀티 플레이(2 ~ 4명)가 있고, 의존성이 없는 Node.js ESM 코드입니다. claude-peer 메인 세션이 설계를 먼저 끝낸 뒤 `peer-bridge` 로 다른 claude-peer 세션들과 메시지를 주고받으며 uhd-kanban 카드 19장을 처리해 만들었습니다(8시간 53분, 커밋 86개). 이 과정의 평가는 [`examples/topdown-shooter/docs/evaluation/`](examples/topdown-shooter/docs/evaluation/README.md) 에 있습니다.

![examples/topdown-shooter 에서 오른쪽 단추로 수류탄을 조준하는 화면(시험용 인자 없이 시작한 판의 웨이브 1, 00:09). 점선 궤적, 떨어질 자리 x, 붉은 폭발 반경, 터질 때까지의 시간 2.0s 가 보이고 그 둘레에 돌격병 r 3명이 있다. 플레이어 @ 는 돌격소총 픽업이 있는 방 안에 있다. 위에는 HP · 웨이브 · 점수 HUD, 오른쪽 위에는 미니맵, 아래에는 무기 줄과 수류탄 수가 있다](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/examples/topdown-shooter/docs/screenshots/play-1-grenade-aim.png)

Node.js 22 이상과, 마우스 보고(SGR 1006)를 지원하며 100 × 30 칸 이상(권장 140 × 45 칸)인 터미널이 필요합니다.

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge/examples/topdown-shooter
npm start            # node src/main.mjs 와 같습니다
```

제목 화면에서 Enter 를 누르거나 클릭하면 시작합니다. W A S D 로 이동하고 마우스로 조준하며 왼쪽 단추로 사격합니다. 오른쪽 단추를 누르고 있으면 수류탄 궤적을 미리 보여 주고, 놓으면 던집니다. Space 는 구르기, 1 ~ 9 와 휠은 무기 바꾸기, H 는 도움말, Ctrl+C 는 끝내기입니다. 효과 시험장(`--sandbox`) · 멀티 플레이(`--connect`) 같은 인자는 [`examples/topdown-shooter/README.md`](examples/topdown-shooter/README.md) 에 있습니다.

키 놓음: [kitty 키보드 프로토콜](https://sw.kovidgoyal.net/kitty/keyboard-protocol/)의 flag 1 · 2 · 8 을 지원하는 터미널에서는 게임이 키를 뗀 순간을 받으므로 이동이 정확합니다. 그 밖의 터미널과 tmux 안에서는 키 반복 간격으로 뗀 때를 추정합니다. 키 반복은 마지막에 누른 키에만 걸리므로 두 키를 함께 누르거나 이동 중 다른 키를 누르면 이동이 끊길 수 있고, 키를 뗀 뒤에도 잠깐 더 움직일 수 있습니다. 제목 화면의 `키 놓음 감지` 줄에 어느 쪽인지 나옵니다(`kitty 지원` · `근사`).

---

## 왜 `peer-bridge`인가? (생태계 포지셔닝 및 장점 비교)

멀티 에이전트 코딩 도구들은 크게 네 진영으로 나뉘며 각자 뚜렷한 트레이드오프가 있습니다. **단일 CLI 내장 팀 기능**은 같은 모델끼리 같은 맹점을 공유하는 *모델 단일문화* 한계가 있고, **MCP 기반 CLI 브릿지**는 호스트마다 `.mcp.json`을 설정해야 하며 매 턴 스키마 토큰을 소모합니다. **`tmux` 세션 매니저**는 사람이 직접 탭을 오가며 조종해야 하고 Windows 네이티브 지원이 어렵습니다. **풀스택 데스크톱/웹 ADE**는 강력하지만 가벼운 터미널 워크플로우에는 체급이 무겁습니다.

`peer-bridge`는 그 빈틈을 정확히 채웁니다 — **외부 의존성 0개, 설정 0개의 이기종 AI CLI 전용 초경량 UNIX 메시지 버스.**

| 비교 항목 | **`peer-bridge` (`pbridge`)** | 단일 CLI 내장 팀 *(Claude Agent Teams, Antigravity `/swarm`)* | MCP 기반 CLI 브릿지 *(`pal-mcp-server` / `clink`, `multicli`)* | `tmux` 세션 매니저 *(`Claude Squad`, `Agent Deck`)* | 풀스택 데스크톱 / 웹 ADE *(`Paseo`, `Superset`, `Overstory`)* |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **핵심 아키텍처** | **Zero-Config 로컬 IPC + SQLite WAL UNIX 메시지 버스, 내 컴퓨터들 사이는 SSH** | 단일 벤더 내장 팀원 버스 | 호스트별 MCP 서버 래퍼 | 사람 주도 `tmux` + 워크트리 탭 | 무거운 데몬 + 데스크톱/웹/모바일 GUI |
| **초기 설정 난이도** | **`npm i -g` + `pbridge skills install` 2줄 (설정 수정 0개)** | 내장 / 환경변수 플래그 | CLI별 `.mcp.json` + 런타임 설정 | 바이너리 + `tmux` 설치 필수 | 앱 설치 + 데몬 + 프로필 구성 |
| **이기종 벤더 협업** (`cc` ↔ `agy` ↔ `codex`) | **완전 지원(단일 모델 맹점 돌파)** | 불가 (단일 벤더/모델 전용) | 지원 | 사람이 패널 간 수동 복사·붙여넣기 | 지원 |
| **유휴 컨텍스트 / 스키마 토큰 오버헤드** | **MCP 도구 스키마 없음** (각 CLI 의 스킬 목록에 스킬 이름 · 설명 1개, 스킬 본문은 필요할 때 로드, MCP 선택형) | 낮음 (네이티브) | 높음 (매 턴 MCP 도구 스키마 주입) | 0 토큰 | 낮음~중간 |
| **검증된 엔지니어링 워크플로우** | **`verifyArtifacts`(예상 파일이 디스크에 있는지 확인) + 다중 라운드 `cross-review` · `fanout-join` 내장** | 프롬프트 기반 조율 | 주로 동기식 / 읽기 전용 자문 | 없음 (인간 수동 조종) | 주로 읽기 전용 자문 / 칸반 보드 라우팅 |
| **실시간 관제 (`0` LLM 토큰)** | **`pbridge tui`가 스폰 워커 + 패시브 `~/.claude`·`~/.gemini/antigravity-cli`·`~/.codex` 통합 표시 (활성 전용 기본 + `[c]` 재개 명령 복사)** | 단일 CLI 범위 한정 | 로그 / 호스트 채팅 의존 | `tmux` 패널 (직접 띄운 세션만) | 풀 GUI 대시보드 |
| **의존성 및 데스크탑 OS 호환성** | **외부 npm 패키지 0개 (`node:sqlite`); macOS·Linux·Windows Named Pipe 네이티브** | 호스트 CLI 종속 | Python / Node 의존성 트리 | `tmux` 필수 (네이티브 Win32 불가) | Electron / Swift / Rust + 웹 스택 |
| **호스트 설정·세션 안전성** | **`settings.json`·훅 무수정; CLI 소유권 보호 기본 적용 및 TUI `[x]` 외부 세션 확인 경고** | 네이티브 | 호스트 MCP 설정 파일 변경 | `tmux` 패널 제어 | 별도 앱 상태 관리 |

### 언제 `peer-bridge`를 선택하면 좋은가요?

- **`peer-bridge`가 최적일 때**: 터미널 중심으로 작업하면서 Claude · Antigravity · Codex가 실제 코드를 구현·교차 리뷰하고 예상한 산출물 파일이 디스크에 있는지 확인하게 만들고 싶지만, `.mcp.json` 관리나 무거운 데스크톱 앱 설치는 원치 않을 때.
- **단일 CLI 내장 서브에이전트 / Agent Teams가 적합할 때**: 단일 모델 계열만으로 충분한 짧은 보조 작업을 현재 CLI 안에서 빠르게 처리할 때.
- **OpenAI 의 [Claude Code 용 Codex 플러그인](https://github.com/openai/codex-plugin-cc)이 적합할 때**: 컴퓨터 한 대의 Claude Code 에서 작업하고, 함께 쓸 다른 에이전트가 Codex 뿐일 때 ([차이](#openai-의-공식-codex-플러그인과-무엇이-다른가요)).
- **내 컴퓨터들의 AI 세션을 서로 연결할 때는 `peer-bridge` 를 씁니다.** `pbridge remote setup mini <계정>@<주소>` 를 한 번 실행하면 단계마다(SSH 로그인, 상대의 peer-bridge, 등록, AI 로그인) 확인하고, 바꾸기 전에 묻습니다. 그 뒤로 한 컴퓨터의 세션이 다른 컴퓨터의 세션에 메시지를 보내고 답장을 받으며, `pbridge card launch --on mini` 로 그 컴퓨터에서 작업을 실행합니다([인터페이스 명세 5.7절 · 8절](docs/03-interface-spec.md)).
- **사람이 폰 · 브라우저로 세션을 조작하거나, 클라우드 실행 · worktree 가 필요할 때는 각 회사의 도구를 씁니다** ([접근 방식](#접근-방식-공식-도구를-조합한다) 참고): Claude Code Remote Control 과 Claude 앱, ChatGPT 앱의 Codex, Antigravity Remote Control 입니다. peer-bridge 는 같은 터미널 세션에서 이 도구들과 함께 동작합니다.
- **풀스택 ADE(예: Paseo)도 연결할 수 있습니다**: 그런 도구는 내장 런타임이 아니며, 공개 JSON-RPC API(`runtime: "custom"`, [인터페이스 명세 §5.5](docs/03-interface-spec.md))로 자기 세션을 등록합니다.

---

## 데스크탑 OS 지원 현황

> [!WARNING]
> **실사용 확인은 macOS 에서만 했습니다.** CI 는 macOS · Linux · Windows 에서 테스트를 실행하지만, Linux · Windows 에서 실제 Claude Code · Antigravity · Codex CLI 와 함께 쓰는 실사용은 아직 확인하지 못했습니다. 원격 연결도 같습니다. macOS · Linux(Ubuntu 26.04) · Windows 10 사이에서 연결, 메시지와 카드의 전달, `pbridge remote exec` 는 실제로 실행해 확인했지만, AI CLI 자리에는 시험용 스크립트(대역)를 썼습니다. **Linux 와 Windows 에서 실행되는 실제 Claude Code · Codex · Antigravity 는 원격 연결로 시험하지 않았습니다.** Linux 와 Windows 에서 보낸 메시지에 Mac 의 실제 Claude Code · Codex 가 답하는 것은 확인했습니다. Linux · Windows 에서 쓰신다면 동작한 것과 동작하지 않은 것을 [GitHub Issues](https://github.com/hwanyong/peer-bridge/issues) 에 알려 주세요.

| 운영체제 | IPC 전송 계층 (`pbridged`) | `pbridge spawn --mode pane` | `pbridge tui --tmux-split` / `--tmux-popup` |
| :--- | :--- | :--- | :--- |
| **macOS** | Unix Socket (`~/.peer-bridge/broker.sock`) | `tmux` 세션 `pbridge` 의 창 | `tmux` 안에서 `tmux split-window` / `tmux display-popup` |
| **Linux** | Unix Socket (`~/.peer-bridge/broker.sock`) | `tmux` 세션 `pbridge` 의 창 | `tmux` 안에서 `tmux split-window` / `tmux display-popup` |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`), `.cmd` · `.exe` · `.mjs` 실행 파일 | 이름이 `pbridge` 인 Windows Terminal 창의 탭 `<runtime>-<name>` (`wt.exe -w pbridge new-tab`) | Windows Terminal 안에서 지금 창의 분할 pane / 새 탭 |

**CI 가 확인하는 것.** [`.github/workflows/ci.yml`](.github/workflows/ci.yml) 은 `main` 에 push 할 때와 pull request 마다 Node.js 22.13.0(`engines` 의 최소 판본)과 현재 Node.js LTS 로 실행됩니다.

| 검사 | macOS | Linux | Windows |
| :--- | :---: | :---: | :---: |
| `npm test`: 단위 테스트 21개. 데몬은 실제 Unix 도메인 소켓 · Named Pipe 로 통신하고 worker 는 대역입니다 | ✓ | ✓ | ✓ |
| `npm run release:check`: 패킹한 tarball 을 설치하고 모든 `--json` 출력을 파이프로 받아 읽습니다. 확인하는 것은 `pbridge spawn` 이 헤드리스 · pane 모드에서 넘기는 인자, `close` 가 pane 모드 peer 의 CLI 를 끝내는지, `card stop` 이 서비스 프로세스와 그 자손을 끝내는지, 재사용된 pid 로 끝난 카드가 실행 중으로 보이지 않는지, `pbridged.pid` 의 pid 를 쓰는 다른 프로그램을 `daemon stop` 이 끝내지 않는지, `card launch --env-json` 이 다른 사용자가 읽을 수 있는 파일을 거절하는지, 실행 중인 `claude --settings` 세션의 provider, Antigravity presence lock 확인, 새로 만든 `PBRIDGE_HOME` 을 다른 사용자가 읽지 못하는지입니다. `claude` · `codex` · `agy` 와 Windows 의 `wt.exe` 는 받은 인자를 기록하는 대역입니다 | ✓ | ✓ | ✓ (pane 모드는 `wt.exe` 대역으로) |
| 실제 `claude` · `codex` · `agy` | - | - | - |

러너는 GitHub 의 `macos-latest` · `ubuntu-latest` · `windows-latest` 이미지입니다(2026-12-19 기준 `macos-26-arm64` · `ubuntu-26.04` · `windows-2025-vs2026`). Windows 10 / 11 데스크톱판, 다른 Linux 배포판, Intel Mac 은 실행하지 않습니다. 실제 CLI 는 로그인이 필요해 손으로만 실행합니다: `npm run test:e2e`(Claude Code · Antigravity)와 위의 데모 녹화(macOS). peer-bridge 는 MIT 라이선스이며 보증하지 않습니다.

---

## 자주 묻는 질문 (FAQ)

### Claude Code 가 쓴 코드를 Codex 가 리뷰하게 하려면 어떻게 하나요?
그 Claude Code 세션에 *"peer-bridge 써서 Codex CLI 에게 src/auth.mjs 리뷰를 맡기고, 지적한 것을 고쳐 줘."* 라고 지시하세요. Claude Code 가 그 프로젝트에 Codex worker 를 띄워 요청을 보내고, 리뷰를 답장으로 받습니다. 같은 일을 명령으로 직접 할 수도 있습니다.

```bash
pbridge daemon start
pbridge spawn codex --name reviewer
pbridge send codex:reviewer "src/auth.mjs 를 리뷰해 줘" --wait-reply
```

한 AI 가 작성하고 다른 AI 가 승인할 때까지 최대 2 라운드 리뷰하게 하려면:

```bash
pbridge spawn cc --name author
pbridge workflow cross-review --author cc:author --reviewer codex:reviewer --prompt "src/auth.mjs 에서 빈 비밀번호를 거절하게 고쳐 줘" --rounds 2
```

### 다른 컴퓨터의 Codex 에 작업을 맡기려면 어떻게 하나요?
`pbridge remote setup mini <계정>@<주소>` 로 그 컴퓨터를 한 번 연결한 뒤 프롬프트에 그 이름을 적으세요: *"peer-bridge 써서 mini 의 Codex CLI 에게 이 프로젝트의 테스트를 실행하고 실패한 것을 고치게 해 줘."* `remote setup` 은 그 컴퓨터의 SSH 로그인 · Node.js · peer-bridge · AI 로그인을 확인하고, 바꾸기 전에 묻습니다. 명령으로 직접 하려면:

```bash
# 그 컴퓨터의 Codex worker 에 메시지를 보내고 답장 받기
pbridge spawn codex --name reviewer --on mini
pbridge send codex:reviewer@mini "src/auth.mjs 를 리뷰해 줘" --wait-reply

# 연결이 끊겨도 그 컴퓨터에서 계속 실행되는 긴 작업
pbridge card launch --on mini --service codex --name fix-tests --prompt-file task.md
```

- peer-bridge 는 파일을 복사하지 않습니다. git 이나 공유 폴더로 두 컴퓨터에 같은 프로젝트가 있어야 합니다. 폴더 경로가 다르면 `pbridge remote map` 으로 짝을 정합니다.
- 믿을 수 있는 컴퓨터만 등록하세요. 등록한 두 컴퓨터는 서로 상대 컴퓨터에서 AI 세션을 띄우고 명령을 실행할 수 있습니다.
- 실제 Codex CLI 로는 Mac 두 대 사이에서 시험했습니다. Linux 나 Windows 에서 실행되는 Codex 는 원격 연결로 시험하지 않았습니다. 그쪽에서는 AI CLI 자리에 시험용 스크립트(대역)를 썼습니다([데스크탑 OS 지원 현황](#데스크탑-os-지원-현황)).

### OpenAI 의 공식 Codex 플러그인과 무엇이 다른가요?
OpenAI 의 [Claude Code 용 Codex 플러그인](https://github.com/openai/codex-plugin-cc)은 같은 컴퓨터에서 Claude Code 가 Codex 를 쓰게 합니다. `peer-bridge` 는 Claude Code · Codex CLI · Antigravity 가 어느 방향으로든, 다른 내 컴퓨터와도 서로 작업을 맡기게 합니다. 아래 표는 2026-12-26 에 플러그인 1.0.6 의 README 와 코드를 읽고 적었습니다.

| | Claude Code 용 Codex 플러그인 | `peer-bridge` |
| :--- | :--- | :--- |
| 맡기는 쪽 | Claude Code | Claude Code · Codex CLI · Antigravity |
| 작업하는 쪽 | Codex | Claude Code · Codex CLI · Antigravity |
| 실행하는 곳 | 같은 컴퓨터 | 같은 컴퓨터, 또는 SSH 로 연결한 다른 내 컴퓨터 |
| 지시하는 방법 | `/codex:review`, `/codex:adversarial-review`, `/codex:rescue`. 작업은 자연어로도 맡김 | `peer-bridge` 를 언급한 자연어, 또는 `pbridge` 명령 |
| 리뷰 대상 | 커밋하지 않은 변경, 또는 `--base <ref>` 와 비교한 브랜치를 명령이 고름 | 프롬프트에 적은 것 |
| 리뷰 반복 | 선택 기능인 review gate: Codex 리뷰가 문제를 찾으면 Claude Code 가 턴을 끝내지 못함 | `cross-review`: 리뷰어가 지적한 것을 작성자가 고침. `--rounds` 횟수까지 |
| Claude Code 대화를 Codex 로 옮기기 | `/codex:transfer` | 없음 |

컴퓨터 한 대의 Claude Code 에서 Codex 리뷰를 받으려는 것이면 **플러그인을 고르세요.** 리뷰 명령에 프롬프트를 적을 필요가 없고, OpenAI 가 직접 만든 플러그인입니다. Codex 나 Antigravity 도 작업을 맡겨야 하거나, Antigravity 나 Claude Code 가 작업해야 하거나, 다른 컴퓨터에서 실행해야 하면 **`peer-bridge` 를 고르세요.**

### 사용하기 전에 `.mcp.json`이나 훅(hooks)을 따로 설정해야 하나요?
아니요. `npm install -g peer-bridge` 다음에 `pbridge skills install` 을 실행하면 전역 AI 스킬 경로(`~/.agents/skills/peer-bridge`, `~/.claude/skills/peer-bridge` 등)에 CLI 직결형 `SKILL.md`가 설치됩니다. 별도 설정 없이 프롬프트에 `peer-bridge`만 언급하면 바로 동작합니다.

### `pbridge tui` 독립 뷰어는 LLM API 토큰을 추가로 소비하나요?
아니요. **토큰 소비는 `0`** 입니다. 로컬 브로커의 IPC 이벤트와 호스트 메타데이터 파일만 읽기 전용으로 조회합니다.

### 기존 Claude Code 훅, `/agents`, 네이티브 `SendMessage`와 충돌하지 않나요?
충돌하지 않습니다. 기본 설치는 `~/.claude/settings.json`이나 훅 파일을 전혀 건드리지 않습니다.

### 데몬 1개로 여러 프로젝트를 동시에 운용할 때 피어 이름이 겹치지 않나요?
겹치지 않습니다. `pbridged`는 Git/프로젝트 루트(`cwd`) 단위로 피어 이름과 라우팅을 격리하므로 여러 프로젝트에서 동시에 `cc:reviewer`를 스폰해 운영할 수 있으며, 프로젝트 간 통신이 필요할 때만 `cc:project-b/reviewer` 형식을 사용합니다.

### Paseo · T3 · herdr · hermes 같은 다른 에이전트 도구도 지원하나요?
내장 런타임으로는 지원하지 않습니다. `peer-bridge` 가 직접 띄우고 세션을 찾는 런타임은 `cc` · `agy` · `codex` 세 가지입니다. 다른 도구는 같은 로컬 소켓에 줄 단위 JSON-RPC 2.0 으로 연결합니다. `peer.register`(`runtime: "custom"`, `origin: "attached"`, 자기 프로세스의 `pid`)로 세션을 등록하고, `channel.subscribe` · `message.poll` · `message.wait` 로 메시지를 받고, `message.send` 로 보내고, 위임받은 작업은 `task.complete` 로 보고하고, `model` · `provider` · `effort` 가 바뀌면 `peer.heartbeat` 로 알립니다. `metadata.engine` 은 TUI 배지 이름이 됩니다. 그 `pid` 의 프로세스가 `peer.close` 없이 끝나면 데몬이 그 peer 를 `closed` 로 바꾸므로, 같은 이름으로 다시 등록한 세션 앞으로 보낸 메시지가 `AMBIGUOUS_TARGET` 으로 실패하지 않습니다. 메서드와 인자는 [인터페이스 명세 §5.5](docs/03-interface-spec.md)에 있습니다.

---

## 고급 / 내부 레퍼런스

<details>
<summary>CLI 세부 명령어 레퍼런스 (AI 스킬이 내부적으로 호출하는 명령 · 스크립팅용)</summary>

```bash
# 데몬 및 스킬 관리
pbridge --version                  # 설치된 peer-bridge 버전
pbridge daemon start | status | stop
pbridge skills status | install | uninstall
pbridge preferences [--json]                        # 기록해 둔 preferences.md: 쓰는 AI, AI 마다 맡길 일, 우선순위
pbridge preferences save [--file <path>] [--json]   # --file 이나 stdin 의 Markdown 으로 바꿔 씀(설정 질문 끝에 AI 가 실행)
pbridge doctor [--runtime cc|agy|codex] [--settings <file>]... [--cwd <dir>] [--provider <codex-provider>] [--json]   # 각 CLI 가 지금 일을 받을 수 있는가(인증 · 한도 · 엔드포인트 도달, --settings 파일마다 cc 결과 하나)
pbridge usage [--runtime cc|agy|codex] [--json]   # AI 마다 사용 한도를 얼마나 썼는가
pbridge card launch --service agy|codex --name k12 --prompt-file task.md [--model m] [--effort e] [--resume <id>] [--between-turns '<JSON argv>'] --json   # 작업 하나를 detached 세션으로(데몬 없이)
pbridge card launch --on <컴퓨터> …            # pbridge remote add 로 등록한 컴퓨터에서 실행
pbridge card stop <id> | tail <id> [--follow] | wait <id> [--timeout <초>]
pbridge card archive <id> | unarchive <id>   # 끝난 카드 세션을 pbridge tui 에서 숨김(지우지 않음) / 다시 보이게 함
pbridge cards [--all] [--json]   # 카드 세션 목록(uhd-kanban 실행기 계약 v1)

# 다른 내 컴퓨터. setup 은 SSH 로그인 · 상대의 Node.js · peer-bridge · AI 로그인을 확인하고, 안 된 것을 확인받아 진행한 뒤 두 컴퓨터를 등록
pbridge remote find                            # 같은 네트워크에서 SSH 를 켠 컴퓨터(macOS)
pbridge remote setup <이름> <계정>@<주소> [--check]   # 다시 실행해도 됨. --check 는 아무것도 바꾸지 않음
pbridge remote add <이름> <ssh-destination> | list | remove <이름> | map <이름> <이쪽 폴더> <상대 폴더>
pbridge remote disconnect <이름> | connect <이름>   # 등록을 두고 연결을 끊음, 다시 연결함
pbridge remote exec <이름> [--cwd <폴더>] [--timeout <초>] -- <명령>   # 그 컴퓨터에서 명령 하나를 실행. 카드 세션 안에서는 이름 대신 --home 이 띄운 컴퓨터
pbridge peers --on <이름>                      # spawn, close, task, workflow, logs 도 같음
pbridge send agy:ui@<이름> "<메시지>" [--wait-reply]

# 독립 TUI 뷰어 (별칭: pbridge-tui)
pbridge tui                  # 현재 프로젝트 활성 피어 기준 ([p] 전체/프로젝트, [a] 활성/히스토리)
pbridge tui --all            # 전체 프로젝트 보기 (현재 프로젝트 최상단 고정)
pbridge tui --history        # 종료된 히스토리 세션 포함 ([a] 키로 실시간 전환)
pbridge tui --once | --json  # 1회 스냅샷 / JSON 출력 (open_command 포함)

# 수동 스폰 · 메시지 · 워크플로우 호출
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless
pbridge spawn cc --name local-reviewer --settings ~/.claude/profiles/local.json   # claude --settings <파일>
pbridge spawn cc --name tester --allowed-tools "Bash(npm test *) Edit"   # claude --allowedTools <규칙>(CLI · RPC 만, MCP 는 받지 않음)
pbridge spawn codex --name reader --allow message,run   # 이 세션과 이 세션이 띄운 세션이 pbridge 로 할 수 있는 일을 제한: message, run, exec, stop, none(기본값은 제한 없음, card launch 도 같음)
pbridge spawn codex --name worker --ask run,exec   # 이 기능은 요청마다 승인을 받은 뒤 실행: pbridge approvals 또는 pbridge tui 의 [w]
pbridge spawn codex --name local-tester --provider strata --model qwen4-35b-a3b-ultra   # codex -c model_provider=strata
pbridge spawn codex --name omlx-tester --profile ccswitch-omlx   # codex exec -p ccswitch-omlx($CODEX_HOME/ccswitch-omlx.config.toml), resume 턴에도 넘김
pbridge spawn codex --name deep-reviewer --effort high   # codex -c model_reasoning_effort=high(agy · cc 는 --effort high)
pbridge send cc:code-reviewer "src/engine.mjs 엣지 케이스 점검" --wait-reply
pbridge send cc:other-project/code-reviewer "API 스키마 변경 공유"
pbridge task delegate agy:ui-author "src/widget.mjs 구현" --artifact src/widget.mjs --require-artifacts --wait
pbridge workflow cross-review --author agy:ui-author --reviewer cc:code-reviewer --prompt "구현 및 리뷰" --rounds 2
pbridge workflow fanout --workers agy:ui-author,codex:perf-auditor --prompt "성능 점검" --join cc:code-reviewer
pbridge peers                # 현재 프로젝트 기준 (--all로 전체 조회)
pbridge close agy:ui-author --archive
```

</details>

<details>
<summary>고급(선택): 대화형 TUI 간 실시간 Push 훅 & MCP 서버 설치 (<code>pbridge install</code>)</summary>

이미 켜져 있는 **두 개의 대화형 사용자 터미널 창**끼리 실시간 Push(MCP `claude/channel` / 훅 Wakeup)를 주고받고 싶을 때만 선택적으로 사용하는 고급 옵션입니다. 기본값이 `--project` 스코프라 전역 설정을 건드리지 않습니다(`.bak` 자동 백업):

```bash
pbridge install all --project /path/to/repo --dry-run
```

제공 MCP 도구 (`pbridge-mcp`, 9종): `list_peers`, `send_peer_message`, `wait_peer_messages`, `spawn_peer`, `close_peer`, `delegate_task`, `complete_task`, `get_task_status`, `run_workflow`.

</details>

<details>
<summary>개발 · 테스트 · 설계 문서</summary>

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge
npm test                                # 코어 단위·통합 테스트 (21개)
npm run release:check                   # 릴리스 전 검사: npm pack 한 tarball 을 임시 prefix 에 설치해 spawn 인자와 파이프로 받은 --json 을 확인
npm --prefix examples/ansi-snake test   # 쇼케이스 게임 테스트 (9개)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — 런타임 확장 인터페이스 및 메시지 전달 메커니즘 분석
- [`docs/02-architecture.md`](docs/02-architecture.md) — 로컬 브로커, SQLite WAL 상태 및 오케스트레이터 아키텍처
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — 단일 주소 해석, 루프 가드 및 소유권 보호 명세

</details>

---

## 라이선스

[MIT](LICENSE) © 2026 Hwanyong Yoo
