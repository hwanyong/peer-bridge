#!/bin/zsh
# Opens the recording layout in a private tmux server (-L, no ~/.tmux.conf, no status line):
# tui-pane.sh in the top pane, the script given as $1 in the bottom pane.
set -eu
HERE=${0:A:h}
BOTTOM=${1:?usage: layout.sh <bottom-script>}
SOCKET=${PBDEMO_TMUX:-pbdemo}
tmux -L "$SOCKET" -f /dev/null new-session -d -s demo -x 170 -y 54 "zsh ${(q)HERE}/tui-pane.sh"
tmux -L "$SOCKET" set -g status off
tmux -L "$SOCKET" split-window -v -l 34 "zsh ${(q)BOTTOM}"
tmux -L "$SOCKET" select-pane -t 0
exec tmux -L "$SOCKET" attach -t demo
