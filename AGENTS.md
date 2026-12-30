# AGENTS.md

This file provides guidance to LLM when working with code in this repository.

<!-- bmad:context -->
## BMAD Project Context (Verified)
- **Mandatory Removal Guardrail**: Never remove files or folders outside the current workspace root, never allow removal when no workspace folder is open or when `workspaceRoot` is bare `os.homedir()` / filesystem root, and never allow removal unless a `.git` directory or worktree `.git` file exists at the workspace root (`PathResolverService.validateSafeRemoval`, `FileSystemService.clearDirectory`, and `scripts/files-importer.py --mode remove --require-git --workspace-root <ws>`). One exception (sguisse, 2026-12-30): the RAG compiler analysis deletes its own staging copy, only through `removeStaging` (`src/services/rag/t2/staging.service.ts`): a direct child of the plugin's `rag-staging` folder that holds its marker file, checked by real path.
- **Git Dirty-Tree Protection**: Use `--check-git-clean` on `scripts/files-importer.py` (`extract` / `remove`) to block mutations on uncommitted/untracked files (exit code `4`) unless `--force` stages a pre-overwrite / pre-remove ZIP snapshot under `<report-dir>/.recovery-snapshots/`.
- **Removable/Reintegrable Flag**: `enable_toggled_config_in_workspace` in `*-report.json` governs workspace kit toggles and is restricted to structured archive formats (`yaml`, `json`, `xml`, `toml` — never `txt`/`md`).
- **Security Invariants**:
  - Webview CSP (`src/webview/webview.html`, `src/webview/webview.panel.ts`) enforces a per-render 128-bit cryptographic nonce (`script-src 'nonce-{{nonce}}' {{cspSource}}`), with styles extracted to `src/webview/webview.css` and all `innerHTML` sinks sanitized via `src/webview/js/core/dom-safe.js`.
  - ZIP extraction (`scripts/files-importer.py` `_safe_extract_zip`) blocks Zip-Slip path traversal and POSIX symlinks (`CWE-22`, exit code `3`).
  - Windows clipboard service (`WindowsClipboardService`) pipes JSON paths over `stdin` (`CWE-78`).
  - Portable import bundles (`BundleController`) exclude `*-anonymization-map.json` by default unless explicitly confirmed; `.copilotignore` / `.aiexclude` governance is maintained by `ConfigService.ensureAiExcludeGovernance()`.
- **Archive Integrity**: `scripts/files-exporter.py` deduplicates overlapping `--src` inputs via `os.path.realpath()` and escapes XML metadata entities; `scripts/files-importer.py` uses stdlib `xml.etree.ElementTree` / `tomllib` and single-pass regex reverse anonymization.
- **Process & UI Invariants**: `ProcessRunnerService` tracks child processes by unique `taskId` (`export-run`, `filter-sim`, etc.); Webview modals use native `<dialog class="vfe-modal">` elements and semantic `--vscode-*` theme tokens (`_specs/DESIGN.md`, `_specs/EXPERIENCE.md`); shared team profiles live in `.vscode/files-exporter.profiles.json`.
- **Test & Verification Commands**:
  - Full Python & TypeScript guardrail suite: `npm test` (`bash scripts/tests/run-tests.sh` — writes ephemeral workspaces to `${TMPDIR:-/tmp}/vfe-tests-workspace`, never inside the repo tree)
  - Production bundle build: `npm run package` (uses `nosources-source-map` in production)
  - Round-trip & deduplication tests: `python3 scripts/tests/files_importer_roundtrip_test.py`
  - `npm test` also runs `src/**/*.spec.ts`, which needs local PostgreSQL 19 + pgvector (temporary Unix-socket cluster; `PG19_BIN_DIR` overrides detection); RAG lint: `npm run lint`
- **RAG Invariants**: everything stored or returned passes `redaction.util.ts`; `rag-mcp` AI Chat references are never read or uploaded from disk; RAG core (`src/services/rag`, `src/mcp`) imports no `vscode` and uses `.ts` import extensions; bump `ANALYZER_VERSION` when extraction changes; configuration files store key names only, never values; `.env` is never read; regexes that see repository text must use bounded repeats (`rag-security.spec.ts` times them); MCP stays read-only unless `allowWriteTriggers`; T2 (compiler indexers, `src/services/rag/t2`) runs only on a staging copy, in a trusted workspace, after per-source consent; indexer binaries are never taken from an indexed source. The local retriever (`src/services/rag/retriever`) talks to `http://localhost` only and only adds to search results; the RAG tab reaches the host through `rag-panel.handler.ts`. Measure any ranking change with `node --experimental-strip-types dev-tools/rag/eval-retrieval.ts 0a002f1 nomic-embed-text` (167 commit-derived queries; needs Ollama).
<!-- /bmad:context -->

## Project Overview

**Files Exporter** is a VS Code extension that scans selected directories/files and exports their contents into structured files (YAML, JSON, XML, TOML, TXT, MD) for AI/LLM context ingestion and portable workspace archive/reintegration. It uses a three-layer architecture:

1. **Presentation Layer** - Webview UI (HTML/CSS/JS) running in a nonce-hardened sandboxed iFrame
2. **Application Layer** - TypeScript VS Code extension host services & typed async controllers
3. **Worker Layer** - Isolated Python subprocesses (`scripts/files-exporter.py`, `scripts/files-importer.py`)

## Key Commands

```bash
npm install              # Install dependencies
npm run compile          # Build with webpack (dev mode, source-map)
npm run package          # Build with webpack (production mode, nosources-source-map)
npm test                 # Run Python exporter/importer/guardrail test suites
```

## Code Style

- TypeScript with `strict: true`, ES2022 target, Node16 modules
- ESLint via `eslint.config.mjs`: `curly: ["error", "multi-line"]`, `eqeqeq: "error"`, `no-throw-literal: "error"`, `semi: "error"`
- No comments unless the WHY is non-obvious (hidden constraint, invariant, or security guardrail)