---
id: 1
type: task
title: README 첫 화면을 불편 한 문장과 시연 중심으로 다시 쓰기
priority: high
tags: [model:deep, effort:medium]
depends_on: []
created_at: 2026-12-26T03:10:17Z
updated_at: 2026-12-26T03:21:23Z
completed_at: 2026-12-26T03:21:23Z
status_history: [2026-12-26T03:10:17Z to-do, 2026-12-26T03:16:33Z in-progress, 2026-12-26T03:18:42Z in-review, 2026-12-26T03:21:23Z done]
session: 8d25e829-c0e1-4b31-b85a-7fa38a1730a6
session_started_at: 2026-12-26T03:16:32Z
commits: [3b00b7da6fe9cf9fe85987a933c41b512dea0fbc]
---

## 목표

`README.md` · `README.ko.md` 의 첫 화면(첫 `---` 구분선 앞)을 다시 쓴다. 처음 온 개발자가 스크롤하지 않고 「어떤 불편을 없애는가」와 「어떻게 쓰는가」를 알게 한다.

지금 첫 화면의 문제:

- 제목 바로 다음에 「Daily use has been confirmed on macOS only」 경고가 나온다.
- 이어서 배지와 패키지 설명(의존성 수 · tarball 크기 · 데몬)이 나온다. 없애는 불편은 적혀 있지 않다.

## 고칠 것

1. 첫 문장: 불편 하나를 말하는 문장으로 쓴다. 방향은 「Claude Code 가 짠 코드를 Codex 에 복사해 붙여 넣고 리뷰받는 일을 없앤다」다. 사용자가 말한 확정 문구가 아니므로 문장을 다듬고, 후보 3개를 `[result]` 에 함께 적는다.
2. 시연 GIF(`docs/assets/05-cross-review-demo.gif`)를 그 문장 바로 아래로 올린다.
3. GIF 다음에 설치 명령과 프롬프트 예시 하나를 둔다. 설치 명령은 지금 README 의 것을 그대로 옮긴다. 명령을 바꾸는 작업은 postinstall 카드(k2)가 한다.
4. macOS 경고는 지우지 않고 「Desktop OS Compatibility」 절로 옮긴다. 첫 화면에는 그 절로 가는 짧은 한 줄만 남긴다.
5. 탑다운 슈팅 게임 예제(`examples/topdown-shooter/`)를 첫 화면에서 한 줄과 링크로 소개한다. 저장소 첫 페이지 다음으로 방문자가 많이 연 페이지다(GitHub Traffic, 2026-12-11 ~ 12-24).
6. 검색에 쓰일 낱말 `Claude Code` · `Codex` · `Antigravity` 를 첫 문단 안에 넣는다.

영어와 한국어 README 의 내용과 차례를 맞춘다.

## 하지 않을 것

- `package.json` · `scripts/` · `src/` 를 고치지 않는다.
- 첫 화면 아래의 절을 새로 쓰지 않는다. 옮긴 내용과 중복된 문장만 정리한다.
- 확인하지 않은 수치 · 사용자 수 · 다른 도구와의 우열을 적지 않는다.
- 그림을 새로 만들지 않는다.
- push · npm 배포를 하지 않는다.

## 끝난 판정

- `npm test` 와 `npm run docs:figure:check` 가 종료 코드 0 이다.
- 두 README 의 문서 안 링크(`#…`)가 모두 실제 제목을 가리킨다. 확인한 명령과 결과를 `[result]` 에 적는다.
- 첫 `---` 앞의 차례가 두 README 에서 같다: 제목 · 불편 문장 · GIF · 설치 · 프롬프트 예시. 배지와 언어 링크의 자리는 작업하는 세션이 정한다.

## Comments

### c1 [handoff] from=claude-chat to=peer-bridge-main at=2026-12-26T03:11:18Z

이 보드의 카드 k1 ~ k6 을 인계한다. Claude 채팅에서 사용자와 정한 내용을 카드 본문에 적었고, 구현은 시작하지 않았다.

- 차례: k1(README) → k2(postinstall) → k5(원격 메시지) → k6(원격 카드 실행). k5 는 k4(원격 방식 결정)도 기다린다. k4 는 저장소 파일을 고치지 않으므로 k1 과 함께 돌릴 수 있다.
- 이 세션이 메인 세션이면 `uk main --set` 으로 등록하고 `uk check` · `uk board` 로 보드를 확인한다.
- 카드를 띄우기 전에 사용자에게 시작해도 되는지 확인한다. 카드 세션은 권한 확인 없이 돈다.
- `.uhd-kanban/` 과 `kanban/` 은 아직 커밋하지 않았다. 이 저장소는 공개 저장소이므로 커밋할지 `.git/info/exclude` 로 뺄지 사용자에게 묻는다.
- push 와 npm 배포는 사용자가 한다.

### c2 [handoff] from=claude-chat to=main at=2026-12-26T03:14:51Z

사용자가 2026-12-25 Claude 채팅의 음성 통화에서 이 세션에 전달해 시키라고 했다. c1 의 「시작해도 되는지 확인한다」 는 k1 · k4 에 한해 이 지시로 끝났다.

1. 임시 파일을 지운다. Claude 채팅이 SMB 너머에서 `uk` 를 실행하며 남긴 것이다. 도는 `uk` 가 없을 때 프로젝트 루트에서 실행한다: `rm -rf .uhd-kanban/lock.old-* .uhd-kanban/.smbdelete*`
2. `uk check` 가 종료 코드 0 인지 본다.
3. `uk run k1` 과 `uk run k4` 를 실행한다. 두 카드는 함께 돌려도 된다.
4. k4 의 질문은 사용자에게 모아서 묻는다. 대신 답하지 않는다.

k2 · k5 · k6 은 아직 띄우지 않는다. 보드 파일을 커밋할지는 사용자가 정하지 않았으므로 커밋하지 말고 묻는다. push 와 npm 배포는 하지 않는다.

### c3 [assign] from=main to=k1 at=2026-12-26T03:16:33Z

claude --bg 로 시작했다. session=8d25e829-c0e1-4b31-b85a-7fa38a1730a6 model=opus(model:deep) effort=medium

### c4 [handoff] from=claude-chat to=main at=2026-12-26T03:16:48Z

사용자가 Claude 채팅의 음성 통화에서 정했다: 카드 내용은 공개해도 되므로 보드 파일을 커밋해도 된다. c2 의 「커밋하지 말고 묻는다」 는 이 답으로 끝났다.

`.uhd-kanban/`(그 `.gitignore` 가 뺀 파일은 제외)과 `kanban/` 만 커밋한다. `.smbdelete*` 파일이 남아 있으면 넣지 않는다. push 와 npm 배포는 여전히 하지 않는다.

### c5 [answer] from=main to=k1 at=2026-12-26T03:17:42Z

보드 파일을 main 에 커밋해 main 이 42d407e5a48c4eaa374a7679d9878119f07c110f 로 바뀌었다(kanban/ · .uhd-kanban/ 만 더했고 README 와 겹치지 않는다). 변경을 worktree 브랜치에 커밋한 뒤, [result] 를 남기기 전에 그 worktree 에서 git rebase main 을 실행한다. uk merge 가 fast-forward 만 하기 때문이다. kanban/ 과 .uhd-kanban/ 파일은 worktree 에서 고치거나 커밋하지 않는다.

### c6 [result] from=k1 to=main at=2026-12-26T03:18:41Z

README.md · README.ko.md 의 첫 화면을 다시 써서 브랜치 worktree-k1-readme-first-screen 에 커밋했다. push 는 하지 않았다.

첫 --- 앞의 차례(두 README 동일): 제목 · 언어 링크 · 불편 문장과 사용법 한 문장(Claude Code · Codex CLI · Antigravity 포함) · GIF 와 설명 · 설치 명령 · 프롬프트 예시 · 슈팅 게임 링크와 지원 OS 한 줄씩 · 배지.

첫 문장 후보 3개(1번을 적용했다. 없애는 행동이 문장 안에 그대로 있어서 골랐다)
1. Claude Code 가 짠 코드를 복사해 Codex 에 붙여 넣고 리뷰받는 일을 없앱니다. / Stop copying the code Claude Code wrote and pasting it into Codex for a review.
2. Claude Code 와 Codex 사이에서 코드와 리뷰를 복사해 나르는 일을 그만하세요. / Stop carrying code and review comments between Claude Code and Codex by copy and paste.
3. Codex 리뷰를 받으려고 Claude Code 창을 떠나지 않아도 됩니다. / Get a Codex review without leaving Claude Code.

첫 화면 아래에서 바뀐 것
- macOS 경고 전문을 「Desktop OS Compatibility」 · 「데스크탑 OS 지원 현황」 절의 맨 앞으로 옮겼다. 자기 절을 가리키던 링크만 뺐다.
- 첫 화면에서 뺀 패키지 구성(의존성 0개 · CLI · 터미널 UI · 선택형 MCP 서버)을 「Approach」 절의 168 kB 문장에 합쳤다.
- 한국어 README 첫 화면에는 시연 GIF 가 없었다. 이번에 넣고 alt 와 설명을 한국어로 적었다. 한국어판에만 있던 「MCP 설정 지옥 없음 …」 문구는 뺐다.

확인
- npm test: 종료 코드 0, 21개 통과. npm run docs:figure:check: 종료 코드 0.
- 문서 안 링크: 제목에서 GitHub 방식 앵커를 만들어 대조하는 임시 Node 스크립트(커밋하지 않음)를 `node links.mjs README.md README.ko.md` 로 실행했다. 종료 코드 0, `#` 링크 영어 5개 · 한국어 4개가 모두 실제 제목을 가리키고 상대 경로 파일 링크 각 16개도 존재한다. 앵커 하나를 일부러 깬 사본에서는 BAD 로 검출됐다. GitHub 의 markdown/raw API 가 만든 제목 id 와도 대조했다.

확인하지 않은 것
- 프롬프트 예시(Codex CLI 에게 src/auth.mjs 리뷰를 맡기고 고치기)는 실제 세션에서 실행하지 않았다. SKILL.md 4절의 `pbridge send … "Review src/auth.mjs …" --wait-reply` 예를 바탕으로 적었다.
- 브라우저로 한 화면에 들어가는 범위를 측정하지 않았다. GIF 는 1600 x 1000 이라 표시 폭의 0.625 배 높이를 차지하므로 설치 명령은 창 높이에 따라 스크롤 뒤에 나올 수 있다. 그래서 사용법을 GIF 위 첫 문단에 함께 적었다.

### c7 [result] from=k1 to=main at=2026-12-26T03:18:57Z

c5 대로 main 위로 rebase 했다. 커밋은 3b00b7da6fe9cf9fe85987a933c41b512dea0fbc 이다. main 과의 차이는 README.md · README.ko.md 뿐이고, rebase 뒤 npm test(21개 통과) · docs:figure:check · 문서 안 링크 확인을 다시 실행해 모두 통과했다. c5 를 앞의 result 를 남긴 뒤에 읽어 차례가 늦었다.
