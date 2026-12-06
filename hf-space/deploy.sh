#!/usr/bin/env bash
# Stage the repo layout the Dockerfile expects and push it to a Hugging Face Space.
# Usage: hf-space/deploy.sh https://huggingface.co/spaces/<user>/<space>
# Git asks for your HF username and an access token (write scope) as the password.
set -euo pipefail

HF_REMOTE="${1:?usage: deploy.sh https://huggingface.co/spaces/<user>/<space>}"
ROOT="$(git rev-parse --show-toplevel)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

for dir in api-gateway register login menu inventory order payment staff report; do
  mkdir -p "$STAGE/$dir"
  rsync -a --exclude node_modules --exclude .env --exclude test.js --exclude Dockerfile \
    "$ROOT/$dir/" "$STAGE/$dir/"
done

mkdir -p "$STAGE/hf-space"
cp "$ROOT/hf-space/start.js" "$STAGE/hf-space/start.js"
cp "$ROOT/hf-space/Dockerfile" "$STAGE/Dockerfile"
cp "$ROOT/hf-space/README.md" "$STAGE/README.md"

cd "$STAGE"
git init -q -b main
git add -A
git commit -q -m "Deploy $(git -C "$ROOT" rev-parse --short HEAD)"
# The Space repo only holds this generated snapshot, so overwrite its history.
git push --force "$HF_REMOTE" main
