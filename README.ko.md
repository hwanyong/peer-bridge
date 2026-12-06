# peer-bridge (`pbridge`)

[English](README.md) | **한국어**

[![npm version](https://img.shields.io/npm/v/peer-bridge?color=cb3837&logo=npm)](https://www.npmjs.com/package/peer-bridge)
[![CI](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/hwanyong/peer-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**`peer-bridge` (`pbridge`)** 는 **Claude Code**, **Google Antigravity**, **OpenAI Codex CLI**, **Google Gemini CLI**, **Paseo** AI 코딩 에이전트 세션을 **macOS · Linux · Windows** 에서 하나로 연결하는 오픈소스, **외부 의존성 0개** 기반의 **로컬 메시지 브로커 · MCP 서버 · 멀티 AI 워크플로우 오케스트레이터 · 0 LLM 토큰 독립 터미널 뷰어(`TUI`)** 입니다.

단일 벤더 CLI 내부에 갇히거나 불안정한 파일 폴링 방식 대신, Node.js 내장 `node:sqlite` WAL 저장소 기반의 경량 단일 데몬(`pbridged`) 위에서 이종 AI 간 실시간 메시지 송수신, 산출물 검증(`verifyArtifacts`), 자동 교차 리뷰(`cross-review`)·병렬 팬아웃(`fanout-join`), 그리고 추가 토큰 소모 없는 실시간 통합 모니터링을 제공합니다.

---

## 10초 설치 (npm)

**Node.js `>= 22.13.0`** 이 필요합니다(내장 `node:sqlite` 사용, 외부 npm 패키지 의존성 `0개`).

```bash
# npm에서 전역 설치
npm install -g peer-bridge

# 0 토큰 멀티 런타임 터미널 뷰어 즉시 실행 (데몬 없이도 호스트 세션 단독 모니터링 가능)
pbridge tui

# 설치 없이 1회성 바로 실행
npx -p peer-bridge pbridge-tui
```

<details>
<summary>소스 코드에서 직접 설치 (개발자용)</summary>

```bash
git clone https://github.com/hwanyong/peer-bridge.git
cd peer-bridge
npm link
npm test
```

</details>

---

## 실제 동작 화면 및 워크플로우 가이드

### 1. 전체 프로젝트 · 멀티 런타임 실시간 통합 모니터 (`pbridge tui --all`)

`pbridge tui`는 **브로커 스폰 워커**(`[cc+]`, `[agy+]`, `[codex+]`, `[gemini+]`), **연결된 대화형 세션**, 그리고 **로컬 호스트 세션**(`~/.claude`, `~/.codex`, `~/.paseo`)을 한눈에 보여줍니다. **LLM 토큰 소비는 `0`** 이며, `[x]` 종료 키는 `peer-bridge`가 스폰한 워커에만 작동해 사용자가 직접 띄운 세션을 안전하게 보호합니다.

![pbridge tui --all 멀티 런타임 통합 터미널 모니터](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/01-tui-all-peers.png)

### 2. 단일 중앙 데몬 + 프로젝트별 스코프 분리 (`[p]` 키 전환)

머신 전체에서 **`pbridged` 데몬 단 1개**(`~/.peer-bridge`)만 실행하면서도, 각 Git/프로젝트 폴더 안에서 `pbridge tui`나 `pbridge peers`를 실행하면 자동으로 해당 프로젝트 피어만 격리해 표시합니다. 뷰어 실행 중 **`p` 키** 하나로 `Current Project` ↔ `All Projects`를 즉시 오갈 수 있습니다.

![pbridge tui 프로젝트별 스코프 분리 화면](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/02-tui-project-scope.png)

### 3. 실제 멀티 AI 오케스트레이션 과정 (`spawn` → `task delegate` → `cross-review`)

서로 다른 AI 에이전트(예: **Antigravity** 작성자 + **Claude Code** 리뷰어)를 스폰하고, 기대 산출물 검증(`--require-artifacts`)이 붙은 작업 계약을 위임한 뒤, 자동 교차 리뷰(`cross-review`) 승인 루프까지 단일 CLI/MCP 명령으로 실행하는 실제 화면입니다.

![peer-bridge spawn, task delegate, cross-review 실제 실행 과정](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/03-live-workflow-walkthrough.png)

```mermaid
sequenceDiagram
    autonumber
    participant Coord as 오케스트레이터 (CLI / MCP)
    participant Broker as pbridged (SQLite WAL)
    participant Author as agy:ui-author (헤드리스)
    participant Reviewer as cc:code-reviewer (헤드리스)
    participant TUI as pbridge tui (0 LLM 토큰)

    Coord->>Broker: workflow.run (cross-review, max_rounds=2)
    Broker->>TUI: monitor.push (peer.updated: Working)
    Broker->>Author: <task-contract> src/widget.mjs 구현
    Author-->>Broker: 완료 요약 + src/widget.mjs 생성
    Broker->>Broker: verifyArtifacts(["src/widget.mjs"]) ✔
    Broker->>Reviewer: <task-contract> src/widget.mjs 교차 리뷰
    Reviewer-->>Broker: VERDICT: APPROVED
    Broker->>TUI: monitor.push (Done · approved=true)
    Broker-->>Coord: { status: "completed", rounds: 1, approved: true }
```

### 4. `peer-bridge` 멀티 에이전트로 완성한 실제 쇼케이스 (`examples/ansi-snake`)

[`examples/ansi-snake/`](examples/ansi-snake/)는 `peer-bridge`의 `spawn` · `fanout` · `cross-review`로 처음부터 끝까지 구현·검증한 Zero-Dependency Truecolor 터미널 스네이크 게임입니다(5개 테마 스테이지, 5종 아이템, 포털, 이동 장애물, 콤보, 방향성 파티클, 컬러 웨이브, 하이스코어 저장, 오토파일럿 데모).

![peer-bridge로 개발한 examples/ansi-snake Truecolor 터미널 게임](https://raw.githubusercontent.com/hwanyong/peer-bridge/main/docs/assets/04-ansi-snake-showcase.png)

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

---

## 비교: 왜 `peer-bridge`인가?

| 비교 항목 | `peer-bridge` (`pbridge`) | 단일 CLI 내장 서브에이전트 | 파일 드롭 / 셸 스크립트 | 클라우드 에이전트 프레임워크 |
| :--- | :--- | :--- | :--- | :--- |
| **이종 AI 협업** (`cc` ↔ `agy` ↔ `codex` ↔ `gemini` ↔ `paseo`) | **완전 지원 (5종 런타임)** | 단일 벤더 전용 | CLI별 수동 연동 | API 전용 (로컬 CLI 연동 불가) |
| **모니터링 LLM 토큰 비용** | **0 토큰** (로컬 IPC + FS) | 호스트 컨텍스트 소모 | 수동 폴링 | 추가 오케스트레이션 비용 |
| **외부 패키지 의존성** | **0개** (Node 내장 `node:sqlite`) | CLI 내장 | 불안정한 셸 의존 | 무거운 외부 패키지 트리 |
| **단일 데몬 다중 프로젝트 격리** | **Git 루트 자동 스코핑** | 창 단위 분리 | 수동 경로 지정 | 별도 인스턴스 배포 |
| **산출물 검증 & 자동 교차 리뷰** | **내장 (`verifyArtifacts`, `cross-review`, `fanout-join`)** | 수동 프롬프팅 | 미지원 | 직접 구현 필요 |
| **네이티브 세션 보호** | **Claude `SendMessage` 패스스루, 사용자 세션 종료 차단** | 네이티브 전용 | PID 오종료 위험 | 해당 없음 |

---

## 빠른 사용법 (CLI & MCP)

```bash
# 1) 단일 로컬 브로커 데몬 시작
pbridge daemon start
pbridge daemon status

# 2) 현재 프로젝트에 헤드리스 워커 스폰
pbridge spawn agy --name ui-author --model flash --mode headless
pbridge spawn cc --name code-reviewer --no-mcp --mode headless

# 3) 메시지 송신 (현재 프로젝트 피어로 자동 라우팅 / 타 프로젝트는 cc:proj/name 지정)
pbridge send cc:code-reviewer "src/engine.mjs 엣지 케이스를 점검해 줘" --wait-reply
pbridge send cc:other-project/code-reviewer "API 스키마 변경 내역을 공유해 줘"

# 4) 산출물 검증을 포함한 구조화 작업 위임 & 자동 교차 리뷰
pbridge task delegate agy:ui-author "src/widget.mjs 구현" \
  --artifact src/widget.mjs --require-artifacts --wait

pbridge workflow cross-review \
  --author agy:ui-author \
  --reviewer cc:code-reviewer \
  --prompt "src/widget.mjs 구현 및 교차 리뷰" \
  --rounds 2

# 5) 프로젝트별 어댑터 설치 (기본 --project 스코프, 비파괴 병합 + .bak 백업)
pbridge install all --project /path/to/repo --dry-run
```

- **제공 MCP 도구 (9종, `pbridge-mcp`)**: `list_peers`, `send_peer_message`, `wait_peer_messages`, `spawn_peer`, `close_peer`, `delegate_task`, `complete_task`, `get_task_status`, `run_workflow`.

---

## 데스크탑 OS 지원 현황

| 운영체제 | IPC 전송 계층 (`pbridged`) | CLI & 헤드리스 워커 | 독립 뷰어 (`pbridge tui`) | `tmux` 부가 옵션 |
| :--- | :--- | :---: | :---: | :---: |
| **macOS** | Unix Socket (`~/.peer-bridge/broker.sock`) | 완전 지원 | 완전 지원 | 지원 (`--tmux-split`, `--tmux-popup`) |
| **Linux** | Unix Socket (`~/.peer-bridge/broker.sock`) | 완전 지원 | 완전 지원 | 지원 (`--tmux-split`, `--tmux-popup`) |
| **Windows 10 / 11** | Named Pipe (`\\.\pipe\peer-bridge-<hash>`) | 완전 지원 (`.cmd`/`.exe`/`.mjs` 자동 처리) | 완전 지원 (Windows Terminal / PowerShell) | WSL2 전용 |

---

## 자주 묻는 질문 (FAQ)

### Claude Code, Antigravity, Codex CLI, Gemini CLI를 한 프로젝트에서 어떻게 협업시키나요?
`npm install -g peer-bridge`로 설치한 뒤 `pbridge daemon start`를 실행하고, `pbridge spawn`으로 워커를 띄우거나 `pbridge install all --project .`로 프로젝트별 어댑터를 연결하면 단일 SQLite 메시지 버스 위에서 서로 메시지를 주고받고 자동 교차 리뷰를 수행할 수 있습니다.

### `pbridge tui` 독립 뷰어는 LLM API 토큰을 추가로 소비하나요?
아니요. **토큰 소비는 `0`** 입니다. 로컬 브로커의 IPC 이벤트와 호스트 메타데이터 파일만 읽기 전용으로 조회합니다.

### 기존 Claude Code의 네이티브 `SendMessage`나 `/agents` 설정과 충돌하지 않나요?
충돌하지 않습니다. Claude Code `PreToolUse(SendMessage)` 훅은 `~/.claude/sessions` 및 `~/.claude/teams`의 네이티브 피어를 그대로 `allow` 패스스루하며, `pbridge install` 역시 프로젝트 단위(`--project`)가 기본값이라 전역 설정을 건드리지 않습니다.

### 데몬 1개로 여러 프로젝트를 동시에 운용할 때 피어 이름이 겹치지 않나요?
겹치지 않습니다. `pbridged`는 Git/프로젝트 루트(`cwd`) 단위로 피어 이름과 라우팅을 격리하므로 `project-a`와 `project-b`에서 동시에 `cc:reviewer`를 스폰해 운영할 수 있으며, 프로젝트 간 통신이 필요할 때만 `cc:project-b/reviewer` 형식을 사용합니다.

---

## 테스트 & 설계 문서

```bash
npm test                                # 코어 단위·통합 테스트 (19개)
npm --prefix examples/ansi-snake test   # 쇼케이스 게임 테스트 (9개)
```

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — 런타임 확장 인터페이스 및 메시지 전달 메커니즘 분석
- [`docs/02-architecture.md`](docs/02-architecture.md) — 로컬 브로커, SQLite WAL 상태 및 오케스트레이터 아키텍처
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — 단일 주소 해석, 루프 가드 및 소유권 보호 명세

---

## 라이선스

[MIT](LICENSE) © 2026 Hwanyong Yoo
