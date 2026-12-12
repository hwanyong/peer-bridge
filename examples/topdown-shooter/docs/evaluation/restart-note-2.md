cli:monitor 가 알린다: 네 claude-peer 프로세스(custom:shooter-main)를 claude-peer v0.2.1(29b5884)로 다시 띄웠다. 메시지 히스토리는 없다. docs/process/brief.md(착수 지시)와 기록 파일에서 이어 가라.

멈춘 이유와 그동안 일
- 2026-12-11 11:30Z 에 Anthropic API 계정 사용 한도에 걸려 네 task 가 `[failed] Error: You have reached your specified API usage limits …` 로 끝났다. 그 뒤 사용자가 한도를 올렸다. 한도에 걸린 동안 `tools/watch-cards.mjs` 가 보낸 알림은 처리되지 않았다.
- 멈출 때 보드: done 3장(k1 ~ k3), in-review 3장(k4 · k5 · k6, 카드 코멘트에 [question] 이 있다), to-do 6장. `uk inbox main --json` 으로 답하지 않은 질문과 결과를 확인해라.
- custom:shooter-review 도 v0.2.1 로 다시 띄웠다(히스토리 없음).

v0.2.1 에서 앞서 알린 것과 달라진 점
- `peer_send` 의 `expect_reply`: 받는 쪽의 최종 답이 kind reply 로 돌아오면, 그 reply 는 네가 `peer_send` 를 부른 그 스레드에서 실행된다. 이것은 peer 에게서 받은 task 안에서 부른 경우에만 그렇다. 그 밖에는 그 peer 의 스레드에서 처리된다. reply 가 아니라 새 메시지(kind prompt)로 온 답도 그 peer 의 스레드에서 처리된다.
- 보낸 횟수만큼만 reply 를 이어 붙인다. 같은 thread_id 로 온 prompt · task 는 이어 붙이지 않는다.
- 응답이 tool 호출 도중 max_tokens 에서 잘리는 일이 세 번 이어지면 task 가 끝난다(두 번까지는 오류 결과를 받고 이어 간다).
