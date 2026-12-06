# 01. 기술 타당성 및 런타임 메커니즘 분석

이 문서는 **공식적으로 문서화된 확장 인터페이스**(Hooks, MCP, CLI, SDK, Local Service API)만을 사용해 Claude Code와 Google Antigravity 간 양방향 즉시 `SendMessage`가 가능한지 분석하고, 런타임별 비대칭성과 리스크를 정리합니다.

---

## 1. 런타임별 공식 메커니즘 비교

| 구분 | Claude Code | Google Antigravity |
| :--- | :--- | :--- |
| **세션 메타데이터 / 탐색** | `~/.claude/sessions/<pid>.json` (`sessionId`, `name`, `cwd`, `messagingSocketPath`, `peerProtocol`) 및 `~/.claude/teams/<team>/inboxes/` | `product.v1.ConversationService` (`ListConversations`, `GetConversation`, `annotations.title`, `state.runState`), `$ANTIGRAVITY_CONVERSATION_ID` |
| **실행 상태 확인** | 세션 파일 `status` 및 MCP Channel 연결 활성 상태 | `GetConversation` → `RUN_STATE_IDLE` / `RUN_STATE_RUNNING` / `RUN_STATE_CANCELLING` |
| **발신 인터셉트 / 도구** | `PreToolUse(SendMessage)` 훅으로 타깃 분기 + `PostToolUse(ListAgents)` 컨텍스트 보강 + 보조 MCP 도구 | 동일 시그니처 MCP 도구(`SendMessage`, `ListAgents`) 기본 제공 + `hooks.json` `PreToolUse(send_message)` 보정 라우팅 |
| **수신 즉시 주입 (실행 중)** | **MCP `claude/channel`** (`notifications/claude/channel`) — 툴 호출 사이 안전 버퍼링 주입 | `hooks.json` `PostInvocation`(`injectSteps` + `force_continue`) 및 `Stop`(`decision: "continue"`) |
| **수신 즉시 깨우기 (유휴)** | **MCP `claude/channel`** — Idle 세션 즉시 Wakeup (네이티브 `SendMessage`와 동일 UX) | 3계층 하이브리드 전략 (아래 3절 상세) |
| **비활성/헤드리스 재개** | `claude -p "<msg>" --resume <sessionId>` | `agy --conversation <id> -p "<msg>"` 또는 Python SDK(`google-antigravity` `Agent.chat()`) |
| **세션 동적 생성 (`Spawn`)** | 헤드리스 `claude -p "<prompt>" --output-format json` (`session_id` 확보) 또는 `tmux`/`pane-grid` 대화형 `claude --name <name>` 기동 | `ConversationService/CreateConversation` (`title`, `model`, `projectId`, `tags`, `prompt`) + 헤드리스(`agy --conversation <id> -p` / SDK) 또는 분할 패인 TUI 실행 |
| **세션 종료/정리 (`Close`)** | MCP 채널 종료 시그널 / 브로커 관리 프로세스 SIGTERM + `peers` 레지스트리 `archived` 처리 | `pbridge wait`/워커 프로세스 중지 + `ConversationService/UpdateConversation` (`archived: true`, 기본값) 또는 `DeleteConversation` (`delete` 옵션) |

---

## 2. Claude Code 측 상세 분석

### 2.1 발신(`CC → AGY`): 기존 `SendMessage` 100% 보존
- Claude Code는 `ListAgents`와 `SendMessage`를 통해 로컬 피어 세션(Unix Domain Socket) 및 팀원 인박스와 통신합니다.
- `PreToolUse` 훅을 `SendMessage`에 등록하면 수신자(`to`)를 조회해 다음과 같이 분기할 수 있습니다.
  1. **네이티브 Claude 세션 또는 팀원**: 훅이 즉시 `allow`를 반환하여 기존 Claude 내부 동작을 0ms 오버헤드로 유지합니다.
  2. **외부 AI 세션(Antigravity 등)**: 훅이 로컬 브로커(`pbridged`)에 메시지를 전송하고, 네이티브 도구의 "수신자 없음" 오류 대신 전달 완료 영수증을 반환해 모델이 정상 발신으로 인지하도록 처리합니다.
- `ListAgents` 호출 후 `PostToolUse` 훅으로 `peer-bridge`에 등록된 활성 외부 AI 세션 목록을 컨텍스트에 추가 주입하면, 사용자가 별도 도구 이름을 지시하지 않아도 Claude가 타 AI 세션을 자연스럽게 발견합니다.

### 2.2 수신(`AGY → CC`): MCP `claude/channel` 실시간 Push
- Claude Code의 MCP **Channels** 스펙(`capabilities`에 `claude/channel` 선언)을 지원하는 경량 stdio MCP 서버를 각 세션에 연결합니다.
- 외부 AI로부터 메시지가 도착하면 브로커가 해당 세션의 stdio MCP 어댑터로 이벤트를 전달하고, 어댑터는 즉시 `notifications/claude/channel` 알림을 발행합니다.
- **장점**: 별도 폴링 루프가 없으며, Claude 세션이 유휴 상태이면 즉시 새 턴을 깨워 응답하고 작업 중이면 현재 툴 호출이 끝난 시점에 안전하게 `<channel ...>` 프롬프트로 주입됩니다.
- 세션 프로세스가 종료된 상태라면 브로커가 `claude -p "<msg>" --resume <sessionId>` 폴백 경로를 선택적으로 수행할 수 있습니다.

---

## 3. Google Antigravity 측 상세 분석

### 3.1 발신(`AGY → CC`)
- Antigravity 내장 `send_message` 도구는 자체 서브에이전트 `conversationId` 전용으로 검증됩니다.
- 따라서 Antigravity에는 Claude와 동일한 스키마의 **MCP 도구(`SendMessage`, `ListAgents`)**를 제공하는 것이 가장 깔끔합니다(초록색 성공 상태 + 구조화된 전달 영수증 반환).
- 보조 안전망으로 `hooks.json`의 `PreToolUse`(`matcher: "send_message"`)를 두어, 모델이 실수로 내장 `send_message`에 `cc:*` 또는 Claude 세션명을 넘겼을 때 브로커로 보정 전달하거나 올바른 MCP 도구 호출을 유도합니다.

### 3.2 수신(`CC → AGY`): 실행 모드별 3계층 하이브리드 전략
Antigravity는 Claude의 `claude/channel`과 완전히 동일한 MCP Push 프로토콜이 아직 없으므로, 세션 상태와 실행 형태에 따라 3계층으로 대응합니다.

1. **Tier 1 — 활성 턴 실행 중 (`RUN_STATE_RUNNING`)**
   - `hooks.json`의 `PostInvocation` 및 `Stop` 훅이 브로커에서 대기 중인 미수신 메시지를 확인합니다.
   - 메시지가 있으면 `PostInvocation`에서 `injectSteps: [{"userMessage": "..."}]` + `terminationBehavior: "force_continue"`를 반환하거나, `Stop`에서 `{"decision": "continue", "reason": "..."}`를 반환해 턴이 종료되기 전에 즉시 처리하게 만듭니다.
2. **Tier 2 — 대화형 TUI 유휴 상태 (`RUN_STATE_IDLE`)**
   - Antigravity 런타임은 **백그라운드 태스크가 완료되면 유휴 에이전트를 자동으로 깨우는(Reactive Wakeup)** 특성을 가집니다.
   - 이를 활용해 대기 모드 세션이 경량 소켓 대기자(`pbridge wait --session $ANTIGRAVITY_CONVERSATION_ID`)를 백그라운드로 띄워두면, 브로커에 메시지가 들어오는 순간 해당 명령이 메시지 본문을 출력하고 즉시 종료되어 Antigravity 턴을 깨웁니다.
   - 대안으로 `tmux` / `pane-grid` / `paseo` 같은 멀티플렉서 환경에서는 `GetConversation`으로 `RUN_STATE_IDLE`을 확인한 뒤 터미널/세션 브리지로 전달하는 방식도 PoC에서 비교 검증합니다.
3. **Tier 3 — 헤드리스 / 오케스트레이터 관리 워커**
   - 대화형 TUI가 점유하지 않은 워커 세션은 브로커가 세션별 Mutex 락을 잡고 `GetConversation`으로 `RUN_STATE_IDLE`을 확인한 뒤 `agy --conversation <id> -p "<prompt>"`로 직접 이어서 실행합니다.
   - 고속 병렬 오케스트레이션이 필요하면 `google-antigravity` Python SDK(`Agent.chat()`) 기반 상주 워커 어댑터를 브로커에 직결해 프로세스 기동 오버헤드를 제거합니다.

---

## 4. 핵심 기술 리스크 및 경계 조건

1. **공식 인터페이스 준수 원칙**: 비공식 내부 소켓 역공학이나 인증/권한 우회 없이, 각 런타임이 제공하는 공식 Hook, MCP, CLI, SDK, `ConversationService` API만 사용합니다.
2. **Claude `PreToolUse(SendMessage)` UX 마찰**: 훅이 네이티브 도구 실행을 차단(`deny`)하면서 성공 메시지를 반환할 때 모델이 실패로 오해해 재시도할 가능성이 있습니다. PoC-2에서 모델의 재시도 여부와 MCP 도구 직접 호출 대비 UX를 실측합니다.
3. **Antigravity 대화형 TUI ↔ `-p --conversation` 동시 점유**: 이미 TUI에 열려 있는 `conversationId`에 외부에서 `agy --conversation <id> -p`를 호출할 때 락 충돌이나 UI 미반영이 발생하는지 PoC-3에서 검증해야 합니다.
4. **자율 에이전트 간 무한 핑퐁 루프**: 두 AI가 서로 "감사합니다 / 확인했습니다"를 주고받으며 토큰을 소모하는 현상을 막기 위해, 브로커 레벨의 `hop_count` / `max_hops` 제한과 `reply_expected: false` 규약을 초기 설계부터 강제합니다.

---

## 5. 동종(`agy ↔ agy`) 확장 및 세션 수명주기(`Spawn` / `Close`) 타당성

### 5.1 독립 최상위 `agy ↔ agy` 통신의 가치
- Antigravity의 내장 `invoke_subagent` / `send_message`는 단일 루트 세션 내부의 **부모-자식 계층**에서만 동작하며, 서로 다른 터미널 탭이나 작업 디렉터리(`cwd`)에 독립 실행된 최상위 `agy` 세션끼리는 직접 메시지를 보낼 수 없습니다.
- `peer-bridge` 브로커(`pbridged`)는 런타임 구분 없이 모든 세션을 동등한 피어로 취급하므로, `cc ↔ agy`뿐 아니라 **독립된 최상위 `agy ↔ agy` 및 `cc ↔ cc` 세션 간에도 동일한 `SendMessage`와 수명주기 제어가 가능**합니다.

### 5.2 동적 `Spawn` / `Close` 실현 방식
- **Antigravity**: `ConversationService/CreateConversation`으로 이름(`title`)과 초기 프롬프트가 지정된 독립 세션을 즉시 생성하고, 목적에 따라 백그라운드 헤드리스 워커(`agy --conversation <id> -p` / SDK) 또는 분할 패인(`tmux`/`pane-grid`) TUI로 실행합니다. 종료 시에는 실행 워커/대기자를 정지한 뒤 `UpdateConversation(archived: true)`로 기록을 보존하며 닫거나, 명시적 요청 시 `DeleteConversation`으로 삭제합니다.
- **Claude Code**: `claude -p "<prompt>" --output-format json`으로 `session_id`를 발급받아 헤드리스 워커로 띄우거나, 분할 패인에서 MCP `claude/channel`이 연결된 대화형 세션(`claude --name <name>`)을 기동한 뒤 작업 종료 시 정상 종료(SIGTERM / shutdown 시그널) 및 브로커 아카이브 처리합니다.

### 5.3 내장 서브에이전트와의 역할 분담 기준
- **내장 `invoke_subagent` / `send_message`**: 동일 워크스페이스 내 단발성 하위 리서치·병렬 수정 등 부모 컨텍스트에 종속된 가벼운 작업에 적합합니다.
- **`peer-bridge` (`SpawnPeer` / `SendMessage` / `ClosePeer`)**: 서로 다른 레포지토리(`cwd`), 독립 대화 스레드·가시적 터미널 패인, 장기 상주 워커, 또는 Claude Code와 다수 Antigravity 세션이 혼재된 멀티 AI 협업 오케스트레이션에 사용합니다.
