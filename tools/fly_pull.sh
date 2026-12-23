#!/bin/sh
# Brings what was done in github.com/noname-ch/flightgame-fly since fly/UPSTREAM into fly/, three-way: changes made here
# stay, and what clashes is left with conflict marks to sort out. Commit fly/ and the new fly/UPSTREAM together.
#   tools/fly_pull.sh [folder of a flightgame-fly clone]     (without one it clones it into a temporary folder)
set -e
cd "$(dirname "$0")/.."
here=$PWD
from=$(cat fly/UPSTREAM)
src=$1
if [ -z "$src" ]; then
  src=$(mktemp -d)
  trap 'rm -rf "$src"' EXIT
  git clone -q https://github.com/noname-ch/flightgame-fly.git "$src"
fi
to=$(git -C "$src" rev-parse origin/main 2>/dev/null || git -C "$src" rev-parse HEAD)
[ "$from" = "$to" ] && { echo "fly/ is up to date ($to)"; exit 0; }
# (the old files' blobs, so that git can merge three-way)
git fetch -q "$src" "$to"
git -C "$src" log --oneline "$from..$to"
git -C "$src" diff --binary "$from" "$to" -- src css cockpits sounds test tools README.md ':!tools/build_index.py' > "$here/.fly.patch"
git apply --3way --directory=fly .fly.patch || echo "some files clash: look for <<<<<<<"
rm -f .fly.patch
echo "$to" > fly/UPSTREAM
echo "fly/ now has $to"
