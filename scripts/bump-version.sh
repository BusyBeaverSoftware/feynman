#!/usr/bin/env bash
# The only way the version changes (spec: Tooling » Release and packaging): edits package.json
# (and its lockfile) and src-tauri/tauri.conf.json identically, then commits just those files.
set -euo pipefail

case "${1:-}" in
  major | minor | patch) ;;
  *)
    echo "usage: scripts/bump-version.sh <major|minor|patch>" >&2
    exit 2
    ;;
esac

cd "$(git rev-parse --show-toplevel)"
if [[ -n "$(git status --porcelain)" ]]; then
  echo "bump-version: commit or remove your changes first; the bump gets its own commit" >&2
  exit 1
fi

npm version "$1" --no-git-tag-version >/dev/null
new="$(node -p "require('./package.json').version")"
# sed rather than a JSON rewrite, which would reflow the file and fail `prettier --check`.
sed -i -E '0,/"version": "[^"]+"/s//"version": "'"$new"'"/' src-tauri/tauri.conf.json

git add package.json package-lock.json src-tauri/tauri.conf.json
git commit --quiet -m "Bump version to $new"
echo "$new"
