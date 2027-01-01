#!/usr/bin/env bash
set -euo pipefail

# Runnable from anywhere inside the repository.
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "${REPO_ROOT}"

echo "=== P01-03 Focused Retriever & Embedding Tests ==="
node --experimental-strip-types --test \
  src/services/rag/retriever/rag-retriever.spec.ts \
  src/services/rag/rag-embedding.spec.ts

echo "=== Lint ==="
npm run lint

echo "=== Compile Check ==="
npm run compile
