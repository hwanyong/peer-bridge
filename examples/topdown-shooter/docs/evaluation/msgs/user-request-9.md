사용자 결정(cli:monitor 가 전한다, 네 17:16 log 의 「정할 것」 첫째 줄에 대한 답). 사용자 원문: 「examples/ 폴더에 넣어」.

1. 이 게임은 peer-bridge 저장소(https://github.com/hwanyong/peer-bridge)의 `examples/topdown-shooter/` 로 들어간다. 그 저장소에는 이미 `examples/ansi-snake/` 가 같은 방식(파일만, git 히스토리 없이)으로 있다. 옮기는 것은 모니터가 이 저장소의 마지막 커밋을 `git archive` 해서 한다(peer-bridge 쪽 커밋은 사용자 승인 뒤). 너는 이 저장소 안에서만 고친다.
- 이름 `topdown-shooter` 는 README 제목 「TOPDOWN SHOOTER」에서 모니터가 정했다. 다른 이름이 맞다고 보면 이유와 함께 알려라.

2. README 에 넣을 것: peer-bridge 저장소 링크, 그리고 `examples/topdown-shooter/` 안에서 실행한다는 것(명령은 지금처럼 이 폴더 기준 상대 경로). peer-bridge 루트 문서로 가는 링크는 상대 경로(`../../README.md`)로 적어라.

3. 공개 저장소로 나가므로 모니터가 `git grep` 으로 찾은 세 곳을 고쳐라. 줄 번호는 지금 HEAD(be02fec) 기준이다.
- `docs/process/brief.md:7`: 사용자 홈 아래 절대 경로 `/Users/<사용자>/LOCAL/...`. 「이 저장소」로 적거나 저장소 루트 기준으로 적어라.
- `kanban/4-done/0180-k11-통합-·-밸런스-·-성능.md:85`: `/var/folders/...` 임시 경로. `$TMPDIR/k11/d94.mjs` 로.
- `docs/design/audio.md:196` 의 「Mac Studio」 · `decisions.md:64`: 장비 이름은 비밀이 아니므로 둬도 된다(모니터 판단). 고칠지는 네가 정하라.
- 모니터가 0건을 확인한 것: 이메일, `192.168.`, `/private/tmp/claude-501`, API 키 · 토큰 이름. 고친 뒤 같은 검사를 다시 돌려 0건을 확인하라: `git grep -nE "/Users/|/var/folders/|/private/tmp/claude"`.

4. 예산: 모니터 어림으로 $180 가운데 남은 것은 $26 ~ $31 이다(claude-peer 값 합 약 $154, 사용자에게 Console 값을 다시 요청했다). 이 작업은 카드를 띄우지 말고 네가 직접 고쳐 커밋하라. 고칠 곳이 문서 몇 줄이라 카드 세션의 시작 비용이 더 크다.

5. 30 FPS(D-96)는 사용자가 아직 정하지 않았다. 사용자가 실제 터미널에서 재 보고 정한다. 정하면 모니터가 전한다.
