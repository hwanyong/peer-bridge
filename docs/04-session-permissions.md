# 04. 세션 권한 설계

세션을 띄운 관계로 권한을 정하는 구조의 설계입니다. 2026-12-26 에 썼고, 기준 커밋은 `7fecff9` 입니다. 이 문서를 쓸 때 코드는 고치지 않았습니다. 구현은 9절의 변경 목록을 따릅니다. 구현한 뒤의 동작은 `docs/03-interface-spec.md` 에 적습니다.

- **세션**: AI CLI 의 대화 하나입니다. `pbridge spawn` 이 띄운 peer, `pbridge card launch` 가 띄운 카드 세션, 사용자가 직접 연 세션이 있습니다.
- **조상**: 그 세션을 띄운 세션, 그 세션을 띄운 세션으로 이어지는 목록입니다.
- **자손**: 조상 목록에 이 세션이 들어 있는 세션입니다.
- **제한된 세션**: 띄울 때 `--allow` 로 기능을 정한 세션과 그 자손입니다.

## 1. 정한 것

### 1.1 사용자가 정한 여섯 가지 (2026-12-26)

1. 기본은 모두 허용입니다. 제한이 없으면 관계는 기록만 하고 요청을 막지 않습니다. 등록할 때 권한을 묻거나 낮추라고 권하지 않습니다.
2. 제한은 세션을 띄우는 쪽이 띄울 때 정합니다.
3. 제한된 세션이 띄운 세션은 그보다 많은 권한을 갖지 못합니다.
4. 띄운 세션은 자손 전체를 지시 · 중지 · 조회할 수 있습니다. 자손은 조상에게 보고와 질문을 항상 할 수 있습니다.
5. 어느 컴퓨터에 있는지는 권한에 영향을 주지 않습니다.
6. `pbridge remote mode` 는 없앱니다. 배포하지 않은 기능이라 호환 처리를 두지 않습니다.

### 1.2 이 문서가 정한 것

| 항목 | 정한 것 | 절 |
|---|---|---|
| 세션 id 전달 | 환경 변수 `PBRIDGE_SESSION` 하나 | 2.1 |
| Codex 가 띄운 MCP 서버 | 띄울 때 `-c mcp_servers={…}` 로 `PBRIDGE_SESSION` 을 넘김 | 2.2 |
| 세션 id 가 없는 요청 | 사용자의 요청으로 보고 허용 | 2.3 |
| 기록이 없는 세션 id | 제한이 없는 세션으로 보고 허용. 조상 목록에는 그 id 를 적음 | 2.3 |
| 저장 | 세션마다 `$PBRIDGE_HOME/sessions/<id>.json` 하나. 조상 목록 전체와 제한을 함께 적음 | 3 |
| 컴퓨터를 오갈 때 | 요청마다 `caller`(id · 조상 목록 · 제한)를 함께 보냄 | 4 |
| 제한 인자 | `--allow <기능,…>` 하나. 기능은 `message` · `run` · `exec` · `stop` 네 가지 | 5 |
| 확인하는 코드 | `src/session/permission.mjs` 의 `assertSessionAllowed` 하나 | 6 |
| 승인 요청 | 그 기능이 허용된 가장 가까운 조상. 없으면 사용자 | 7 |

## 2. 요청한 세션을 아는 방법

### 2.1 `PBRIDGE_SESSION`

세션을 띄우는 코드가 그 세션의 id 를 환경 변수 `PBRIDGE_SESSION` 에 넣습니다. `src/client/rpc.mjs` 는 이 값을 요청의 `session` 필드에 넣습니다. `session` 은 `params` 밖, `id` · `method` 와 같은 자리에 둡니다. CLI · MCP 서버 · 훅 · 감독 프로세스가 모두 `src/client/rpc.mjs` 로 보내므로 고치는 곳은 이 파일 하나입니다. 요청한 세션은 이 값으로만 압니다.

| 요청한 쪽 | `session` 에 들어가는 값 | 값이 오는 곳 |
|---|---|---|
| 카드 세션 안의 `pbridge` | 카드 세션 id | `src/card/supervisor.mjs` 가 넣은 `PBRIDGE_SESSION` |
| 헤드리스 워커(agy · cc · codex) 안의 `pbridge` | `peer_id` | `src/daemon/broker.mjs` 의 `spawnPeer` 가 워커 환경 변수에 넣은 값 |
| pane 워커 안의 `pbridge` | `peer_id` | `src/runtime/panes.mjs` 가 창의 명령에 넣은 `env PBRIDGE_SESSION=…`. Windows 는 `src/runtime/pane-host.mjs` 가 넣음 |
| 위 세 가지 세션이 띄운 MCP 서버 | 같은 값 | Claude Code 는 환경 변수를 넘김. Codex 는 넘기지 않으므로 2.2 의 인자로 넘김 |
| 사용자가 직접 연 Claude Code · Codex 의 셸 | `CLAUDE_CODE_SESSION_ID` 또는 `CODEX_THREAD_ID` | 그 CLI 가 셸에 넣는 값. 두 변수가 함께 있으면 어느 쪽이 요청했는지 알 수 없어 적지 않음 |
| 사용자가 직접 연 Codex 의 MCP 서버 | 없음 | 그 세션의 설정은 바꾸지 않음 |
| 사용자의 터미널, 옛 호출자 | 없음 | - |
| 다른 컴퓨터의 세션 | `caller` | 그 컴퓨터의 `pbridged` 가 적음(4절) |

`uk` 의 `UK_SESSION_ID` 는 읽지 않습니다. `vmq` 의 값도 읽지 않습니다.

`PBRIDGE_SESSION` 은 `SESSION_ENV_KEYS`(`src/runtime/session-env.mjs`)에 더합니다. 그러면 워커는 `pbridged` 가 갖고 있던 값을 물려받지 않고, 띄울 때 정한 값만 받습니다. `startDaemonDetached`(`src/client/rpc.mjs`)는 `pbridged` 에 넘기는 환경 변수에서 `PBRIDGE_SESSION` 을 지웁니다. 지우지 않으면 제한된 세션이 시작한 `pbridged` 와 그 자식이 모두 그 세션으로 판정됩니다. tmux 서버도 자기를 시작한 세션의 값을 갖고 있으므로, 창의 명령에 그 peer 의 값을 항상 적습니다.

### 2.2 Codex 에 넘기는 인자

Codex 는 MCP 서버에 정해진 환경 변수만 넘깁니다. `PBRIDGE_SESSION` 은 들어 있지 않아, 세션이 일부러 지우지 않아도 `spawn_peer` 같은 MCP 요청에서 값이 빠집니다. 그래서 `pbridge` 가 Codex 를 띄울 때 인자 두 개를 넘깁니다. 헤드리스 워커와 카드의 첫 턴 · 이어 가기 턴, pane 이 모두 해당합니다.

```
-c 'mcp_servers={"peer-bridge"={command="<등록된 command>",env={PBRIDGE_SESSION="<id>"}}}'
-c 'shell_environment_policy.set.PBRIDGE_SESSION="<id>"'
```

- 첫 인자에는 `codex mcp list --json` 이 내는 서버 가운데 `transport.type` 이 `stdio` 이고 `enabled` 인 것을 모두 적습니다. 이 명령은 세션과 같은 폴더 · 환경 변수 · `-p <profile>` 로 실행합니다. `peer-bridge` 만 고르지 않는 이유는 다른 MCP 서버도 `pbridge` 를 실행할 수 있기 때문입니다.
- 등록되지 않은 이름을 넣으면 Codex 가 `invalid transport` 로 끝납니다. 그래서 만든 인자를 붙여 `codex mcp list --json` 을 한 번 더 실행하고, 종료 코드가 0 일 때만 씁니다. 0 이 아니면 첫 인자 없이 띄우고, MCP 서버에 세션 id 를 넘기지 못했다고 stderr 에 적습니다. 두 번 실행하는 데 약 0.1초가 걸립니다.
- `command` 는 등록된 값을 그대로 적습니다. 서버가 프로젝트의 `.codex/config.toml` 에만 등록되어 있으면, 대화형 Codex 는 `command` 가 없는 인자를 받고 시작하지 못합니다(2026-12-26, codex-cli 0.180.0).
- 이 인자는 등록된 설정의 `env` · `env_vars` 와 합쳐집니다. `env_vars=["PBRIDGE_SESSION"]` 을 `-c` 로 넘기는 방법은 사용자가 적은 `env_vars` 배열을 없애므로 쓰지 않습니다.
- 둘째 인자는 사용자의 `shell_environment_policy` 가 `inherit = "none"` 이어도 셸 명령에 값을 넘깁니다.
- `~/.codex/config.toml` 과 `pbridge install codex` 가 쓰는 내용은 바꾸지 않습니다. 사용자가 직접 연 Codex 세션에는 영향이 없습니다.

### 2.3 세션 id 가 없거나 기록이 없는 요청

| 경우 | 처리 | 이유 |
|---|---|---|
| `session` 이 없음 | 사용자의 요청으로 보고 허용. 띄운 세션의 조상 목록은 빈 배열 | 사용자의 터미널과 옛 호출자가 이 경우임. 거절하면 1.1 의 1 과 어긋남 |
| `session` 의 id 에 기록이 없음 | 제한이 없는 세션으로 보고 허용. 띄운 세션의 조상 목록에 그 id 를 적음 | 사용자가 직접 연 세션은 항상 기록이 없음. 다른 `PBRIDGE_HOME` 에서 띄운 세션도 이 경우임 |
| `session` 의 id 가 끝난 세션임 | 기록에 적힌 제한을 그대로 적용 | 끝난 워커가 남긴 백그라운드 프로세스가 제한 없이 실행되지 않게 함. 그래서 끝난 세션의 기록을 바로 지우지 않음(3.1) |
| 기록 파일을 읽을 수 없음(JSON 이 아님) | 오류를 내고 실행하지 않음 | 제한이 있었는지 알 수 없음. 파일의 경로를 오류 메시지에 적음 |

기록이 없는 세션의 이름은 `peers` 표에서 그 `session_id` 로 찾고, 없으면 id 를 이름으로 씁니다.

### 2.4 고르지 않은 방법

| 방법 | 고르지 않은 이유 |
|---|---|
| `session` 이 없으면 거절 | 사용자의 터미널과 옛 호출자가 막힘 |
| 소켓 상대의 프로세스에서 세션 찾기 | `perl` 의 `getsockopt` 로 pid 를 읽고 `ps -Eww` 로 조상 프로세스의 시작 환경 변수를 읽으면, 값을 지우거나 바꾼 요청에서도 세션을 찾았음. 요청마다 약 0.25초가 걸리고 Node 문서에 없는 `socket._handle.fd` 를 써야 함. 제한된 세션은 셸에서 `codex exec` · `kill` 을 바로 실행할 수 있어(10절) 얻는 보호가 작음. 제한의 목적은 AI 가 맡지 않은 일을 실수로 하는 것을 막는 것임 |
| 세션마다 비밀 값을 주고 확인 | 같은 계정이라 다른 세션의 비밀 값을 읽을 수 있음. 비밀 값을 빼고 보낸 요청의 처리도 그대로 남음 |

## 3. 저장

`$PBRIDGE_HOME/sessions/<id>.json`(파일 0600, 폴더 0700)에 세션 하나를 적습니다. 카드와 peer 가 같은 형식을 씁니다. SQLite 의 `peers` 표나 카드 상태 파일에 나누지 않은 이유는, 카드가 데몬 없이 실행되고 `cards --json` 의 필드는 실행기 계약으로 정해져 있기 때문입니다.

```json
{
  "id": "peer_4f1c",
  "previousIds": [],
  "kind": "peer",
  "name": "codex:worker-2",
  "home": null,
  "parents": [
    { "id": "7d0e", "name": "agy:lead", "home": "<mini 의 home_id>" },
    { "id": "855d", "name": "cc:main", "home": null }
  ],
  "allow": ["message", "run"],
  "createdAt": "2026-12-26T09:00:00.000Z",
  "endedAt": null
}
```

| 필드 | 뜻 |
|---|---|
| `id` | peer 는 `peer_id`, 카드는 `sessionId` |
| `previousIds` | `card launch --resume` 으로 이어 온 이전 세션의 id. 관계를 비교할 때 `id` 와 같이 봄 |
| `parents` | 조상 목록. 앞이 가장 가까움. 띄운 세션을 모르면 빈 배열 |
| `home` | 그 세션이 실행되는 컴퓨터의 `home_id`(`remotes.json`). `null` 은 이 컴퓨터 |
| `allow` | 허용한 기능. `null` 이면 제한 없음. 빈 배열이면 보고와 질문만 됨 |
| `endedAt` | peer 가 끝난 시각. 카드는 카드 상태 파일의 `state` 로 알 수 있어 `null` 로 둠 |

- **조상 목록을 자손의 파일마다 적습니다.** 중간 세션이 끝나 기록이 지워져도, 그 컴퓨터와 연결이 끊겨도 관계와 제한을 판정할 수 있습니다.
- 파일은 세션의 프로세스를 띄우기 전에 씁니다. 임시 파일에 쓴 뒤 이름을 바꿉니다.
- `spawned_by`(peers 표)는 표시용 이름으로 남기고 권한 확인에 쓰지 않습니다. `params` 에 없으면 요청한 세션의 이름을 넣습니다.
- `peer.register` · `peer.heartbeat` 의 `params` 로는 이 파일을 바꿀 수 없습니다.
- id 는 파일 이름이 되므로 영문자 · 숫자 · `_` · `-` 64자 이하만 받습니다. `session` 이나 `caller` 의 id 가 다른 형식이면 `INVALID_PARAMS` 로 거절합니다.

### 3.1 상황마다의 동작

| 상황 | 동작 |
|---|---|
| `pbridged` 가 다시 시작함 | 파일이 남아 있어 그대로 이어짐. 이전 데몬의 헤드리스 워커는 지금처럼 `closed` 가 되고 기록에 `endedAt` 을 적음 |
| 연결이 끊김 | 띄운 쪽과 실행하는 쪽이 각자 가진 기록으로 판정함. 다시 연결한 뒤 맞출 것이 없음 |
| peer 가 끝남 | 기록에 `endedAt` 을 적음. `pbridged` 가 시작할 때 끝난 지 30일이 지난 기록을 지움. 자손의 기록에 있는 조상 목록은 그대로임 |
| 카드 세션이 끝남 | `--resume` 이 읽으므로 카드 상태 파일과 함께 남김 |
| 띄운 세션이 끝남 | 자손은 계속 실행되고 제한도 그대로임. 그 위의 조상은 계속 지시 · 중지 · 조회할 수 있음. 조상 목록을 다시 연결하지 않음 |
| `card launch --resume` | 새 id 로 기록하고, 이전 id 를 `previousIds` 에 더함. 조상은 이어 가기를 요청한 세션과 그 조상임. `--allow` 가 없으면 이전 제한을 유지하고, 있으면 그 값으로 바꿈. 두 경우 모두 요청한 세션의 제한과 교집합을 구함 |
| 이어 온 세션이 이전 자손을 중지함 | 자손의 `parents` 에는 이전 id 가 있고 요청한 세션의 `previousIds` 에 그 id 가 있어 허용됨 |
| 메인 세션이 바뀜 | 새 메인은 제한이 없으므로 모든 세션을 지시 · 중지할 수 있음. 제한된 세션은 새 메인이 보낸 메시지에 답할 수 있음(6.2). 먼저 말을 걸려면 `message` 가 있어야 함 |

## 4. 컴퓨터를 오갈 때

상대 컴퓨터에 보내는 요청에 `caller` 를 붙입니다. `session` 처럼 `params` 밖에 두며, 보내는 `pbridged` 가 `session` 의 id 와 그 기록으로 만듭니다. 로컬 소켓으로 받은 `caller` 는 버립니다.

```json
{ "id": 12, "request_key": "…", "method": "peer.spawn", "params": {},
  "caller": { "id": "7d0e", "previousIds": [], "name": "agy:lead", "home": "<보낸 쪽 home_id>",
              "parents": [{ "id": "855d", "name": "cc:main", "home": "<studio 의 home_id>" }], "allow": null } }
```

- 보내는 쪽은 `home` 의 `null` 을 자기 `home_id` 로 바꿉니다. 받는 쪽은 자기 `home_id` 를 `null` 로 바꿉니다. 그래서 Studio 메인 → mini 팀장 → Studio 작업 세션에서, 작업 세션의 조상 목록에 있는 메인이 Studio 의 로컬 세션으로 비교됩니다.
- `session` 이 없으면 `caller` 도 없고, 받는 쪽은 제한 없이 실행합니다. 기록이 없는 id 이면 `parents` 는 빈 배열이고 `allow` 는 `null` 입니다.
- 받는 쪽은 `caller` 를 믿습니다. 연결 키로 확인한 컴퓨터가 적은 값이고, 등록한 컴퓨터는 이 컴퓨터에서 모두 할 수 있기 때문입니다.
- **확인은 대상이 있는 컴퓨터에서 합니다.** 메시지는 받는 peer 가 있는 컴퓨터, 중지는 그 세션이 있는 컴퓨터, 띄우기와 명령 실행은 실행할 컴퓨터입니다. 자손의 조상 목록이 거기에 있습니다. 보내는 쪽은 `remote.call` 과 `remote.card_*` 를 확인하지 않고 넘깁니다.
- 24시간까지 보관하는 답장(`src/remote/computer.mjs`)에는 `caller` 도 함께 보관합니다.
- `pbridged` 가 스스로 보내는 자동 답장과 작업 완료 알림에는 `caller` 가 없습니다. 제한된 세션의 요청이 아니라 `pbridged` 가 결과를 전달하는 것이기 때문입니다.
- 다른 컴퓨터가 실행한 명령(k10 의 `exec.start`)이 다시 `pbridge` 를 부르면 그 컴퓨터에도 그 세션의 기록이 있어야 합니다. 그래서 `exec.start` 를 받은 쪽은 `caller` 를 `sessions/<id>.json` 으로 적고 명령의 환경 변수에 `PBRIDGE_SESSION` 을 넣습니다. 명령이 끝나면 그 세션의 다른 명령이 없을 때 `endedAt` 을 적습니다.

두 컴퓨터를 거치는 전송은 지금처럼 지원하지 않습니다(`REMOTE_RELAY_UNSUPPORTED`). A → B → C 로 띄웠고 A 와 C 가 서로 등록되어 있지 않으면, A 의 메인은 C 의 자손을 직접 중지할 수 없습니다. 권한이 없는 것이 아니라 연결이 없는 것입니다. B 의 세션에 맡기거나 A 와 C 를 등록합니다.

## 5. 제한을 정하는 인자

### 5.1 모양

```
pbridge spawn codex --name worker-2 --allow message,run
pbridge card launch --service codex --name review-1 --prompt-file task.md --allow none
```

- `--allow` 를 적지 않으면 띄우는 세션의 제한을 그대로 물려받습니다. 띄우는 세션에 제한이 없으면 새 세션에도 없습니다.
- `--allow none` 은 보고와 질문만 됩니다. `--allow all` 은 제한을 두지 않는다는 뜻이고, `--resume` 에서 이전 제한을 없앨 때 씁니다.
- 새 세션의 제한은 **적은 기능과 띄우는 세션의 기능의 교집합**입니다. 빠진 기능이 있으면 `card launch` 와 `spawn` 은 stderr 에 그 기능을 적고 세션을 띄웁니다. stdout 의 JSON 은 바꾸지 않습니다.
- 모르는 기능 이름은 거절합니다. `card launch` 는 종료 코드 2, `spawn` 은 1 입니다.
- MCP 의 `spawn_peer` 는 `allow: ["message", "run"]` 을 받고, 빈 배열이 `none` 입니다. workflow 의 `spawn` 항목도 같은 필드를 받습니다.
- 실행 중인 세션의 제한을 바꾸는 명령은 만들지 않습니다. 제한은 띄울 때 정한다는 결정(1.1 의 2)을 따른 것입니다.

### 5.2 기능

| 기능 | 명령 | 메서드 |
|---|---|---|
| `message` | `send` | `message.send` |
| `run` | `spawn` · `card launch` · `task delegate` · `task complete` · `workflow run` | `peer.spawn` · `card.launch` · `task.create` · `task.complete` · `workflow.run` · `contract` 나 `raw_body` 가 있는 `message.send` |
| `exec` | `remote exec`(k10) | `exec.start` |
| `stop` | `close` · `card stop` · `workflow cancel` · `daemon stop` | `peer.close` · `card.stop` · `workflow.cancel` · `daemon.shutdown` |

k9 의 `list` 와 `logs` 는 뺐습니다. 같은 계정의 세션은 `$PBRIDGE_HOME` 의 상태 파일과 로그를 파일로 읽을 수 있고, `pbridge cards` 도 데몬 없이 파일을 읽습니다. 막는다고 적어도 막히지 않으므로 조회는 모든 세션에 허용합니다.

## 6. 확인

### 6.1 확인하는 코드

`src/session/permission.mjs` 의 `assertSessionAllowed(caller, method, params, targets)` 하나가 판정합니다. 로컬 요청에도 같은 규칙이 걸립니다. 부르는 곳은 세 군데이고 판정은 모두 이 함수가 합니다.

| 부르는 곳 | 요청 |
|---|---|
| `src/daemon/server.mjs` 의 소켓 요청 처리 | 로컬 소켓으로 온 요청 |
| `src/remote/hub.mjs` 의 `_answer` | 다른 컴퓨터에서 온 요청. 지금의 `assertAllowed` 자리 |
| `src/card/cli.mjs` 의 로컬 `launch` · `stop` | 데몬을 거치지 않는 요청 |

`_dispatch` 안에 두지 않는 이유는 `_answer` 가 `card.*` 를 `_dispatch` 로 보내지 않고, `_dispatch` 를 부르기 전에 이름을 바꾸기 때문입니다.

### 6.2 판정 순서

`caller` 가 없거나 `caller.allow` 가 `null` 이면 바로 허용합니다. 나머지는 위에서부터 봅니다.

| 차례 | 조건 | 결과 |
|---|---|---|
| 1 | 항상 허용하는 메서드(아래) | 허용 |
| 2 | 그 메서드의 기능이 `caller.allow` 에 있음 | 허용 |
| 3 | 대상이 `caller` 의 자손이고, 기능이 `message` · `run` · `stop` 이며, 새 세션을 띄우는 요청이 아님 | 허용 |
| 4 | `message.send` 의 대상이 `caller` 의 조상이고 `contract` · `raw_body` 가 없음 | 허용(보고 · 질문) |
| 5 | `message.send` 의 대상이 `caller` 에게 메시지를 보낸 적이 있고(대상 컴퓨터의 `messages` 표에 그 행이 있음) `contract` · `raw_body` 가 없음 | 허용(답장) |
| 6 | `task.complete` 의 작업을 맡은 peer 가 `caller` 임 | 허용(보고) |
| 7 | `workflow.cancel` 의 workflow 를 `caller` 나 그 자손이 시작함 | 허용 |
| 8 | 그 밖 | `SESSION_NOT_ALLOWED` 로 거절. 실행하지 않음 |

- 대상과 `caller` 의 관계는 id 로 비교합니다. 대상의 `parents` 에 `caller` 의 `id` 나 `previousIds` 가 있으면 자손입니다. `caller` 의 `parents` 에 대상의 id 가 있으면 조상입니다. 대상이 peer 이면 `peer_id` 와 `session_id` 를 모두 대상의 id 로 봅니다. 사용자가 직접 연 세션은 조상 목록에 `session_id` 로 적히기 때문입니다.
- 항상 허용하는 메서드: `daemon.ping` · `daemon.status` · `peer.register` · `peer.heartbeat` · `peer.list` · `peer.resolve` · `message.poll` · `message.wait` · `channel.subscribe` · `monitor.*` · `task.get` · `task.list` · `task.wait` · `workflow.get` · `workflow.list` · `workflow.wait` · `logs.tail` · `remote.list` · `remote.call` · `remote.card_*` · `remote.exec_*`. `remote.call` 과 `remote.card_*` · `remote.exec_*` 는 상대 컴퓨터에서 확인합니다.
- 상대의 `pbridged` 만 보내는 메서드(`card.update` · `card.between_turns` · `card.settle` · `exec.read` · `exec.write` · `exec.keep` · `exec.stop` · `approval.notify` · `approval.closed`)는 세션의 요청이면 제한과 상관없이 `METHOD_NOT_FOUND` 로 거절합니다. `remote.call` 로도 보내지 않습니다. 목록의 원본은 `src/remote/hub.mjs` 의 `DAEMON_METHODS` 입니다.
- **두 표에 없는 메서드는 제한된 세션에서 거절합니다.** `remote.add` · `remote.remove` · `remote.map` · `card.log`(메뉴 막대 앱이 카드 로그를 읽는 요청)가 해당하고, 나중에 더한 메서드도 표에 적기 전에는 거절됩니다. 제한이 없는 세션에는 영향이 없습니다.
- 제한된 세션이 보낸 메시지의 `from` 은 그 세션의 이름으로 바꿉니다. 다른 세션의 이름으로 지시하는 메시지를 막습니다. 제한이 없는 세션의 `from` 은 지금처럼 적은 대로 둡니다.
- 거절 메시지는 다음과 같습니다. 기능이 없는 이유와 할 수 있는 일을 적습니다.

```
Error: [SESSION_NOT_ALLOWED] codex:worker-2 may not "run" (peer.spawn). This was set when agy:lead started it. Nothing ran. Report to agy:lead and ask it to do this.
```

### 6.3 `uk` 와 옛 호출자

- `uk` 가 실행하는 `pbridge card launch` 는 바꾸지 않습니다. `--allow` 를 적지 않으므로 `uk` 를 실행한 세션의 제한을 물려받습니다. 메인 세션에 제한이 없으면 카드 세션에도 없습니다.
- 관계를 보내지 않는 옛 호출자는 `session` 이 없는 요청입니다. 사용자의 요청으로 보고 지금처럼 실행합니다. 응답의 형식은 바뀌지 않습니다.
- `uk comment` 는 메인이 peer 일 때 `pbridge send` 를 실행합니다. 제한된 카드 세션 안에서 실행하면 그 카드의 요청입니다. 메인이 그 카드의 조상이면 항상 됩니다. 조상을 알 수 없는 메인에게 보내려면 카드의 `--allow` 에 `message` 를 넣습니다. 보내지 못해도 코멘트는 카드 파일에 남습니다.
- 다른 컴퓨터에서 실행되는 카드는 보드 명령을 `pbridge remote exec --home -- <uk 명령>` 으로 실행합니다(`docs/03-interface-spec.md` 5.7절). 어떤 명령이든 실행할 수 있는 기능이므로 보고로 보지 않고 `exec` 로 확인합니다. 그래서 이런 카드를 제한할 때는 `--allow` 에 `exec` 를 넣어야 보드에 코멘트를 쓸 수 있습니다. 그 명령 안에서 부른 `pbridge` 에는 카드의 제한이 그대로 적용됩니다(4절).
- `claude-peer` 가 여는 세션처럼 `pbridge` 가 띄우지 않은 세션은 `PBRIDGE_SESSION` 이 없습니다. 제한 없이 실행됩니다. 그 세션이 Claude Code 이면 셸의 `CLAUDE_CODE_SESSION_ID` 가 조상 목록에 적힙니다.

## 7. 승인 요청(k11)

`--allow` 옆에 `--ask <기능,…>` 를 더하고 기록에 `ask` 배열을 둡니다. `ask` 에 있는 기능은 거절하는 대신 승인을 기다립니다. 띄우는 세션과 새 세션의 값은 기능마다 더 좁은 쪽을 씁니다. 순서는 허용 · 승인 · 거절입니다. 띄우는 세션이 `ask` 인 기능을 새 세션에 `allow` 로 줄 수 없습니다. k14 가 `--allow` 를, k11 이 `--ask` 와 아래 내용을 구현했습니다. 명령 · 오류 코드 · RPC 는 `03-interface-spec.md` 8.7절에 있습니다.

| 항목 | 정한 것 |
|---|---|
| 기다리는 곳 | 확인을 한 컴퓨터(4절). 요청 하나를 `$PBRIDGE_HOME/approvals/<id>.json` 에 적음 |
| 알림을 받는 세션 | 조상 목록의 앞에서부터, 끝나지 않았고 그 기능이 허용되어 있으며 메시지를 받을 수 있는 첫 세션. `message.send` 로 요청 내용과 승인 명령을 보냄 |
| 띄운 세션이 끝났거나 연결이 없음 | 다음 조상으로 감 |
| 띄운 세션이 카드 세션임 | 카드 세션은 메시지를 받는 메서드가 없으므로 다음 조상으로 감 |
| 해당하는 조상이 없음 | 사용자. 조상 목록의 마지막 세션이 있던 컴퓨터에 OS 알림을 냄. 그 컴퓨터와 연결이 없거나 목록이 비었으면 확인을 한 컴퓨터에 냄 |
| 사용자가 답할 수 있는 때 | 항상. 조상에게 알렸어도 `pbridge approvals` 목록에 있고, 먼저 온 답을 씀 |
| 답할 수 있는 요청자 | 그 기능이 `allow` 인 세션이거나, `session` 이 없는 요청(사용자) |
| 답하기 전에 알림을 받은 조상이 끝남 | 알림을 다시 보내지 않음. 사용자가 답하거나, 시간이 지나면 거절 |

「답할 수 있는 요청자」 조건 하나로 자기 승인도 막힙니다. 승인이 필요한 세션은 그 기능이 `allow` 가 아니고, 그 자손도 1.1 의 3 에 따라 `allow` 를 가질 수 없습니다.

승인은 요청 하나에만 적용하고 한 번만 실행하는 것, 시간 초과를 거절로 처리하는 것, `card launch` 가 20초 안에 반환하는 것은 k11 카드의 조건을 그대로 따릅니다.

구현하면서 정한 것은 다음과 같습니다.

| 항목 | 정한 것 | 이유 |
|---|---|---|
| 승인된 요청을 실행하는 곳 | 기다리던 연결의 요청을 이어서 실행. 기록 파일을 읽어 실행하지 않음 | `pbridged` 가 다시 시작해도 승인 하나로 두 번 실행될 수 없음 |
| `card launch` | 감독 프로세스를 바로 띄우고, 감독 프로세스가 승인을 기다린 뒤 서비스를 시작 | launch 가 20초 안에 반환해야 함. 카드의 중지 · 상태 전달을 지금 방식 그대로 씀 |
| 기다리는 카드의 상태 | `unknown` 과 detail `waiting_for_approval` | 실행기 계약에서 다시 띄우지 않고 실행 중 수에 넣는 state 가 `unknown` 임 |
| 승인한 뒤의 확인 | 대상의 세션을 다시 찾아 요청할 때와 다르면 실행하지 않음 | 기다리는 동안 같은 이름의 다른 세션이 생길 수 있음 |
| 다른 컴퓨터에 알림 | 기다리는 컴퓨터가 `approval.notify` · `approval.closed` 를 보냄. 받은 쪽은 메모리에만 두고, 연결이 끊기면 지우고 다시 연결되면 다시 받음 | 기록이 한 곳에만 있음 |
| 승인 요청에 보여 주는 인자 | 모르는 인자도 모두 보여 줌. env 는 이름만. 다른 컴퓨터에서 실행하는 between-turns 명령과, 명령을 실행할 실제 폴더도 보여 줌 | 보지 못한 인자가 승인된 채 실행되지 않게 함 |

## 8. 실행으로 확인한 것

2026-12-26 에 Mac Studio(Darwin 27.3.0, Node v26.10.0)에서 시험용 MCP 서버와 소켓 서버로 확인했습니다. 사용자의 `pbridged` 와 `~/.codex/config.toml` 은 바꾸지 않았습니다.

| 확인한 것 | 결과 |
|---|---|
| Claude Code 2.1.358 의 Bash 와 MCP 서버에 `PBRIDGE_SESSION` 이 전달되는가 | 둘 다 전달됨 |
| Codex 0.177.4 의 셸 명령에 전달되는가 | 전달됨 |
| Codex 의 MCP 서버에 전달되는가 | 전달되지 않음. 그 서버가 받은 환경 변수는 9개였음 |
| Codex 의 MCP 서버에 `-c` 로 `env.PBRIDGE_SESSION` 을 넘김 | 로그인한 Codex 의 첫 턴과 `exec resume` 턴에서 전달됨 |
| 2.2 의 첫 인자를 서버 여러 개에 한 번에 넘김 | 사용자 설정 · `-p` 프로필 · 프로젝트의 `.codex/config.toml` 에 등록한 서버 세 개에 모두 전달됨. 이미 있던 `env` 와 `env_vars` 의 값도 유지됨 |
| `-c mcp_servers.<이름>.env_vars=[…]` 로 넘김 | 전달되지만 설정에 있던 `env_vars` 의 변수가 빠짐 |
| 등록되지 않은 이름을 `-c` 로 넘김 | Codex 가 `invalid transport` 로 끝남. `codex mcp list --json -c …` 도 같은 오류로 끝나므로 미리 확인할 수 있음 |
| `codex mcp list --json` 의 시간 | 0.03 ~ 0.05초. 프로필은 `codex -p <이름> mcp list` 로 포함됨 |
| `shell_environment_policy.inherit = "none"` 인 Codex 의 셸 | 값이 빠짐. 2.2 의 둘째 인자를 넘기면 전달됨 |
| `shell_environment_policy.include_only` 에 `PBRIDGE_SESSION` 이 없는 Codex 의 셸 | 둘째 인자를 넘겨도 빠짐(10절) |
| tmux 창 | 창의 명령에 `env PBRIDGE_SESSION=…` 를 넣으면 그 값이 전달됨. 넣지 않으면 tmux 서버를 시작한 세션의 값이 전달됨 |

실행하지 않은 것은 네 가지입니다.

- agy 의 셸 명령. agy 1.6.4 는 사용 한도 초과(429)로 턴이 실패했고, 턴 전에 띄운 자식 `node` 프로세스에 전달된 것까지만 확인했습니다.
- Windows 와 Linux 의 실제 CLI. 두 운영체제에서 실제 `claude` · `codex` · `agy` 로는 확인하지 않았고, 아래는 모두 대역으로 한 확인입니다. Linux 에서는 `claude` · `codex` 대역이 실행한 셸 명령에 전달된 것까지 확인했습니다. Windows 10 에서는 대역으로 띄운 카드에서 `--allow none` 의 거절과 `--ask exec` 의 승인 · 거절을 확인했습니다(2026-12-26, macOS 와 연결해 두 방향 모두). Windows 10 과 Linux 사이에서도 대역으로 `--allow none` 의 거절과 `--ask exec` · `--ask run` 의 승인 · 거절을 두 방향 모두 확인했습니다.
- pane 의 대화형 `codex`. 2.2 의 인자는 `codex exec` 로만 확인했습니다.
- 이름에 공백이나 `.` 이 든 MCP 서버. `codex mcp list` 가 인자를 받는 것까지 확인했고, 시험용 서버가 시작된 기록은 없었습니다.

## 9. 구현

### 9.1 파일별 변경 (k14)

| 파일 | 변경 |
|---|---|
| `src/session/store.mjs`(새 파일) | `sessions/<id>.json` 읽기 · 쓰기, `endedAt` 적기, 끝난 지 30일이 지난 peer 기록 지우기 |
| `src/session/caller.mjs`(새 파일) | 2절. 환경 변수에서 `session` 을 만드는 함수, `session` 의 id 로 `caller` 를 만드는 함수, 자손의 기록을 만드는 함수(조상 목록 이어 붙이기, 제한 교집합)와 `home` 변환 |
| `src/session/permission.mjs`(새 파일) | 5.2 와 6.2. 기능 표, 항상 허용하는 메서드, `--allow` 값 읽기, `assertSessionAllowed` |
| `src/remote/access.mjs` | 삭제. 메서드와 기능의 표는 `src/session/permission.mjs` 로 옮김. k10 이 더한 `exec` 항목도 함께 옮김 |
| `src/adapters/codex/session-args.mjs`(새 파일) | 2.2 의 인자 두 개를 만듦 |
| `src/runtime/workers.mjs` | `CodexExecWorker` 가 첫 턴과 이어 가기 턴에 2.2 의 인자를 넘김. pane 은 `src/daemon/broker.mjs` 가 넘김 |
| `src/runtime/session-env.mjs` | `SESSION_ENV_KEYS` 에 `PBRIDGE_SESSION` |
| `src/client/rpc.mjs` | `callRpc` 와 `subscribeStream` 의 요청에 `session`. `startDaemonDetached` 가 `PBRIDGE_SESSION` 을 지움. `stopDaemon` 은 `SESSION_NOT_ALLOWED` 이면 그 오류를 내고 끝남. 지금은 `daemon.shutdown` 의 오류를 버리고 5초 뒤 `pbridged.pid` 의 프로세스에 종료를 요청하므로, 고치지 않으면 거절해도 데몬이 멈춤 |
| `src/daemon/server.mjs` | 소켓 요청 처리에서 `session` 으로 `caller` 를 만들고 `assertSessionAllowed` 를 부름. `ctx.caller` 로 넘김. 로컬 소켓의 `caller` 는 버림 |
| `src/daemon/broker.mjs` | `spawnPeer` 가 `caller` 와 `allow` 로 기록을 쓰고 워커 환경 변수에 `PBRIDGE_SESSION` 을 넣음. peer 가 끝나면 기록에 `endedAt` 을 적음. 제한된 세션의 `from` 을 바꿈. `peer.list` 응답에 `parents` · `allow` |
| `src/orchestrator/workflows.mjs` | `runWorkflow` 가 `caller` 를 받아 참가자의 `spawnPeer` 에 넘김. 시작한 세션의 id 를 workflow 의 `spec` 에 둠 |
| `src/runtime/panes.mjs` · `src/runtime/pane-host.mjs` | 창의 명령과 spec 파일에 `PBRIDGE_SESSION` |
| `src/card/service.mjs` · `src/card/supervisor.mjs` | `launchCard` 가 기록을 쓰고, 감독 프로세스의 환경 변수에 `PBRIDGE_SESSION` 을 넣음. `--resume` 의 `previousIds` 와 제한 |
| `src/card/cli.mjs` · `src/remote/card-cli.mjs` | `--allow`. 로컬 `launch` · `stop` 에서 `assertSessionAllowed` 를 부름 |
| `src/remote/exchange.mjs` · `src/remote/computer.mjs` | 요청에 `caller` 를 넣고, 받은 `caller` 를 `onRequest` 에 넘김. 보관한 답장에도 `caller` |
| `src/remote/hub.mjs` | `mode()` 와 `remote.mode`, `_describe` 의 모드 항목, 구독의 모드 재확인을 지움. `_answer` 가 `caller` 의 `home` 을 바꾸고 `assertSessionAllowed` 를 부름 |
| `src/remote/registry.mjs` | `modes` · `accessOf` · `setAccess` 를 지움. 이미 있는 `remotes.json` 의 `modes` 는 읽지 않고 다음에 쓸 때 빠짐 |
| `src/remote/cards.mjs` | `assertOwnSessions` · `_isLaunchedBy` 를 지움. `card.launch` 에 `allow` 와 `caller` 를 넘김. `launchedBy` 는 between-turns 와 재연결에 쓰므로 남김 |
| `src/remote/execs.mjs`(k10) | `exec.start` 가 `caller` 의 기록을 적고, `CARD_ENV_KEYS` 옆에 `PBRIDGE_SESSION` 을 넣음 |
| `src/remote/cli.mjs` · `src/cli/main.mjs` | `remote mode` 와 도움말 줄, `mode=` 표시를 지움. `remote add` 의 안내문에서 모드 문장을 지움. `spawn --allow` |
| `src/mcp/server.mjs` | `spawn_peer` 에 `allow` |
| `docs/03-interface-spec.md` | 8.7절을 세션 권한으로 바꾸고, 5.6 · 5.7 · 6 · 8.1 · 8.2 · 8.4 · 8.6 의 모드 서술을 지움. 오류 표의 `REMOTE_NOT_ALLOWED` 를 `SESSION_NOT_ALLOWED` 로 바꿈 |
| `README.md` · `README.ko.md` · `skills/peer-bridge/SKILL.md` | `remote mode` 를 지우고 `--allow` 를 적음. 등록할 때 제한을 권하는 문장을 넣지 않음 |
| `tools/release-check.mjs` | 9.2 의 1 ~ 3 |

구현 순서는 `src/session/store.mjs` → `src/session/caller.mjs` → `src/session/permission.mjs` → 로컬 peer → 로컬 카드 → 원격 → `remote mode` 삭제입니다. 앞 단계의 출력을 실제로 실행해 확인한 뒤 다음 단계를 더합니다.

k10 은 `2da4bd0` 으로 `main` 에 들어 있습니다. 이 표의 k10 파일과 메서드 이름은 그 커밋에서 확인했습니다.

### 9.2 실제 실행으로 확인할 시나리오

모두 임시 `PBRIDGE_HOME` 과 `node bin/pbridge.mjs` 로 실행합니다. 두 컴퓨터가 필요한 시나리오는 한 Mac 의 `PBRIDGE_HOME` 두 개로 먼저 확인하고, 마지막에 Studio 와 mini 로 확인합니다.

| 번호 | 실행 | 기대 결과 |
|---|---|---|
| 1 | `--allow` 없이 띄운 워커가 `spawn` · `send` · `close` · `card launch` 를 실행 | 모두 됨. `sessions/` 에 조상 목록이 적힘 |
| 2 | `session` 없이 소켓에 직접 쓴 요청(옛 호출자). 기록이 없는 id 를 적은 요청 | 둘 다 됨. 응답이 기준 커밋과 같음. 뒤의 요청이 띄운 세션의 `parents` 에 그 id 가 있음 |
| 3 | `--allow none` 워커가 `spawn` · 다른 peer 의 `close` · 조상도 자손도 아닌 peer 에게 `send` · `card launch` · `card stop` · `daemon stop` 을 실행 | 여섯 가지 모두 `SESSION_NOT_ALLOWED`. 새 peer · 카드 · 메시지가 생기지 않고 데몬이 계속 실행됨. `assertSessionAllowed` 를 뺀 사본에서는 여섯 가지가 실행되는 것도 확인 |
| 4 | 3 의 워커가 백그라운드 프로세스를 남기고 `close` 로 끝난 뒤, 그 프로세스가 `spawn` 을 실행 | `SESSION_NOT_ALLOWED`. 기록에 `endedAt` 이 있음 |
| 5 | 3 의 워커가 자기를 띄운 세션에게 `send`, 맡은 작업을 `task complete` | 됨 |
| 6 | `--allow message,run` 세션이 `--allow all` 로 세션을 띄우고, 그 세션이 `close` 를 실행 | 새 기록의 `allow` 는 `message` · `run`. stderr 에 빠진 기능이 나옴. `close` 는 거절 |
| 7 | 6 의 부모가 자기 자손을 `close`, 자손이 아닌 peer 를 `close` | 앞은 됨, 뒤는 거절 |
| 8 | Studio 메인 → mini 팀장(`--allow run`) → Studio 작업 세션. 팀장이 작업 세션을 중지. 다른 Studio 세션도 중지 | 앞은 됨, 뒤는 거절. 작업 세션의 조상 목록에서 메인의 `home` 이 `null` |
| 9 | 8 의 작업 세션이 메인과 팀장에게 `send`. 메인이 작업 세션을 중지 | 모두 됨 |
| 10 | 8 에서 `pbridged` 두 개를 각각 다시 시작하고, `ssh` 연결을 끊었다 이은 뒤 카드로 띄운 세션에서 같은 요청 | 결과가 같음 |
| 11 | 팀장을 끝낸 뒤 메인이 작업 세션을 중지. 작업 세션이 새로 `spawn` | 앞은 됨. 뒤는 팀장이 있을 때와 같은 판정 |
| 12 | 제한된 카드를 `card launch --resume` 으로 이어 감. `--allow` 없이, `--allow all` 로 | 앞은 이전 제한 유지, 뒤는 제한 없음. 제한된 세션이 `--allow all` 로 이어 가면 그 세션의 제한이 남음 |
| 13 | Codex 의 헤드리스 워커 · 카드 · pane 에서 MCP `spawn_peer` 와 셸의 `pbridge spawn`. 이어 가기 턴에서도 실행. MCP 서버를 등록하지 않은 `CODEX_HOME` 으로도 띄움 | 모두 같은 조상으로 기록됨. 제한하면 모두 거절. 등록하지 않아도 Codex 가 정상으로 실행됨. 2.2 의 첫 인자를 뺀 사본에서는 MCP 요청의 조상이 비는 것도 확인 |
| 14 | `uk run` 으로 카드 세션을 띄우고 끝까지 실행 | 기준 커밋과 같음. `cards --json` 의 필드가 같음 |
| 15 | 제한된 세션이 `remote exec <이름>` 과 `remote exec --home` 으로 상대에서 `pbridge spawn` 을 실행 | `exec` 가 없으면 `exec.start` 거절. `exec` 만 있으면 명령은 실행되고 그 안의 `spawn` 은 거절 |
| 16 | `pbridge remote mode` | 알 수 없는 하위 명령 오류. `remote list --json` 에 `mode` · `allow` 가 없음 |

## 10. 막지 못하는 것

제한은 AI 세션이 맡지 않은 일을 `pbridge` 로 하는 것을 막습니다. 같은 사용자 계정으로 실행되는 프로그램을 격리하지는 않습니다. 모든 세션이 같은 계정으로 실행되므로 다음은 막지 못합니다.

1. `pbridge` 를 쓰지 않는 실행. 제한된 세션도 셸에서 `codex exec` · `claude --bg` · `kill` · `ssh` 를 실행할 수 있습니다. 이것을 막으려면 그 AI CLI 의 샌드박스나 도구 제한을 씁니다.
2. 다른 컴퓨터에 SSH 로 로그인해 실행한 `pbridge`. 그 컴퓨터에는 세션 id 가 없어 사용자의 요청으로 실행됩니다.
3. `PBRIDGE_SESSION` 을 지우거나 다른 id 로 바꾼 요청, `PBRIDGE_HOME` 을 바꿔 보낸 요청. 사용자의 요청이나 그 id 의 요청으로 실행됩니다. `pbridge approvals approve` 도 같으므로, 승인이 필요한 세션이 이 방법으로 자기 요청을 승인할 수 있습니다.
4. `sessions/*.json` · `peer-bridge` 의 코드 · `pbridged` 의 데이터베이스를 직접 고치는 것.
5. 조회. 다른 세션의 로그와 메시지를 읽을 수 있고, `message.poll` 로 다른 peer 의 메시지를 받을 수도 있습니다.
6. 말로 한 부탁. 제한된 세션이 조상에게 「대신 띄워 달라」고 보내면 조상이 그 요청을 따를 수 있습니다. 보고와 질문을 항상 허용하기로 한 결과입니다.
7. `PBRIDGE_SESSION` 을 넘기지 않는 설정. Codex 의 `shell_environment_policy.include_only` 에 이 이름이 없으면 셸에서 실행한 `pbridge` 는 사용자의 요청으로 실행됩니다. `include_only` 를 쓰면 `PBRIDGE_SESSION` 을 함께 적습니다. MCP 서버를 셸 스크립트나 다른 프로그램으로 감싸 환경 변수를 지우는 경우도 같습니다.
