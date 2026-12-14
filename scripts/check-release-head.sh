#!/usr/bin/env bash
set -euo pipefail
current=$(git ls-remote --exit-code origin refs/heads/main | cut -f1)
if [[ "$current" != "${GITHUB_SHA:?}" || "$(git rev-parse HEAD)" != "$current" ]]; then
  echo "::error::This checkout no longer matches main. Refusing to deploy."
  exit 1
fi
