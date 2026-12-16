#!/bin/zsh
# Top pane of the recording: the peer-bridge TUI for all projects.
# It starts before the daemon and connects when the daemon is up (the viewer retries every 2.5 s).
source "${0:A:h}/env.sh"
pbdemo_use_prefix || exit 1
cd "$PBDEMO_DIR/duration-app"
exec pbridge tui --all
