# Environment of the demo recording. Sourced by setup.sh, run-demo.sh and tui-pane.sh.
# HOME stays the real one, so claude, agy and codex use the logins already on this machine.
# peer-bridge state and the TUI's host-discovery folders point into $PBDEMO_DIR instead,
# so the demo daemon is separate from any running pbridged and the TUI lists no real session.
export PBDEMO_DIR=${PBDEMO_DIR:-/tmp/pbdemo}
export PATH="$PBDEMO_DIR/prefix/bin:$PATH"
export PBRIDGE_HOME="$PBDEMO_DIR/state"
export PBRIDGE_CLAUDE_DIR="$PBDEMO_DIR/empty/claude"
export PBRIDGE_CODEX_DIR="$PBDEMO_DIR/empty/codex"
export PBRIDGE_GEMINI_DIR="$PBDEMO_DIR/empty/gemini"
