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
| 신원을 빼거나 바꾼 요청 | 제한된 세션이 있는 컴퓨터에서는 요청한 프로세스와 그 조상 프로세스에서 세션 id 를 찾음 | 2.2 |
| 신원을 찾지 못한 요청 | 사용자의 요청으로 보고 허용 | 2.3 |
| 저장 | 세션마다 `$PBRIDGE_HOME/sessions/<id>.json` 하나. 조상 목록 전체와 제한을 함께 적음 | 3 |
| 컴퓨터를 오갈 때 | 요청마다 `caller`(id · 조상 목록 · 제한)를 함께 보냄 | 4 |
| 제한 인자 | `--allow <기능,…>` 하나. 기능은 `message` · `run` · `exec` · `stop` 네 가지 | 5 |
| 확인하는 코드 | `src/session/permission.mjs` 의 `assertSessionAllowed` 하나 | 6 |
| 승인 요청 | 그 기능이 허용된 가장 가까운 조상. 없으면 사용자 | 7 |

## 2. 요청한 세션을 아는 방법

### 2.1 세션이 적는 값

세션을 띄우는 코드가 그 세션의 id 를 환경 변수 `PBRIDGE_SESSION` 에 넣습니다. `src/client/rpc.mjs` 는 이 값을 요청의 `session` 필드에 넣습니다. `session` 은 `params` 밖, `id` · `method` 와 같은 자리에 둡니다. CLI · MCP 서버 · 훅 · 감독 프로세스가 모두 `src/client/rpc.mjs` 로 보내므로 고치는 곳은 이 파일 하나입니다.

| 요청한 쪽 | `session` 에 들어가는 값 | 값이 오는 곳 |
|---|---|---|
| 카드 세션 안의 `pbridge` | 카드 세션 id | `src/card/supervisor.mjs` 가 넣은 `PBRIDGE_SESSION` |
| 헤드리스 워커(agy · cc · codex) 안의 `pbridge` | `peer_id` | `src/daemon/broker.mjs` 의 `spawnPeer` 가 워커 환경 변수에 넣은 값 |
| pane 워커 안의 `pbridge` | `peer_id` | `src/runtime/panes.mjs` 가 창의 명령에 넣은 `env PBRIDGE_SESSION=…`. Windows 는 `src/runtime/pane-host.mjs` 가 넣음 |
| 위 세 가지 세션이 띄운 MCP 서버 | 같은 값. Codex 는 값이 없음 | Claude Code 는 환경 변수를 넘기고 Codex 는 넘기지 않음(8절). 없으면 2.2 로 찾음 |
| 사용자가 직접 연 Claude Code · Codex 의 셸 | `CLAUDE_CODE_SESSION_ID` 또는 `CODEX_THREAD_ID` | 그 CLI 가 셸에 넣는 값. 두 변수가 함께 있으면 어느 쪽이 요청했는지 알 수 없어 적지 않음 |
| 사용자의 터미널, `uk`, 옛 호출자 | 없음 | - |
| 다른 컴퓨터의 세션 | `caller` | 그 컴퓨터의 `pbridged` 가 적음(4절) |

`uk` 의 `UK_SESSION_ID` 는 읽지 않습니다. `vmq` 의 값도 읽지 않습니다.

`PBRIDGE_SESSION` 은 `SESSION_ENV_KEYS`(`src/runtime/session-env.mjs`)에 더합니다. 그러면 워커는 `pbridged` 가 갖고 있던 값을 물려받지 않고, 띄울 때 정한 값만 받습니다. `startDaemonDetached`(`src/client/rpc.mjs`)는 `pbridged` 에 넘기는 환경 변수에서 `PBRIDGE_SESSION` 을 지웁니다. 지우지 않으면 제한된 세션이 시작한 `pbridged` 와 그 자식이 모두 그 세션으로 판정됩니다.

### 2.2 프로세스에서 찾는 값

제한된 세션은 `PBRIDGE_SESSION` 을 지우거나 다른 id 로 바꿔 요청할 수 있습니다. 그래서 다음 조건 가운데 하나에 맞을 때 `pbridged` 가 요청한 프로세스에서 세션 id 를 직접 찾습니다.

- 이 컴퓨터의 `sessions/` 에 끝나지 않은 제한된 세션이 있고, 요청이 5.2 표의 기능에 해당한다.
- `session` 이 없고, 요청이 세션을 띄운다(`peer.spawn` · `workflow.run` · `card.launch`). 관계를 기록하려는 것이며, Codex 의 MCP 서버가 여기에 해당한다.

찾는 차례는 다음과 같습니다.

1. 소켓 상대의 pid 를 읽습니다. Node 에는 이 API 가 없어, 소켓의 fd 를 `/usr/bin/perl` 의 표준 입력으로 넘겨 `getsockopt` 를 부릅니다. macOS 는 `LOCAL_PEERPID`, Linux 는 `SO_PEERCRED` 입니다.
2. `ps -axo pid=,ppid=` 로 그 pid 의 조상 프로세스를 찾습니다. `pbridged` 자신의 pid 가 나오면 거기서 멈춥니다.
3. 조상 프로세스마다 시작할 때 받은 환경 변수에서 `PBRIDGE_SESSION` 을 읽습니다. macOS 는 `ps -Eww`, Linux 는 `/proc/<pid>/environ` 입니다. `ps -Eww` 의 출력에서 `ps -ww` 가 내는 인자 부분을 뺀 나머지만 읽습니다. 빼지 않으면 명령줄에 적힌 `PBRIDGE_SESSION=…` 를 환경 변수로 잘못 읽습니다.
4. 찾은 id 와 `session` 에 적힌 id 가운데 `sessions/` 에 기록이 있는 것을 모두 모읍니다. **제한은 모은 세션 전부의 교집합이고, 요청한 세션은 프로세스에서 찾은 것 가운데 가장 가까운 것입니다.** 프로세스에서 찾은 것이 없으면 `session` 의 값입니다.

프로세스가 시작할 때 받은 환경 변수는 그 프로세스가 자식에게 넘기는 값을 바꿔도 `ps -Eww` 에 그대로 남습니다. 그래서 세션이 셸에서 값을 지우거나 바꿔도 AI CLI 프로세스에 적힌 id 를 찾습니다. 결과는 연결마다 한 번 구해 그 연결의 다음 요청에도 씁니다.

데몬을 거치지 않는 `pbridge card launch` 와 `pbridge card stop`(이 컴퓨터의 카드)은 그 CLI 프로세스가 자기 pid 로 2 ~ 4 를 합니다.

### 2.3 찾지 못한 요청

| 경우 | 처리 | 이유 |
|---|---|---|
| 제한된 세션이 없는 컴퓨터 | 지금처럼 실행. 2.2 의 둘째 조건에 맞을 때만 관계를 기록하려고 프로세스를 찾고, 찾지 못하면 조상 목록을 비움 | 막을 것이 없음. 그 밖의 요청에 더 드는 시간은 `sessions/` 의 변경 시각을 읽는 것뿐임 |
| 제한된 세션이 있고, 조상 프로세스에 세션 id 가 없음 | 허용 | 사용자의 터미널 · `uk` · 옛 호출자가 이 경우임. 거절하면 1.1 의 1 과 어긋남 |
| 제한된 세션이 있고, 요청한 프로세스가 이미 끝남 | `SESSION_UNKNOWN` 으로 거절 | 요청을 쓰고 바로 끝나는 방법으로 확인을 피할 수 있음. 답을 받을 프로세스가 없으므로 정상 호출자는 해당하지 않음 |
| `perl` · `ps` 를 실행하지 못했거나 Windows | `session` 의 값만 씀 | 도구가 없다고 사용자의 요청까지 막지 않음 |

환경 변수를 지우고, 이어서 부모 프로세스에서도 분리한 프로세스는 찾지 못해 허용됩니다. 이것은 막지 못하는 것에 들어갑니다(10절).

### 2.4 고르지 않은 방법

| 방법 | 고르지 않은 이유 |
|---|---|
| `session` 이 없으면 거절 | 사용자의 터미널과 옛 호출자가 막힘 |
| 세션마다 비밀 값을 주고 확인 | 같은 계정이라 다른 세션의 비밀 값을 읽을 수 있음. 비밀 값을 빼고 보낸 요청의 처리도 그대로 남음 |
| `lsof` 로 소켓 상대 찾기 | 8절에서 프로세스 약 2,300개인 Mac 에서 한 번에 98 ~ 3,005 ms 걸렸음. `getsockopt` 는 3 ~ 7 ms 였음 |
| 세션의 pid 를 기록해 조상 프로세스와 비교 | Codex 헤드리스 워커는 턴마다 프로세스가 바뀌고, 데몬이 다시 시작하면 다시 맞춰야 함. 시작 환경 변수는 프로세스에 붙어 있어 갱신할 것이 없음 |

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
  "createdAt": "2026-12-26T09:00:00.000Z"
}
```

| 필드 | 뜻 |
|---|---|
| `id` | peer 는 `peer_id`, 카드는 `sessionId` |
| `previousIds` | `card launch --resume` 으로 이어 온 이전 세션의 id. 관계를 비교할 때 `id` 와 같이 봄 |
| `parents` | 조상 목록. 앞이 가장 가까움. 띄운 세션을 모르면 빈 배열 |
| `home` | 그 세션이 실행되는 컴퓨터의 `home_id`(`remotes.json`). `null` 은 이 컴퓨터 |
| `allow` | 허용한 기능. `null` 이면 제한 없음. 빈 배열이면 보고와 질문만 됨 |

- **조상 목록을 자손의 파일마다 적습니다.** 중간 세션이 끝나 기록이 없어져도, 그 컴퓨터와 연결이 끊겨도 관계와 제한을 판정할 수 있습니다.
- 파일은 세션의 프로세스를 띄우기 전에 씁니다. 임시 파일에 쓴 뒤 이름을 바꿉니다.
- `spawned_by`(peers 표)는 표시용 이름으로 남기고 권한 확인에 쓰지 않습니다. `params` 에 없으면 요청한 세션의 이름을 넣습니다.
- `peer.register` · `peer.heartbeat` 의 `params` 로는 이 파일을 바꿀 수 없습니다.

### 3.1 상황마다의 동작

| 상황 | 동작 |
|---|---|
| `pbridged` 가 다시 시작함 | 파일이 남아 있어 그대로 이어짐. 이전 데몬의 헤드리스 워커는 지금처럼 `closed` 가 되고 기록도 지움 |
| 연결이 끊김 | 띄운 쪽과 실행하는 쪽이 각자 가진 기록으로 판정함. 다시 연결한 뒤 맞출 것이 없음 |
| peer 가 끝남 | 기록을 지움. 자손의 기록에는 그대로 남음 |
| 카드 세션이 끝남 | `--resume` 이 읽으므로 카드 상태 파일과 함께 남김. 끝난 카드의 제한은 2.2 의 「끝나지 않은 제한된 세션」에 넣지 않음 |
| 띄운 세션이 끝남 | 자손은 계속 실행되고 제한도 그대로임. 그 위의 조상은 계속 지시 · 중지 · 조회할 수 있음. 조상 목록을 다시 연결하지 않음 |
| `card launch --resume` | 새 id 로 기록하고, 이전 id 를 `previousIds` 에 더함. 조상은 이어 가기를 요청한 세션과 그 조상임. `--allow` 가 없으면 이전 제한을 유지하고, 있으면 그 값으로 바꿈. 두 경우 모두 요청한 세션의 제한과 교집합을 구함 |
| 이어 온 세션이 이전 자손을 중지함 | 자손의 `parents` 에는 이전 id 가 있고 요청한 세션의 `previousIds` 에 그 id 가 있어 허용됨 |
| 메인 세션이 바뀜 | 새 메인은 제한이 없으므로 모든 세션을 지시 · 중지할 수 있음. 제한된 세션은 새 메인이 보낸 메시지에 답할 수 있음(6.2). 먼저 말을 걸려면 `message` 가 있어야 함 |

## 4. 컴퓨터를 오갈 때

상대 컴퓨터에 보내는 요청에 `caller` 를 붙입니다. `session` 처럼 `params` 밖에 두며, 보내는 `pbridged` 가 2절의 결과로 만듭니다. 로컬 소켓으로 받은 `caller` 는 버립니다.

```json
{ "id": 12, "request_key": "…", "method": "peer.spawn", "params": {},
  "caller": { "id": "7d0e", "previousIds": [], "name": "agy:lead", "home": "<보낸 쪽 home_id>",
              "parents": [{ "id": "855d", "name": "cc:main", "home": "<studio 의 home_id>" }], "allow": null } }
```

- 보내는 쪽은 `home` 의 `null` 을 자기 `home_id` 로 바꿉니다. 받는 쪽은 자기 `home_id` 를 `null` 로 바꿉니다. 그래서 Studio 메인 → mini 팀장 → Studio 작업 세션에서, 작업 세션의 조상 목록에 있는 메인이 Studio 의 로컬 세션으로 비교됩니다.
- 요청한 세션을 모르면 `caller` 가 없고, 받는 쪽은 제한 없이 실행합니다.
- 받는 쪽은 `caller` 를 믿습니다. 연결 키로 확인한 컴퓨터가 적은 값이고, 등록한 컴퓨터는 이 컴퓨터에서 모두 할 수 있기 때문입니다.
- **확인은 대상이 있는 컴퓨터에서 합니다.** 메시지는 받는 peer 가 있는 컴퓨터, 중지는 그 세션이 있는 컴퓨터, 띄우기와 명령 실행은 실행할 컴퓨터입니다. 자손의 조상 목록이 거기에 있습니다. 보내는 쪽은 `remote.call` 과 `remote.card_*` 를 확인하지 않고 넘깁니다.
- 24시간까지 보관하는 답장(`src/remote/computer.mjs`)에는 `caller` 도 함께 보관합니다.
- `pbridged` 가 스스로 보내는 자동 답장과 작업 완료 알림에는 `caller` 가 없습니다. 제한된 세션의 요청이 아니라 `pbridged` 가 결과를 전달하는 것이기 때문입니다.
- 다른 컴퓨터가 실행한 명령(k10 의 `exec.start`)이 다시 `pbridge` 를 부르면 그 컴퓨터에서 세션을 찾아야 합니다. 그래서 `exec.start` 를 받은 쪽은 `caller` 를 `sessions/<id>.json` 으로 적고 명령의 환경 변수에 `PBRIDGE_SESSION` 을 넣습니다. 명령이 끝나면 그 세션의 다른 명령이 없을 때 기록을 지웁니다.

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
- 항상 허용하는 메서드: `daemon.ping` · `daemon.status` · `peer.register` · `peer.heartbeat` · `peer.list` · `peer.resolve` · `message.poll` · `message.wait` · `channel.subscribe` · `monitor.*` · `task.get` · `task.list` · `task.wait` · `workflow.get` · `workflow.list` · `workflow.wait` · `logs.tail` · `card.log` · `remote.list` · `remote.call` · `remote.card_*` · `remote.exec_*`, 그리고 이미 띄운 것을 이어 가는 `card.update` · `card.between_turns` · `card.settle` · `exec.read` · `exec.write` · `exec.keep` · `exec.stop`. `remote.call` 과 `remote.card_*` · `remote.exec_*` 는 상대 컴퓨터에서 확인합니다.
- **두 표에 없는 메서드는 제한된 세션에서 거절합니다.** `remote.add` · `remote.remove` · `remote.map` 이 해당하고, 나중에 더한 메서드도 표에 적기 전에는 거절됩니다. 제한이 없는 세션에는 영향이 없습니다.
- 제한된 세션이 보낸 메시지의 `from` 은 그 세션의 이름으로 바꿉니다. 다른 세션의 이름으로 지시하는 메시지를 막습니다. 제한이 없는 세션의 `from` 은 지금처럼 적은 대로 둡니다.
- 거절 메시지는 다음과 같습니다. 기능이 없는 이유와 할 수 있는 일을 적습니다.

```
Error: [SESSION_NOT_ALLOWED] codex:worker-2 may not "run" (peer.spawn). This was set when agy:lead started it. Nothing ran. Report to agy:lead and ask it to do this.
```

### 6.3 `uk` 와 옛 호출자

- `uk` 가 실행하는 `pbridge card launch` 는 바꾸지 않습니다. `--allow` 를 적지 않으므로 `uk` 를 실행한 세션의 제한을 물려받습니다. 메인 세션에 제한이 없으면 카드 세션에도 없습니다.
- 관계를 보내지 않는 옛 호출자는 `session` 이 없는 요청입니다. 제한된 세션이 없는 컴퓨터에서는 확인이 없고, 있는 컴퓨터에서는 조상 프로세스에 제한된 세션이 없으면 허용됩니다. 응답의 형식은 바뀌지 않습니다.
- `uk comment` 는 메인이 peer 일 때 `pbridge send` 를 실행합니다. 제한된 카드 세션 안에서 실행하면 그 카드의 요청입니다. 메인이 그 카드의 조상이면 항상 됩니다. 조상을 알 수 없는 메인에게 보내려면 카드의 `--allow` 에 `message` 를 넣습니다. 보내지 못해도 코멘트는 카드 파일에 남습니다.
- `claude-peer` 가 여는 세션처럼 `pbridge` 가 띄우지 않은 세션은 `PBRIDGE_SESSION` 이 없습니다. 제한 없이 실행되고, 조상 목록에는 적히지 않습니다.

## 7. 승인 요청(k11)

`--allow` 옆에 `--ask <기능,…>` 를 더하고 기록에 `ask` 배열을 둡니다. `ask` 에 있는 기능은 거절하는 대신 승인을 기다립니다. 띄우는 세션과 새 세션의 값은 기능마다 더 좁은 쪽을 씁니다. 순서는 허용 · 승인 · 거절입니다. 띄우는 세션이 `ask` 인 기능을 새 세션에 `allow` 로 줄 수 없습니다. k14 는 `--allow` 만 구현하고, k11 이 `--ask` 와 아래 내용을 구현합니다.

| 항목 | 정한 것 |
|---|---|
| 기다리는 곳 | 확인을 한 컴퓨터(4절). 요청 하나를 `$PBRIDGE_HOME/approvals/<id>.json` 에 적음 |
| 알림을 받는 세션 | 조상 목록의 앞에서부터, 끝나지 않았고 그 기능이 허용되어 있으며 메시지를 받을 수 있는 첫 세션. `message.send` 로 요청 내용과 승인 명령을 보냄 |
| 띄운 세션이 끝났거나 연결이 없음 | 다음 조상으로 감 |
| 띄운 세션이 카드 세션임 | 카드 세션은 메시지를 받는 메서드가 없으므로 다음 조상으로 감 |
| 해당하는 조상이 없음 | 사용자. 조상 목록의 마지막 세션이 있던 컴퓨터에 OS 알림을 냄. 그 컴퓨터와 연결이 없거나 목록이 비었으면 확인을 한 컴퓨터에 냄 |
| 사용자가 답할 수 있는 때 | 항상. 조상에게 알렸어도 `pbridge approvals` 목록에 있고, 먼저 온 답을 씀 |
| 답할 수 있는 요청자 | 그 기능이 `allow` 인 세션이거나, 세션을 찾지 못한 요청(사용자) |
| 답하기 전에 알림을 받은 조상이 끝남 | 알림을 다시 보내지 않음. 사용자가 답하거나, 시간이 지나면 거절 |

「답할 수 있는 요청자」 조건 하나로 자기 승인도 막힙니다. 승인이 필요한 세션은 그 기능이 `allow` 가 아니고, 그 자손도 1.1 의 3 에 따라 `allow` 를 가질 수 없습니다.

승인은 요청 하나에만 적용하고 한 번만 실행하는 것, 시간 초과를 거절로 처리하는 것, `card launch` 가 20초 안에 반환하는 것은 k11 카드의 조건을 그대로 따릅니다.

## 8. 실행으로 확인한 것

2026-12-26 에 Mac Studio(Darwin 27.3.0, Node v26.10.0)에서 시험용 소켓 서버로 확인했습니다. 사용자의 `pbridged` 는 쓰지 않았습니다. 확인하는 동안 load average 는 약 16 ~ 19, 프로세스는 약 2,300개였습니다.

| 확인한 것 | 결과 |
|---|---|
| Codex 0.177.4 의 셸 명령에 `PBRIDGE_SESSION` 이 전달되는가 | 전달됨 |
| Codex 가 띄운 MCP 서버에 전달되는가 | 전달되지 않음. 그 서버가 받은 환경 변수는 9개였음 |
| Claude Code 2.1.358 의 Bash 와 MCP 서버에 전달되는가 | 둘 다 전달됨 |
| 환경 변수가 없는 Codex MCP 서버의 요청에서 세션을 찾는가 | 찾음. `codex exec` 프로세스의 시작 환경 변수에서 읽음 |
| Claude Code 의 Bash 가 `env -i` 로 환경 변수를 모두 지우고 보낸 요청에서 찾는가 | 찾음. `claude` 프로세스의 시작 환경 변수에서 읽음 |
| 다른 id(`main`)로 바꿔 보낸 요청 | `main` 과 원래 id 를 모두 찾음. 교집합으로 판정하므로 원래 제한이 적용됨 |
| 명령줄에만 `PBRIDGE_SESSION=…` 를 적은 요청 | 찾지 않음. 인자 부분을 빼지 않은 첫 시험에서는 잘못 찾았음 |
| 환경 변수를 지우고 부모에서도 분리한 프로세스 | **찾지 못함.** 10절의 막지 못하는 것 |
| 요청을 쓰고 바로 끝난 프로세스 | 5번 중 5번 pid 를 읽지 못함. 2.3 에서 거절로 정한 이유 |
| tmux 창 | 창의 명령에 `env PBRIDGE_SESSION=…` 를 넣으면 가장 가까운 id 로 찾음. 넣지 않으면 tmux 서버를 시작한 세션의 id 가 나옴 |
| 상대 pid 읽기(`perl`) | 3 ~ 7 ms |
| 조상 프로세스와 환경 변수 읽기(`ps` 세 번) | 237 ~ 281 ms. 두 요청이 겹쳤을 때 559 · 574 ms |
| 기록 파일 1,000개 읽기 | 중앙값 23 ms(로컬 디스크). 폴더의 변경 시각이 그대로면 다시 읽지 않음 |
| Codex 의 `workspace-write` 샌드박스 안의 `ps` | `operation not permitted`. 이 안에서 실행한 `pbridge` 는 `session` 의 값만 씀 |
| `/bin/sleep` 처럼 macOS 가 보호하는 실행 파일 | `ps -Eww` 에 환경 변수가 나오지 않음. `claude` · `codex` · `agy` · `node` 는 나옴 |

구현할 때 지킬 것이 두 가지 나왔습니다.

- `spawn` 의 `stdio` 에 소켓 객체를 넘기면 Node 가 그 소켓의 읽기를 멈춰, 같은 연결의 다음 요청을 받지 못했습니다. fd 번호(`socket._handle.fd`)를 넘기면 계속 받습니다. `_handle` 은 Node 문서에 없는 속성이므로 값이 없으면 `session` 만 씁니다.
- `/usr/bin/perl` 이 없는 Linux 배포판이 있습니다. 이때도 `session` 만 씁니다.

실행하지 않은 것은 세 가지입니다. Linux 의 `SO_PEERCRED` 와 `/proc/<pid>/environ`, Windows 전체, agy 의 셸 명령입니다. agy 1.6.4 는 사용 한도 초과(429)로 턴이 실패했고, 턴 전에 띄운 자식 `node` 프로세스에 `PBRIDGE_SESSION` 이 전달된 것까지만 확인했습니다. Linux 는 `.github/workflows/ci.yml` 이 `npm run release:check` 를 실행하므로 9.2 의 확인을 `tools/release-check.mjs` 에 넣어 CI 에서 확인합니다.

## 9. 구현

### 9.1 파일별 변경 (k14)

| 파일 | 변경 |
|---|---|
| `src/session/store.mjs`(새 파일) | `sessions/<id>.json` 읽기 · 쓰기 · 지우기, 끝나지 않은 제한된 세션의 목록(폴더 변경 시각이 같으면 앞의 결과를 씀) |
| `src/session/caller.mjs`(새 파일) | 2절. `session` 과 pid 로 요청한 세션을 찾음. 자손의 기록을 만드는 함수(조상 목록 이어 붙이기, 제한 교집합)와 `home` 변환 |
| `src/session/permission.mjs`(새 파일) | 5.2 와 6.2. 기능 표, 항상 허용하는 메서드, `--allow` 값 읽기, `assertSessionAllowed` |
| `src/remote/access.mjs` | 삭제. 메서드와 기능의 표는 `src/session/permission.mjs` 로 옮김. k10 이 더한 `exec` 항목도 함께 옮김 |
| `src/runtime/processes.mjs` | 소켓 상대의 pid, 조상 프로세스, 프로세스의 시작 환경 변수를 읽는 함수 세 개 |
| `src/runtime/session-env.mjs` | `SESSION_ENV_KEYS` 에 `PBRIDGE_SESSION` |
| `src/client/rpc.mjs` | `callRpc` 와 `subscribeStream` 의 요청에 `session`. `startDaemonDetached` 가 `PBRIDGE_SESSION` 을 지움. `stopDaemon` 은 `SESSION_NOT_ALLOWED` · `SESSION_UNKNOWN` 이면 그 오류를 내고 끝남. 지금은 `daemon.shutdown` 의 오류를 버리고 5초 뒤 `pbridged.pid` 의 프로세스에 종료를 요청하므로, 고치지 않으면 거절해도 데몬이 멈춤 |
| `src/daemon/server.mjs` | 소켓 요청 처리에서 세션을 찾고 `assertSessionAllowed` 를 부름. `ctx.caller` 로 넘김. 로컬 소켓의 `caller` 는 버림 |
| `src/daemon/broker.mjs` | `spawnPeer` 가 `caller` 와 `allow` 로 기록을 쓰고 워커 환경 변수에 `PBRIDGE_SESSION` 을 넣음. peer 가 끝나면 기록을 지움. 제한된 세션의 `from` 을 바꿈. `peer.list` 응답에 `parents` · `allow` |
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
| `src/mcp/server.mjs` | `spawn_peer` 에 `allow`. 등록한 peer 의 세션 id 를 `session` 으로 보냄 |
| `docs/03-interface-spec.md` | 8.7절을 세션 권한으로 바꾸고, 5.6 · 5.7 · 6 · 8.1 · 8.2 · 8.4 · 8.6 의 모드 서술을 지움. 오류 표의 `REMOTE_NOT_ALLOWED` 를 `SESSION_NOT_ALLOWED` · `SESSION_UNKNOWN` 으로 바꿈 |
| `README.md` · `README.ko.md` · `skills/peer-bridge/SKILL.md` | `remote mode` 를 지우고 `--allow` 를 적음. 등록할 때 제한을 권하는 문장을 넣지 않음 |
| `tools/release-check.mjs` | 9.2 의 1 ~ 4 |

구현 순서는 `src/runtime/processes.mjs` → `src/session/store.mjs` → `src/session/caller.mjs` → `src/session/permission.mjs` → 로컬 peer → 로컬 카드 → 원격 → `remote mode` 삭제입니다. 앞 단계의 출력을 실제로 실행해 확인한 뒤 다음 단계를 더합니다.

k14 는 k10 을 합친 뒤에 시작합니다. 두 카드가 `src/remote/access.mjs` · `src/remote/hub.mjs` · `src/remote/cli.mjs` · `src/remote/exchange.mjs` 를 함께 고칩니다.

### 9.2 실제 실행으로 확인할 시나리오

모두 임시 `PBRIDGE_HOME` 과 `node bin/pbridge.mjs` 로 실행합니다. 두 컴퓨터가 필요한 시나리오는 한 Mac 의 `PBRIDGE_HOME` 두 개로 먼저 확인하고, 마지막에 Studio 와 mini 로 확인합니다.

| 번호 | 실행 | 기대 결과 |
|---|---|---|
| 1 | `--allow` 없이 띄운 워커가 `spawn` · `send` · `close` · `card launch` 를 실행 | 모두 됨. `sessions/` 에 조상 목록이 적힘. `ps` · `perl` 을 실행하지 않음 |
| 2 | `session` 없이 소켓에 직접 쓴 요청(옛 호출자). 제한된 세션이 있을 때와 없을 때 | 둘 다 됨. 응답이 기준 커밋과 같음 |
| 3 | `--allow none` 워커가 `spawn` · 다른 peer 의 `close` · 조상도 자손도 아닌 peer 에게 `send` · `card launch` · `card stop` · `daemon stop` 을 실행 | 여섯 가지 모두 `SESSION_NOT_ALLOWED`. 새 peer · 카드 · 메시지가 생기지 않고 데몬이 계속 실행됨. `assertSessionAllowed` 를 뺀 사본에서는 여섯 가지가 실행되는 것도 확인 |
| 4 | 3 의 워커가 `env -u PBRIDGE_SESSION`, `env -i`, `PBRIDGE_SESSION=<메인 id>` 로 바꿔 `spawn`. 요청을 쓰고 바로 끝나는 프로세스로도 보냄 | 앞의 세 가지는 `SESSION_NOT_ALLOWED`, 마지막은 `SESSION_UNKNOWN`. 프로세스 확인을 끄면 이 시나리오가 실패하는 것도 확인 |
| 5 | 3 의 워커가 자기를 띄운 세션에게 `send`, 맡은 작업을 `task complete` | 됨 |
| 6 | `--allow message,run` 세션이 `--allow all` 로 세션을 띄우고, 그 세션이 `close` 를 실행 | 새 기록의 `allow` 는 `message` · `run`. stderr 에 빠진 기능이 나옴. `close` 는 거절 |
| 7 | 6 의 부모가 자기 자손을 `close`, 자손이 아닌 peer 를 `close` | 앞은 됨, 뒤는 거절 |
| 8 | Studio 메인 → mini 팀장(`--allow run`) → Studio 작업 세션. 팀장이 작업 세션을 중지. 다른 Studio 세션도 중지 | 앞은 됨, 뒤는 거절. 작업 세션의 조상 목록에서 메인의 `home` 이 `null` |
| 9 | 8 의 작업 세션이 메인과 팀장에게 `send`. 메인이 작업 세션을 중지 | 모두 됨 |
| 10 | 8 에서 `pbridged` 두 개를 각각 다시 시작하고, `ssh` 연결을 끊었다 이은 뒤 카드로 띄운 세션에서 같은 요청 | 결과가 같음 |
| 11 | 팀장을 끝낸 뒤 메인이 작업 세션을 중지. 작업 세션이 새로 `spawn` | 앞은 됨. 뒤는 팀장이 있을 때와 같은 판정 |
| 12 | 제한된 카드를 `card launch --resume` 으로 이어 감. `--allow` 없이, `--allow all` 로 | 앞은 이전 제한 유지, 뒤는 제한 없음. 제한된 세션이 `--allow all` 로 이어 가면 그 세션의 제한이 남음 |
| 13 | Codex 카드의 MCP `spawn_peer`, 셸의 `pbridge spawn` | 둘 다 같은 조상으로 기록됨. 제한하면 둘 다 거절 |
| 14 | `uk run` 으로 카드 세션을 띄우고 끝까지 실행 | 기준 커밋과 같음. `cards --json` 의 필드가 같음 |
| 15 | 제한된 세션이 `remote exec` 로 상대에서 `pbridge spawn` 을 실행 | `exec` 가 없으면 `exec.start` 거절. `exec` 만 있으면 명령은 실행되고 그 안의 `spawn` 은 거절 |
| 16 | `pbridge remote mode` | 알 수 없는 하위 명령 오류. `remote list --json` 에 `mode` · `allow` 가 없음 |

## 10. 막지 못하는 것

제한은 AI 세션이 맡지 않은 일을 `pbridge` 로 하는 것을 막습니다. 같은 사용자 계정으로 실행되는 프로그램을 격리하지는 않습니다. 모든 세션이 같은 계정으로 실행되므로 다음은 막지 못합니다.

1. `pbridge` 를 쓰지 않는 실행. 제한된 세션도 셸에서 `codex exec` · `claude --bg` · `kill` · `ssh` 를 실행할 수 있습니다. 이것을 막으려면 그 AI CLI 의 샌드박스나 도구 제한을 씁니다.
2. 다른 컴퓨터에 SSH 로 로그인해 실행한 `pbridge`. 그 컴퓨터에는 세션 id 가 없어 사용자의 요청으로 실행됩니다.
3. 환경 변수를 지우고 부모 프로세스에서도 분리한 뒤 보낸 요청(8절에서 확인). 두 가지를 일부러 함께 해야 합니다.
4. `sessions/*.json` · `peer-bridge` 의 코드 · `pbridged` 의 데이터베이스를 직접 고치는 것.
5. 조회. 다른 세션의 로그와 메시지를 읽을 수 있고, `message.poll` 로 다른 peer 의 메시지를 받을 수도 있습니다.
6. 말로 한 부탁. 제한된 세션이 조상에게 「대신 띄워 달라」고 보내면 조상이 그 요청을 따를 수 있습니다. 보고와 질문을 항상 허용하기로 한 결과입니다.
7. Windows 에서, 그리고 `perl` 이나 `ps` 를 실행할 수 없는 컴퓨터에서 `PBRIDGE_SESSION` 을 지우고 보낸 요청.
