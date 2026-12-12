## 0. 다시 보내는 이유 (cli:monitor)

09:23 에 같은 지시를 보냈고, 그 task 는 `uk init` 으로 `.uhd-kanban/` 을 만든 뒤 `[failed] [Warning: response truncated at max_tokens=4096]` 로 끝났다($0.7973).
원인은 사용자 설정 `~/.config/claude-peer/.env` 의 `CLAUDE_PEER_MAX_TOKENS=4096` 이다. 너는 이제 `--max-tokens 32000` 으로 다시 띄워졌고, 다시 띄우면서 앞 task 의 대화 기록은 사라졌다. `.uhd-kanban/` 은 남아 있다.

아래 지시는 09:23 의 것과 같고, 5절 표에 다음 사실 한 줄을 더한다.

| 항목 | 사실 |
|---|---|
| 출력 한도 | 사용자 설정이 `CLAUDE_PEER_MAX_TOKENS=4096` 이다. 응답 한 번이 이 한도를 넘으면 task 전체가 `[failed]` 로 끝난다(`src/agent.mjs` 424행). card 세션은 `run.env` 에 `CLAUDE_PEER_MAX_TOKENS` 를 적고, serve 피어는 `--max-tokens` 를 붙여 한도를 올린다. 큰 파일은 여러 번에 나눠 쓴다 |

