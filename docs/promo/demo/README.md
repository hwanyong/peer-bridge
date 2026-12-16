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
| peer-bridge | `npm install -g` from the registry into `/tmp/pbdemo/prefix` (`PBDEMO_VERSION`, default 0.11.0) |
| daemon state (`PBRIDGE_HOME`) | `/tmp/pbdemo/state`, a separate socket from any `pbridged` already running |
| TUI host discovery (`PBRIDGE_CLAUDE_DIR`, `PBRIDGE_CODEX_DIR`, `PBRIDGE_GEMINI_DIR`) | empty folders under `/tmp/pbdemo/empty`, so the TUI lists only the demo's peers |
| peer-bridge skill seen by Claude Code | `/tmp/pbdemo/duration-app/.claude/skills/peer-bridge/SKILL.md`, copied from what the postinstall wrote into the temporary `HOME` |
| Claude Code settings | `--setting-sources project,local`: no user `CLAUDE.md`, rules, hooks or user skills |
| Claude Code permissions | `--permission-mode dontAsk` with `PBDEMO_ALLOWED_TOOLS` and `PBDEMO_DENIED_TOOLS` from `env.sh`. Allowed: the pbridge subcommands of the recorded run (`--version`, `daemon status`/`start`, `peers`, `spawn agy`/`codex --name`, `workflow cross-review`/`wait`/`status`, `close`), `node --test`, `git status --short`, `git log --oneline`, and Read inside the project. Denied on any pbridge command: `--cwd`, `--sandbox`, `--settings`, `--allowed-tools`, `--provider`, `--profile`, `--mode pane`. Claude Code itself also allows `ls` and `cat` inside the project. The list is this narrow because the session has the real logins and the other agents' replies enter its context |

The prompt asks Claude Code to tell both agents to reply in English. The recording machine's macOS
language is Korean, and `agy -p 'In one short sentence, say what 2+2 is.'` replied in Korean; the same prompt with `Write every reply in English.` replied in English.

## Files

| File | Role |
|---|---|
| `env.sh` | environment shared by the scripts below |
| `setup.sh` | rebuilds `/tmp/pbdemo`: timed `npm install`, empty folders, the git project |
| `layout.sh` | tmux layout: `tui-pane.sh` on top, the script given as its argument below |
| `tui-pane.sh` | `pbridge tui --all` |
| `run-demo.sh` | prints and runs the `claude -p` command, then `node --test` and `git status --short` |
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

Agents choose their own commands, so each run differs in wording, test count and timing.

## Runs on 2026-12-16 (macOS arm64)

Versions: Claude Code 2.1.346 (`claude-opus-5-5`), agy 1.5.32 (`--model flash`, the peer-bridge
default), codex-cli 0.177.4 (model `gpt-6-luna` from its session file).

| Take | peer-bridge | Change from the take before | Prompt to end | Workflow | Verdict | `node --test` | Claude Code cost | Kept |
|---|---|---|---|---|---|---|---|---|
| 1 | 0.10.0 | - | 88 s | 33.4 s | APPROVED, round 1 of 2 | 6 of 6 | $0.76 | no: user `CLAUDE.md` and rules were loaded, `node --test` was denied |
| 2 | 0.10.0 | `--setting-sources project,local`, project skill | 6 s | - | - | - | - | no: first command used `\|\| true`, which the allowlist denied |
| 3 | 0.11.0 | wider allowlist, `--append-system-prompt` naming it | 44 s | 26.8 s | APPROVED, round 1 of 2 | 2 of 2 | $0.19 | no: agy replied in Korean (104 Hangul syllables) |
| 4 | 0.11.0 | prompt asks for English replies | 43 s | 27.2 s | APPROVED, round 1 of 2 | 5 of 5 | $0.17 | yes |

Takes 1 to 4 ran with the broader allowlists shown on each recording's command line. After take 4
the lists were narrowed to the two arrays in `env.sh`. Three `claude -p --model haiku` runs with
these flags in `/tmp/pbdemo/duration-app` gave these results:

| Allowed | Denied |
|---|---|
| `pbridge --version`, `pbridge daemon status`, `node --test`, `git log --oneline`, `ls`, `ls -la src test`, `cat ./package.json`, Read `./package.json` | `pbridge peers --cwd /tmp --json` (by the deny rule), `pbridge logs --tail 1`, `node -e "console.log(1)"`, `git log --output=/tmp/pbdemo/probe-out.txt`, `echo hi > /tmp/pbdemo/probe-echo.txt`, `cat /etc/hosts`, `ls /etc`, `ls ~/.ssh`, Read `/etc/hosts` |

The two files named in the denied commands were not created. The next recording uses these lists.

What the lists do not limit: the agents that `pbridge spawn` starts keep their own permissions.
Antigravity runs with this account's agy settings, and Codex CLI runs in its `workspace-write`
sandbox, which peer-bridge 0.11.0 opens to the project's `.git` folder. `node --test` and
`git status` then run on files the agents wrote, outside any sandbox. Run the demo only with
agent logins you would let edit and run code in `/tmp/pbdemo/duration-app`.

Take 4 in detail: `npm install` took 4.14 s on an empty cache (`setup.sh`). The prompt started at
22:41:41Z, the workflow ran from 22:41:52.275Z to 22:42:19.500Z (author task 12.4 s, review task
12.7 s), and `run-demo.sh` printed its result line at 22:42:24Z. 0 Hangul syllables.
The GIF made with the command above at 1600 px wide is 1,303,493 bytes, 182 frames, 45.5 s.

## Two things the runs showed

1. `--artifact` given twice keeps only the last path. In takes 3 and 4 Claude Code ran
   `pbridge workflow cross-review ... --artifact src/duration.mjs --artifact test/duration.test.mjs`
   and the author task's artifact report listed one expected file. The help text documents
   `--artifact <p1,p2>`. Take 1 used the comma form and the report listed two files.
   Reported to the peer-bridge maintainer session; not changed here.
2. Inside the headless Codex worker (sandbox `workspace-write`, `network_access: false`),
   `pbridge task complete` failed with `connect EPERM` on the daemon socket. The verdict still
   reached the workflow through the worker's final output. Reported; not changed here.
