---
id: 2
type: task
title: postinstall 자동 실행을 빼고 스킬 설치 안내로 바꾸기
priority: high
tags: [model:standard, effort:medium]
depends_on: [1]
created_at: 2026-12-26T03:10:18Z
updated_at: 2026-12-26T03:10:18Z
status_history: [2026-12-26T03:10:18Z to-do]
---

## 목표

`npm install` 이 스크립트를 자동으로 실행하지 않게 하고, 스킬은 사용자가 명령 한 번으로 설치하게 한다.

## 배경

- `package.json` 의 `postinstall` 이 `scripts/postinstall.mjs` 를 실행해 `peer-bridge` 스킬을 HOME 의 스킬 폴더에 쓴다.
- 보안 검사 사이트 PkgRadar(https://pkgradar.com/package/npm/peer-bridge)가 0.11.11 을 High risk 로 표시한다. 공개된 이유는 「runs code at install」(설치할 때 코드를 실행한다)이다. 악성이라는 확정 판정은 아니다. 「peer-bridge npm」 웹 검색 결과에 이 페이지가 나온다(2026-12-25 확인).
- README 에 적힌 대로 npm 12 이상은 `--allow-scripts` 가 없으면 이 스크립트를 실행하지 않고, `pnpm` · `bun` 도 실행하지 않는다. 자동 설치에 기대는 이득이 작다.
- 같은 기능의 명령 `pbridge skills install` 이 이미 있다(`src/cli/main.mjs`). `pbridge daemon start` 도 `installGlobalSkills()` 를 부른다.

## 고칠 것

1. `package.json` 에서 `scripts.postinstall` 을 뺀다. `scripts/postinstall.mjs` 를 지우고, `scripts/` 가 비면 `files` 에서도 뺀다.
2. `src/skills.mjs` 의 `npmGlobalSkillOwner` 는 postinstall 만 쓴다. 다른 사용처가 없는지 다시 찾아보고 없으면 지운다. postinstall 을 말하는 주석(`src/skills.mjs` · `src/cli/main.mjs`)을 새 동작에 맞춘다.
3. README 두 벌의 설치 안내를 아래 두 줄로 바꾼다. `&&` 는 Windows PowerShell 5.1 에서 돌지 않으므로 한 줄로 잇지 않는다.

   ```bash
   npm install -g peer-bridge
   pbridge skills install
   ```

   `--allow-scripts` · 자동 설치를 말하는 다른 문장(첫 화면 · Quickstart · 시퀀스 설명 · FAQ)도 함께 고친다. 스킬이 어느 폴더에 쓰이는지와 `pbridge skills uninstall` 안내는 남긴다.
4. 스킬을 설치하지 않은 사용자가 다음에 할 명령을 알 수 있게 한다. 스킬이 없을 때 `pbridge` 를 인자 없이 실행한 출력이나 `pbridge doctor` 에 `pbridge skills install` 을 한 줄로 안내한다. `--json` 출력의 stdout 에는 넣지 않는다. 자리는 코드를 읽고 정하고 이유를 `[result]` 에 적는다.
5. `docs/promo/demo/setup.sh` 와 `docs/promo/demo/README.md` 는 postinstall 이 쓴 스킬 사본을 쓴다. `pbridge skills install` 로 바꾼다.

## 하지 않을 것

- 스킬 내용(`skills/peer-bridge/SKILL.md`)과 설치 대상 폴더를 바꾸지 않는다.
- `pbridge daemon start` 의 스킬 설치 동작을 바꾸지 않는다. 바꿀 이유를 찾으면 `[question]` 으로 올린다.
- 판본을 올리지 않고, push · npm 배포를 하지 않는다. 배포는 사용자가 한다.

## 끝난 판정

- `npm test` · `npm run release:check` 가 종료 코드 0 이다.
- `npm pack` 한 tarball 의 `package.json` 에 `preinstall` · `install` · `postinstall` 이 없다.
- 임시 HOME 과 임시 prefix 에 그 tarball 을 설치하면 스킬 폴더가 생기지 않는다. 이어서 그 `pbridge skills install` 을 실행하면 생긴다. 실제 HOME 의 스킬 사본은 건드리지 않는다.
- `git grep -nE "postinstall|allow-scripts"` 에 남은 줄마다 남긴 이유를 `[result]` 에 적는다.

PkgRadar 의 표시가 사라지는지는 새 판본을 배포한 뒤에만 확인할 수 있으므로 이 카드의 끝난 판정에 넣지 않는다.
