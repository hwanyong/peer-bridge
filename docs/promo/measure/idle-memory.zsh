#!/bin/zsh
# Idle memory of one macOS desktop app, for comparing desktop agent apps with pbridged (proc-memory.mjs).
# Usage: zsh idle-memory.zsh <label> <app bundle path> [extra match]...
# Opens the app with `open`, runs proc-memory.mjs 30, 60 and 90 s after the open (selecting the
# processes whose command line contains "<bundle>/Contents/" or an extra match, and their
# descendants), lists processes that started in that time but were not selected, then sends SIGTERM
# to the app's main process and waits up to 30 s for the selected processes to end. An extra match
# is for a helper the app starts outside its bundle and detaches from itself (parent pid 1).
# Results go to $OUT (default ./idle-memory.jsonl).
# Run it on the machine being measured, with nothing typed into the app while it runs.
set -u
zmodload zsh/datetime
label=$1
app=${2%/}
here=${0:A:h}
out=${OUT:-$PWD/idle-memory.jsonl}
matches=("$app/Contents/" "${@:3}")
node=${NODE:-node}

typeset -A before
for pid in ${(f)"$(ps -axo pid=)"}; do before[${pid// /}]=1; done

open "$app" || exit 1
t0=$EPOCHSECONDS
for at in 30 60 90; do
  (( wait = t0 + at - EPOCHSECONDS ))
  (( wait > 0 )) && sleep $wait
  "$node" "$here/proc-memory.mjs" "$label@${at}s" "${matches[@]}" >> "$out"
done

# This script and its ancestors carry the match strings as arguments, so they are left out.
typeset -A ancestors
pid=$$
while (( pid > 1 )) && [[ -z ${ancestors[$pid]-} ]]; do
  ancestors[$pid]=1
  pid=${$(ps -o ppid= -p $pid)// /}
done

# Prints "pid ppid command" for each running process whose command line contains one of the
# match strings as plain text (pgrep would read the parentheses in "T3 Code (Beta)" as a regex group).
selected() {
  local pid ppid command pattern
  ps -axo pid=,ppid=,command= | while read -r pid ppid command; do
    [[ -n ${ancestors[$pid]-} ]] && continue
    for pattern in "${matches[@]}"; do
      [[ $command == *"$pattern"* ]] && { print -r -- "$pid $ppid $command"; break }
    done
  done
}

print -r -- "# $label: processes started since the open whose command line has none of: ${(j:, :)matches}" >> "$out.other"
ps -axo pid=,ppid=,command= | while read -r pid ppid command; do
  [[ -n ${before[$pid]-} || -n ${ancestors[$pid]-} ]] && continue
  for pattern in "${matches[@]}"; do [[ $command == *"$pattern"* ]] && continue 2; done
  print -r -- "$pid $ppid ${command[1,140]}" >> "$out.other"
done

# The main process is the one launchd started (parent pid 1) from <bundle>/Contents/MacOS/.
main=${${(M)${(f)"$(selected)"}:#<-> 1 ${app}/Contents/MacOS/*}%% *}
[[ -n $main ]] && kill -TERM $main
for i in {1..30}; do
  [[ -z $(selected) ]] && break
  sleep 1
done
left=${(j: :)${${(f)"$(selected)"}%% *}}
print -r -- "$label: SIGTERM to main ${main:-none}; still running after ${i} s: ${left:-none}"
