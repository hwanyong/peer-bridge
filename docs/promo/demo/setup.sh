#!/bin/zsh
# Prepares $PBDEMO_DIR (default /tmp/pbdemo) before the recording.
#   home/          temporary HOME for the npm install only: the postinstall writes its SKILL.md copies here,
#                  not into the real ~/.agents, ~/.claude or ~/.codex
#   cache/         empty npm cache
#   prefix/        npm global prefix with peer-bridge $PBDEMO_VERSION: a registry version (default 0.11.1), or
#                  file:<path to .tgz> for a build that is not published yet (npm pack --pack-destination <dir>)
#   state/         PBRIDGE_HOME of the demo daemon
#   empty/*/       host-discovery folders for the TUI
#   duration-app/  the git repository the agents work in. Its .claude/skills/peer-bridge/SKILL.md is the
#                  copy the postinstall wrote into home/; run-demo.sh starts Claude Code with
#                  --setting-sources project,local, which loads project skills and leaves out the
#                  real ~/.claude (CLAUDE.md, rules, hooks, user skills). .git/info/exclude hides .claude/.
set -eu
source "${0:A:h}/env.sh"
case "$PBDEMO_DIR" in
  /tmp/*|/private/tmp/*) ;;
  *) print -u2 "PBDEMO_DIR must be under /tmp: $PBDEMO_DIR"; exit 2 ;;
esac
VERSION=${PBDEMO_VERSION:-0.11.1}
SPEC="peer-bridge@$VERSION"
# npm's allowScripts lets a registry package run its postinstall by name, and a tarball only by its file: spec.
ALLOW=peer-bridge
[[ $VERSION == file:* ]] && ALLOW=$VERSION

rm -rf "$PBDEMO_DIR"
# No -p: if another account created $PBDEMO_DIR after the rm, mkdir fails and set -e stops here.
mkdir -m 700 "$PBDEMO_DIR"
mkdir -p "$PBDEMO_DIR"/{home/.codex,cache,prefix,state,empty/claude,empty/codex,empty/gemini,duration-app}

# prefix/bin goes first on PATH because peer-bridge 0.11.2 and later write the skill copies only when the
# installed pbridge is the first pbridge on PATH; run-demo.sh puts the same folder first (pbdemo_use_prefix).
/usr/bin/time -p env HOME="$PBDEMO_DIR/home" PATH="$PBDEMO_DIR/prefix/bin:$PATH" npm_config_cache="$PBDEMO_DIR/cache" \
  npm install -g --prefix "$PBDEMO_DIR/prefix" --no-fund --no-audit --allow-scripts="$ALLOW" "$SPEC"

cd "$PBDEMO_DIR/duration-app"
git init -q
print -r -- '{ "name": "duration-app", "private": true, "type": "module" }' > package.json
mkdir -p .claude/skills/peer-bridge
cp "$PBDEMO_DIR/home/.claude/skills/peer-bridge/SKILL.md" .claude/skills/peer-bridge/SKILL.md
print -r -- '.claude/' >> .git/info/exclude
git add package.json
git -c user.name=demo -c user.email=demo@example.invalid commit -q -m 'empty project'
