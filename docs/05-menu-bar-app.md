# 05. 메뉴 막대 앱의 화면과 구조

`pbridged` 를 macOS 메뉴 막대에서 보고 제어하는 앱의 설계입니다. 2026-12-26 에 썼고 기준 커밋은 `2da4bd0`(`pbridge remote exec` 이 들어온 커밋)입니다. 화면은 2026-12-26 에 사용자가 시안을 보고 골랐고(1절), 앱은 k18 에서 구현했습니다(`apps/macos/`).

- 시안: [`design/menu-bar-app.html`](design/menu-bar-app.html). 브라우저로 열고 위쪽에서 안 · 밝기 · 언어를 바꿉니다.
- 화면 이미지: [`design/menu-bar-app/`](design/menu-bar-app/) 의 8장. 이름은 `<안>-<밝기>-<언어>.webp` 입니다.

## 1. 정한 것

2026-12-26 에 사용자가 1번과 2번을 권장안대로 골랐습니다. 3번은 앱이 끝난 뒤에 정합니다.

1. **화면 배치.** 시안 A 의 패널에 시안 B 의 세션 창을 더합니다. 패널에는 답을 기다리는 것 · 컴퓨터 · 조직도 · 사용량이 있고, 「모두 보기」 를 누르면 전체 세션을 표로 보는 창이 열립니다. 로그 창과 연결 창은 시안 A 대로입니다. 시안 B 의 메뉴와 나머지 네 페이지(내 답을 기다림 · 컴퓨터 · 사용량 · 로그)는 만들지 않습니다.
2. **SSH 비밀번호 입력.** 앱의 입력 창에서 받아 `SSH_ASKPASS` 로 `ssh` 에만 넘기고 저장하지 않습니다.
3. **배포.** 정하지 않았습니다.

고를 때 본 선택지는 다음과 같습니다.

| 번호 | 정할 것 | 권장 | 다른 선택지 |
|---|---|---|---|
| 1 | 화면 배치 | **A. 패널.** 아이콘을 누르면 요청 · 세션 · 컴퓨터 · 사용량이 한 패널에 나옵니다. 승인은 2번 눌러 끝나고 만들 화면이 적습니다 | B. 메뉴와 창. 세션이 보통 13개보다 많으면 표가 있는 창이 낫습니다 |
| 2 | SSH 비밀번호 입력 | **앱의 입력 창.** `ssh` 가 `SSH_ASKPASS` 로 앱에 든 작은 프로그램을 실행하고, 그 프로그램은 받은 값을 `ssh` 에만 넘기고 저장하지 않습니다 | 터미널을 열어 `ssh` 가 직접 묻게 합니다. 앱은 비밀번호를 전혀 다루지 않지만, 연결 과정이 창 두 개로 나뉩니다 |
| 3 | 배포 | **개인 Homebrew tap** 과 GitHub Releases | `homebrew/cask` 는 지금 등재 조건에 맞지 않습니다(7.2) |

13개는 시안에서 계산했습니다. 높이 900pt 화면에서 메뉴 막대와 패널의 다른 부분을 빼면 539pt 이고, 세션 한 줄은 41pt 입니다.

## 2. 화면

두 안이 같은 문구 · 같은 상태 이름 · 같은 연결 단계를 씁니다. 다른 것은 배치입니다.

### 2.1 메뉴 막대 아이콘

메뉴 막대 아이콘은 한 가지 색(template image)이라 모양과 숫자로 구분합니다. 여러 조건이 맞으면 표의 위쪽 것을 냅니다.

| 상태 | 조건 | 모양 |
|---|---|---|
| 멈춤 | 소켓에 연결하지 못함, 또는 `pbridge` 가 없음 | 사선을 그은 다리 |
| 기다리는 것 있음 | 승인 요청 + `display_state: needs_input` + 확인하지 않은 `failed` 카드가 1개 이상 | 다리와 개수 |
| 연결 끊김 | `disconnected` 가 10초 넘게 이어지거나 `rejected` 인 컴퓨터가 있음. 사용자가 직접 끊은 컴퓨터는 세지 않음 | 가운데가 빈 다리 |
| 정상 | 그 밖 | 다리 |

### 2.2 세션 조직도

[`04-session-permissions.md`](04-session-permissions.md)(k13)를 따릅니다. 조상 목록(`parents`)의 첫 항목이 띄운 세션이고, 앱은 그것으로 트리를 그립니다. 컴퓨터는 트리를 나누는 기준이 아니라 줄마다 적는 값입니다. 한 조직도가 두 컴퓨터를 여러 번 오갈 수 있기 때문입니다. 띄운 세션이 목록에 없으면 맨 위 줄에 둡니다.

- 연결이 끊긴 컴퓨터의 세션은 「확인 안 됨」 과 마지막으로 알던 상태 · 시각을 냅니다.
- 중지 버튼은 `can_close` 가 참인 peer 와 카드 세션에만 있습니다. 사용자가 직접 연 세션에는 없습니다.
- 세션을 중지해도 그 세션이 띄운 세션은 계속 실행됩니다. 확인 창에서 함께 중지하도록 고를 수 있고, 앱은 세션마다 중지를 한 번씩 요청합니다.
- `pbridged` 를 중지하면 `has_worker` 가 참인 세션은 끝나고 카드 세션은 계속 실행됩니다. 확인 창이 두 가지를 이름으로 보여 줍니다.

### 2.3 승인 요청(k11)

요청한 세션, 실행할 컴퓨터 · 폴더 · 명령 또는 프롬프트, 띄운 세션, 자동으로 거절될 때까지 남은 시간을 보여 줍니다. 버튼은 승인과 거절 두 개이고 그 요청 하나에만 적용됩니다. k13 의 설계에서 요청은 조상 세션에 먼저 알려도 사용자가 항상 답할 수 있고, 먼저 온 답을 씁니다. 다른 곳에서 이미 답했으면 목록에서 빠집니다.

### 2.4 컴퓨터 연결 단계

상태는 네 가지입니다. 확인 필요(사용자가 고르거나 승인할 것이 있음) · 진행 중 · 됨 · 실패. 상대 컴퓨터를 바꾸는 일은 「확인 필요」 에서 바꿀 내용을 보여 준 뒤에 합니다. 시안에는 단계마다 실패를 한 가지씩 그렸습니다. k17 의 원인 전체는 다음과 같습니다.

| 단계 | 원인 | 다음 행동 |
|---|---|---|
| 컴퓨터 찾기 | 응답 없음 | 상대에서 원격 로그인을 켜는 방법, 주소 입력, 다시 시도 |
| SSH 로그인 | 호스트 키가 바뀜 | 경고. 다시 설치한 경우에만 `ssh-keygen -R <주소>` |
| SSH 로그인 | 로그인 거절 | 계정 이름과 비밀번호 다시 입력, 「다음 사용자의 접근을 허용」 확인 |
| pbridge 설치 | Node.js 가 없거나 22.13 미만 | 상대에서 실행할 설치 명령, 다시 시도 |
| pbridge 설치 | 판이 맞지 않음 | 두 컴퓨터의 판을 보여 주고 낮은 쪽을 올리는 명령 |
| AI 로그인 확인 | 로그인 안 됨 | 로그인 명령, 다시 시도, 그 AI 없이 계속 |
| 등록과 시험 | 이름이 이미 쓰임(`REMOTE_NAME_TAKEN`) | 다른 이름 입력 |

원격 로그인은 상대 Mac 에서만 켤 수 있습니다. 위치는 시스템 설정 → 일반 → 공유 → 원격 로그인입니다. 「원격 로그인」 과 「다음 사용자의 접근을 허용」 은 macOS 27.3 의 `Sharing.appex` 에 있는 표기입니다.

## 3. 앱과 pbridge 의 경계

앱은 화면만 갖습니다. 상태의 판정과 규칙은 `pbridged` 와 `pbridge` 명령에 두고, 앱에 필요한데 없는 것은 그쪽에 더합니다. 앱을 끄거나 앱이 죽어도 `pbridged` 와 세션은 계속 실행됩니다.

### 3.1 앱이 쓰는 것

| 화면 | 쓰는 것 |
|---|---|
| `pbridged` 상태 | 소켓의 `daemon.ping`(`protocol_version` 이 1 인지) · `daemon.status`(`started_at` · `version`) |
| 세션 목록 · 조직도 | `monitor.subscribe` · `monitor.snapshot`. `include_cards: true` 이면 카드 세션과 `failed_cards` 가 함께 나옴 |
| 다른 컴퓨터의 세션 | 같은 메서드를 `remote.call` 로 상대에 부름 |
| 컴퓨터 목록 | `remote.list`(`state` · `last_connected_at` · `last_error` · `next_retry_at` · `can_dial`) |
| 연결 · 연결 끊기 · 등록 해제 | `remote.connect` · `remote.disconnect` · `remote.remove`. 끊은 상태는 `remotes.json` 에 있어 데몬이 다시 시작해도 유지됨 |
| 승인 요청 | `monitor.snapshot` 의 `approvals`, 답은 `approval.answer`. 실행할 것은 `request_text` 를 줄이지 않고 보여 줌. 어느 세션의 요청인지는 `caller_id` 로 맞춤 |
| 세션 중지 | peer 는 `peer.close`, 카드 세션은 `card.stop`. 다른 컴퓨터의 세션이면 `remote.call` 로 부름 |
| 로그 | 카드 세션은 `card.log`(바이트 위치부터 이어 읽음), peer 는 `logs.tail`, `pbridged` 는 `pbridged.log` 파일 |
| 터미널에서 열기 | `monitor.snapshot` 의 `open_command`. `is_open_command_registered` 가 `false` 일 때만 실행하고, 세션이 스스로 등록한 명령이면 복사만 함 |
| 시작 · 중지 | `pbridge daemon start` · `pbridge daemon stop` |
| 실패한 카드 | 이어서 실행은 `pbridge card launch --resume <id>`, 숨기기는 `pbridge card archive <id>` |
| AI 사용량 | `pbridge usage --json`(3.3) |
| 연결 창 | `pbridge remote find --json` · `pbridge remote setup … --step <단계> --json` |

읽기는 소켓으로 합니다. `pbridge remote list` 같은 `pbridge remote` 명령은 `pbridged` 가 없으면 띄우므로(`src/remote/cli.mjs` 의 `startDaemonDetached`), 화면을 새로 고치는 데 쓰면 사용자가 중지한 `pbridged` 가 다시 실행됩니다. `pbridged` 가 멈춰 있을 때는 데몬 없이 되는 `pbridge cards --json` 만 부릅니다.

### 3.2 앱을 만들며 pbridged 에 더한 것

형식은 [`03-interface-spec.md`](03-interface-spec.md) 에 있습니다.

| 이름 | 하는 일 |
|---|---|
| `remote.updated` · `card.updated` 이벤트 | 연결 상태와 카드 세션이 바뀌면 `monitor.subscribe` 로 알림 |
| `remote.connect` · `remote.disconnect`, `remote.list` 의 `next_retry_at` | 연결을 끊고 잇기, 다음 재시도 시각 |
| `monitor.snapshot` 의 `include_cards` · `failed_cards` · `open_command` · `is_open_command_registered` | 카드 세션을 같은 목록으로 읽기, 세션을 여는 명령 |
| `card.log` | 다른 컴퓨터의 카드 로그도 `remote.call` 로 이어 읽기 |
| `approval.list` 의 `request_text` · `caller_id` | 승인하면 실행될 것을 `pbridged` 가 글로 적음, 요청한 세션의 id |
| `pbridge usage` | AI 사용량 |

연결 도우미는 사용자의 확인(지문, 설치, 이름)이 필요하면 그 단계에서 끝나고, 앱이 확인을 받은 뒤 `next` 의 인자를 붙여 다시 실행합니다. `next` 의 명령은 화면에 보여 주기만 하고 앱이 실행하지 않습니다.

### 3.3 AI 사용량

| AI | 읽을 곳 | 확인한 것 |
|---|---|---|
| Antigravity | `pbridge doctor --json --runtime agy` 의 `details.groups[].buckets[]` | `window`(`5h` · `weekly`) · `remaining_fraction` · `reset_time` 이 나옴 |
| Codex | 세션 파일(`~/.codex/sessions/**/*.jsonl`)의 마지막 `rate_limits` | `used_percent` · `window_minutes` · `resets_at` 이 있음. 마지막으로 Codex 를 쓴 때의 값임 |
| Claude Code | `claude -p "/usage"` 의 출력 | `Current week (all models): 51% used` 같은 문장으로 나옴. JSON 이 아니라 판이 바뀌면 읽지 못할 수 있음. `claude auth status --json` 에는 사용량이 없음 |

세 AI 를 읽는 코드는 앱이 아니라 `pbridge usage`(`src/runtime/usage.mjs`)에 있습니다. 읽지 못한 AI 는 0% 로 적지 않고 「확인 못 함」 으로 냅니다. 패널을 열 때 마지막 값이 5분보다 오래됐으면 다시 읽고, 그동안 마지막 값과 확인한 시각을 보여 줍니다.

## 4. 상태 갱신

1. 소켓에 연결해 `daemon.ping` 으로 `protocol_version` 을 확인합니다.
2. 연결 하나를 열어 `monitor.subscribe` 를 부르고 닫지 않습니다. 응답의 `snapshot` 이 첫 화면입니다. 인자는 `include_host: false`, `include_cards: true` 입니다.
3. `connected` 인 컴퓨터마다 연결을 하나 더 열어 `remote.call` 로 상대의 `monitor.subscribe` 를 부릅니다.
4. 이벤트에는 바뀐 값이 없고 바뀐 것의 id 나 이름(`peer_id` · `session_id` · `approval_id` · `remote`)만 있습니다. 0.3초 동안 온 이벤트를 모아 `monitor.snapshot` 을 한 번 부릅니다.
5. 사용자가 직접 연 세션은 `include_host: true` 일 때만 나오고, 이벤트도 없습니다. 이 조회는 34개 세션이 있는 이 Mac 에서 2.9 ~ 4.2초 걸렸습니다(`pbridge tui --once --json` 세 번, Node.js 시작 시간 포함). 그래서 패널이나 세션 창이 열려 있는 동안에만 10초마다 부릅니다.
6. 연결이 닫히면 「멈춤」 으로 바꾸고 1초부터 두 배씩, 최대 10초 간격으로 다시 연결합니다. 앱이 `pbridged` 를 저절로 띄우지는 않습니다.

10초 · 0.3초 · 5분은 재지 않고 정한 값입니다.

## 5. pbridge 를 찾고 실행하기

Finder 나 로그인 항목으로 연 앱은 터미널의 `PATH` 를 받지 않습니다. 이 Mac 의 `pbridge` 는 nvm 폴더에 있고, 로그인 셸(`zsh -lc`)에서는 찾지 못했고 대화형 로그인 셸(`zsh -ilc`)에서는 찾았습니다.

1. 사용자가 설정에서 고른 경로. 고른 것이 있으면 아래 두 가지는 보지 않습니다
2. 대화형 로그인 셸의 `command -v pbridge`. 사용자가 터미널에서 쓰는 것과 같은 것입니다. 셸 시작 파일이 입력을 기다릴 수 있으므로 stdin 을 `/dev/null` 로 하고 5초 뒤 끝냅니다
3. `/opt/homebrew/bin/pbridge` · `/usr/local/bin/pbridge` · `~/.local/bin/pbridge`

찾은 `pbridge` 가 0.12.0 보다 낮으면 업데이트 명령을 보여 줍니다. 찾지 못했는데 `pbridged` 가 실행 중이면 소켓으로 하는 일은 계속 되고, 명령이 필요한 버튼은 꺼지며 그 이유를 패널에 적습니다.

- **`pbridged` 는 그 셸의 환경 변수로 시작합니다.** 앱의 짧은 `PATH` 로 시작하면 `pbridged` 가 띄운 AI 도 그 `PATH` 를 물려받아 `npm` · `git` 등을 찾지 못합니다.
- `pbridge` 의 첫 줄이 `env node` 이므로 `pbridge` 와 같은 폴더의 `node` 도 `PATH` 에 있어야 합니다.
- 앱은 App Sandbox 를 켜지 않습니다. 켜면 `~/.peer-bridge` 의 소켓에 연결하거나 사용자의 `pbridge` 를 실행할 수 없습니다. 그래서 Mac App Store 로는 배포하지 않습니다.

## 6. 저장소 안의 위치

- 앱은 `apps/macos/` 에 둡니다. Windows 앱이 생기면 `apps/windows/` 입니다.
- Xcode 프로젝트 하나와 대상 두 개(앱, `SSH_ASKPASS` 용 프로그램)이고 외부 Swift 패키지는 쓰지 않습니다. 최소 버전은 macOS 14 입니다(`SettingsLink` 가 14 부터입니다).
- 빌드 결과물은 `~/Library/Developer/Xcode/DerivedData` 에 두고, `xcuserdata/` 를 `.gitignore` 에 더합니다.
- `package.json` 의 `files` 에 `apps/` 와 `docs/` 가 없어 npm 패키지에 들어가지 않습니다. `apps/macos/Sources/probe.swift` 를 만들고 `npm pack --dry-run --json` 을 실행했을 때 파일 77개 가운데 `apps/` · `docs/` 는 0개였습니다. 이 확인은 `tools/release-check.mjs` 에 있습니다.

## 7. 배포

### 7.1 필요한 것

| 단계 | 필요한 것 | 이 Mac 의 상태 | 누가 |
|---|---|---|---|
| 빌드 | Xcode | 27.3 | k18 |
| 서명 | Developer ID Application 인증서, hardened runtime | 키체인에 인증서가 있음. 이 인증서로 서명해 보지는 않았음 | 사용자가 인증서 사용을 승인 |
| 공증 | `xcrun notarytool` 과 Apple 계정의 인증 정보 | `notarytool` 은 있음. 인증 정보를 주지 않고 부르면 `Must provide credentials` 로 끝남 | 사용자가 `xcrun notarytool store-credentials` 를 실행 |
| 공증 결과 붙이기 | `xcrun stapler` | 있음 | 배포 작업 |
| 올리기 | GitHub Releases 의 `.zip` | 저장소 있음 | 사용자가 승인 |
| Homebrew | cask 파일이 있는 tap 저장소 | `hwanyong/homebrew-tap` 은 없음 | 사용자가 저장소를 만들거나 만드는 것을 승인 |

### 7.2 Homebrew cask

`homebrew/cask` 의 자동 검사는 GitHub 저장소에 star 75개 · fork 30개 · watcher 30개 가운데 하나를 요구합니다(이 Mac 의 Homebrew 7.0.22 `utils/shared_audits.rb`). 2026-12-26 의 peer-bridge 는 star 1개, fork 0개, watcher 0개입니다. 그래서 개인 tap 으로 배포합니다. 설치 명령은 `brew install --cask hwanyong/tap/<이름>` 이 됩니다. 업데이트도 `brew upgrade` 로 하고 앱 안에 업데이트 기능을 두지 않습니다.

## 8. 확인한 것과 추정

### 8.1 실행하거나 파일을 읽어 확인한 것

실행한 코드는 `5e967d1` 입니다. 시험 데몬은 임시 `PBRIDGE_HOME` 과 임시 `HOME` 으로 띄웠고 사용자의 `pbridged` 는 쓰지 않았습니다. 환경은 macOS 27.3, Swift 6.4.4, Node.js 26.10.0 입니다.

| 확인한 것 | 결과 |
|---|---|
| Swift 의 `NWConnection` 으로 `broker.sock` 에 연결해 구독 | 외부 패키지 없이 됨. `peer.updated` 를 받았고, `pbridge daemon stop` 때 연결이 닫힌 것을 알았음 |
| `MenuBarExtra`(`.window`) · `Window` · `Settings` · 트리 `List` · `Gauge` · `SecureField` · `SMAppService` | macOS 14 를 대상으로 타입 검사를 통과함. 실행하지는 않았음 |
| `remote.call` 로 상대의 `monitor.subscribe` | 상대에서 등록한 peer 의 `peer.updated` 가 이쪽 연결로 옴 |
| 연결 상태가 바뀔 때의 이벤트 | 오지 않음. `remote.list` 의 값만 `connected` → `stopped` → `connecting` → `connected` 로 바뀜 |
| 중지된 상대에 `pbridge daemon status --on` 을 보냄 | 상대의 `pbridged` 가 다시 뜨고 연결됨. 「지금 시도」 는 이것으로 할 수 있음 |
| 카드 세션이 시작하고 끝날 때의 이벤트 | 오지 않음 |
| `pbridged` 가 멈춘 상태의 `pbridge cards --json --all` | 카드가 나옴 |
| 최소 환경 변수에서 `exec "$SHELL" -lc 'exec pbridge --version'` | 이 Mac 에서는 종료 코드 127(`command not found: pbridge`). `pbridge remote add` 가 상대에서 쓰는 것과 같은 모양이므로, 상대가 nvm 으로 설치한 `pbridge` 를 쓰면 등록이 실패할 수 있음(k17 에서 확인할 것). 상대 컴퓨터에서 확인하지는 않았음 |
| `SSH_ASKPASS_REQUIRE=force` | 터미널 없이 실행한 `ssh-keygen` 이 지정한 프로그램을 불러 암호를 받음. `ssh` 의 비밀번호 로그인으로는 확인하지 않았음 |
| Bonjour `_ssh._tcp` | `dns-sd -B` 가 같은 네트워크의 SSH 서비스를 찾음 |
| 시안의 글자 | 두 안 × 두 모드 × 두 언어를 폭 1440 으로 열어 잘림 0건, 겹침 0건, 명암비 4.5 미만 0건. 일부러 깬 페이지에서는 잘림과 겹침이 모두 검출됨 |

### 8.2 앱을 실행해 확인한 것

2026-12-26 에 Mac mini(macOS 27.3)에서 앱을 열어 확인했습니다. 상대 컴퓨터는 같은 Mac 의 다른 `HOME` · `PBRIDGE_HOME` 과 임시 `sshd`(127.0.0.1:2222)이고, AI 는 정한 글을 내는 대역입니다.

| 확인한 것 | 결과 |
|---|---|
| 패널 | 한국어 · 영어, 밝은 모드 · 어두운 모드로 나옴. 확인 창은 패널 안에 나오므로 패널이 닫히지 않음 |
| 승인 요청 | 승인하면 상대에서 명령이 실행되고, 거절하면 `SESSION_APPROVAL_DENIED` 로 끝남 |
| 세션 제어 | 중지, 실패한 카드 이어서 실행, 다른 컴퓨터의 카드 로그 읽기 |
| 컴퓨터 제어 | 연결 끊기 · 연결 · 등록 해제(두 컴퓨터에서 지워짐) |
| `pbridged` 중지 · 시작 | 멈추면 「멈춤」 과 계속 실행되는 카드 세션이 나오고, 시작하면 다시 연결됨 |
| 상대의 `sshd` 종료 | 「연결 끊김」 과 남은 재시도 시간이 나오고, 그 컴퓨터의 세션은 「확인 안 됨」. `sshd` 를 켜고 「지금 시도」 를 누르면 연결됨 |
| 연결 창 | 원격 로그인 꺼짐, 틀린 비밀번호, 지문 확인, 비밀번호로 키 추가, 등록, AI 로그인 안 됨. 입력한 비밀번호는 시험 폴더와 앱의 설정 파일에 남지 않음 |
| `pbridge` 없음 · 0.11.11 | 각각 찾는 버튼과 업데이트 명령이 나옴 |
| 앱을 강제로 끝냄 | `pbridged` 와 카드 세션은 계속 실행됨 |

### 8.3 확인하지 않은 것

- 알림과 「로그인할 때 열기」. 켜면 Mac 의 알림 권한과 로그인 항목이 바뀌므로 켜지 않았습니다.
- 「터미널에서 열기」 가 여는 터미널 창과 상대 컴퓨터에 pbridge 를 새로 설치하는 단계(시험에서는 이미 설치되어 있었음).
- 실제 네트워크의 Bonjour 검색. 시험에서는 `dns-sd` 의 대역을 썼습니다. macOS 가 로컬 네트워크 권한을 물을 것으로 추정하고 `Info.plist` 에 `NSLocalNetworkUsageDescription` 과 `NSBonjourServices` 를 넣었습니다.
- 실제 AI 계정의 사용량이 패널에 나오는 것. 시험에서는 정한 값을 썼습니다.
- GitHub Actions 의 macOS 실행 환경에 이 앱을 빌드할 Xcode 가 있는지.
