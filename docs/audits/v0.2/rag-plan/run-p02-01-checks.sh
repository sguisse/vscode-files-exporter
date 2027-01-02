#!/usr/bin/env bash
set -euo pipefail

# Runnable from anywhere inside the repository.
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

echo "=== Phase 01 Exit & P02-01 Readiness Checks ==="
node --experimental-strip-types --test \
  src/services/rag/server/instance.spec.ts \
  src/services/rag/retriever/rag-retriever.spec.ts \
  src/services/rag/rag-embedding.spec.ts \
  src/services/rag/rag-security.spec.ts

echo "=== Lint ==="
npm run lint

echo "=== Compile Check ==="
npm run compile
