# 02. 브로커 아키텍처 및 오케스트레이터 확장 설계

단순한 파일 드롭(inbox JSON) 방식은 폴링 지연, 동시 쓰기 충돌, 유휴 세션 Wakeup 불가, 세션 생사 판별 부재 문제를 겪습니다. `peer-bridge`는 **단일 경량 로컬 브로커 데몬(`pbridged`) + 얇은 런타임 어댑터** 구조로 이 문제를 해결합니다.

---

## 1. 전체 시스템 토폴로지

```mermaid
flowchart LR
    subgraph CC["Claude Code 세션"]
        CC_HOOK["Hooks (SessionStart / PreToolUse:SendMessage / PostToolUse:ListAgents)"]
        CC_MCP["stdio MCP Adapter (claude/channel Push + Tools)"]
    end

    subgraph BROKER["peer-bridge 로컬 제어면"]
        SOCK["Unix Domain Socket (~/.peer-bridge/broker.sock)"]
        DAEMON["pbridged (Router / Lifecycle Supervisor / State Tracker / Queue / Hop Guard)"]
        DB["SQLite WAL (peers / messages / deliveries)"]
        SOCK <--> DAEMON
        DAEMON <--> DB
    end

    subgraph AGY["Google Antigravity 세션"]
        AGY_MCP["stdio MCP Adapter (SendMessage / ListAgents)"]
        AGY_HOOK["hooks.json (SessionStart / PostInvocation / Stop / PreToolUse)"]
        AGY_WAKE["Wakeup Driver (pbridge wait / agy -p / Python SDK)"]
        AGY_CS["ConversationService (RUN_STATE 조회)"]
    end

    subgraph FUTURE["향후 확장 어댑터"]
        EXT["Codex CLI / custom 등록 도구 / Orchestrator"]
    end

    CC_HOOK -->|Outbound Route| SOCK
    SOCK -->|Real-time Push| CC_MCP
    AGY_MCP -->|Outbound Route| SOCK
    AGY_HOOK <-->|Drain / State| SOCK
    SOCK -->|Wakeup Trigger| AGY_WAKE
    AGY_CS -.->|State Sync & Spawn/Archive| DAEMON
    EXT <-->|Unified JSON-RPC| SOCK
```

---

## 2. 핵심 컴포넌트 설계

### 2.1 로컬 브로커 데몬 (`pbridged`)
- **전송 계층**: `~/.peer-bridge/broker.sock` (Unix Domain Socket, `0600` 권한) 기반 NDJSON / JSON-RPC 2.0 통신. TCP 포트를 열지 않습니다. 다른 컴퓨터와의 연결도 이 소켓을 네트워크에 열지 않고 SSH 자식 프로세스를 씁니다(2.3절).
- **영속 저장소**: SQLite WAL 모드(`~/.peer-bridge/state.db`)에 3개 핵심 테이블을 유지합니다.
  - `peers`: `peer_id`, `runtime`(`cc`|`agy`|`codex`...), `session_id`, `name`, `cwd`, `pid`, `origin`(`attached`|`spawned`), `spawned_by`, `exec_mode`(`interactive`|`headless`|`pane`), `state`(`spawning`|`idle`|`busy`|`closing`|`archived`), `transport_caps`, `last_seen_at`
  - `messages`: `msg_id`, `thread_id`, `from_peer`, `to_raw`, `to_peer`, `body`, `kind`, `reply_expected`, `hop_count`, `max_hops`, `created_at`
  - `deliveries`: `msg_id`, `attempt`, `status`(`queued`|`pushed`|`acked`|`dead_letter`), `error`, `updated_at`
- **수명주기 감독자 (Lifecycle Supervisor)**: `SpawnPeer` 요청 시 대상 런타임 드라이버(`ConversationService/CreateConversation` + `agy` 또는 `claude` CLI/패인)로 세션을 기동하고 `peers`에 즉시 등록합니다.
- **소유권 안전 규칙 (Ownership Safety Rule)**:
  - 브로커가 직접 생성한 세션(`origin="spawned"`)은 `ClosePeer` 호출 시 프로세스 종료 및 대화 아카이브(`archived: true`)까지 직접 수행할 수 있습니다.
  - 사용자가 수동으로 열어둔 대화형 세션(`origin="attached"`)은 오종료를 막기 위해 기본 정책으로 **graceful 분리(대기 루프 해제 + 종료 알림 전송)**만 수행하며, 프로세스 강제 종료나 대화 삭제는 명시적 `--force` / `policy="delete"` 플래그가 있을 때만 허용합니다.
- **이벤트 기반 무폴링 라우팅**: 활성 연결(Claude MCP Channel, Antigravity `pbridge wait` 소켓)을 메모리 맵으로 유지하고 메시지 인입 즉시 `write()`로 깨웁니다(CPU 0% 대기).
- **수신자별 FIFO 직렬화 큐 & 락**: 동일 대상 세션에 여러 메시지가 동시에 도착해도 한 번에 하나씩 순차 전달하거나 배치 병합하여, 헤드리스 `-p` 충돌이나 컨텍스트 뒤섞임을 방지합니다.

### 2.2 얇은 런타임 어댑터 (Thin Adapters)
어댑터는 비즈니스 로직(주소 해석, 큐잉, 루프 가드)을 갖지 않고 **런타임 고유의 입출력 변환**만 담당합니다.
- **`adapter-claude`**:
  - `SessionStart` / `Stop` 훅으로 세션 등록 및 상태(`idle`/`busy`) 갱신
  - `PreToolUse(SendMessage)` 및 `PostToolUse(ListAgents)` 훅으로 네이티브 인터페이스 브리지
  - stdio MCP 서버로 `claude/channel` 실시간 Push 수신 및 보조 도구 제공
  - `pbridged` 가 멈추거나 다시 시작해 channel 구독 연결이 닫히면, MCP 서버가 2.5초마다 `pbridged` 가 떠 있는지 확인하고 떠 있으면 다시 등록 · 구독합니다. 끊긴 동안 큐에 쌓인 메시지는 다시 구독할 때 전달됩니다. 이때 `pbridged` 를 직접 띄우지는 않습니다(`src/mcp/server.mjs` `scheduleChannelRetry`)
- **`adapter-antigravity`**:
  - Antigravity Plugin 번들(`hooks.json` + `mcp_config.json`)로 배포
  - `SendMessage` / `ListAgents` MCP 도구로 발신 통일
  - `PostInvocation` / `Stop` 훅으로 턴 중 도착 메시지 즉시 주입
  - 유휴 대기자(`pbridge wait`), `ConversationService` 상태 동기화, 헤드리스 `agy --conversation -p` 드라이버 지원

### 2.3 다른 컴퓨터와의 연결 (`src/remote/`)
두 컴퓨터가 각자의 `pbridged` 와 `state.db` 를 갖고, 두 데몬이 SSH 로 만든 연결 하나로 요청을 주고받습니다. 명령 · 주소 · 줄 형식은 `03-interface-spec.md` 의 8절에 있습니다.

```mermaid
flowchart LR
    subgraph A["등록 명령을 실행한 컴퓨터"]
        A_D["pbridged"]
        A_SSH["ssh (pbridged 의 자식 프로세스)"]
        A_D <-->|stdin · stdout| A_SSH
    end
    subgraph B["상대 컴퓨터"]
        B_S["pbridge remote serve"]
        B_D["pbridged"]
        B_S <-->|broker.sock| B_D
    end
    A_SSH <-->|SSH| B_S
```

| 파일 | 맡은 일 |
|---|---|
| `registry.mjs` | `remotes.json` 읽기 · 쓰기, 연결 키 확인, 폴더 짝으로 경로 바꾸기 |
| `link.mjs` | 연결 하나. `ssh` 를 띄우거나 `remote serve` 의 소켓을 받아 시작 줄을 마칩니다 |
| `exchange.mjs` | 요청과 응답. 다시 연결되면 같은 `request_key` 로 다시 보내고, 받은 요청의 결과를 10분 보관합니다 |
| `computer.mjs` | 등록한 컴퓨터 하나의 연결 유지 · 재연결, 메시지 전달, 답장 보관 |
| `hub.mjs` | `remote.*` 메서드, 주소 해석, 등록과 해제 |
| `origin.mjs` | 받은 요청에 보낸 컴퓨터의 이름을 붙이기, 폴더가 있는지 확인 |
| `outbound.mjs` | 보낼 요청의 보낸 쪽 · 폴더를 상대가 쓸 값으로 바꾸기 |
| `serve.mjs` · `cli.mjs` | `pbridge remote …` 명령과 `--on` |
| `cards.mjs` | 다른 컴퓨터의 카드 세션. 띄운 쪽의 기록과 between-turns 실행, 실행하는 쪽의 상태 · 대화 기록 보내기(`03-interface-spec.md` 5.7절) |
| `card-cli.mjs` | `pbridge card` 하위 명령 가운데 다른 컴퓨터의 세션을 다루는 부분 |
| `execs.mjs` · `exec-cli.mjs` | `pbridge remote exec`. 부른 쪽의 전달과 실행하는 쪽의 명령 관리, CLI(`03-interface-spec.md` 8.8절). 명령 하나의 실행은 `src/runtime/command-run.mjs` |
| `approvals.mjs` | 승인 요청을 조상 세션이나 사용자가 있는 컴퓨터에 알리고, 답을 기다리는 컴퓨터에 넘깁니다. 기다리는 것은 `src/daemon/approvals.mjs`(`03-interface-spec.md` 8.7절) |

- **양방향**: 한쪽이 연결을 걸면 양쪽 모두 그 연결로 요청을 보냅니다. 상대 컴퓨터에서 이 컴퓨터로 SSH 로그인이 되지 않아도 됩니다.
- **권한**: 등록한 컴퓨터는 로컬 소켓과 같은 메서드를 씁니다. 받은 요청은 `hub.mjs` 의 `_answer` 가 요청한 세션의 제한(`src/session/permission.mjs`, `03-interface-spec.md` 8.7절)을 확인한 뒤 `BrokerServer._dispatch` 가 로컬 요청과 같은 코드로 실행합니다. 제한은 세션마다 있고 컴퓨터마다 있지 않습니다.
- **보낸 쪽 이름**: 요청에 적힌 이름이 아니라 연결 키로 찾은 등록 항목의 이름을 붙입니다.
- **원격을 쓰지 않을 때**: `remotes.json` 에 항목이 없고 `remote.*` 요청도 없으면 `src/remote/hub.mjs` 를 읽어 들이지 않고 `broker.remote` 는 `null` 입니다.

---

## 3. 양방향 송수신 시퀀스

```mermaid
sequenceDiagram
    participant CC as "Claude Code (cc:auth)"
    participant H as "CC PreToolUse Hook"
    participant B as "pbridged (Broker)"
    participant AW as "AGY Wakeup/Hook"
    participant AGY as "Antigravity (agy:ui)"

    CC->>H: SendMessage(to="agy:ui", msg="API 스키마 변경 확인 요청")
    H->>B: resolve("agy:ui") & enqueue(msg, hop=1)
    B-->>H: queued(msg_id, target="agy:ui", state="idle")
    H-->>CC: [peer-bridge] agy:ui 로 전달 완료 (msg_id)
    B->>AW: push(msg) over Unix socket
    AW->>AGY: Wakeup / injectSteps("<peer-message ...>")
    AGY->>B: MCP SendMessage(to="cc:auth", msg="타입 반영 완료", reply_expected=false)
    B->>CC: notifications/claude/channel ("<peer-message ...>")
```

---

## 4. 오케스트레이터 구성 시 아키텍처 이점

브로커 데몬을 처음부터 제어면(Control Plane)으로 설계하면, 추후 **멀티 AI 오케스트레이터**를 얹을 때 다음 이점을 즉시 얻습니다.

1. **런타임 무관 오케스트레이션**: 오케스트레이터는 대상이 Claude인지 Antigravity인지 몰라도 동일한 `send` / `peers` / `wait_reply` RPC로 작업 지시와 결과 취합이 가능합니다.
2. **이종 강점 조합 패턴 내재화**:
   - *Cross-Model Review*: Claude Code가 구현 후 `SendMessage("agy-reviewer", ...)`로 Antigravity에 코드·브라우저 검증을 요청하고 결과를 즉시 회신받음
   - *Coordinator-Worker*: 상위 오케스트레이터가 다수 세션에 작업을 Fan-out하고 `thread_id` 기준으로 완료 이벤트만 Join
   - *Pipeline Handoff*: 기획(세션 A) → 백엔드(세션 B) → 프론트/E2E(세션 C) 간 자동 핸드오프
3. **관측 가능성(Observability) 및 안전장치**: 모든 교차 AI 대화가 SQLite `messages` / `deliveries`에 구조화 기록되므로 디버깅, 데드락 탐지, `max_hops` 차단, 재전송(Retry/DLQ)을 단일 CLI(`pbridge logs`, `pbridge top`)로 통제할 수 있습니다.
