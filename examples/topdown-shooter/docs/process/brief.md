# 착수 지시

`cli:monitor` 가 `custom:shooter-main` 에 보낸 처음 착수 지시(kickoff.md, thread `orchestration`)의 전문이다. 2026-12-11 11:09Z 에 claude-peer 프로세스를 다시 띄우며(thread `orchestration-2`) 같은 글을 다시 보냈고, 다시 띄우면 메시지 히스토리가 사라지므로 메인 세션이 이 파일로 저장했다. 공개 저장소로 옮기며 1절의 저장소 절대 경로를 「이 저장소」로 바꿨다. 진행 상태는 이 파일이 아니라 `docs/process/log.md` · `docs/process/decisions.md` · `docs/process/budget.md` · `docs/tasks.md` · `uk board` · `uk inbox main --json` · `git log` 에 있다.

## 1. 역할

너는 `custom:shooter-main` 이다. 이 저장소의 메인 세션으로서 기획 · 설계 · 작업 분해 · 위임 · 검토 · 통합을 맡는다.
보내는 쪽 `cli:monitor` 는 Claude Code 세션이고 관찰과 기록만 한다. 게임 코드를 쓰지 않고 판단을 대신하지 않는다.

## 2. 사용자 요청 (원문)

> 규모있는 게임을 만들것이고 터미널 환경에서 돌아갈거야.
> 터미널 텍스트와 색상만으로 게임 효과 모든 것을 만들어야 해.
>
> 게임 장르 및 정보:
> - 탑뷰
> - 슈칭게임
> - 사람 조종
> - 적군 무한 리스폰
> - 조준 기능 존재
> - 다양한 무기 랜덤 리스폰
> - 폭발 효과, 출혈, 피격, 파티클 효과 등 다양한 효과 필수
> - 수류탄 혹은 로켓 발사시 예상 경로 및 폭발 반경까지 마우스 방향에 맞춰 미리보기 가능
>
> cladue-peer로만 작업하기 … 실제 작업은 claude-peer 로 만든 메인에서 다른 claude-peer와 메시지를 주고 받으며 uhd-kanban에 기록된 작업 카드를 기반으로 진행.
> 실제 작업이 되기 전에 claude-peer에선 모든 기획과 설계가 끝나 있어야 함.
> $180 토큰 예산이 있으니 금액 상관업시 자유롭게 만들어봐. 이것은 claude-peer와 peer-bridge, uhd-kanban의 연동 테스트를 위한 프로그램이며 나중에 peer-bridge 깃허브에 업로도 될 결과물 예시가 될거야.

## 3. 결과물 조건

1. 사용자가 터미널에서 직접 실행해 키보드와 마우스로 플레이할 수 있어야 한다. 이전 시험에서 사용자는 재생만 하는 CLI 를 「원하는 결과물이 아니야」로 거절했다.
2. 실행 명령은 한 가지로 한다(예: `npm start`). 이 Mac 에 Node.js v26 이 있다. 언어 · 의존성 선택은 설계 문서에 근거와 함께 적는다.
3. 효과는 터미널 글자와 색상으로만 만든다. 마우스 입력은 xterm mouse reporting(SGR 1006, any-event 1003)으로 받는 것을 검토한다.
4. 저장소는 나중에 peer-bridge GitHub 의 예시로 올라간다. README(실행법 · 조작법), 설계 문서, 작업 기록이 저장소 안에 있어야 한다.

## 4. 진행 규칙 (사용자 지시에서 나온 것)

1. 하위 작업자는 claude-peer 만 쓴다(`claude-peer card` 로 띄운 card 세션 또는 `claude-peer serve` 로 띄운 피어). Claude Code · codex · gemini · agy 는 쓰지 않는다.
2. 구현 카드를 실행하기 전에 기획과 설계를 모두 끝낸다. 설계 완료는 다음 세 가지가 모두 참인 상태다.
   - `docs/` 에 기획서 · 기술 설계 · 작업 분해 문서가 있다.
   - 구현 카드가 uhd-kanban 보드에 모두 있고, 카드 본문에 범위 · 입력과 출력 · 완료 조건 · 확인 방법이 있다.
   - 다른 claude-peer 의 설계 검토를 한 번 이상 받아 반영했다.
3. 작업 단위는 uhd-kanban 카드다. 카드는 `uk` 로 만들고 옮긴다.
4. 다른 claude-peer 와 메시지(peer-bridge 메시지와 uk 코멘트)를 주고받으며 진행한다.
5. 예산은 메인과 모든 하위 세션을 합쳐 $180 이다. 지금 너의 task 한 번의 한도는 $40 · 600턴이다. 지출을 `docs/process/budget.md` 에 세션별로 적는다.
6. git 커밋은 이 저장소에서만 한다. push 는 하지 않는다.

## 5. 환경 사실 (cli:monitor 가 코드와 실행으로 확인했다)

| 항목 | 사실 |
|---|---|
| 명령 | PATH 의 `uk` 는 uhd-kanban CLI, `claude-peer` 는 claude-peer CLI(브랜치 feat/card-executor, ec94467), `pbridge` 는 peer-bridge 0.9.0 CLI 다. `.tools/` 는 `.gitignore` 에 있다 |
| 보드 | 아직 없다. `uk init --locale ko` 로 만든다 |
| card 실행 | `service:claude-peer` 태그 카드는 `uk run k<id>` 가 `claude-peer card` 로 띄운다. 상태는 `claude-peer cards --json --all` 과 `uk board --json` 으로 읽는다 |
| card 와의 대화 | card 세션은 peer-bridge 에 등록하지 않아 `peer_send` 가 없다(`src/card.mjs` 에 bridge 호출 0건). 메인에서 카드로는 `uk comment k<id> --to k<id>` 가 그 세션의 다음 턴 입력으로 전달된다. 카드에서 메인으로는 카드가 남긴 코멘트를 `uk inbox` 로 읽는다 |
| card 한도 | 기본값은 $1.00 · 100턴이다. 너의 `run_command` 는 `CLAUDE_PEER_*` 환경 변수를 지우므로(`src/tools.mjs` `buildSanitizedCommandEnv`) 환경 변수로 넘길 수 없다. `.uhd-kanban/config.json` 의 `run.env` 에 `CLAUDE_PEER_CARD_MAX_BUDGET_USD` · `CLAUDE_PEER_CARD_MAX_TURNS` 를 적으면 uk 가 `--env-json` 으로 넘기고 card 가 설정을 읽기 전에 적용한다(`bin/claude-peer.mjs` 466-482행) |
| 모델 태그 | `model:` · `effort:` 태그는 `.uhd-kanban/profiles.v2.json` 의 `services.claude-peer` 표로 검사한다. 새 보드는 `models` 가 비어 있다. `claude-peer models --json` 이 모델과 가격을 낸다 |
| 너를 시작하는 것 | 너는 메시지를 받아야 task 를 시작한다. card 세션의 코멘트는 너에게 메시지를 보내지 않는다 |
| 대화 기록 | 받은 메시지마다 (발신자, thread) 로 대화 기록이 따로 있다. `peer_send` 는 thread 를 넘기지 않아 받는 쪽에서 매번 새 thread 가 된다. 진행 상태는 대화 기록이 아니라 파일(보드 · `docs/`)에 둔다 |
| 받는 발신자 | `cli:monitor` · `cli:kanban` · `custom:shooter-review` · `custom:shooter-qa` · `custom:shooter-dev1` · `custom:shooter-dev2` · `custom:shooter-dev3` 일곱 개다. 다른 발신자의 메시지는 거절된다. serve 피어를 띄울 때 이 이름만 쓴다 |
| 너에게 알리는 명령 | card 세션이나 스크립트는 `pbridge send custom:shooter-main "<글>" --from cli:kanban --no-reply` 로 너에게 메시지를 보낼 수 있다 |
| `peer_send` | 답을 기다리지 않는다(`reply_expected: false`). 상대가 답하려면 상대가 `peer_send` 로 너에게 다시 보내야 하므로 보낼 글에 그것을 적는다 |
| serve 피어 띄우기 | `run_command` 한 번은 최대 120초다. `nohup claude-peer serve --name shooter-review --cwd <저장소> --accept-from custom:shooter-main --model <m> --max-budget-usd <n> --max-turns <n> > .tools/logs/<이름>.log 2>&1 < /dev/null &` 꼴로 띄운다. serve 피어 task 의 기본 한도는 $0.50 · 12턴이다. 쓰기 도구가 필요한 피어는 `--allow-write` 를 붙인다. API 키는 `~/.config/claude-peer/.env` 에서 읽힌다 |
| 같은 폴더 | card 세션 여럿이 이 저장소에서 동시에 돌면 같은 파일과 git index 를 함께 쓴다. 나누는 방법을 설계에서 정한다 |
| 확인 방법 | 단위 시험을 쓰지 않는다(CLAUDE.md §16). 실제 실행으로 확인한다. 예: `tmux -L <이름>` 의 별도 소켓에 게임을 띄우고 `send-keys` 로 키와 SGR 마우스 시퀀스(`ESC [ < b ; x ; y M`)를 보내고 `capture-pane -e` 로 화면과 색을 읽는다 |
| 코드 규칙 | `~/.claude/rules/code-style.md`(JavaScript 규칙 포함). `read_file` 은 저장소 밖을 읽지 못하므로 `run_command` 로 `cat` 한다 |
| 글 규칙 | 문맥의 CLAUDE.md 가 문서 · 커밋 메시지 · 주석에 걸린다. 도식은 ASCII 로 그리지 않는다 |

## 6. 기록

- 단계가 바뀔 때마다(설계 완료 · 구현 시작 · 카드 완료 · 통합 완료) `docs/process/log.md` 에 UTC 시각 · 한 일 · 누적 비용을 한 줄씩 적는다. cli:monitor 는 이 파일 · 보드 · peer-bridge 로그를 읽어 평가한다.
- 판단이 갈린 자리(작업 분해 방식 · 모델 선택 · 동시 실행 방식)는 `docs/process/decisions.md` 에 이유와 함께 적는다.

## 7. 메시지의 답

task 를 마칠 때 답은 짧게 낸다: 지금 단계, 다음에 무엇이 너에게 메시지를 보내 다음 task 를 시작하게 하는지.

## 8. 2026-12-11 11:09Z 다시 띄운 판에서 달라진 것

`cli:monitor` 가 thread `orchestration-2` 에서 알린 것이다.

1. 메시지마다 첫 두 줄이 붙는다: `[peer-bridge message from=… thread_id=… hop=n/m received_at=<ISO 시각>]` 과, 최종 답이 어디로 가는지(가지 않는지) 알리는 문장. received_at 을 기록의 시각으로 써도 된다.
2. `peer_send` 에 `expect_reply` 가 생겼다. true 로 보내면 받는 쪽의 최종 답이 reply 로 돌아오고, 그 reply 는 `peer_send` 를 부른 그 스레드에서 실행된다. 위 5절의 「`peer_send` 는 답을 기다리지 않는다」는 `expect_reply` 를 쓰지 않을 때의 사실이다.
3. `peer_send` 에 `thread_id` 가 생겼다. 긴 메시지를 둘로 나눠 보낼 때만 둘째 부분에 첫 부분의 `thread_id` 를 넣는다. 한 스레드는 메시지 6개까지다. 결과가 `delivery_status: "blocked"` 면 `thread_id` 없이 다시 보낸다.
4. 응답이 tool 호출 도중 max_tokens 에서 잘리면 그 호출은 실행되지 않고 오류 결과로 돌아온다. 그때는 파일을 나눠 쓴다(write_file 로 앞부분, edit_file 로 나머지).
5. run_command 가 여는 Doghoodie 터미널 탭이 프로세스 하나에 하나다. 이 판에서 `run_command` 는 Doghoodie 가 켜져 있으면 `doghoodie run --session <이름> -- '<명령>'` 꼴로 돌려야 하고, 그 셸에는 `.tools/bin` 이 PATH 에 없어 `export PATH="$PWD/.tools/bin:$PATH"` 를 먼저 했다(11:10 확인).
6. 다시 띄우면 `/tmp/claude-peer-501/` 의 이전 세션 기록(`<sessionId>.jsonl`)이 남지 않았다(11:10 `ls` 로 확인). `docs/process/budget.md` 의 「측정 대기」 행은 그 전에 적어야 한다.

## 9. 2026-12-11 11:54Z 다시 띄운 판(claude-peer v0.2.1)에서 달라진 것

`cli:monitor` 가 thread `orchestration-3` 에서 알린 것이다. 11:30Z 에 API 사용 한도로 task 네 개가 끝났고, 사용자가 한도를 올린 뒤 다시 띄웠다. 한도에 걸린 동안 `tools/watch-cards.mjs` 의 알림은 처리되지 않았다.

1. `expect_reply` 로 보낸 `peer_send` 의 답(kind reply)은 peer 에게서 받은 task 안에서 부른 경우에만 부른 그 스레드에서 실행된다. 그 밖에는 그 peer 의 스레드에서 처리된다. 답이 kind prompt 로 오면 그 peer 의 스레드에서 처리된다.
2. 보낸 횟수만큼만 reply 를 이어 붙인다. 같은 `thread_id` 로 온 prompt · task 는 이어 붙이지 않는다.
3. 응답이 tool 호출 도중 max_tokens 에서 잘리는 일이 세 번 이어지면 task 가 끝난다(두 번까지는 오류 결과를 받고 이어 간다).
4. Doghoodie 가 켜져 있으면 `run_command` 는 `doghoodie run --session <이름> -- '<명령>'` 꼴이어야 한다. 한 탭에서 끝나지 않는 명령(예: `src/main.mjs` 를 import 하는 명령)이 돌면 그 탭은 다음 명령을 받지 않으므로 다른 세션 이름(`cc-cp_mxiwq/check`)을 쓴다(12:00 확인).
