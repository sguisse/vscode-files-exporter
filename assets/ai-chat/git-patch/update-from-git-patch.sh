#!/bin/bash
set -euo pipefail

echo "▶️ Starting update from git patch sh file"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)"
PATCH_FILE="$SCRIPT_DIR/git-generated.patch"

echo "📁 Repository Root Directory : $REPO_ROOT"
echo "📄 Patch File : $PATCH_FILE"
echo "----------------------------------------------------------------------------------------------"

cd "$REPO_ROOT"
echo "🔄 Changing directory to repository root"
pwd

echo "📦 Applying git patch"
git apply --recount --ignore-whitespace --verbose "$PATCH_FILE"

echo "✅ Update from git patch completed"
