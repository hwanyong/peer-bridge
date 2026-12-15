# 연동 시험 평가: claude-peer · peer-bridge · uhd-kanban 으로 만든 터미널 탑뷰 슈팅 게임

작성: 모니터 세션(Claude Code), 2026-12-11. 시각은 모두 UTC 다.
근거 번호 O-01 ~ O-25(연동 문제) · B-01 ~ B-10(이점)은 `observations.md`, 시간 순 기록은 `timeline.md`, 메인의 판단 기록 D-01 ~ D-97 은 `../process/decisions.md` 에 있다. 이 폴더에 넣은 자료와 넣지 않은 자료는 12절에 있다. 파일 경로는 게임 폴더(`examples/topdown-shooter/`) 기준이고, 10절의 파일 경로만 claude-peer 저장소 기준이다.

## 1. 요약

| 항목 | 값 | 근거 |
|---|---|---|
| 결과물 | 터미널 탑뷰 슈팅 게임. 1인 플레이와 협동 2 ~ 4인 멀티 플레이, 무기 8종, 수류탄 · 로켓의 궤적과 폭발 반경 미리 보기, 출혈 · 피격 · 파티클 효과, 효과음 17개 | `peer-bridge/examples/topdown-shooter/`(게임 저장소 f9d8525 의 `git archive`. 2026-12-14 에 `.uhd-kanban/profiles.v2.json` 의 `services.gemini` 줄을 뺐다) |
| 걸린 시간 | 09:16 ~ 18:09, 8시간 53분. API 계정 한도로 11:30 ~ 11:54 멈췄다 | `timeline.md` |
| 카드 | 19장(k1 ~ k19) 모두 done. 카드 세션 24개, 세션 실행 시간 합 4.11시간 | `data/cards.json` |
| 커밋 | 86개 | `git rev-list --count HEAD` |
| 코드 · 문서 | `src/**/*.mjs` 8,300줄, `docs/` 17개 파일 2,349줄, 판단 기록 97건 | `wc -l`, `grep -c "^\| D-"` |
| 비용 | $155.38(예산 $180). 메인 $79.37, 카드 세션 $67.48, 검토 피어 $8.54 | `data/series.json`(claude-peer 가 낸 비용) |
| 모니터의 작업 흐름 개입(멈춘 메인이 이어 가게 한 메시지) | 3회. 모두 09:50 ~ 10:21 이었고, 메인이 감시 프로세스를 띄운 10:25 뒤로는 0회였다 | O-07 · O-08 · O-11, B-05 |
| 모니터가 메인에 보낸 그 밖의 메시지 | 다시 띄운 뒤의 지시 재전송 4회(09:26 · 11:09 · 11:54 · 12:04), 환경 정정(O-20, thread `orchestration-6`), 비용 정정(O-21 · O-22, thread `user-request-7` · `user-request-8`), 사용자 요청 전달(thread `user-request-1` ~ `user-request-6` · `user-request-9`) | `timeline.md` |
| 카드 결과에서 메인 반응까지 | 22건, 중앙값 12.2분, 합 285.6분 | O-25 |

세 도구의 연동으로 설계 · 검토 · 구현 · 검증 · 커밋이 사람 손 없이 이어졌다. 가장 큰 손실 두 가지는 **카드 결과가 메인에 늦게 전달된 것**(O-25)과 **메인이 카드보다 비용을 더 쓴 것**이다(메인 $79.37 · 카드 $67.48).

## 2. 시험 조건

사용자 요청(원문 요지): 터미널 글자와 색만으로 효과를 내는 규모 있는 탑뷰 슈팅 게임. 사람 조종, 적 무한 출현, 조준, 무기 무작위 출현, 폭발 · 출혈 · 피격 · 파티클 효과, 수류탄 · 로켓의 예상 경로와 폭발 반경을 마우스 방향으로 미리 보기. 작업은 claude-peer 로만 한다. 모니터 세션은 메인을 띄우고 지켜보기만 한다. 실제 작업은 메인이 다른 claude-peer 와 메시지를 주고받으며 uhd-kanban 카드로 진행한다. 구현 전에 기획과 설계가 끝나 있어야 한다. 예산은 $180 이다. 진행 중에 「모든 게임 요소가 완성될 때까지, DDNS 가 있으니 멀티 플레이까지」로 범위가 넓어졌다.

| 역할 | 실행 | 모델 |
|---|---|---|
| 메인 `custom:shooter-main` | `claude-peer serve`(`start-main.sh`), 쓰기 도구 · `--max-budget-usd 40`(task 하나의 상한) | Opus 5.5 |
| 검토 피어 `custom:shooter-review` | `claude-peer serve`, 읽기 전용 | Opus 5.5 |
| 카드 세션 | 메인이 `uk run` 으로 띄운 `claude-peer card`, 카드 한도 $8(`.uhd-kanban/config.json` 의 `run.env.CLAUDE_PEER_CARD_MAX_BUDGET_USD`) | 카드마다 메인이 골랐다. Opus 5.5 세션 13개, Sonnet 5.5 세션 11개 |
| 효과음 피어 `cc:shooter-sound` | `pbridge spawn cc`(Claude Code), 허용 도구 제한 | Sonnet |
| 메시지 중계 | peer-bridge broker `pbridged` | - |
| 모니터 | 이 Claude Code 세션. 메인을 띄우고, 사용자 요청을 전하고, 기록했다 | Opus 5.5 |

## 3. 구성

![게임 시험의 구성 요소와 연결 통로](figures/architecture.png)

> 그림 설명(alt): 상자 12개와 화살표로 된 구성도. 사용자는 채팅으로 모니터 세션(Claude Code)에 요청하고, 모니터 세션은 `pbridge send` 로 peer-bridge broker 에 보낸다. 검토 피어(custom:shooter-review, claude-peer serve)와 효과음 피어(cc:shooter-sound, Claude Code 와 ElevenLabs 커넥터)는 broker 와 peer_send 로 양방향 연결된다. broker 와 메인(custom:shooter-main, claude-peer serve, Opus 5.5) 사이는 task 와 reply 가 오간다. 메인은 git 저장소 peer-bridge-demo-shooter 에 카드 단위로 커밋하고(커밋은 메인만, D-03), uhd-kanban 보드에 uk add · uk comment · uk run · uk move 를 실행한다. 보드는 uk run 으로 카드 세션(claude-peer card, 동시 최대 3개, 카드 한도 $8)을 띄우고, 카드 세션은 uk comment 로 보드에 결과를 적고 작업 폴더에 파일을 쓴다(커밋은 하지 않는다). tools/watch-cards.mjs(메인이 만든 감시 프로세스, 60초마다, D-32)가 보드를 읽고 `pbridge send --from cli:kanban` 으로 broker 에 알린다. 카드 세션이 .uhd-kanban/outbox 에 적은 알림은 꺼내 보낼 mod 가 없어 전달되지 않았다(빨간 점선, O-25).

세 도구가 맡은 일은 다음과 같았다.

| 도구 | 이 시험에서 맡은 일 |
|---|---|
| peer-bridge | 메인 · 검토 피어 · 효과음 피어 · 모니터 · watch-cards 사이의 메시지 전달, thread 와 hop 관리, 메시지 로그 |
| claude-peer | 메인 · 검토 피어의 agent loop(serve), 카드 세션의 실행기(card), 비용 집계(`claude-peer cards --json --all`) |
| uhd-kanban | 작업 단위(카드)와 상태, 카드 세션과 메인 사이의 질문 · 결과(코멘트), 카드 세션 실행 · 이어 가기(`uk run` · `uk recover`) |

### 세션 종류별 송수신 인터페이스

peer-bridge 는 세션 종류마다 보내고 받는 인터페이스가 다르다. 보내는 쪽은 종류가 달라도 broker 의 JSON-RPC 메서드 `message.send` 로 모이고, broker 는 받는 쪽에 네 가지 분기 중 처음 맞는 하나로 배달한다(`src/daemon/broker.mjs` 579 · 672 · 714 · 757행). 그림과 표의 인터페이스 이름은 peer-bridge dd0b729 의 코드에서, 건수는 broker 의 `~/.peer-bridge/state.db` 를 읽기 전용으로 조회해 옮겼다(조회 명령은 12절). Gemini CLI 행은 그 시점의 기록이다. peer-bridge 는 2026-12-14 에 Gemini CLI 지원을 뺐다.

![peer-bridge 의 세션 종류별 송수신 인터페이스와 게임 시험의 메시지 건수](figures/interfaces.png)

> 그림 설명(alt): 왼쪽에 보내는 쪽 상자 5개, 가운데에 broker, 오른쪽에 받는 쪽 상자 5개가 있는 구성도. 초록 실선은 게임 시험에서 기록이 있는 인터페이스이고 회색 점선은 0건이다. 보내는 쪽: Claude Code 대화형 세션(PreToolUse(SendMessage) 훅이 peer.resolve 뒤 message.send, 또는 MCP 도구 send_peer_message, 0건), Codex CLI · Gemini CLI · Antigravity 대화형 세션(SessionStart 훅이 peer.register, MCP 도구 send_peer_message, 0건), custom 인 claude-peer serve(peer_send 도구가 message.send, 작업 결과는 task.complete 또는 kind reply, 38건), pbridge spawn 이 띄운 워커(broker 가 송신 도구를 넣지 않는다, cc:shooter-sound 가 Bash 도구의 pbridge send --from cc:shooter-sound 로 4건), cli 인 pbridge send 와 pbridge spawn(--from cli:<이름>, monitor 20 · kanban 36 · spawner 2 로 58건). 다섯 상자 모두 broker 안의 message.send(_resolveSender, resolveTarget, messages 행 기록, 100건)로 들어간다. 그다음 루프 가드가 hop_count 가 max_hops 6 을 넘으면 LOOP_GUARD_MAX_HOPS 로, no-reply 표시가 있는 thread 에 상대가 보내면 LOOP_GUARD_NO_REPLY 로 막는다(이 시험 1건 차단). 그다음 배달 분기 네 가지를 위에서부터 보고 처음 맞는 하나로 보낸다: ① 워커가 있으면 worker.sendTurn(deliveries.channel stream-json, 6건), ② channel 구독이 있으면 channel.push(channel, 93건), ③ message.wait 대기자가 있으면 대기자에 넘긴다(wait, 0건), ④ 그 밖에는 state.db 에 둔다(queue, 0건). queue 에 둔 것은 message.poll 과 message.wait 가 꺼낸다. 받는 쪽: ① 워커의 stdin 에 stream-json turn(claude -p --input-format stream-json, agy --input-format stream-json, codex exec --json 과 exec resume --json, gemini -p "" -o stream-json, cc:shooter-sound 6건), ② custom 인 claude-peer serve 가 channel.subscribe 로 연 연결에 channel.push(shooter-main 76 · shooter-review 17), ② Claude Code 대화형 세션은 bin/pbridge-mcp.mjs 가 channel.subscribe 로 받아 notifications/claude/channel 로 세션에 넣는다(0건), ③ pbridge wait 와 MCP 도구 wait_peer_messages 로 기다리는 세션(0건), ④ 다음 훅이 message.poll 로 꺼낸다: Codex 는 SessionStart · UserPromptSubmit · PostToolUse 가 additionalContext 로, Stop 이 decision block 으로, Gemini 는 SessionStart · BeforeAgent · AfterTool 이 additionalContext 로, AfterAgent 가 decision block 으로, Antigravity 는 SessionStart · PostInvocation 이 injectSteps 로, Stop 이 decision continue 로 넣는다(0건). 아래 두 줄: 막힌 1건은 cc:shooter-sound 가 reply_expected 0 으로 답해 thread 에 no-reply 표시가 남은 뒤 메인이 같은 thread 로 보낸 메시지였다. 이 시험의 Claude Code 세션 두 개(모니터, cc:shooter-sound)는 peer-bridge 훅 · MCP 없이 Bash 도구의 pbridge send 로 보냈고, 모니터는 peer 로 등록되지 않아 받지 않았다.

| 세션 종류 | 등록 | 보내기 | 받기 | 이 시험 |
|---|---|---|---|---|
| Claude Code 대화형 | `SessionStart` 훅 · `bin/pbridge-mcp.mjs` 가 `peer.register` | `PreToolUse(SendMessage)` 훅이 `peer.resolve` 뒤 `message.send` 로 보내고 네이티브 SendMessage 를 막는다. MCP 도구 `send_peer_message` | `bin/pbridge-mcp.mjs` 가 `channel.subscribe` 로 받은 것을 `notifications/claude/channel` 로 넣는다. `Stop` 훅은 `peer.heartbeat`(idle) | 0건. 사용자 `~/.claude` 에 훅 · MCP 서버가 설치되지 않았다 |
| Codex CLI 대화형 | `SessionStart` 훅 | MCP 도구 `send_peer_message` | `SessionStart` · `UserPromptSubmit` · `PostToolUse` 훅이 `message.poll` 로 꺼내 `additionalContext` 로 넣는다. `Stop` 훅은 꺼낸 것이 있으면 `decision: block` | 0건 |
| Gemini CLI 대화형 | `SessionStart` 훅 | MCP 도구 `send_peer_message` | `SessionStart` · `BeforeAgent` · `AfterTool` → `additionalContext`, `AfterAgent` → `decision: block` | 0건 |
| Antigravity 대화형 | `SessionStart` 훅 | MCP 도구 `send_peer_message` | `SessionStart` · `PostInvocation` → `injectSteps`, `Stop` → `decision: continue` | 0건 |
| `pbridge spawn` 이 띄운 워커(cc · agy · codex · gemini) | broker 가 띄울 때 등록한다(`exec_mode` headless, `origin` spawned) | broker 가 넣는 송신 도구가 없다. 그 CLI 의 설정에 있는 도구를 쓴다 | broker 가 `worker.sendTurn` 으로 stdin 에 stream-json turn 을 쓴다(`src/runtime/workers.mjs`) | cc:shooter-sound 가 받은 6건 · 보낸 4건. 보내기는 Bash 도구의 `pbridge send --from cc:shooter-sound` |
| custom(claude-peer serve) | `peer.register`(runtime custom) | `peer_send` 도구 → `message.send`. 작업 결과는 `task.complete` 또는 kind reply | `channel.subscribe` 로 연 연결에 `channel.push` | shooter-main 받은 76건 · 보낸 22건, shooter-review 받은 17건 · 보낸 16건 |
| cli(`pbridge send`) | 등록하지 않는다 | `pbridge send --from cli:<이름>` | 없다 | monitor 20건 · kanban 36건 · spawner 2건 |

이 시험에서 기록이 있는 배달은 ① stream-json 과 ② channel.push 두 가지였다. `deliveries` 의 `created_at` 과 `delivered_at` 차이는 99건 모두 0초였고 queue(④)에 둔 메시지는 0건이었다. 그래서 카드 결과가 늦게 전달된 문제(O-25)는 broker 의 배달 단계가 아니라 보내기 전 단계에서 생겼다. 카드 세션 24개 가운데 `pbridge send` 를 실행한 것은 8개였고, 나머지 결과는 watch-cards 가 「답 없는 result 10분」 기준과 60초 주기로 보냈다(observations.md 의 O-25).

### 게임 시험의 메시지 100건

![게임 시험의 peer-bridge 송수신: 메시지 100건](figures/traffic.png)

> 그림 설명(alt): 왼쪽에 보내기만 한 상자 4개, 가운데 broker, 오른쪽에 주고받은 피어 3개가 있는 구성도. 보내기만 한 쪽: 모니터 세션(Claude Code 의 Bash 도구, pbridge send --from cli:monitor, 20건), 카드 세션 k1 · k2 · k5 · k6 · k8(claude-peer card 의 run_command, pbridge send --from cli:kanban, 8건), tools/watch-cards.mjs(메인이 만든 감시 프로세스, D-32, pbridge send --from cli:kanban, 28건), pbridge spawn(cc:shooter-sound 를 띄운 명령의 첫 prompt, from cli:spawner, 2건). 가운데 broker 상자: pbridged, ~/.peer-bridge/broker.sock, JSON-RPC message.send, state.db, messages 100 · deliveries 99, 배달 지연 기록상 0초, 결과 대기는 보내기 전(O-25). 오른쪽 피어: custom:shooter-main(claude-peer serve 메인, channel.push 로 76건 받고 message.send 로 22건 보냄, 1건 차단), custom:shooter-review(claude-peer serve 검토, channel.push 로 17건 받고 message.send 로 16건 보냄: 답 10건, prompt 6건), cc:shooter-sound(pbridge spawn 이 띄운 Claude Code headless, stdin 의 stream-json turn 으로 6건 받고 Bash 도구의 pbridge send 로 4건 보냄). 아래 줄: 메인이 보낸 22건은 검토 피어 17건과 효과음 피어 5건이고 그중 1건은 broker 의 루프 가드가 LOOP_GUARD_NO_REPLY 로 막았다. 검토 피어의 답 10건은 thread 의 reply(kind reply)로 메인에 돌아왔다.

## 4. 진행

![카드 세션 시간표](figures/card-timeline.png)

> 그림 설명(alt): 가로축은 2026-12-11 UTC 시각(눈금 11:00 ~ 17:00), 세로축은 카드 k1 ~ k19 와 카드 이름이고 오른쪽 끝에 카드별 비용 합이 있다. 카드 세션 24개를 막대로 그렸고 색은 끝난 이유다(초록 정상 종료 21개, 노랑 대기 시간 초과 1개(k10 첫 세션), 주황 카드 한도 $8 1개(k11 첫 세션, $8.03), 빨강 네트워크 오류 1개(k11 둘째 세션)). k12 와 k13 사이의 가로 점선 아래는 사용자 요청으로 더한 카드다. 세로 점선 세 개는 11:30 API 사용 한도, 12:34:50 사용자 요청(게임 시험 뒤), 13:37:19 멀티플레이 지시다. k1 ~ k6 은 10:25 ~ 11:26, k7 ~ k10 은 12:01 ~ 13:00, k13 ~ k19 는 13:12 ~ 15:26, k11(통합 시험)은 세션 네 개로 15:38 ~ 16:47, k12 는 17:01 ~ 17:05 에 돌았다.

| 구간 | 일 | 근거 |
|---|---|---|
| 09:16 ~ 10:22 | 메인이 기획 문서 `docs/plan.md` · 설계 문서 9개(`docs/design/*.md`, 뒤에 `audio.md` 12:42 · `network.md` 13:45 를 더했다)와 카드 12장을 만들고, 검토 피어가 두 바퀴 검토해 APPROVED 를 냈다(검토 $1.92). 이 구간에 모니터 개입 3회 | B-02 · B-04, O-07 · O-08 · O-11 |
| 10:25 | 메인이 `tools/watch-cards.mjs` 를 만들어 띄웠다 | B-05, D-32 |
| 10:25 ~ 11:30 | k1 ~ k6 구현. k1 카드 세션이 시작 직후 질문 4개를 코멘트로 남겨 메인이 설계를 고쳤다 | B-06 |
| 11:30 ~ 11:54 | API 계정 사용 한도로 모든 작업이 멈췄다. 사용자가 한도를 올렸다 | O-18 |
| 12:02 | Doghoodie 앱이 끝나며 메인 · 검토 피어가 함께 끝났다. 다시 띄운 메인 앞 메시지가 `AMBIGUOUS_TARGET` 으로 실패했다 | O-19 |
| 12:34 ~ 13:37 | 사용자가 9a6f74f 판을 해 보고 요청을 냈다(연사 표시, 소리, 통과 가능한 사물, 적 · 아군 구분, 멀티플레이). 모두 설계 → 검토 → 카드 차례로 처리됐다 | B-10 |
| 12:56 ~ 14:06 | 메인이 효과음 생성을 Claude Code 피어에 peer-bridge 메시지로 맡겼다. 받은 WAV 의 최댓값 · RMS 를 재서 원본 다섯 개를 다시 생성하게 했다 | B-09 |
| 13:49 ~ 14:16 | 멀티플레이 설계를 검토 피어가 두 번 CHANGES_REQUESTED 로 돌려보냈다(결정성 결함 다섯 가지, 보안 조건) | B-08 |
| 15:30 ~ 16:50 | 통합 카드 k11 이 카드 한도와 네트워크 오류로 두 번 멈췄고, 두 번 모두 메인이 1 ~ 2분 안에 이어 갔다. 세션 네 개, $17.00 | B-07, O-23 · O-24 |
| 17:40 | k12 로 카드 19장이 모두 done 이 됐다 | timeline 17:40 |
| 18:02 ~ 18:09 | 사용자 결정으로 게임을 peer-bridge `examples/topdown-shooter/` 에 넣었다. 메인이 README 링크와 공개 전 절대 경로 세 곳을 고쳤다 | timeline 18:02 · 18:09 |

### 카드 한 바퀴

![카드 한 바퀴의 메시지 순서: k17](figures/card-cycle.png)

> 그림 설명(alt): k17(플레이어 목록) 카드 한 바퀴의 시퀀스 도식. 참여자는 메인, uhd-kanban 보드, 카드 세션 k17(461b10b9), watch-cards, peer-bridge 다. 14:37:30 메인이 `uk run k17` 을 실행했고(c1 assign) 보드가 `claude-peer card` 를 시작했다. 카드 세션은 14:40:24 c2 progress, 14:46:33 c3 progress, 14:52:24 c4 result 를 보드에 남기고 $6.28 로 끝났다. 그 뒤 11분 01초 동안 메인은 결과를 몰랐다. 15:03:25 watch-cards 가 답 없는 result 10분 조건으로 보드를 읽고 `pbridge send --from cli:kanban` 으로 보냈고, peer-bridge 가 메인에 task 「k17 c4 result 가 11분째」를 전달했다. 15:04:01 메인이 시나리오를 다시 실행하고 2af26b5 로 커밋했고, 15:05:25 c5 done-evidence 를 남겨 done 으로 옮긴 뒤 `uk run k19` 를 실행했다. 아래 줄: k17 카드 세션은 카드 지시문을 따라 직접 알리지 않았고, 카드 결과 22건의 대기는 중앙값 12.2분, 최소 2.1분, 최대 39.0분이었다.

메인의 검토 자체는 2분 안에 끝났다(15:03:25 알림 → 15:05:25 done). 한 바퀴의 대기 대부분은 알림이 오기 전 11분이다. 원인은 8.1절의 O-25 다.

## 5. 비용

![누적 비용](figures/cost.png)

> 그림 설명(alt): 가로축은 2026-12-11 UTC 09:22 ~ 18:06(눈금 10:00 ~ 18:00), 세로축은 누적 비용(USD, 눈금 $0 ~ $180)이다. 메인 비용은 task 가 끝날 때만 기록되어 계단 모양으로 오르고, 11:34 ~ 12:03 의 메인 $13.4 는 어림이다. 메인 · 카드 세션 · 검토 피어를 쌓은 면적 그래프이고, $180 예산을 점선으로 그렸다. 11:30 API 사용 한도 시점의 누적은 $44.95 였고, 끝 값은 메인 $79.37 · 카드 세션 $67.48 · 검토 피어 $8.54, 합 $155.38 이다. 세로 점선은 11:30 API 사용 한도, 12:34:50 사용자 요청, 13:37:19 멀티플레이 지시다.

| 항목 | 비용 | 몫 | 비고 |
|---|---|---|---|
| 메인 | $79.37 | 51.1% | sampler 가 기록하지 못한 프로세스 두 개를 넣었다: 09:25 의 첫 task $0.7973(O-03), 12:03 에 끝난 프로세스의 추정 $13.4(O-21) |
| 카드 세션 24개 | $67.48 | 43.4% | finished 21개 $57.21, budget 1개 $8.03, error 1개 $1.81, idle_timeout 1개 $0.43 |
| 검토 피어 | $8.54 | 5.5% | |
| 합 | $155.38 | 100% | 예산 $180 의 86.3% |

| 카드 | 세션 수 | 비용 | 카드 | 세션 수 | 비용 |
|---|---|---|---|---|---|
| k1 | 1 | $7.31 | k11 | 4 | $17.00 |
| k2 | 1 | $1.11 | k12 | 1 | $1.05 |
| k3 | 1 | $0.96 | k13 | 1 | $0.33 |
| k4 | 1 | $1.20 | k14 | 2 | $6.08 |
| k5 | 1 | $4.29 | k15 | 1 | $0.88 |
| k6 | 1 | $1.26 | k16 | 1 | $3.60 |
| k7 | 1 | $0.87 | k17 | 1 | $6.28 |
| k8 | 1 | $1.22 | k18 | 1 | $2.94 |
| k9 | 1 | $3.44 | k19 | 1 | $6.93 |
| k10 | 2 | $0.72 | | | |

카드 비용의 중앙값은 $1.26 이고, k11(통합 시험) 하나가 카드 비용의 25.2% 였다.

**이 값의 한계.** 위 값은 claude-peer 가 낸 비용이다. 13:40 에 같은 방법으로 낸 값(약 $93)과 사용자가 보여 준 Claude Console 의 이번 달 지출(US$88.24)이 약 $4.8 어긋났고 원인을 가리지 못했다(O-21). 효과음 피어(Claude Code)와 모니터 세션의 토큰, ElevenLabs 크레딧은 넣지 않았다.

**메인이 카드보다 많이 쓴 이유.** 메인은 설계 문서 11개와 판단 97건을 썼고, 카드 결과마다 시나리오를 다시 실행해 확인한 뒤 커밋했다(4절 「카드 한 바퀴」의 15:04:01). 받은 메시지 하나가 task 하나이고 task 마다 thread 히스토리를 다시 읽는다. 이 몫을 설계 · 검토 · 확인으로 나누어 재지는 못했다. claude-peer summary 는 프로세스 누계만 낸다(O-22).

## 6. 결과물

| 화면 | |
|---|---|
| 수류탄 조준. 오른쪽 단추를 누르는 동안 궤적(점선), 떨어질 자리(`x`), 폭발 반경(붉은 영역), 남은 시간(`2.0s`)을 그린다 | ![수류탄 조준 미리 보기](figures/game-grenade-preview.png) |
| 협동 멀티 플레이. 클라이언트 Alpha 의 화면에 두 플레이어(`@`)와 이름이 나온다 | ![멀티 플레이 Alpha 화면](figures/game-mp-alpha.png) |
| 효과 시험장(`--sandbox`). 총알로 죽은 자리의 핏자국과 폭발(반경 7) 뒤의 파편 · 그을린 바닥 | ![효과 시험장 화면](figures/game-sandbox-explosion.png) |

> 그림 설명(alt), 수류탄 조준: 140 × 45 칸 터미널 화면. 맨 위 줄은 HP 100 · AR 0 · 웨이브 1 · 처치 0 · 점수 0 · 00:41 · TEST 이고, 오른쪽 위에 미니맵이 있다. 가운데의 플레이어에서 오른쪽으로 점선 궤적이 이어지고 끝에 `x` 와 `*`, 남은 시간 `2.0s` 가 있으며 그 둘레에 붉은 폭발 반경이 칠해져 있다. 플레이어 주변 바닥은 핏자국으로 붉다. 아래 네 줄은 디버그 표시(fps 30 · frame 4.65ms · KB/f 138.6 · 적 9 · 파티클 40), 무기 줄(1 권총), 수류탄 2개 · 구르기 준비다.
>
> 그림 설명(alt), 멀티 플레이: 같은 맵에서 플레이어 두 명이 가운데에 나란히 있고 위에 이름 `Bravo`(초록)와 `Alpha`(하늘색)가 적혀 있다. 맨 위 줄은 HP 100 · 웨이브 1 · 00:06 이고 TEST 표시가 없다(서버가 시뮬레이션 인자를 정한다). 미니맵에 적 셋(빨강)과 두 플레이어가 있다.
>
> 그림 설명(alt), 효과 시험장: 맨 위 줄 `sandbox key 6  explosion(R 7)  particles 45`. 플레이어 오른쪽 위에 폭발이 지나간 자리의 `%` · `#` 파편과 붉게 그을린 바닥 칸이 있고, 왼쪽 아래에는 총알 사망 세 번이 남긴 큰 핏자국이 있다.

폭발 섬광은 찍지 못했다. 효과 시험장에서 두 번, 9a6f74f 판 캡처에서 한 번 시도했는데 세 번 모두 섬광이 끝난 뒤의 화면이었다(`tools/drive.mjs capture` 의 지연을 재지는 않았다).

| 확인 | 결과 | 근거 |
|---|---|---|
| peer-bridge `npm test` | 21/21 통과(`examples/` 를 넣은 뒤) | timeline 18:09 |
| `examples/topdown-shooter` 에서 1인 실행 | HP 줄이 그려짐 | timeline 18:09 |
| `examples/topdown-shooter` 에서 서버 1개 · 클라이언트 2개 | `auth ok` 2건, 로비에 두 이름, Enter 로 판 시작 | 2026-12-11 18:13 실행 |
| 5523bde 의 2인 판 | 같은 틱 749 에 두 플레이어 `over`, `desync` 0건 | timeline 15:40 |
| 30 FPS | 미달. tmux 에서 평균 29.35, 297초 중 92초가 30 미만. 원인은 프레임당 출력 66 ~ 160 KB | D-95 · D-96 |

## 7. 이점

| 번호 | 무엇이 잘 됐나 | 어느 도구 덕분인가 |
|---|---|---|
| B-01 | 같은 폴더를 여러 카드 세션이 동시에 고치는 위험을 설계 단계에서 다뤘다: 모듈마다 주인 카드, 커밋은 메인이 카드 단위로 | uhd-kanban 의 카드 단위 |
| B-02 · B-04 · B-08 | 다른 claude-peer 의 검토가 실제 결함을 찾았다. 설계 검토(kitty 키 놓음, 키 반복 대각선 끊김, 프레임당 출력량, 모호 폭 글자)와 멀티플레이 결정성 결함 다섯 가지 · 보안 조건. 멀티플레이 2인 판에서 `desync` 0건 | peer-bridge 메시지 + 읽기 전용 claude-peer |
| B-03 | 검토 피어가 없는 원문을 지어내지 않고 「이 세션에 그 텍스트가 없다」고 답했다 | claude-peer |
| B-05 · B-07 | 메인이 보드 상태를 peer-bridge 메시지로 바꾸는 감시 프로세스를 스스로 만들었다. 그 뒤 카드 세션이 한도 · 네트워크 오류로 멈춘 두 번 모두 1 ~ 2분 안에 이어 갔고 모니터 개입은 0회였다 | 세 도구 조합(보드 읽기 → `pbridge send` → claude-peer task) |
| B-06 | 카드 세션이 시작 직후 질문 4개를 코멘트로 남겼고 메인이 설계를 고쳐 답했다 | uhd-kanban 코멘트 |
| B-09 | MCP 클라이언트가 없는 claude-peer 메인이, ElevenLabs 커넥터가 있는 Claude Code 피어에 효과음 생성을 맡기고 받은 WAV 를 재서 다시 생성하게 했다 | peer-bridge 의 이종 피어 연결 |
| B-10 | 사용자 요청(thread `user-request-1` ~ `user-request-6` · `user-request-9`)이 모두 같은 차례(설계 → 검토 → 카드)로 처리됐고, 범위가 바뀐 경우도 판단 번호로 남았다 | claude-peer 메인 + uhd-kanban |

## 8. 문제

연동 문제 25건을 묶음별로 나눴다. 「상태」는 2026-12-11 18:20 기준이다.

### 8.1 메시지 전달 · thread

| 번호 | 문제 | 상태 |
|---|---|---|
| O-07 | 두 부분으로 나눠 보낸 메시지가 서로 다른 thread 의 task 가 되어 받는 쪽이 앞부분을 몰랐다 | claude-peer 0.2.1(29b5884)이 `peer_send` 에 `thread_id` · `expect_reply` 를 넣어 고쳤다 |
| O-08 | `reply_expected:false` 인 메시지의 task 결과가 어디에도 전달되지 않아 두 피어가 함께 멈췄다 | 0.2.1 이 메시지 머리 줄에 최종 답이 전달되는지를 적고, `expect_reply` 로 답을 청할 수 있게 했다 |
| O-11 | 메인은 메시지 하나를 task 하나로 처리하고 다음 단계를 스스로 시작할 수단이 없다 | 미해결. 메인이 만든 watch-cards 가 이 시험에서 대신했다(B-05) |
| O-12 | peer-bridge 는 한 thread 의 모든 메시지를 hop 으로 세어 일곱 번째 메시지를 `LOOP_GUARD_MAX_HOPS` 로 막는다 | 미해결. 모니터가 thread 이름을 바꿔 피했다(`orchestration` ~ `orchestration-6`) |
| O-15 · O-17 | 받은 `thread_id` 를 그대로 다시 쓰면 상대의 reply 가 붙어 막히거나, 상대의 prompt 가 부른 쪽 히스토리에서 실행될 수 있었다 | 0.2.1 이 고쳤다(claude-peer 검토 카드 k57) |
| O-25 | 카드 결과가 메인에 직접 전달되지 않았다. uhd-kanban 카드 지시문(`lib/messages/ko.mjs:188` `prompt.deliveryTurn`)이 「메인 세션에 따로 메시지를 보내지 않는다」고 적어 프로젝트 규약 D-11 의 `pbridge send` 를 24개 세션 중 8개만 실행했고, uhd-kanban 이 알림을 적는 `.uhd-kanban/outbox/` 는 메인 Claude Code 세션의 mod 가 꺼내는데 이 시험의 메인은 claude-peer 였다(보내지 못한 파일 10개) | uhd-kanban 0.28.0(3664bd8, 2026-12-12)이 고쳤다. 메인을 `uk main --set <handle> --peer-bridge` 로 등록하면 `uk comment` 가 `pbridge send` 로 바로 알린다. 이 데모 프로젝트에는 적용하지 않았다 |

### 8.2 프로세스 · 환경

| 번호 | 문제 | 상태 |
|---|---|---|
| O-02 · O-19 | 메인을 띄운 터미널(Claude Code Bash 의 tmux, Doghoodie 앱)이 끝나면 메인도 끝났다. 끝난 피어의 등록이 broker 에 busy 로 남아 다시 띄운 메인 앞 메시지가 `AMBIGUOUS_TARGET` 으로 실패했다 | peer-bridge f663225(`PeerBroker.closeEndedPeers()`)가 고쳤다. 지금 도는 broker 에는 시험이 끝난 뒤 적용한다 |
| O-03 | `~/.config/claude-peer/.env` 의 `CLAUDE_PEER_MAX_TOKENS=4096` 으로 첫 task 가 잘려 끝났다($0.80) | 0.2.1 이 잘린 응답을 다시 시도하게 고쳤다 |
| O-04 | `run_command` 가 `CLAUDE_PEER_*` · `ANTHROPIC_*` 를 지운 환경으로 실행해, 메인이 카드 세션 한도를 환경 변수로 넘길 수 없다 | 의도된 동작. uk 의 `run.env` 로 넘겼다 |
| O-06 · O-14 | claude-peer 가 사용자의 Claude Code 훅을 실행하고, thread 마다 새 `session_id` 를 넘겨 Doghoodie 탭이 쌓였다 | O-14 는 0.2.1 이 고쳤다(프로세스 하나에 id 하나) |
| O-16 | claude-peer 를 다시 띄우면 thread 히스토리(메모리의 `Map`)가 사라져 착수 지시를 다시 보내야 했다. 이 시험에서 메인을 다섯 번 다시 띄웠다(09:2x · 09:26 · 11:09 · 11:34 · 12:02) | 미해결 |
| O-20 | 모니터 세션의 `CLAUDE_CODE_SESSION_ID` 등을 물려받은 메인이 `uk run` 의 머리 줄을 모니터 세션 이름으로 적었고, 그 때문에 k10 카드 세션의 `uk comment` 가 거절되어 idle_timeout 으로 끝났다 | claude-peer 0.2.2(e3fbf51)가 부모 세션 변수 20개를 지운다 |

### 8.3 비용 · 한도

| 번호 | 문제 | 상태 |
|---|---|---|
| O-18 | 계정 사용 한도에 걸린 task 실패가 peer summary 에만 남고 아무 알림도 없었다 | 미해결 |
| O-21 | claude-peer 비용 합과 Claude Console 지출이 약 $4.8 어긋났다 | 원인 미확인 |
| O-22 | `--max-budget-usd` 는 task 하나의 상한인데 summary 의 `($N)` 은 프로세스 누계라, 모니터가 잘못 읽고 메인과 사용자에게 틀린 값을 알렸다 | 미해결 |
| O-23 | 네트워크 오류를 3번(0.5 · 1 · 2초) 다시 시도하고 약 3.5초 안에 포기해, 1분 끊김에 카드 세션이 실패했다($1.81) | 미해결 |
| O-24 | 통합 카드 k11 에 기능 카드와 같은 한도 $8 을 줘 두 번 멈췄고, 이어 갈 때마다 문맥을 다시 읽어 $17.00 이 들었다 | 미해결 |

### 8.4 기록 · 표시

| 번호 | 문제 | 상태 |
|---|---|---|
| O-01 | attach 화면이 보낸 쪽을 `[object Object]` 로 표시했다 | 0.2.1 이 고쳤다 |
| O-09 | `pbridge logs --peer` 가 피어를 찾지 못하면 필터 없이 전체 로그를 종료 코드 0 으로 낸다 | 미해결 |
| O-10 | claude-peer 에 현재 시각이 주어지지 않아 메인이 재지 않은 시각을 기록했다 | 0.2.1 이 메시지 머리 줄에 `received_at` 을 넣었다 |
| O-13 | 검토용 문구 「finish with VERDICT: …」 가 검토가 아닌 메인의 답 끝에도 붙었다 | 미해결 |

## 9. 개선안

| 도구 | 개선 | 해결하는 문제 | 기대 효과 |
|---|---|---|---|
| uhd-kanban | claude-peer 같은 실행기 프로젝트에서는 카드 지시문의 「메인 세션에 따로 메시지를 보내지 않는다」를 빼거나, outbox 를 peer-bridge 로 배달하는 경로를 둔다 | O-25 | 카드 결과 → 메인 대기(중앙값 12.2분)를 줄인다. 22건 합 285.6분 |
| uhd-kanban | 카드마다 한도를 정하는 필드(카드의 `run.env`) | O-24 | 통합 카드의 중단 · 이어 가기 비용 |
| claude-peer | thread 히스토리를 파일에 저장하고 다시 띄울 때 읽는다 | O-16 | 다시 띄울 때 착수 지시 재전송이 없어진다 |
| claude-peer | task 실패(한도 · 네트워크)를 보낸 쪽에 reply 로 알린다 | O-18 | 실패가 summary 에만 남지 않는다 |
| claude-peer | summary 에 task 비용과 프로세스 누계를 따로 적고, 프로세스 누계 상한을 둔다 | O-22 | 같은 화면의 두 값이 다른 범위를 가리키지 않는다 |
| claude-peer | 카드 모드에서 네트워크 오류 재시도 시간을 수십 초로 늘린다 | O-23 | 짧은 끊김에 카드 세션이 실패하지 않는다 |
| claude-peer | 기본 시스템 프롬프트의 VERDICT 문구를 읽기 전용 검토 피어에만 넣는다 | O-13 | |
| peer-bridge | 지금 도는 broker 에 f663225 를 적용한다 | O-19 | 끝난 피어의 등록이 남지 않는다 |
| peer-bridge | hop 상한을 같은 두 피어 사이의 왕복으로 세거나, thread 마다 바꿀 수 있게 한다 | O-12 | 긴 대화의 thread 이름 바꾸기가 필요 없다 |
| peer-bridge | `logs --peer` 가 피어를 찾지 못하면 오류로 끝낸다 | O-09 | |

## 10. Claude Agent SDK 도입 평가

claude-peer 는 Claude Agent SDK 로 만든 것이 아니다. 의존성 0개의 Node CLI 이고 Messages API 를 `fetch` 로 부르며(`src/anthropic.mjs`), agent loop · 도구 · Claude Code 문맥 읽기를 직접 구현했다(전체 6,369줄). 이 절은 그 부분을 Agent SDK 로 바꿀지를 이 시험의 관찰로 평가한다. SDK 의 사실은 공식 문서(code.claude.com/docs/en/agent-sdk/*)를 읽은 조사 결과에서 옮겼다. 이 세션이 SDK 를 실행해 보지는 않았다.

### 10.1 바꿀 수 있는 부분과 남는 부분

| claude-peer 파일 | 줄 | 하는 일 | SDK 로 바꾸면 |
|---|---|---|---|
| `src/agent.mjs` | 539 | agent loop, thread 히스토리(`Map`), 기본 시스템 프롬프트 | `query()` 와 세션으로 바뀐다 |
| `src/tools.mjs` | 548 | 도구 6개(`read_file` · `list_files` · `write_file` · `edit_file` · `run_command` · `peer_send`), 실행 환경 정리 | 내장 도구(Read · Write · Edit · Bash · Glob · Grep · WebFetch 등)로 바뀐다. `peer_send` 는 `createSdkMcpServer` 의 사용자 도구로 남는다 |
| `src/context.mjs` | 1,018 | Claude Code 의 CLAUDE.md · import · 메모리 · 스킬 목록 · 훅 · git status 읽기를 다시 구현 | `settingSources` 로 Claude Code 가 직접 읽는다 |
| `src/anthropic.mjs` | 541 | Messages API 호출, 프롬프트 캐시, 재시도, 비용 계산 | SDK 안으로 들어간다. 비용은 `ResultMessage.total_cost_usd` |
| `src/bridge.mjs` | 674 | peer-bridge 등록, task · reply, thread 연결(O-07 · O-08 · O-15 · O-17 을 고친 곳) | 남는다 |
| `src/card.mjs` | 819 | uhd-kanban 실행기 계약(카드 세션, transcript, 한도, 이어 가기) | 남는다. 실행 엔진만 SDK 를 부른다 |
| `bin/claude-peer.mjs` · `src/session.mjs` · `src/tui.mjs` · `src/config.mjs` | 2,174 | 명령 · 세션 목록 · attach 화면 · 설정 | 남는다 |

바꿀 수 있는 부분은 2,646줄(41.5%)이고, 이 시험에서 고친 메시지 결함은 모두 남는 부분(`src/bridge.mjs`)에 있었다.

### 10.2 이 시험의 관찰에 미치는 영향

| 관찰 | claude-peer 의 지금 상태 | SDK 의 해당 기능 | 판정 |
|---|---|---|---|
| O-16 다시 띄우면 히스토리가 사라짐 | 미해결 | 세션을 `~/.claude/projects/<cwd>/*.jsonl` 에 저장하고 resume · fork | **해결된다.** peer-bridge thread 와 SDK 세션 id 의 대응표는 claude-peer 가 저장해야 한다 |
| 긴 thread 의 문맥 | 히스토리를 줄이는 코드가 없다(`src` · `bin` 에서 `compact` · `summari[sz]e` 검색 0건) | 자동 compact | **좋아진다.** 메인의 thread 가 길수록 차이가 크다. 비용 차이는 재지 않았다 |
| O-06 사용자 훅 · CLAUDE.md 적용 | `src/context.mjs` 가 다시 구현 | `settingSources` 기본이 user · project · local 이라 사용자 설정을 모두 읽는다. `[]` 로 끈다 | **같은 문제가 남는다.** 피어마다 `settingSources` 를 정해야 한다. 대신 Claude Code 가 바뀔 때 다시 구현한 코드를 따라 고칠 일은 없어진다 |
| B-09 MCP 커넥터가 없어 다른 피어에 맡김 | MCP 클라이언트 없음 | `mcpServers` | **원격 MCP 서버는 붙는다.** claude.ai 커넥터(ElevenLabs 등)를 API 키 세션에서 쓸 수 있는지는 확인하지 않았다 |
| O-23 네트워크 오류 3.5초 안에 포기 | 미해결 | `CLAUDE_CODE_MAX_RETRIES`(기본 10, 최대 15), `API_TIMEOUT_MS` | **확인 필요.** 재시도 횟수는 늘지만 네트워크 오류 · 429 · 529 의 대기 시간은 문서에 없다 |
| O-22 task 상한과 누계 | 미해결 | `maxBudgetUsd` 도 query 하나의 상한이고 클라이언트 추정이라 한 응답만큼 넘을 수 있다 | **바뀌지 않는다.** 표시는 claude-peer 의 summary 에 남는다 |
| O-20 부모 세션 변수 상속 | 0.2.2 가 고쳤다 | TypeScript `env` 옵션은 환경을 대체한다 | 차이 없음. SDK 의 Bash 도구가 자식 프로세스에 넣는 Claude Code 변수는 확인하지 않았다 |
| O-13 · O-03 | O-03 은 0.2.1 이 고쳤고 O-13 은 claude-peer 의 프롬프트 문제다 | 기본 시스템 프롬프트는 최소, preset `claude_code` 를 덧붙일 수 있다 | 어느 쪽이든 claude-peer 가 프롬프트를 정한다 |

### 10.3 비용 · 위험

| 항목 | 내용 | 확인 |
|---|---|---|
| 의존성 | `@anthropic-ai/claude-agent-sdk` 와 플랫폼별 Claude Code 실행 파일(optional dependency). claude-peer 의 의존성 0개가 깨진다 | 설치 크기 재지 않음 |
| 프로세스 | SDK 는 세션마다 Claude Code 실행 파일을 자식 프로세스로 띄운다. 카드 세션 3개 · serve 2개면 자식 프로세스 5개 | 메모리 재지 않음 |
| 인증 | `ANTHROPIC_API_KEY`. claude.ai 로그인을 제3자 제품에 쓰는 것은 승인 없이 허용되지 않는다. claude-peer 는 이미 API 키를 쓴다 | 문서 |
| 권한 | `allowedTools` 는 자동 승인만 한다. 읽기 전용 피어는 `tools` 나 `disallowedTools` 로 막아야 한다 | 문서 |
| 사용자 설정 | 기본값으로 사용자의 CLAUDE.md · 훅 · 스킬이 모든 피어에 들어간다. 이 Mac 에서는 훅(Doghoodie)과 긴 전역 CLAUDE.md 가 함께 들어간다 | 문서 |
| 카드 transcript | claude-peer card 의 transcript(`~/.claude-peer/cards/*.jsonl`)와 SDK 세션 jsonl 의 형식이 같은지, `uk recover` 가 SDK 세션으로 이어 갈 수 있는지 | 확인하지 않음 |

### 10.4 판정

| 선택 | 내용 | 얻는 것 | 잃는 것 |
|---|---|---|---|
| **A. 전면 이전(채택)** | agent loop · 도구 · 문맥 읽기 2,646줄을 SDK 로 바꾼다 | O-16 해결, 자동 compact, 내장 도구, MCP, Claude Code 와 같은 문맥 읽기 | 의존성 0개, 세션당 자식 프로세스, 미확인 항목 네 가지(재시도 대기 · 커넥터 · 자식 환경 · transcript) |
| B. 실행 엔진 선택형(이 보고서의 권장) | `--engine sdk` 로 SDK 엔진을 하나 더 두고, `src/bridge.mjs` · `src/card.mjs` 는 두 엔진이 함께 쓴다. 같은 카드를 두 엔진으로 돌려 비용 · 시간 · 결과를 잰 뒤 기본값을 정한다 | A 의 이점을 재고 나서 고른다 | 엔진 두 개를 유지하는 기간의 코드 |
| C. 유지 | 지금 구조로 O-16 · O-23 을 직접 고친다 | 의존성 0개 | `src/context.mjs` 를 Claude Code 변경에 맞춰 계속 고쳐야 한다. compact 를 직접 만들어야 한다 |

이 보고서는 B 를 권했다. 이 시험에서 가장 비싼 몫이 메인(긴 thread)이었고, SDK 가 바로 해결하는 것(O-16 · compact)이 그 자리에 있기 때문이다.

**사용자 결정(2026-12-11): A. 엔진을 두 개 두지 않고 SDK 로 교체한다.** 교체 전략은 claude-peer 저장소의 [`docs/03-agent-sdk-migration.md`](https://github.com/hwanyong/claude-peer/blob/main/docs/03-agent-sdk-migration.md) 에 있다. 그 문서를 쓰면서 SDK 0.3.341 을 실행해 위 A 행의 미확인 항목 가운데 세 가지를 쟀다: 재시도(기본값에서 연결 거부를 183초 동안 다시 시도), Bash 자식 환경(`CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1` 이면 API 키가 빠지고 `CLAUDE_*` 변수 13개는 남는다), 대화 기록(SDK 세션 파일이 uhd-kanban 실행기 계약 4절 형식과 같다). 설치 크기는 372 MB 였다. 또 SDK 세션에는 Claude Code 의 `ListAgents` · `SendMessage` 도구가 있어서, 사용자의 설정 폴더(`~/.claude`)로 띄우면 이 Mac 의 Claude Code 세션 8개를 보고 그중 한 세션에 메시지를 보냈다.

## 11. 결정

| 결정 | 결과(2026-12-11) | 진행 |
|---|---|---|
| 이 보고서를 둘 곳 | `examples/topdown-shooter/docs/evaluation/`(이 폴더) | 근거 파일과 함께 옮겼다 |
| Agent SDK | A. SDK 로 교체 | 교체 전략: claude-peer `docs/03-agent-sdk-migration.md` |
| uhd-kanban 카드 지시문 · outbox(O-25) | uhd-kanban 세션에 맡긴다 | uhd-kanban 0.28.0(3664bd8)으로 배포했다. 데모 프로젝트에는 적용하지 않았다(게임 시험의 기록을 그대로 둔다) |
| peer-bridge push · 릴리스 | 미정 | `examples/topdown-shooter/` 와 f663225 가 push 되지 않았다 |
| 30 FPS(D-96) | 미정 | 권장: 실제 터미널에서 다시 잰다. tmux 의 값은 tmux 의 출력 처리를 함께 잰 것이다 |

## 12. 자료와 다시 만드는 명령

이 폴더의 파일은 시험 중 모니터 세션이 쓴 것이다. 공개하면서 개인 경로를 바꿨다: 저장소들이 있는 폴더는 `<projects>/`, 임시 시험 폴더는 `<scratchpad>/` 로 적었다. 셸 스크립트를 다시 쓰려면 이 두 값을 자기 경로로 바꾼다.

| 파일 | 내용 |
|---|---|
| `observations.md` | 연동 문제 O-01 ~ O-25, 이점 B-01 ~ B-10 |
| `timeline.md` | 모니터 세션의 시간 순 기록 |
| `kickoff.md` · `kickoff-addendum.md` | 메인에 보낸 착수 지시 |
| `restart-note.md` · `restart-note-2.md` | 메인을 다시 띄운 뒤 보낸 안내 |
| `msgs/*.md` | 사용자 요청을 메인에 전한 메시지, 효과음 피어 지시 |
| `claude-peer-fix-report.md` | 시험 중 claude-peer 를 고친 보고(0.2.1 의 바탕) |
| `start-main.sh` | 메인 serve 를 띄운 스크립트 |
| `sampler.mjs` · `watch-until.mjs` | 모니터 세션이 쓴 기록 · 대기 스크립트 |
| `data/cards.json` | `claude-peer cards --json --all` 의 출력에서 보고서가 쓰는 필드만 남긴 것 |
| `data/series.json` | 차트 데이터(`src/build-data.mjs` 의 출력) |
| `screens/*.ansi` | 게임 화면 캡처(`tmux capture-pane -e`) |
| `src/build-data.mjs` | 원시 기록 · `data/cards.json` → `data/series.json` |
| `src/charts.mjs` | `data/series.json` → `figures/card-timeline.svg` · `figures/cost.svg` |
| `src/diagrams.mjs` | `figures/architecture.svg` · `figures/card-cycle.svg` · `figures/interfaces.svg` · `figures/traffic.svg`. 3절 두 그림의 건수는 아래 `sqlite3` 조회 결과를 옮겨 적은 값이다 |
| `src/ansi.mjs` | `screens/*.ansi` → 칸 격자 SVG |
| `src/render.mjs` | SVG → PNG(Chrome headless, 2배 해상도) |

넣지 않은 자료가 세 가지다.
- `sampler.mjs` 가 1분마다 남긴 원시 기록 `snapshots.jsonl`(9.3 MB): 피어 summary 전문이 들어 있다. 차트는 그 결과인 `data/series.json` 으로 다시 그릴 수 있다.
- 메인 serve 의 로그.
- 시험 중 해 본 게임 사본.

```sh
cd examples/topdown-shooter/docs/evaluation/src
node charts.mjs && node diagrams.mjs
node ansi.mjs ../screens/final-grenade-preview.ansi ../figures/game-grenade-preview.svg
node ansi.mjs ../screens/final-mp-alpha.ansi ../figures/game-mp-alpha.svg
node ansi.mjs ../screens/final-sandbox-explosion.ansi ../figures/game-sandbox-explosion.svg
node render.mjs ../figures/*.svg
rm ../figures/game-*.svg
# 원시 기록이 있을 때만: node build-data.mjs <snapshots.jsonl>
```

3절 두 그림의 건수는 시험을 돌린 컴퓨터의 broker 데이터베이스에서 다음 조회로 얻었다. 데이터베이스는 이 저장소에 넣지 않았다.

```sh
sqlite3 -readonly -header -column ~/.peer-bridge/state.db "select from_runtime||':'||from_name as sender, to_raw, kind, status, count(*) n from messages where created_at between '2026-12-11T09:00' and '2026-12-11T18:30' group by 1,2,3,4 order by n desc;"
sqlite3 -readonly -header -column ~/.peer-bridge/state.db "select p.runtime||':'||p.name as receiver, d.channel, count(*) n from deliveries d join messages m on m.msg_id=d.msg_id join peers p on p.peer_id=d.peer_id where m.created_at between '2026-12-11T09:00' and '2026-12-11T18:30' group by 1,2 order by n desc;"
```
