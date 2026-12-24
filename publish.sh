#!/usr/bin/env bash
# Puts the current build on the gh-pages branch, which GitHub Pages serves.
set -euo pipefail
cd "$(dirname "$0")"
node build.mjs
work=$(mktemp -d)
git fetch -q origin gh-pages
git worktree add -q --detach "$work" origin/gh-pages
cp dist/* "$work"/
git -C "$work" add -A
git -C "$work" commit -qm "${1:-Publish the app}" && git -C "$work" push -q origin HEAD:gh-pages && echo "Published $(cat dist/version.json)"
git worktree remove --force "$work"
