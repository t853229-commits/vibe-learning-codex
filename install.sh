#!/bin/bash
# Codex branch: do not download or overwrite another upstream installation.
set -euo pipefail
cd "$(dirname "$0")"
node --version
codex --version
echo "Use codex login if needed; start with node serve.mjs. Mac integrations are not yet tested."
