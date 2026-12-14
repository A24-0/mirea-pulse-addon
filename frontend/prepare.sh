#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
base=$(cat frontend/shell.ref)
if ! git cat-file -e "$base^{commit}" 2>/dev/null; then
  git fetch --no-tags origin "$base"
fi
mkdir -p .runtime
tmp=$(mktemp -d .runtime/events.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
git archive "$base" src public index.html package.json package-lock.json tsconfig.app.json tsconfig.json tsconfig.node.json vite.config.ts vitest.config.ts | tar -x -C "$tmp"
git apply --unidiff-zero -p2 --directory="$tmp" frontend/shell.patch
cp -R frontend/src/events "$tmp/src/"
if [[ -d .runtime/shell/node_modules ]] && cmp -s "$tmp/package-lock.json" .runtime/shell/package-lock.json; then
  mv .runtime/shell/node_modules "$tmp/"
else
  (cd "$tmp" && npm ci --no-audit --no-fund)
fi
(cd "$tmp" && npm run build)
mkdir -p frontend
rm -rf .runtime/shell frontend/dist
mv "$tmp" .runtime/shell
cp -R .runtime/shell/dist frontend/dist
