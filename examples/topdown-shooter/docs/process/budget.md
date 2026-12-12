# 예산 기록

전체 예산은 $180(메인 세션과 모든 하위 세션 합계)이다. 값은 잰 것만 적는다. 읽은 자리를 「출처」에 적는다. claude-peer 세션 기록은 `/tmp/claude-peer-501/<sessionId>.jsonl` 의 `turn.end` 줄의 `costUsd` 다(task 하나에 한 줄).

| 세션 | task · 카드 | 모델 | 지출(USD) | 출처 |
|---|---|---|---|---|
| `custom:shooter-main` | 첫 착수 task(09:23, 출력 4096 토큰 한도로 실패) | 기본 | 0.7973 | cli:monitor 의 메시지 |
| `custom:shooter-main` | 둘째 착수 task(설계 · 카드 작성, 09:42 끝) | 기본 | 3.9737 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-review` | 설계 검토(09:47 끝) | opus | 1.1564 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-main` | 검토 1/2 를 받은 task(09:47 끝, 반영 없이 답만 함) | 기본 | 0.6039 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-review` | 재전송 요청에 답한 task(09:48 끝) | opus | 0.0566 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-main` | 검토 2/2 반영 task(09:56 끝) | 기본 | 2.5758 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-main` | 검토 1/2 반영 task(10:02 끝, 5d662eb) | 기본 | 4.3020 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-review` | 재검토(10:03 끝, 5d662eb 대상) | opus | 0.7070 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-main` | 재검토 반영 task(10:07 끝, e41ea37) | 기본 | 1.8224 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-main` | 전달 실패 기록 · 재검토 요청 2 task(10:12 끝, f49be0b) | 기본 | 0.8213 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-review` | 재검토 2(10:13 끝, e41ea37 대상) | opus | 0.7398 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-main` | 재검토 2 반영 task(10:15 끝, 0945f13) | 기본 | 0.8646 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-review` | 재검토 3(10:15 끝, 0945f13 대상, APPROVED) | opus | 0.3005 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-review` | 참고 반영 알림에 답한 task(10:17 끝) | opus | 0.0146 | `cp_mxisqyi3e6d2d2.jsonl` |
| `custom:shooter-main` | 재검토 3 참고 반영 task(10:17 끝, 1989c38) | 기본 | 0.7732 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-main` | 설계 완료 판정 · 구현 시작 task(10:26 끝, bcf8be5) | 기본 | 1.7182 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-main` | k1 질문 c3 답 task(10:32 끝, 1230b62) | 기본 | 1.5600 | `cp_mxis708l077d04.jsonl` |
| `custom:shooter-main` | k1 결과 c6 를 요약만 하고 답하지 않은 task(10:46 끝) | 기본 | 0.3360 | `cp_mxis708l077d04.jsonl` |
| 카드 세션 k1 | k1(10:25 ~ 10:46, a8d4655) | opus · high | 7.3082 | `claude-peer cards --json --all` 의 `costUsd` |
| `custom:shooter-main` | k1 검토 · 커밋 · D-37 ~ D-39 task(watch-cards 알림으로 시작) | 기본 | 잴 수 없음 | 11:09Z 에 claude-peer 를 다시 띄우며 `cp_mxis708l077d04.jsonl` 이 지워졌다(11:10 `ls /tmp/claude-peer-501/`) |
| 카드 세션 k2 | k2(10:59 ~ 11:06, fd8d0b6) | sonnet · medium | 1.1073 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k3 | k3(10:59 ~ 11:05, 3251a45) | sonnet · medium | 0.9555 | `claude-peer cards --json --all` 의 `costUsd` |
| `custom:shooter-main` | 다시 띄운 뒤의 task 들(11:09Z ~ 11:30Z, k2 · k3 검토 · 커밋 · D-40 ~ D-44 · brief.md · k4 ~ k6 실행 · k5 c2 답) | 기본 | 잴 수 없음 | 11:30Z 에 API 사용 한도로 task 가 끝났고, 그 뒤 claude-peer 를 다시 띄우며 `cp_mxivvtl37a7237.jsonl` 이 지워졌다(12:00 `ls /tmp/claude-peer-501/` 에 `cp_mxiwq*` 두 세션뿐) |
| 카드 세션 k4 | k4(11:14 ~ 11:21, 86c7f07) | sonnet · medium | 1.2002 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k5 | k5(11:14 ~ 11:26, 7707d99) | opus · medium | 4.2917 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k6 | k6(11:14 ~ 11:21, 699cf42) | sonnet · medium | 1.2650 | `claude-peer cards --json --all` 의 `costUsd` |
| `custom:shooter-main` | 다시 띄운 뒤 task(thread `orchestration-3`, 11:54Z ~, k4 ~ k6 검토 · 커밋 · D-45 ~ D-49 · k7 ~ k9 실행) | 기본 | 잴 수 없음 | 12:02Z 에 Doghoodie 가 종료되며 claude-peer 프로세스가 끝났고, 12:02:49Z 에 다시 띄운 뒤(`.tools/logs/shooter-review.log` 의 restart 줄) `/tmp/claude-peer-501/` 에 `cp_mxiwq*` 파일이 0개였다(`ls \| grep -c mxiwq`). 12:01 뒤 watch-cards 알림을 처리하던 task 도 같은 이유로 잴 수 없다 |
| `custom:shooter-main` | 다시 띄운 뒤(12:02:49Z) 처음 세 task: orchestration-4 · orchestration-5 알림 기록, k8 result 알림을 요약만 하고 답하지 않은 task(12:06 끝) | 기본 | 0.7409 | `cp_mxixsdi5600a94.jsonl` 의 `turn.end` 세 개(0.3972 · 0.2652 · 0.0786) |
| 카드 세션 k7 | k7(12:01 ~ 12:06, db71e10) | sonnet · medium | 0.8701 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k8 | k8(12:01 ~ 12:06, a945ba5) | sonnet · medium | 1.2159 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k9 | k9(12:01 ~ 12:11, aed3adb) | opus · medium | 3.4444 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k10 | k10 첫 세션 b3218bfd(12:19 ~ 12:50, idle_timeout) | sonnet · medium | 0.4339 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k10 | k10 recover 세션 bcc18a38(13:00, c2 correction 반영, 0d43429) | sonnet · medium | 0.2846 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k13 | k13 세션 3c9ab4fc(13:12 ~ 13:13, 86f7b95) | sonnet · medium | 0.3318 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k15 | k15 세션 c25e856b(13:12 ~ 13:18, 135061c) | sonnet · medium | 0.8781 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k14 | k14 첫 세션 6b737a9b(13:35 ~ 13:46, c4 question · c5 result) | opus · medium | 4.1294 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k14 | k14 recover 세션 881e400b(14:02 ~ 14:05, c7 · c8 correction 반영, 44290b0) | opus · medium | 1.9550 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k18 | k18 세션 537c9f3b(13:54 ~ 14:05, 5e67247) | opus · medium | 2.9444 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k16 | k16 세션 6bfd8c62(14:16 ~ 14:25, 6692fbe) | opus · medium | 3.5992 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k17 | k17 세션 461b10b9(14:37 ~ 14:52, 2af26b5) | opus · high | 6.2786 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k19 | k19 세션 be0ec373(15:05 ~ 15:26, 912ed79) | opus · high | 6.9338 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k11 | k11 첫 세션 5111cfbb(15:38 ~ 16:04, blocked(budget), 커밋 전) | opus · high | 8.0278 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k11 | k11 둘째 세션 2ec75349(16:06 ~ 16:08, failed(error `network_error (HTTP 0): fetch failed`), 커밋 전) | opus · high | 1.8083 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k11 | k11 셋째 세션 1a441873(16:10 ~ 16:22, c13 · c14 result, 커밋 전) | opus · high | 3.1241 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k11 | k11 넷째 세션 e86a152d(16:35 ~ 16:47, c19 result, 7cf3cad) | opus · high | 4.0388 | `claude-peer cards --json --all` 의 `costUsd` |
| 카드 세션 k12 | k12 세션 d2873e6f(17:01 ~ 17:05, e249ef5) | sonnet · medium | 1.0495 | `claude-peer cards --json --all` 의 `costUsd` |

설계 단계 소계: 메인 16.5341(9개 task), 검토 피어 2.9750(6개 task). `jq -s '[.[]|select(.type=="turn.end")|.costUsd]|add'` 로 두 파일을 더했고 첫 task 0.7973 은 파일에 없어 따로 더했다.

구현 단계(10:58 까지): 두 파일의 `turn.end` 합 22.3260 에 첫 task 0.7973 과 k1 카드 7.3082 를 더했다.

k2 · k3(11:06 까지): 위 합에 k2 1.1073 · k3 0.9555 를 더했다. 「잴 수 없음」 행은 합에 들어가지 않는다.

k4 ~ k6(11:26 까지): 위 합에 k4 1.2002 · k5 4.2917 · k6 1.2650 을 더했다.

k7 ~ k9(12:16 까지): 위 합에 메인 0.7409 · k7 0.8701 · k8 1.2159 · k9 3.4444 를 더했다.

k10(13:12 까지): 위 합에 k10 두 세션 0.4339 · 0.2846 을 더했다.

k13(13:20 까지): 위 합에 k13 0.3318 을 더했다.

k15(13:40 까지): 위 합에 k15 0.8781 을 더했다.

k14(14:16 까지): 위 합에 k14 두 세션 4.1294 · 1.9550 을 더했다.

k18(14:18 까지): 위 합에 k18 2.9444 를 더했다.

k16(14:38 까지): 위 합에 k16 3.5992 를 더했다.

k17(15:05 까지): 위 합에 k17 6.2786 을 더했다.

k19(15:40 까지): 위 합에 k19 6.9338 을 더했다.

k11 첫 세션(16:04 까지): 위 합에 k11 8.0278 을 더했다.

k11 둘째 세션(16:08 까지): 위 합에 k11 1.8083 을 더했다.

k11 셋째 세션(16:22 까지): 위 합에 k11 3.1241 을 더했다.

k11 넷째 세션(16:47 까지): 위 합에 k11 4.0388 을 더했다.

k12(17:05 까지): 위 합에 k12 1.0495 를 더했다.

| 합계(잰 값만) | 91.3396 |
|---|---|

## 예산 판단 기준

위 표의 비용 칸은 claude-peer 값(`turn.end` 의 `costUsd`, `claude-peer cards --json --all` 의 `costUsd`)을 그대로 적는다. 예산 판단은 Claude Console 값을 기준으로 한다(cli:monitor 의 정정, thread `user-request-7`, 13:46:04Z, D-86).

| 항목 | 값 | 출처 |
|---|---|---|
| 이번 달 지출 | US$88.24 | 사용자가 보여 준 Claude Console(2026-12-11) |
| 조직 크레딧 잔액 | US$108.03 | 같은 화면 |
| 자동 충전 | 꺼짐 | 같은 화면 |
| 남은 예산 | US$91.76 | $180 - $88.24 |
| k12 · 사용자 시험 몫을 뺀 몫 | 약 US$81 | $91.76 - $10 |

잔액 $108.03 이 0 이 되면 11:30 의 사용 한도 때처럼 모든 API 호출이 실패하므로, 남은 예산보다 잔액이 더 단단한 한계다. 지금은 남은 예산($91.76)이 잔액보다 작아 남은 예산이 먼저 걸린다. cli:monitor 가 앞서(thread `user-request-6`) 보낸 지출 약 $93 은 claude-peer summary 비용과 카드 비용을 더한 값이라 Console 보다 약 $4.8 많았다.
