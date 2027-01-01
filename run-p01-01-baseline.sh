#!/usr/bin/env bash
set -euo pipefail

# P01-01 local baseline runner (run from repository root).
# Does NOT modify product behavior or target a developer's PostgreSQL instance.

OUT_DIR="${TMPDIR:-/tmp}/vfe-p01-01-baseline"
mkdir -p "${OUT_DIR}"
REPORT="${OUT_DIR}/baseline-report.txt"
EVAL_FILE="${OUT_DIR}/eval-0a002f1-nomic-embed-text.json"

{
  echo "=== P01-01 Baseline Environment ==="
  echo "Date (UTC): $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "HEAD: $(git rev-parse HEAD 2>/dev/null || echo 'NO_GIT')"
  echo "--- git status --short ---"
  git status --short 2>/dev/null || true
  echo "OS: $(uname -srm)"
  echo "CPU count: $(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo 'unknown')"
  if command -v free >/dev/null 2>&1; then
    free -h
  elif command -v vm_stat >/dev/null 2>&1; then
    vm_stat | head -n 10
  fi
  echo "Node: $(node -v 2>/dev/null || echo 'MISSING')"
  echo "npm: $(npm -v 2>/dev/null || echo 'MISSING')"
  echo "PG19_BIN_DIR: ${PG19_BIN_DIR:-<unset>}"
  for tool in initdb pg_ctl psql pg_isready; do
    if [ -n "${PG19_BIN_DIR:-}" ] && [ -x "${PG19_BIN_DIR}/${tool}" ]; then
      echo "pg_tool ${tool}: ${PG19_BIN_DIR}/${tool}"
    elif command -v "${tool}" >/dev/null 2>&1; then
      echo "pg_tool ${tool}: $(command -v "${tool}")"
    else
      echo "pg_tool ${tool}: MISSING"
    fi
  done
  if command -v ollama >/dev/null 2>&1; then
    echo "--- ollama list ---"
    ollama list 2>&1 || true
  else
    echo "ollama: MISSING"
  fi

  echo ""
  echo "=== Symbol Consumer Inventory (non-secret) ==="
  for sym in tcpLogin setPassword retrieveWithModel runTool search nearestSql; do
    echo "--- ${sym} ---"
    grep -rn --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist "${sym}" src dev-tools 2>/dev/null || true
  done

  echo ""
  echo "=== Settings Defaults Check (package.json & rag.handler.ts) ==="
  node -e '
    const fs = require("fs");
    const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
    const props = pkg.contributes?.configuration?.properties ?? {};
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("filesExporter.rag.")) {
        console.log(`${k}: default=${JSON.stringify(v.default)} scope=${v.scope ?? "window"}`);
      }
    }
  '
} > "${REPORT}"

echo "Wrote ${REPORT}"

if [ ! -f "dist/rag/catalog.sql" ] || [ ! -f "dist/rag/source.sql" ] || [ ! -f "dist/rag/gc.sql" ]; then
  echo "Building RAG assets via npm run build:rag-assets..."
  npm run build:rag-assets | tee -a "${REPORT}"
fi

echo "=== Focused Baseline Tests ==="
node --experimental-strip-types --test \
  src/services/rag/server/instance.spec.ts \
  src/services/rag/retriever/rag-retriever.spec.ts \
  src/services/rag/rag-embedding.spec.ts \
  src/services/rag/rag-security.spec.ts 2>&1 | tee -a "${REPORT}"

echo "=== Lint Gate ==="
npm run lint 2>&1 | tee -a "${REPORT}"

echo "=== Retrieval Eval Baseline (EVAL_SAVE) ==="
EVAL_SAVE="${EVAL_FILE}" node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text 2>&1 | tee -a "${REPORT}"

echo "Done. Attach sanitized ${REPORT} (do NOT attach ${EVAL_FILE} if it contains local paths you wish to keep private)."
