# Records the cross-review demo. Run from the repository root after setup.sh:
#   zsh docs/promo/demo/setup.sh && vhs docs/promo/demo/demo.tape
# Never run `vhs publish`: it uploads the recording.
Output "/tmp/pbdemo/demo.mp4"
Require tmux
Set Shell zsh
Set FontSize 15
Set Width 1600
Set Height 1000
Set Padding 16
Set Framerate 4
Set WaitTimeout 45m
Hide
Type "PBDEMO_TMUX=pbdemo zsh docs/promo/demo/layout.sh docs/promo/demo/run-demo.sh"
Enter
Sleep 2s
Show
Wait+Screen@45m /DEMO DONE/
Sleep 5s
Screenshot "/tmp/pbdemo/demo-end.png"
