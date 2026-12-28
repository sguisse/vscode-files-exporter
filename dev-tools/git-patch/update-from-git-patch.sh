#!/bin/bash
set -euo pipefail

clear && clear

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
PATCH_FILE="$SCRIPT_DIR/git-generated.patch"

cd "$REPO_ROOT"
pwd

git apply --recount --ignore-whitespace --verbose "$PATCH_FILE"
npm run compile

echo "✅ refactor(webview): Split initialization.manager into modular sub-components"
