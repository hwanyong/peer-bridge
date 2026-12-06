# peer-bridge (`v0.6.0`)

[English](README.md) | **한국어**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](package.json)

**외부 npm 의존성 0개**로 동작하는 로컬 메시지 브로커(`pbridged`), 멀티 AI 협업 오케스트레이터(`cross-review` / `fanout-join`), MCP/Channel 서버(`pbridge-mcp`), 그리고 **LLM 토큰 소비 `0`의 독립 터미널 뷰어(`pbridge tui`)** 입니다. **Claude Code (`cc`)**, **Google Antigravity (`agy`)**, **Codex CLI (`codex`)**, **Gemini CLI (`gemini`)**, **Paseo (`paseo`)** 세션 간 즉각적인 협업과 통합 모니터링을 지원합니다.

---

## 핵심 설계 원칙

1. **단일 중앙 데몬 + 프로젝트별 스코프/뷰어 분리**
   - `~/.peer-bridge` 단일 데몬(`pbridged`) 1개를 공유하면서 프로젝트(`cwd` / Git 루트) 단위로 피어 이름·목록·뷰어를 격리합니다.
   - 서로 다른 프로젝트에서 동일한 이름(`cc:reviewer`)을 충돌 없이 동시 스폰할 수 있으며, 필요할 때만 `cc:other-project/reviewer`로 교차 프로젝트 라우팅이 가능합니다.
   - `pbridge tui`는 프로젝트 폴더 안에서 실행 시 현재 프로젝트만 보여주며, 뷰어 내 **`p` 키** 하나로 `Current Project` ↔ `All Projects`를 즉시 전환합니다.
2. **기존 런타임 워크플로우 100% 보존**
   - Claude Code의 네이티브 `SendMessage`와 `~/.claude/sessions`·`~/.claude/teams` 세션은 가로채지 않고 패스스루합니다.
   - 어댑터 설치(`pbridge install`)는 기본적으로 프로젝트 단위(`--project`)로 비파괴 병합(`.bak` 백업 생성)되며 전역 설정을 건드리지 않습니다.
3. **0 토큰 독립 모니터링 & 소유권 안전장치**
   - `pbridge tui`는 브로커 스냅샷과 호스트 메타데이터를 로컬 파일시스템으로만 읽어 **LLM 토큰을 전혀 소비하지 않습니다.**
   - `[x]` 종료 키는 `peer-bridge`가 직접 스폰한 워커(`origin="spawned"`)에만 허용되며, 사용자가 직접 연 세션(`attached`/`host`)은 보호됩니다.
   - 무한 루프 가드(`max_hops`, `reply_expected=false`)를 브로커 레벨에서 강제합니다.

---

## 빠른 시작 (Quickstart)

### 요구 사항
- **Node.js `>= 22.13.0`** (내장 `node:sqlite` 사용)

### 설치 / CLI 연결
```bash
git clone <your-repo-url> peer-bridge
cd peer-bridge
npm link          # pbridge, pbridged, pbridge-mcp, pbridge-tui를 PATH에 등록
# 또는 링크 없이 직접 실행:
node bin/pbridge.mjs --help
```

### 1. 독립 터미널 뷰어 실행 (데몬 미실행 시에도 호스트 세션 단독 조회 가능)
```bash
pbridge tui              # 현재 프로젝트 피어만 표시 ([p] 키로 전체/프로젝트 전환)
pbridge tui --all        # 전체 프로젝트 피어 표시 (현재 프로젝트 그룹 최상단 고정)
pbridge tui --once       # 1회 스냅샷 출력 (비대화형)
pbridge tui --json       # JSON 스냅샷 출력
pbridge tui --tmux-split # tmux 분할 패인에서 실행 (macOS / Linux / WSL)
```

### 2. 데몬 시작 및 멀티 AI 협업
```bash
# 단일 공유 데몬 시작
pbridge daemon start
pbridge daemon status

# 현재 프로젝트에 헤드리스 워커 스폰
pbridge spawn cc --name reviewer --no-mcp --mode headless
pbridge spawn agy --name ui-builder --model flash --mode headless

# 메시지 송신 (현재 프로젝트 피어로 자동 라우팅)
pbridge send cc:reviewer "src/engine.mjs 엣지 케이스를 점검해 줘" --wait-reply

# 교차 프로젝트 메시지 송신
pbridge send cc:other-project/reviewer "API 스키마 변경 내역을 공유해 줘"

# 산출물 검증을 포함한 구조화 작업 계약 위임
pbridge task delegate cc:reviewer "단위 테스트 작성" --artifact test/engine.test.mjs --require-artifacts --wait

# 자동 교차 리뷰 워크플로우 실행
pbridge workflow cross-review \
  --author agy:ui-builder \
  --reviewer cc:reviewer \
  --prompt "CLI 렌더러 구현 및 교차 리뷰" \
  --rounds 2

# 피어 조회 및 스폰 워커 종료
pbridge peers            # 현재 프로젝트 기준 (--all로 전체 조회)
pbridge close cc:reviewer --archive
```

### 3. 프로젝트별 런타임 어댑터 설치 (선택)
```bash
pbridge install cc --project /path/to/repo
pbridge install agy --project /path/to/repo
pbridge install codex --project /path/to/repo
pbridge install gemini --project /path/to/repo
pbridge install all --project /path/to/repo --dry-run
```

---

## 데스크탑 OS 지원 현황

| 운영체제 | 데몬 (`pbridged`) | CLI & 헤드리스 워커 | 독립 뷰어 (`pbridge tui`) | `tmux` 부가 옵션 |
| :--- | :---: | :---: | :---: | :---: |
| **macOS** | Unix Socket (`broker.sock`) | 완전 지원 | 완전 지원 | 지원 |
| **Linux** | Unix Socket (`broker.sock`) | 완전 지원 | 완전 지원 | 지원 |
| **Windows 10/11** | Named Pipe (`\\.\pipe\peer-bridge-*`) | 완전 지원 (`.cmd`/`.exe` 자동 처리) | 완전 지원 (Windows Terminal / PS) | WSL2 전용 |

---

## 예제 쇼케이스

[`examples/ansi-snake/`](examples/ansi-snake/)는 `peer-bridge` 멀티 에이전트 오케스트레이션으로 제작된 Zero-Dependency Truecolor 터미널 스네이크 게임 패키지입니다(5개 테마 스테이지, 5종 아이템, 포털, 이동 장애물, 콤보, 파티클, 컬러 웨이브, 하이스코어, 오토파일럿 데모).

```bash
node examples/ansi-snake/bin/ansi-snake.mjs --demo 400
npm --prefix examples/ansi-snake test
```

---

## 테스트 실행

```bash
npm test                                # 단위·통합 테스트 (19개)
npm --prefix examples/ansi-snake test   # 예제 게임 테스트 (9개)
```

---

## 설계 문서

- [`docs/01-feasibility.md`](docs/01-feasibility.md) — 런타임 확장 인터페이스 및 메시지 전달 메커니즘 분석
- [`docs/02-architecture.md`](docs/02-architecture.md) — 로컬 브로커, SQLite WAL 상태 및 오케스트레이터 아키텍처
- [`docs/03-interface-spec.md`](docs/03-interface-spec.md) — 단일 주소 해석, 루프 가드 및 소유권 보호 명세

---

## 라이선스

[MIT](LICENSE) © 2026 Hwanyong Yoo
