# peer-bridge (`pbridge`)

[English](README.md) | **한국어**

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**`peer-bridge` (`pbridge`)** 는 **Claude Code**, **Google Antigravity**, **OpenAI Codex CLI**, **Google Gemini CLI**, **Paseo** AI 코딩 에이전트를 **macOS · Linux · Windows** 에서 하나로 연결하는 오픈소스, **외부 의존성 0개** 기반의 **로컬 메시지 브로커 · 멀티 AI 워크플로우 오케스트레이터 · MCP 서버 · 0 LLM 토큰 독립 터미널 뷰어(`TUI`)** 입니다.

**프로젝트별 설정 파일 수정이 필요 없습니다.** `npm install -g peer-bridge` 한 번만 실행하면 기존 `settings.json`·훅·`.mcp.json`을 전혀 건드리지 않고 AI 스킬(`SKILL.md`)만 자동 등록됩니다. 이후에는 평소처럼 AI 채팅창에서 **`peer-bridge`** 만 언급하면 AI가 데몬 실행, 피어 스폰, 교차 리뷰, 종료 정리까지 알아서 수행합니다.

---

## 빠른 시작 (2단계 · 설정 0개)

**Node.js `>= 22.13.0`** 이 필요합니다(내장 `node:sqlite` 사용, 외부 npm 의존성 `0개`).

### 1단계 — 전역 설치 (최초 1회)
```bash
npm install -g peer-bridge
```
설치 시 `pbridge` CLI와 함께 AI 스킬(`~/.agents/skills`, `~/.claude/skills`, 그리고 폴더가 있을 경우 `~/.codex/skills`·`~/.gemini/skills`)이 **자동으로 등록**됩니다. *(기존 훅·설정 파일 무변경)*

*(만약 `postinstall`을 차단하는 `pnpm` / `bun`을 쓰신다면 `pbridge skills install`을 한 번만 실행해 주세요.)*

### 2단계 — 평소 쓰는 AI 프롬프트에 `peer-bridge`만 언급
어느 프로젝트 폴더에서든 **Claude Code**, **Antigravity**, **Codex CLI**, **Gemini CLI**를 열고 자연어로 지시하세요:

> *"peer-bridge 써서 Antigravity로 `src/widget.mjs` 구현하고, Claude Code로 교차 리뷰해 줘."*

> *"peer-bridge 데몬 띄우고 Codex와 Gemini에게 성능·보안 점검을 병렬로 맡긴 뒤 종합해 줘."*

데몬을 직접 띄워두거나 옆 터미널에서 실시간 진행 상황을 보고 싶을 때만 아래 명령을 쓰면 됩니다:
```bash
pbridge daemon start   # 선택: 공유 로컬 데몬 직접 시작
pbridge tui            # 선택: 전체 피어 실시간 모니터링 (LLM 토큰 소비 0)
```

---

## 실제 동작 화면 및 워크플로우 가이드

### 1. 설치 → 프롬프트 한 줄 → 자동 멀티 AI 교차 리뷰 (설정 0개)

복잡한 CLI 플래그를 외우거나 `.mcp.json`을 편집할 필요가 없습니다. 프롬프트에 `peer-bridge`만 언급하면 자동 설치된 스킬이 작동해 데몬 실행, 프로젝트별 워커 스폰, 산출물 디스크 검증(`verifyArtifacts`), `cross-review` 승인 루프, 임시 워커 정리까지 한 번에 처리합니다.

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

`pbridge tui`는 **브로커 스폰 워커**(`[cc+]`, `[agy+]`, `[codex+]`, `[gemini+]`), **연결된 대화형 세션**, 그리고 **로컬 호스트 세션**(`~/.claude`, `~/.codex`, `~/.paseo`)을 한 화면에 보여줍니다. **LLM 토큰 소비는 `0`** 이며, `[x]` 종료 키는 `peer-bridge`가 스폰한 워커에만 작동해 사용자가 직접 띄운 세션을 보호합니다.

![pbridge tui --all 멀티 런타임 통합 터미널 모니터](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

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

---

## 비교: 왜 `peer-bridge`인가?

| 비교 항목 | `peer-bridge` (`pbridge`) | 단일 CLI 내장 서브에이전트 | 파일 드롭 / 셸 스크립트 | 클라우드 에이전트 프레임워크 |
| :--- | :--- | :--- | :--- | :--- |
| **초기 설정 난이도** | **`npm i -g` 1줄 (스킬 자동 설치)** | CLI 내장 | CLI별 수동 연동 | API 키 + 설정 파일 다수 |
| **이종 AI 협업** (`cc` ↔ `agy` ↔ `codex` ↔ `gemini` ↔ `paseo`) | **완전 지원 (5종 런타임)** | 단일 벤더 전용 | 수동 래퍼 | API 전용 (로컬 CLI 불가) |
| **모니터링 LLM 토큰 비용** | **0 토큰** (로컬 IPC + FS) | 호스트 컨텍스트 소모 | 수동 폴링 | 추가 오케스트레이션 비용 |
| **외부 패키지 의존성** | **0개** (Node 내장 `node:sqlite`) | CLI 내장 | 불안정한 셸 의존 | 무거운 외부 패키지 트리 |
| **단일 데몬 다중 프로젝트 격리** | **Git 루트 자동 스코핑** | 창 단위 분리 | 수동 경로 지정 | 별도 배포 필요 |
| **산출물 검증 & 자동 교차 리뷰** | **내장 (`verifyArtifacts`, `cross-review`, `fanout-join`)** | 수동 프롬프팅 | 미지원 | 직접 구현 필요 |
| **기존 환경·세션 보호** | **기존 훅 무변경, 사용자 세션 종료 차단** | 네이티브 전용 | PID 오종료 위험 | 해당 없음 |

---

## 데스크탑 OS 지원 현황

| 운영체제 | IPC 전송 계층 (`pbridged`) | CLI & 헤드리스 워커 | 독립 뷰어 (`pbridge tui`) | `tmux` 부가 옵션 |
| :--- | :--- | :---: | :---: | :---: |
| **macOS** | Unix Socket (`~/.peer-bridge/broker.sock`) | 완전 지원 | 완전 지원 | 지원 (`--tmux-split`, `--tmux-popup`) |
| **Linux** | Unix Socket (`~/.peer-bridge/broker.sock`) | 완전 지원 | 완전 지원 | 지원 (`--tmux-split`, `--tmux-popup`) |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`) | 완전 지원 (`.cmd`/`.exe`/`.mjs` 자동 처리) | 완전 지원 (Windows Terminal / PowerShell) | WSL2 전용 |

---

## 자주 묻는 질문 (FAQ)

### 사용하기 전에 `.mcp.json`이나 훅(hooks)을 따로 설정해야 하나요?
아니요. `npm install -g peer-bridge` 실행 시 전역 AI 스킬 경로(`~/.agents/skills/peer-bridge`, `~/.claude/skills/peer-bridge` 등)에 CLI 직결형 `SKILL.md`가 자동 설치됩니다. 별도 설정 없이 프롬프트에 `peer-bridge`만 언급하면 바로 동작합니다.

### `pbridge tui` 독립 뷰어는 LLM API 토큰을 추가로 소비하나요?
아니요. **토큰 소비는 `0`** 입니다. 로컬 브로커의 IPC 이벤트와 호스트 메타데이터 파일만 읽기 전용으로 조회합니다.

### 기존 Claude Code 훅, `/agents`, 네이티브 `SendMessage`와 충돌하지 않나요?
충돌하지 않습니다. 기본 설치는 `~/.claude/settings.json`이나 훅 파일을 전혀 건드리지 않습니다.

### 데몬 1개로 여러 프로젝트를 동시에 운용할 때 피어 이름이 겹치지 않나요?
겹치지 않습니다. `pbridged`는 Git/프로젝트 루트(`cwd`) 단위로 피어 이름과 라우팅을 격리하므로 여러 프로젝트에서 동시에 `cc:reviewer`를 스폰해 운영할 수 있으며, 프로젝트 간 통신이 필요할 때만 `cc:project-b/reviewer` 형식을 사용합니다.

---

## 고급 / 내부 레퍼런스

<details>
<summary>CLI 세부 명령어 레퍼런스 (AI 스킬이 내부적으로 호출하는 명령 · 스크립팅용)</summary>

```bash
# 데몬 및 스킬 관리
pbridge daemon start | status | stop
pbridge skills status | install | uninstall

# 독립 TUI 뷰어
pbridge tui                  # 현재 프로젝트 기준 ([p] 키로 전체/프로젝트 전환)
pbridge tui --all            # 전체 프로젝트 보기 (현재 프로젝트 최상단 고정)
pbridge tui --once | --json  # 1회 스냅샷 / JSON 출력

# 수동 스폰 · 메시지 · 워크플로우 호출
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless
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
npm test                                # 코어 단위·통합 테스트 (20개)
npm --prefix examples/ansi-snake test   # 쇼케이스 게임 테스트 (9개)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — 런타임 확장 인터페이스 및 메시지 전달 메커니즘 분석
- [`docs/02-architecture.md`](docs/02-architecture.md) — 로컬 브로커, SQLite WAL 상태 및 오케스트레이터 아키텍처
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — 단일 주소 해석, 루프 가드 및 소유권 보호 명세

</details>

---

## 라이선스

[MIT](LICENSE) © 2026 Hwanyong Yoo
