# Environment of the demo recording. Sourced by setup.sh, run-demo.sh and tui-pane.sh.
# HOME stays the real one, so claude, agy and codex use the logins already on this machine.
# peer-bridge state and the TUI's host-discovery folders point into $PBDEMO_DIR instead,
# so the demo daemon is separate from any running pbridged and the TUI lists no real session.
export PBDEMO_DIR=${PBDEMO_DIR:-/tmp/pbdemo}
export PBRIDGE_HOME="$PBDEMO_DIR/state"
export PBRIDGE_CLAUDE_DIR="$PBDEMO_DIR/empty/claude"
export PBRIDGE_CODEX_DIR="$PBDEMO_DIR/empty/codex"
export PBRIDGE_GEMINI_DIR="$PBDEMO_DIR/empty/gemini"
# pbridge reads these as the Antigravity language server address, its CSRF token and project
# (src/cli/main.mjs:255 in 0.11.0); a terminal inside the Antigravity IDE sets them. The demo uses agy.
unset ANTIGRAVITY_LS_ADDRESS ANTIGRAVITY_CSRF_TOKEN ANTIGRAVITY_PROJECT_ID

# /tmp is shared by every account on the machine. $PBDEMO_DIR/prefix/bin goes first on PATH only
# when this account owns $PBDEMO_DIR, it is not a symlink and its mode is 700; otherwise another
# account could have put its own pbridge or node there. setup.sh creates it that way.
pbdemo_use_prefix() {
  if [[ ! -d $PBDEMO_DIR || -L $PBDEMO_DIR || ! -O $PBDEMO_DIR ]]; then
    print -u2 "$PBDEMO_DIR is missing, a symlink or owned by another account; run setup.sh"
    return 1
  fi
  local mode=$(stat -f %Lp "$PBDEMO_DIR" 2>/dev/null || stat -c %a "$PBDEMO_DIR")
  if [[ $mode != 700 ]]; then
    print -u2 "$PBDEMO_DIR has mode $mode, not 700; run setup.sh"
    return 1
  fi
  export PATH="$PBDEMO_DIR/prefix/bin:$PATH"
}

# Claude Code permissions for run-demo.sh (--permission-mode dontAsk denies everything else).
# The session runs with the real logins, and the other agents' replies enter its context, so it gets
# only the exact commands the demo uses: nothing that runs arbitrary code (no `node *`), nothing that
# reads outside the project (no cat, head or tail; Read only in ./), and git without options
# (`git log --output=<file>` writes a file). `Bash(pbridge *)` matches any pbridge command line, but
# run-demo.sh puts bin/ first on the session's PATH, and bin/pbridge checks the parsed arguments
# against the forms of the recorded run before it runs the real pbridge.
PBDEMO_ALLOWED_TOOLS=(
  'Bash(pbridge *)' 'Bash(node --test)' 'Bash(git status --short)' 'Bash(git log --oneline)' 'Read(./**)'
)
PBDEMO_ALLOWED_NOTE='Bash in this session runs only pbridge, node --test, git status --short and git log --oneline, each as a command on its own; pbridge accepts only the subcommands and flags of the peer-bridge skill workflow (daemon status/start, peers, spawn agy|codex --name, workflow cross-review/wait/status, close), with every flag written as --flag value. Read works only inside this project. Anything else is denied.'
