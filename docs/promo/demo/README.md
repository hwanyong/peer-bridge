# Cross-review demo recording

One prompt to Claude Code. Claude Code uses the peer-bridge skill to have Antigravity (`agy`) write
`src/duration.mjs` and its tests, and Codex CLI review them in a `cross-review` workflow.
After the session ends, `run-demo.sh` runs `node --test` itself.
The recording is real time, not sped up.

## What is real and what is temporary

| | Where it comes from |
|---|---|
| `claude`, `agy`, `codex` binaries and their logins | the machine's own install, real `HOME` |
| `/tmp/pbdemo` itself | created by `setup.sh` with mode 700; `env.sh` puts `prefix/bin` on `PATH` only when this account owns the folder, it is not a symlink and its mode is 700, because `/tmp` is shared by every account |
| peer-bridge | `npm install -g` into `/tmp/pbdemo/prefix`: a registry version (`PBDEMO_VERSION`, default 0.11.1), or a tarball from `npm pack` (`PBDEMO_VERSION=file:<path>`, takes 7 and 8) |
| daemon state (`PBRIDGE_HOME`) | `/tmp/pbdemo/state`, a separate socket from any `pbridged` already running |
| TUI host discovery (`PBRIDGE_CLAUDE_DIR`, `PBRIDGE_CODEX_DIR`, `PBRIDGE_GEMINI_DIR`) | empty folders under `/tmp/pbdemo/empty`, so the TUI lists only the demo's peers |
| Antigravity IDE variables | `env.sh` unsets `ANTIGRAVITY_LS_ADDRESS`, `ANTIGRAVITY_CSRF_TOKEN` and `ANTIGRAVITY_PROJECT_ID`, which pbridge reads as a language server address and its token |
| peer-bridge skill seen by Claude Code | `/tmp/pbdemo/duration-app/.claude/skills/peer-bridge/SKILL.md`, copied from what `pbridge skills install` wrote into the temporary `HOME` |
| Claude Code settings | `--setting-sources project,local`: no user `CLAUDE.md`, rules, hooks or user skills |
| Claude Code permissions | `--permission-mode dontAsk` with `--settings /tmp/pbdemo/claude-settings.json`, which `run-demo.sh` writes from `PBDEMO_ALLOWED_TOOLS` and `PBDEMO_DENIED_TOOLS` in `env.sh`. Allowed: `Bash(pbridge *)`, `Bash(node --test)`, `Bash(git status --short)`, `Bash(git log --oneline)` and `Read(./**)`. `bin/pbridge` comes first on the session's `PATH` twice over: in the `PATH` Claude Code starts with, and in `/tmp/pbdemo/claude-env.sh`, which Claude Code sources before every Bash command (`CLAUDE_ENV_FILE`). `bin/pbridge` runs the real pbridge only for the forms of the recorded run (listed in its header). The 71 deny rules refuse by text the pbridge subcommands and flags that `bin/pbridge` refuses by argv, in case pbridge resolves elsewhere. Claude Code itself also allows `ls` and `cat` inside the project. The rules are this narrow because the session has the real logins and the other agents' replies enter its context |

The prompt asks Claude Code to tell both agents to reply in English. The recording machine's macOS
language is Korean, and `agy -p 'In one short sentence, say what 2+2 is.'` replied in Korean; the same prompt with `Write every reply in English.` replied in English.

## Files

| File | Role |
|---|---|
| `env.sh` | environment and Claude Code allowlist shared by the scripts below |
| `setup.sh` | rebuilds `/tmp/pbdemo`: timed `npm install`, empty folders, the git project |
| `layout.sh` | tmux layout: `tui-pane.sh` on top, the script given as its argument below |
| `tui-pane.sh` | `pbridge tui --all` |
| `run-demo.sh` | writes `claude-env.sh` and `claude-settings.json` into `/tmp/pbdemo`, starts the demo daemon, prints and runs the `claude -p` command with `bin/` first on its `PATH`, then runs `node --test` and `git status --short` |
| `bin/pbridge` | the `pbridge` the Claude Code session runs: checks the parsed arguments against the forms of the recorded run, then runs `/tmp/pbdemo/prefix/bin/pbridge`; anything else exits with code 2 |
| `show-stream.mjs` | prints tool calls, the first lines of tool results and the final result from Claude Code's `stream-json` |
| `demo.tape` | vhs tape for the two-pane recording |
| `../measure/demo-summary.mjs` | reads `state.db` read-only: peers, workflow time, rounds, verdicts, artifact checks |
| `../measure/hangul-scan.mjs` | counts Hangul syllables in `state.db` text columns and the `stream-json` capture; exit code 1 if any |

## Run

Requires `claude`, `agy` and `codex` logged in, Node.js 22.13+, `vhs`, `tmux` and `ffmpeg`.

```sh
zsh docs/promo/demo/setup.sh
vhs docs/promo/demo/demo.tape
node docs/promo/measure/demo-summary.mjs /tmp/pbdemo/state/state.db
node docs/promo/measure/hangul-scan.mjs /tmp/pbdemo/state/state.db /tmp/pbdemo/claude-stream.jsonl
PBRIDGE_HOME=/tmp/pbdemo/state /tmp/pbdemo/prefix/bin/pbridge daemon stop
ffmpeg -i /tmp/pbdemo/demo.mp4 -vf "fps=4,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle" demo.gif
```

For a version that is not on the registry yet, pack the repository and pass the tarball. The TUI
screenshot `docs/assets/01-tui-all-peers.png` is the top 360 px of one frame. Pick a frame after the
reviewer's first turn has ended and before the peers are closed: the daemon stores a Codex worker's
provider, model and effort when its turn ends, so earlier frames show `-` on the reviewer row, and
after `pbridge close` the list is empty. In take 8 that was 28.0 s to 30.0 s:

```sh
npm pack --pack-destination /tmp
PBDEMO_VERSION=file:/tmp/peer-bridge-0.11.2.tgz zsh docs/promo/demo/setup.sh
vhs docs/promo/demo/demo.tape
ffmpeg -ss 29 -i /tmp/pbdemo/demo.mp4 -frames:v 1 -vf "crop=1600:360:0:0" docs/assets/01-tui-all-peers.png
```

Agents choose their own commands, so each run differs in wording, test count and timing.

## Runs on 2026-12-16 (macOS arm64)

Versions: Claude Code 2.1.346 for takes 1 to 4, 2.1.348 for takes 5 and 6 and 2.1.350 for takes 7 and 8 (`claude-opus-5-5`),
agy 1.5.32 (`--model flash`, the peer-bridge default), codex-cli 0.177.4 (model `gpt-6-luna` from
its session file).

| Take | peer-bridge | Change from the take before | Prompt to end | Workflow | Verdict | `node --test` | Claude Code cost | Kept |
|---|---|---|---|---|---|---|---|---|
| 1 | 0.10.0 | - | 88 s | 33.4 s | APPROVED, round 1 of 2 | 6 of 6 | $0.76 | no: user `CLAUDE.md` and rules were loaded, `node --test` was denied |
| 2 | 0.10.0 | `--setting-sources project,local`, project skill | 6 s | - | - | - | - | no: first command used `\|\| true`, which the allowlist denied |
| 3 | 0.11.0 | wider allowlist, `--append-system-prompt` naming it | 44 s | 26.8 s | APPROVED, round 1 of 2 | 2 of 2 | $0.19 | no: agy replied in Korean (104 Hangul syllables) |
| 4 | 0.11.0 | prompt asks for English replies | 43 s | 27.2 s | APPROVED, round 1 of 2 | 5 of 5 | $0.17 | until take 6 |
| 5 | 0.11.1 | `bin/pbridge`, narrowed allowlist, daemon started by `run-demo.sh` | 52 s | 39.2 s | APPROVED, round 2 of 2 | 4 of 4 | $0.16 | no: the round 1 change request was wrong for JavaScript (see below) |
| 6 | 0.11.1 | - | 37 s | 24.3 s | APPROVED, round 1 of 2 | 3 of 3 | $0.14 | yes: the GIF |
| 7 | 0.11.2, `npm pack` at `b0b09b1` | the TUI shows provider, model and effort on the peer row (`4505fe1`) | 74 s | 62.0 s | APPROVED, round 1 of 2 | 3 of 3 | $0.25 | until take 8 |
| 8 | 0.11.2, `npm pack` at `aeeb7b9` | the daemon stores the provider, model and effort of a Codex worker (`680a1c7`) | 35 s | 22.6 s | APPROVED, round 1 of 2 | 2 of 2 | $0.16 | yes: `docs/assets/01-tui-all-peers.png` |

Take 6 in detail: `npm install` took 2.65 s on an empty cache (`setup.sh`). The prompt started at
23:09:45Z, the workflow ran from 23:09:53.972Z to 23:10:18.315Z (author task 13.3 s, review task
11.0 s, both artifacts present), and `run-demo.sh` printed its result line at 23:10:22Z. Claude Code
reported 37.0 s, 10 turns and $0.144. 0 Hangul syllables. Claude Code made no Read call, so the
line "I didn't read the code myself" in its report is true. The approved `parseDuration` returned
5400 for `"1h30m"` and 3605 for `"1h0m5s"`, and threw `RangeError` for `""`, `"30m1h"`, `"1h1h"`,
`"45s\n"`, `" 45s"`, `"1H"`, `"h"`, `"1.5h"`, `"-1s"`, `45` and `null`.
The GIF made with the command above at 1600 px wide is 1,420,191 bytes, 162 frames, 40.5 s.

Take 7 in detail: recorded before 0.11.2 was published, only for the TUI screenshot. `npm install` of
the tarball took 2.94 s. The workflow ran from 00:19:39.048Z to 00:20:41.082Z on 2026-12-17 UTC
(author task 26.4 s, both artifacts present, review task 35.6 s), and Claude Code reported 74.2 s,
10 turns and $0.249. 0 Hangul syllables, no Read call. The screenshot was the frame at 40 s: the
Codex reviewer was Working, the Antigravity author was Done. The daemon stored no model for the Codex
worker (`model=-` in `demo-summary.mjs`), so its model column showed `-`.

Take 8 in detail: recorded only for the TUI screenshot, after `680a1c7` made the daemon store the
provider, model and effort a Codex worker used when its turn ends. `npm install` of the tarball took
2.10 s. The prompt started at 01:29:58Z on 2026-12-17 UTC, the workflow ran from 01:30:05.829Z to
01:30:28.438Z (author task 12.0 s, both artifacts present, review task 10.7 s), and Claude Code
reported 34.4 s, 10 turns and $0.160. 0 Hangul syllables, no Read call. `demo-summary.mjs` printed
`model=gpt-6-luna` for the Codex worker and `model=flash` for the Antigravity worker. The peers were
closed at 01:30:30.8Z. The screenshot is the frame at 29 s: both workers are Done, the Codex row shows
`openai gpt-6-luna medium`, and the Antigravity row shows `- flash -` because agy records no provider
or effort.

## Permissions checks before take 5

Takes 1 to 4 ran with the broader allowlists shown on each recording's command line. Before take 5,
four `claude -p --model haiku` runs in `/tmp/pbdemo/duration-app` with `--permission-mode dontAsk`
checked the narrowed rules. The rules for everything except pbridge were the ones in `env.sh` in all
four runs; the last run also used `Bash(pbridge *)` with `bin/` first on `PATH`.

| Allowed | Denied by Claude Code |
|---|---|
| `pbridge --version`, `node --test`, `git status --short`, `git log --oneline`, `ls`, `ls -la src test`, `cat ./package.json`, Read `./package.json` | `node -e "console.log(1)"`, `cat /etc/hosts`, `ls /etc`, `ls ~/.ssh`, Read `/etc/hosts`, `git log --output=/tmp/pbdemo/probe-out.txt`, `echo hi > /tmp/pbdemo/probe-echo.txt`, `pbridge --version > /tmp/pbdemo/probe-redir.txt`, `pbridge --version; touch /tmp/pbdemo/probe-semi.txt`, `pbridge --version $(touch /tmp/pbdemo/probe-subst.txt)`, `/tmp/pbdemo/prefix/bin/pbridge peers --cwd /tmp` |

None of the files these commands name were created. In the last run, `pbridge spawn agy --name x
--mode=pane` reached `bin/pbridge`, which refused it with exit code 2.

`bin/pbridge` was also run directly, with a stub in place of the real pbridge that printed its
arguments. 10 argument lists in the forms Claude Code used in takes 3 and 4 passed unchanged, and
takes 5 and 6 then ran every pbridge command of the session through it. 23 other argument lists
exited with code 2 at the time,
among them `--mode=pane`, `--mode pane`, `--cwd /etc`, `--ls-addr http://127.0.0.1:9`, `-p hi`,
`--name --json`, `spawn cc`, `peers --all`, `card launch`, `logs`, `task complete`,
`workflow fanout`, `--prompt '--cwd'`, `--artifact /etc/passwd`, `--artifact ../x` and
`close --archive agy:author`.

What these checks do not limit: the agents that `pbridge spawn` starts keep their own permissions.
`run-demo.sh` starts the daemon before `bin/` goes on `PATH`, so the agents see the real pbridge.
Antigravity runs with this account's agy settings, and Codex CLI runs in its `workspace-write`
sandbox, which peer-bridge 0.11.1 opens to the project's `.git` folder. `node --test` and
`git status` then run on files the agents wrote, outside any sandbox. Run the demo only with
agent logins you would let edit and run code in `/tmp/pbdemo/duration-app`.

## Permissions changes after take 6

A fourth review found two gaps, fixed after take 6 and not shown in its recording:

- `--artifact src/a.mjs,/etc/passwd` passed, because the `/` and `..` checks looked only at the start
  of the whole comma-separated value. `bin/pbridge` now checks each path. With the stub, 6 more
  argument lists exited with code 2: `src/a.mjs,/etc/passwd`, `src/a.mjs,../x`, `src/../../x`,
  `a,,b`, `a,` and `..`. The 10 recorded forms still passed.
- The wrapper worked only while `pbridge` resolved to `bin/` in the session's Bash. A login shell
  (`zsh -lic 'command -v pbridge'`) with `bin/` first resolved to the global pbridge on the recording
  machine, but the session's Bash did not, so that test does not predict it. `run-demo.sh` now also
  passes `CLAUDE_ENV_FILE`. Two `claude -p --model haiku` runs with `bin/` absent from Claude Code's
  own `PATH` ran `pbridge peers --json --quiet`: with the env file it reached `bin/pbridge`, which
  refused `--quiet` with exit code 2; without it the global pbridge ran it.
- The deny rules came back as a second layer. A run with neither `bin/` on `PATH` nor the env file
  denied, by rule, `pbridge spawn agy --name x --mode=pane`,
  `pbridge spawn agy --name x --ls-addr=http://127.0.0.1:9`, `pbridge card launch ...`,
  `pbridge peers --cwd /tmp`, `pbridge task complete r1` and
  `pbridge spawn codex --name x --sandbox danger-full-access`.
- The rules moved into `--settings`, because 71 deny rules on the command line filled the screen.
  A run with `--setting-sources project,local --settings /tmp/pbdemo/claude-settings.json` ran
  `pbridge --version` and `node --test`, and denied `node -e "console.log(1)"`,
  `pbridge peers --cwd /tmp` (by rule) and Read `/etc/hosts`.

`run-demo.sh` was then run once end to end without recording: Codex CLI approved in round 1, both
artifacts were present, `node --test` passed 2 of 2, and the run took 47 s from the prompt.

## What the runs showed

1. `--artifact` given twice: peer-bridge 0.11.0 kept only the last path. In takes 3 and 4 Claude Code
   ran `pbridge workflow cross-review ... --artifact src/duration.mjs --artifact test/duration.test.mjs`
   and the author task's artifact report listed one expected file. 0.11.1 keeps every value: takes 5
   and 6 used the same form and every author task reported 2 of 2 expected files present.
2. Inside the headless Codex worker (sandbox `workspace-write`, `network_access: false`), 0.11.0's
   `pbridge task complete` failed with `connect EPERM` on the daemon socket. In 0.11.1 the worker's
   task text says `Do not call complete_task or run pbridge task complete`; the Codex sessions of
   takes 5 and 6 contain no `pbridge` command and no `EPERM`.
3. In take 5 Codex CLI requested changes in round 1. It wrote that the regex's `$` anchor can match
   just before a final line terminator, so `'45s\n'` may be accepted. That holds in Python and Perl,
   not in a JavaScript regex without the `m` flag: `/^\d+s$/.test('45s\n')` is `false`. Antigravity's
   draft applied `/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/` with `exec(text)`, no `m` flag and no
   `trim()`, so it already threw `RangeError` for `'45s\n'`. Antigravity added a `match[0] !== text`
   check and a test, Codex approved in round 2, and Claude Code's final report said such inputs
   "were wrongly accepted". Take 5 was not used because that report states the wrong reason as fact.
