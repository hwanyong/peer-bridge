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
# gets only the exact commands the demo uses. Nothing runs arbitrary code (no `node *`, no shell
# builtins), nothing reads outside the project (no cat, head, tail; Read only in ./), and git takes
# no options (`git log --output=<file>` writes a file). pbridge is limited to the subcommands of the
# recorded run, and PBDEMO_DENIED_TOOLS refuses the flags that widen what a worker may do.
# The workers keep their own permissions: agy uses the account's agy settings, and codex runs in
# its workspace-write sandbox unless --sandbox says otherwise (refused here).
PBDEMO_ALLOWED_TOOLS=(
  'Bash(pbridge --version)' 'Bash(pbridge daemon status*)' 'Bash(pbridge daemon start*)'
  'Bash(pbridge peers*)' 'Bash(pbridge spawn agy --name *)' 'Bash(pbridge spawn codex --name *)'
  'Bash(pbridge workflow cross-review *)' 'Bash(pbridge workflow wait *)' 'Bash(pbridge workflow status *)'
  'Bash(pbridge close *)' 'Bash(node --test)' 'Bash(git status --short)' 'Bash(git log --oneline)'
  'Read(./**)'
)
PBDEMO_DENIED_TOOLS=(
  'Bash(pbridge * --cwd*)' 'Bash(pbridge * --sandbox*)' 'Bash(pbridge * --settings*)'
  'Bash(pbridge * --allowed-tools*)' 'Bash(pbridge * --provider*)' 'Bash(pbridge * --profile*)'
  'Bash(pbridge * --mode pane*)'
)
PBDEMO_ALLOWED_NOTE='Bash in this session runs only these commands, each on its own: pbridge --version, pbridge daemon status/start, pbridge peers, pbridge spawn agy|codex --name <name> [--mode headless] [--json], pbridge workflow cross-review/wait/status, pbridge close, node --test, git status --short and git log --oneline. Read works only inside this project. Anything else, including shell operators, is denied.'
