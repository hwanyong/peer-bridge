# Environment of the demo recording. Sourced by setup.sh, run-demo.sh and tui-pane.sh.
# HOME stays the real one, so claude, agy and codex use the logins already on this machine.
# peer-bridge state and the TUI's host-discovery folders point into $PBDEMO_DIR instead,
# so the demo daemon is separate from any running pbridged and the TUI lists no real session.
export PBDEMO_DIR=${PBDEMO_DIR:-/tmp/pbdemo}
export PBRIDGE_HOME="$PBDEMO_DIR/state"
export PBRIDGE_CLAUDE_DIR="$PBDEMO_DIR/empty/claude"
export PBRIDGE_CODEX_DIR="$PBDEMO_DIR/empty/codex"
export PBRIDGE_GEMINI_DIR="$PBDEMO_DIR/empty/gemini"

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
# The session runs with the real logins, and the other agents' replies enter its context, so it
# gets only the commands the demo uses: nothing that runs arbitrary code (no `node *`) and nothing
# that reads files outside the project (no cat, head, tail or `git diff --no-index`; Read only in ./).
# `pbridge *` stays: it is the tool being shown, and the agents it starts work in the project folder.
PBDEMO_ALLOWED_TOOLS=(
  'Bash(pbridge *)' 'Bash(node --test)' 'Bash(ls *)' 'Bash(git status*)' 'Bash(git log*)'
  'Bash(echo *)' 'Bash(which *)' 'Bash(sleep *)' 'Bash(true)' 'Read(./**)'
)
PBDEMO_ALLOWED_NOTE='Bash in this session runs only pbridge, node --test, ls, git status, git log, echo, which, sleep and true, and Read works only inside this project. Other commands are denied, so run those as separate commands.'
