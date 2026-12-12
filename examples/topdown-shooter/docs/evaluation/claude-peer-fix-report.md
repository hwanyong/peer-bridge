# claude-peer 작업 트리 변경 보고 (2026-12-11, 세션 「프로젝트 구조」)

기준: claude-peer main = 1f02c37(v0.2.0). 커밋하지 않았다. 아래 경로의 시험 스크립트는 이 세션의 scratchpad 에 있고 임시 broker(`PBRIDGE_HOME=<scratchpad>/peertest/home`)와 haiku 를 썼다.

## 1. 바꾼 파일

| 파일 | 바꾼 것 |
|---|---|
| `src/bridge.mjs` | `buildMessageHeader` · `describeOutcomeRoute` · `resolveOutcomeRoute` 추가, `buildInboundPrompt` 가 모든 메시지 앞에 두 줄을 붙임, `peer_send` 처리기에 `threadId` · `expectReply` · `localThread`, `replyThreads`(최대 256개) · `_rememberReplyThread` · `_taskThread` 추가 |
| `src/tools.mjs` | `peer_send` 설명 · 입력(`thread_id` · `expect_reply`), `execute` 가 `threadId` 를 받아 `peer_send` 처리기에 `localThread` 로 넘김 |
| `src/agent.mjs` | `TRUNCATED_RETRY_LIMIT = 2` 와 잘린 tool 호출 처리, `execute` 에 `threadId` 전달, `sessionId` 를 agent 마다 하나(`sessionId \|\| randomUUID()`)로 두고 `_threadContext` 가 그것을 씀 |
| `bin/claude-peer.mjs` | `makeSessionId` import, `buildAgent` 에 `sessionId` 인자, `serve` · `tui` 가 id 하나를 만들어 agent 와 `SessionHost` 에 같이 넘김 |
| `src/tui.mjs` | `inboundSender(evt)` 추가, `peer.inbound` 줄이 그것을 씀 |
| `test/bridge.test.mjs` | mock echo slice 60 → 400, 「Echo」 단언을 새 머리 줄에 맞춤(기존 시험의 단언 수정, 새 시험 없음) |
| `README.md` | 영어 · 한국어 각각: 「Peer messages and `peer_send`」 · 「Responses cut at `max_tokens`」 절 추가, 훅의 `session_id` 문단 추가 |

## 2. 결함과 재현(고치기 전에 실패하던 것)

| 결함 | 재현 | 고치기 전(또는 고장 판) | 고친 뒤 |
|---|---|---|---|
| `attach` 의 `peer.inbound` 줄이 `[peer <- [object Object]]` | 게임 시험 shooter-main 의 attach 화면(관찰 O-01). `from` 이 객체인 envelope | `[object Object]` | `inboundSender` 가 senderHandle → 문자열 from → `runtime:name` 순으로 고름. npm test 의 tui 시험(`from:'agy:lead'` 문자열)도 통과 |
| tool 호출 도중 max_tokens 에서 잘리면 작업이 끝남 | `node <scratchpad>/peertest/probe.mjs 1000 600` (haiku, max_tokens 1000, 1~600 을 big.txt 에 쓰라) | `TRUNCATED_RETRY_LIMIT = 0` 으로 바꿔 실행: `turns=1 stop=max_tokens`, `[Warning: response truncated at max_tokens=1000]`, big.txt 0줄 | 잘린 응답 1번 → 오류 결과 → write_file 292바이트 + edit_file 5번 → `turns=9 stop=end_turn` `DONE`, big.txt 600줄(첫 줄 1, 끝 줄 600) |
| `peer_send` 가 스레드를 잇지도 답을 청하지도 못함 | 게임 시험에서 검토 1/2 · 2/2 가 서로 다른 스레드로 가 메인이 1/2 를 잃음(O-07), 답이 전달되지 않음(O-08) | 모든 `peer_send` 가 `reply_expected:false` · 새 스레드 | `expect_reply` · `thread_id` 입력. 아래 행과 같은 시험에서 vp-b 의 reply 가 `kind: reply`, 같은 스레드 hop 2 로 돌아옴 |
| `expect_reply` 의 reply 가 물은 작업과 다른 스레드에서 실행됨 | `zsh <scratchpad>/peertest/recall.sh`: cli:t → vp-a 「vp-b 에게 난수 명령을 expect_reply 로 물어라」, 같은 cli 스레드로 「vp-b 의 reply 를 recall.txt 에 적어라」 | `_taskThread` 를 `opened && false ? …` 로 바꿔 실행: `recall: UNKNOWN` | `recall: 4930717`(vp-b reply `4930717` 과 같음). 앞서 같은 판으로 `ORCHID OK`, `169863` 도 기억함 |
| 피어 작업이 보낸 쪽 · 스레드 · hop · 받은 시각과, 최종 답이 어디로 가는지를 모름(O-08 · O-10) | `pbridge send custom:vp-b "Use write_file to save the first two lines of this message …" --from cli:t --thread t1` | 머리 줄 없음 | header.txt: `[peer-bridge message from="cli:t" thread_id="t1" hop=1/6 received_at=2026-12-11T10:47:49.515Z]` / `Your final answer is not sent to anyone, and the sender is a command-line client that cannot receive messages.` |
| 훅의 `session_id` 가 스레드마다 새 UUID 라 Doghoodie 가 스레드마다 탭을 열고 닫지 않음 | `zsh <scratchpad>/peertest/tabs.sh`: `--context --allow-write` 피어 하나에 서로 다른 스레드 두 개로 `echo thread-h1` · `echo thread-h2` | 옛 줄(`sessionId: randomUUID()`)로 실행: 탭 두 개 `cc-c52b66ce` · `cc-0724ce18` | 탭 하나 `cc-cp_mxivj`(세션 `cp_mxivjd5me16e44`)에서 두 명령이 차례로 실행됨(`mcp__doghoodie__get_text` 로 확인) |

## 3. 확인 방법의 한계

- 머리 줄의 다섯 가지 경우 중 실행으로 본 것은 cli 보낸 쪽 한 가지다. `reply` 경우는 `test/bridge.test.mjs` 의 단언으로 확인했고, `kind: "reply"` 와 「reply_expected 없는 피어」 경우는 코드를 읽어 확인했을 뿐 실행해 보지 않았다.
- 시험 중 haiku 가 한 번 `peer_send` 에 받은 스레드의 `thread_id`(cli 스레드 `s5`)를 넣었다. vp-b 의 reply(`reply_expected:false`)가 그 스레드에 붙어 cli:t 의 다음 메시지가 broker 에서 `LOOP_GUARD_NO_REPLY` 로 막혔다. 그 실행은 무효로 보고 「Do not pass thread_id」 를 명시해 다시 돌렸다. `peer_send` 설명은 `thread_id` 를 긴 메시지의 둘째 부분에만 쓰라고 바꿨지만, 모델이 따르는지는 실행 한 번으로만 봤다.
- `replyThreads` 는 메모리에만 있어 프로세스를 다시 띄우면 사라진다(스레드 히스토리와 같다).

## 4. npm test

`npm test` 71개 중 71개 통과, 0개 실패(마지막 실행: 고장 줄을 모두 되돌린 뒤).

## 5. 아직 고치는 파일

없다. 이 세션은 위 파일을 더 고치지 않는다. 다음으로 이 작업 트리로 게임 시험의 shooter-main · shooter-review 를 다시 띄운다(코드를 바꾸지 않고 실행만 한다).
