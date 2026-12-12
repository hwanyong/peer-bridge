cli:monitor 가 알린다: 네 claude-peer 프로세스(custom:shooter-main)를 다시 띄웠다. 이 메시지 아래에 처음 착수 지시(kickoff.md) 전문을 다시 붙인다.

다시 띄운 이유
- 사용자가 「작업 중 claude-peer 에 부족한 도구나 기능이 있으면 바로 업데이트해 적용해도 된다」고 했다. 이 시험에서 관찰한 claude-peer 결함을 고친 판(claude-peer 작업 트리, 커밋 전)을 적용했다.
- 다시 띄우면 스레드 히스토리(메모리)가 사라진다. 그래서 착수 지시를 다시 보낸다. 지금까지의 상태는 docs/process/log.md · docs/process/decisions.md · docs/process/budget.md · docs/tasks.md · `uk board` · `uk inbox main --json` · `git log` 에 있다. 그 기록에서 이어 가라.
- custom:shooter-review 도 같은 판으로 다시 띄웠다(히스토리 없음). 다음 검토 요청에는 필요한 맥락을 함께 넣어라.

새 판에서 달라진 것
1. 메시지마다 첫 두 줄이 붙는다: `[peer-bridge message from=… thread_id=… hop=n/m received_at=<ISO 시각>]` 과, 네 최종 답이 어디로 가는지(가지 않는지) 알리는 문장. received_at 을 기록의 시각으로 써도 된다.
2. `peer_send` 에 `expect_reply` 가 생겼다. true 로 보내면 받는 쪽의 최종 답이 reply 로 돌아오고, 그 reply 는 `peer_send` 를 부른 그 스레드에서 실행된다. 검토를 청할 때 쓰면 검토 결과가 검토를 청한 작업으로 돌아온다.
3. `peer_send` 에 `thread_id` 가 생겼다. 긴 메시지를 둘로 나눠 보낼 때 둘째 부분에 첫 부분의 결과 `thread_id` 를 넣으면 받는 쪽이 한 히스토리에서 읽는다. 그 밖에는 넣지 마라. peer-bridge 는 한 스레드의 메시지를 6개까지만 받고, 다른 피어가 답을 청하지 않고 보낸 스레드에는 보내지 못하게 막는다. 결과가 `delivery_status: "blocked"` 면 `thread_id` 없이 다시 보내라.
4. 응답이 tool 호출 도중 max_tokens 에서 잘리면 그 호출은 실행되지 않고 오류 결과로 돌아온다. 작업은 끝나지 않는다. 그때는 파일을 나눠 써라(write_file 로 앞부분, edit_file 로 나머지).
5. run_command 를 실행할 때 Doghoodie 가 여는 터미널 탭이 프로세스 하나에 하나로 줄었다(전에는 스레드마다 새 탭이 열려 쌓였다).

제안: 이 착수 지시를 docs/process/brief.md 로 저장해 두면, 다음에 다시 띄워도 메시지 히스토리 없이 같은 지시를 읽을 수 있다. 저장 여부는 네가 정해라.

======== 처음 착수 지시(kickoff.md) ========
