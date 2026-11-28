#!/usr/bin/env bash

# ===================================================================================================
# FILES EXPORTER - FULL LOCAL BUILD & TEST PIPELINE
# ===================================================================================================
# This script validates/compiles Python scripts, executes the Python test suite,
# installs Node.js dependencies, builds the VS Code extension, and packages a local VSIX
# without changing the extension version or publishing to the Marketplace.
# ===================================================================================================

set -e

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "${ROOT_DIR}"

echo "🚀 Starting full local build pipeline for Files Exporter..."
echo "📁 Workspace Root: ${ROOT_DIR}"

# ─── 1. Environment Verification ────────────────────────────────────────────────

PYTHON_CMD="python3"
if ! command -v "${PYTHON_CMD}" &> /dev/null; then
    PYTHON_CMD="python"
    if ! command -v "${PYTHON_CMD}" &> /dev/null; then
        echo "❌ ERROR: Python 3 is not installed or not in PATH."
        exit 1
    fi
fi

if ! command -v npm &> /dev/null; then
    echo "❌ ERROR: 'npm' is not installed or not in PATH. Node.js is required."
    exit 1
fi

echo "🐍 Python: $(${PYTHON_CMD} --version 2>&1)"
echo "🟢 Node/npm: $(node --version 2>&1) / npm $(npm --version 2>&1)"

# ─── 2. Build / Compile Python Scripts ──────────────────────────────────────────

echo "🛠️ Compiling and syntax-checking Python scripts..."
PY_SCRIPTS=()
while IFS= read -r script_file; do
    PY_SCRIPTS+=("${script_file}")
done < <(find "${ROOT_DIR}/scripts" -maxdepth 1 -type f -name "*.py" | sort)

if [[ ${#PY_SCRIPTS[@]} -eq 0 ]]; then
    echo "❌ ERROR: No Python scripts found in ${ROOT_DIR}/scripts."
    exit 1
fi

for py_script in "${PY_SCRIPTS[@]}"; do
    echo "  • Checking $(basename "${py_script}")"
    "${PYTHON_CMD}" -m py_compile "${py_script}"
done
echo "✅ Python scripts compiled successfully."

# ─── 3. Run Python Test Suite ───────────────────────────────────────────────────

echo "🧪 Running Python test suite..."
if [[ ! -f "${ROOT_DIR}/scripts/tests/run-tests.sh" ]]; then
    echo "❌ ERROR: Test runner not found at ${ROOT_DIR}/scripts/tests/run-tests.sh"
    exit 1
fi

bash "${ROOT_DIR}/scripts/tests/run-tests.sh" "$@"
echo "✅ Python tests passed."

# ─── 4. Install Dependencies & Build Extension ──────────────────────────────────

echo "📦 Installing Node.js dependencies..."
npm install

echo "⚙️ Building VS Code extension (production bundle + local webview assets)..."
npm run package

# ─── 5. Package Local VSIX Only (No Version Change) ─────────────────────────────

echo "📦 Packaging local VSIX bundle (version unchanged)..."
npx @vscode/vsce package

LATEST_VSIX="$(ls -t "${ROOT_DIR}"/*.vsix 2>/dev/null | head -n 1 || true)"

echo "==================================================================================================="
echo "✅ Full local build completed successfully!"
if [[ -n "${LATEST_VSIX}" ]]; then
    echo "📦 Generated VSIX: ${LATEST_VSIX}"
    echo "💻 Install locally with: code --install-extension \"${LATEST_VSIX}\""
fi
echo "==================================================================================================="