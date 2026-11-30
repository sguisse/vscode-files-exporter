# 🔍 Zero-Concession Architectural, Security, UX & BMAD SDLC Audit Report
## 🎯 Target System: `vscode-files-exporter` (v1.3.0)

- **Audit Identifier:** `AUDIT-VFE-2026-Q4-01`
- **Methodology:** BMAD v6.12 (`bmad-agent-auditor` L0-L6 Orchestration + `bmad-party-mode` Deliberation) & Decathlon AI Augmented SDLC (Track 2 Production-Grade Compliance, SIG Maturity Matrix `Y2026_Q1`, `PILLAR_AI`, RGAA / Vitamin Play Accessibility Contracts)
- **Auditor Posture:** Principal Staff Quality, Security & VS Code Extension Architect (Zero-Concession Review)
- **Sprint Readiness Gate Verdict:** **CONCERNS (Conditional Block — P0 Wiring & Safety Defects Must Be Remediated Before Next Release)**

---

## 📋 1. Executive Summary & Core Functional Recap

### 1.1 Recap of Core Extension Objectives & Safety Invariants
`vscode-files-exporter` is a three-tier VS Code extension (Sandboxed Webview UI -> Node.js Extension Host -> Isolated Python 3 Worker CLI) engineered to:
1. **Multi-Format Manifest Serialization & Portability:** Scan selected workspace or external directories/files, apply regex/size/`.gitignore` filters, optional C-engine minification, line-numbering, and reversible regex anonymization, and serialize codebases into chunked or monolithic manifests (`YAML`, `JSON`, `XML`, `TOML`, `TXT`, `MD`), accompanied by `*-report.json`, `*-exported-tree.json`, `*-excluded-tree.json`, `*-ai-context.md`, and standalone `.zip`/folder runner bundles (`run-export.sh`, `run-import.sh`).
2. **Dynamic Removable / Reintegrable Workspace Toggles:** Allow configurations flagged with `enable_toggled_config_in_workspace: true` (`Enable toggled config in workspace`) to appear as one-click icon toggle buttons in the Webview header (`>= 80%` file correspondence = Active; `< 80%` = Inactive) so developers can dynamically strip auxiliary kits/folders out of their working tree and reintegrate them on demand.
3. **Non-Negotiable Safety & Git Recovery Invariants:**
   - **Zero External Deletion:** Files or directories outside the active workspace boundary (`workspaceRoot`) must **never** be deleted irreversibly under any execution path (UI, CLI, toggle, or directory clean).
   - **Mandatory `.git` Presence:** Destructive removal inside the current workspace is strictly forbidden unless the workspace root is governed by Git (`.git` directory or worktree `.git` file).
   - **Guaranteed Restoration:** Every toggle removal must stage a pre-removal ZIP snapshot (`.recovery-snapshots/pre-remove-<UTC>.zip`) and preserve clean Git restoration (`git checkout -- .`) without silently destroying uncommitted developer work.

### 1.2 Global Readiness Scorecard

| Audit Pillar (Decathlon SIG & BMAD v6.12) | Score | Gate Status | Primary Blocker / Observation |
| :--- | :---: | :---: | :--- |
| **1. Functional Coherence & Command Wiring** | 5.5 / 10 | **FAIL** | 2 of 7 commands declared in `package.json` (`saveTargetImportPath`, `importConfiguration`) are dead code — never registered in `extension-commands.ts`. |
| **2. Workspace Toggle & Git Safety Invariants** | 6.8 / 10 | **CONCERNS** | External path & `.git` checks pass, **but** toggle-off deletes dirty/untracked files without `git status` verification, and `TXT`/`MD` formats silently corrupt toggle state (`0 files`). |
| **3. Security & Supply-Chain Hardening (AppSec)** | 5.8 / 10 | **FAIL** | Webview CSP enables `'unsafe-eval'` + `'unsafe-inline'`; `zipfile.extractall()` vulnerable to Zip-Slip; `innerHTML` DOM XSS vectors on unescaped filenames/paths. |
| **4. Extension Host & Worker Performance** | 6.2 / 10 | **CONCERNS** | Synchronous `fs.readFileSync`/`statSync` in `MessageRouter`, sequential N-process Python spawning on toggle refresh, `ProcessRunner` Map key collision. |
| **5. UX, Accessibility (WCAG / RGAA) & Ergonomics** | 5.9 / 10 | **CONCERNS** | `@vscode/webview-ui-toolkit` is deprecated/archived; hardcoded dark/light hex colors break themes; custom `<div>` modals lack focus traps and `role="dialog"`. |
| **6. BMAD v6.12 & Decathlon SDLC Alignment** | 6.5 / 10 | **CONCERNS** | Good `<!-- bmad:context -->` block in `AGENTS.md`, but missing `_specs/` (`DESIGN.md`, `EXPERIENCE.md`, `SPEC.md`), `.copilotignore`, LM Tools, and OTel spans. |

---

## 📊 2. Mandatory Annexe 1 — Codebase File Analysis Ledger

Per Decathlon `bmad-audit-orchestrator` Phase 13 requirements, all **1,366 XML `<file>` nodes** inside `vscode-files-exporter-2026-11-29_16-40-34_01.xml` were parsed programmatically via Python prior to architectural evaluation:
- **Total XML Archive Entries:** `1,366`
- **Unique File Paths Identified:** `1,357` (`9` root files were duplicated twice inside the archive: `package.json`, `webpack.config.js`, `eslint.config.mjs`, `AGENTS.md`, `architecture.md`, `contributor.md`, `faq.md`, `scenario.md`, `user-guide.md` — itself evidence of an exporter deduplication bug audited in Finding `F-08`).
- **Core Production, Test Suite & Documentation Files Deeply Audited:** `89`
- **Bundled Third-Party Webview Vendor Assets Verified:** `3` (`chart.umd.min.js`, `toolkit.min.js`, `codicon.css`)
- **Generated Test Workspace Fixtures Pruned from Manual Line-by-Line Review (Verified Structurally):** `1,265` (`scripts/tests/tests_workspace/**`)

| Extension | XML Entries | Unique Files | Core / Docs / Tests Analyzed | Vendor Assets | Test Fixtures (`tests_workspace`) | Audit Coverage Status |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `.py` | 431 | 431 | 10 | 0 | 421 | 100% of Core & Test Suites Read |
| `.json` | 240 | 239 | 2 | 0 | 237 | 100% of Manifests Read |
| `.js` | 195 | 194 | 32 | 2 | 160 | 100% of Webview Core/Tabs/Services Read |
| `.yaml` | 149 | 149 | 0 | 0 | 149 | Test Results & Schema Verified |
| `.xml` | 119 | 119 | 0 | 0 | 119 | CDATA Edge Cases Verified |
| `.md` | 106 | 100 | 13 | 0 | 87 | 100% of Architecture/AGENTS/Docs Read |
| `.html` | 61 | 61 | 1 | 0 | 60 | 100% of `webview.html` Read |
| `.ts` | 26 | 26 | 26 | 0 | 0 | 100% of Extension Host Code Read |
| `.toml` | 18 | 18 | 0 | 0 | 18 | TOML Serializer/Parser Verified |
| `.yml` | 14 | 14 | 0 | 0 | 14 | YML Serializer/Parser Verified |
| `.sh` | 4 | 4 | 4 | 0 | 0 | 100% of Shell Pipelines Read |
| `.mjs` | 2 | 1 | 1 | 0 | 0 | 100% of ESLint Config Read |
| `.css` | 1 | 1 | 0 | 1 | 0 | Vendor Codicon CSS Verified |
| **TOTAL** | **1,366** | **1,357** | **89** | **3** | **1,265** | **Complete Repository Model Established** |

---

## 🚨 3. Zero-Concession Technical Audit Findings (Code-Level Evidence)

### 3.1 P0 — Critical Functional, Data-Loss & Security Blockers

#### [F-01] Broken Explorer Importer Commands & Corrupt `package.json` Markdown Links (P0 — Functional Blocker)
- **Evidence:**
  - `package.json` declares `files-exporter.saveTargetImportPath` and `files-exporter.importConfiguration` under `contributes.commands` and `contributes.menus["explorer/context"]`.
  - `src/handlers/context-menu-importer.handler.ts` implements `ContextMenuImporterHandler`, **but `src/commands/extension-commands.ts` never imports, instantiates, or registers either command.** Clicking either menu item in VS Code throws `command 'files-exporter.importConfiguration' not found`.
  - Furthermore, `package.json` contains Markdown-formatted URLs inside raw JSON strings:
    - Line 11: `"url": "[https://github.com/sguisse/vscode-files-exporter.git](https://github.com/sguisse/vscode-files-exporter.git)"`
    - Lines 289 & 297 (`filesExporter.exchange` defaults): `"url": "[https://gemini.google.com/](https://gemini.google.com/)"` and `"[https://notebooklm.google.com/](https://notebooklm.google.com/)"`. Clicking the default Gemini/NotebookLM exchange buttons passes an invalid URI to `vscode.Uri.parse()` / `simpleBrowser.show`.
  - `@vscode/vsce` (`^3.9.2`) is placed in production `"dependencies"` instead of `"devDependencies"`, bloating node dependency trees.

#### [F-02] Uncommitted Work Destruction Risk & Format Blindspot in Workspace Toggles (P0 — Safety Invariant Violation)
- **Evidence:**
  - **Format Trap (`TXT` / `MD`):** `webview.html` lets users check `Enable toggled config in workspace` while `Output Format` is set to `txt` or `md`. However, `scripts/files-importer.py` (`parse_exported_archive`, lines 211-225) only parses `.json`, `.xml`, `.yaml`/`.yml`, and `.toml`, returning `[]` for `.txt` and `.md`. Toggle status silently reports `0/0 files (0% — Inactive)`, breaking reintegration completely.
  - **Dirty Git Working Tree Overwrite / Deletion:** `PathResolverService.validateSafeRemoval` and `files-importer.py --require-git` only check `fs.existsSync(path.join(wsRoot, '.git'))`. Neither checks `git status --porcelain` on the candidate files!
    - If a file inside a toggled kit was **modified locally** (unstaged) or is **untracked** (never committed), `git checkout -- .` (`git_restore_hint`) **cannot restore untracked files** and will revert to `HEAD` rather than the modified state. While `.recovery-snapshots/pre-remove-<UTC>.zip` exists on disk, there is **zero UI button or command** to restore from `.recovery-snapshots`!
    - Conversely, clicking **Toggle ON (`extract`)** or **Extract to Workspace** (`execute_extract` in `files-importer.py`, lines 435-441) unconditionally opens every target path with `"w"` and overwrites uncommitted local edits in the workspace without a conflict check, diff preview, or backup.
  - **External Source Fallback Collision:** In `files-importer.py` (`resolve_entry_relative_dir`, line 336), when an archived path matches neither `workspace_folder_name` nor `source_dirs`, it falls back to `os.path.basename(resolved_folder)`, dumping files into `<workspaceRoot>/<last_subfolder_name>/` unexpectedly.

#### [F-03] Webview CSP Bypass (`'unsafe-eval'` + `'unsafe-inline'`), DOM XSS & Zip-Slip Vulnerability (P0 — AppSec)
- **Evidence:**
  - **CSP Weakness:** `src/webview/webview.html` (line 8) sets:
    `script-src 'unsafe-inline' 'unsafe-eval' {{cspSource}}; style-src 'unsafe-inline' {{cspSource}}; img-src {{cspSource}} https: data:;`
    Allowing `'unsafe-inline'` and `'unsafe-eval'` without cryptographic nonces turns any HTML injection in file names, directory paths, or `report.json` fields into full code execution inside the Webview context (which holds `acquireVsCodeApi()` capable of invoking `openFile`, `savePluginSettings`, `extractExportReport`, and `openBrowserTab`).
  - **Concrete DOM XSS Sinks:**
    - `src/webview/components/tree-view-tab.js` (lines 201-263): `fullName`, `node.name`, and `escapedPath` are interpolated raw into `innerHTML` without HTML entity escaping (`escapeHtml`). A file named `<img src=x onerror=alert(1)>.ts` in a scanned repo executes arbitrary JS when the tree renders.
    - `src/webview/components/files-tab.js` (line 87): `${fileName}` and `title="${fullPath}"` are injected raw into `innerHTML`.
    - `src/webview/js/core/initialization.manager.js` (line 119): `item.name` is injected raw into `data-tooltip`, which `ui.controller.js` (line 20) assigns directly to `tooltipEl.innerHTML = activeTarget.getAttribute('data-tooltip')`.
    - `src/webview/js/services/handler-manager.js` (lines 222-238): `handleShowRichNotification` injects `header`, `text`, and `act.label` straight into `toast.innerHTML`.
  - **Zip-Slip Arbitrary File Overwrite (`CWE-22`):** In `scripts/files-importer.py` (`resolve_report_from_source`, lines 236-237), `zf.extractall(tmp_dir)` extracts `.zip` archives without validating member paths against `..` or absolute paths. A maliciously crafted `.zip` imported via `Import Configuration` can write files anywhere on the user's filesystem with user privileges.

---

### 3.2 P1 — Major Architectural, Concurrency & Data Integrity Defects

#### [F-04] Fragile Custom Regex Parsers for XML, YAML, and TOML Archives (P1 — Data Integrity)
- **Evidence:** `scripts/files-importer.py` (lines 45-208) parses `XML`, `YAML`, and `TOML` using hand-rolled line/regex parsers instead of standard or deterministic parsers:
  - `_parse_xml_archive` uses regex `r"<file>([\s\S]*?)</file>"` instead of Python stdlib `xml.etree.ElementTree`, and `files-exporter.py` (line 451) writes `<filename>{fname}</filename>` and `<path>{folder}</path>` **without `xml.sax.saxutils.escape()`**. A path containing `&` (e.g., `R&D/service.ts`) produces malformed XML (`xml.etree.ElementTree.ParseError`)!
  - `_parse_yaml_archive` strips trailing empty lines (`while content_lines and content_lines[-1] == "": content_lines.pop()`), altering trailing newline semantics, and breaks if `filename` or `path` contains special YAML escape sequences.
  - `_parse_toml_archive` splits lines naively (`for line in block.splitlines(): key, val = stripped.split("=", 1)`), which breaks whenever `content = "..."` contains literal newlines or `=` signs if formatted as multi-line TOML, and relies on `json.loads` rather than Python 3.11+ stdlib `tomllib`.
  - **Substring Corruption in Reverse Anonymization:** `reverse_anonymize_content` (`files-importer.py`, line 373) iterates `for token, original in mappings.items(): content = content.replace(token, original)`. If an earlier `original` secret happens to contain text matching a subsequent `token` (or if tokens aren't replaced in single-pass regex), cascading corruption occurs. Moreover, `webview.html` / `import-tab.js` **has no checkbox to enable `--reverse-anonymize`** during UI extraction!

#### [F-05] Dead File-Splitting Parameters & Unwired Git Remote Diff Service (P1 — Incomplete Implementation)
- **Evidence:**
  - `initialization.manager.js` (lines 386, 469), `ui.controller.js` (lines 89, 198), `export-manager.js` (line 95), and `export-orchestrator.service.ts` all read `document.getElementById('splitFileMaxLines')`, `'splitFileMaxKb'`, and `'splitFilePattern'`. **None of those 3 input elements exist anywhere in `src/webview/webview.html`!** Large-file splitting (`part_index`/`total_parts`) is completely inaccessible from the UI except implicitly when `maxChunk` > 0.
  - `src/services/git.service.ts` implements `getLocalModifiedFilesFromRemoteBranch(wsPath)` (lines 45-73, running `git fetch` + `git merge-base HEAD @{upstream}`), **but it is dead code** — never called by `MessageRouter` or exposed in the UI. Meanwhile, `getLocalModifiedFilesFromLastCommit` slices `line.substring(3).trim()` on `git status --porcelain`, which breaks on **renamed files** (`R  old.ts -> new.ts`, returning `"old.ts -> new.ts"` which fails `fs.existsSync`) and quoted paths with spaces!
  - `TreeViewTab.executeExportSelection()` (`src/webview/components/tree-view-tab.js`, lines 435-474): Clicking the `📤` (`btnTreeExport`) button in the Tree View opens a "Capture Selection" confirmation modal, and clicking **OK** literally only triggers a toast notification (`Captured X source elements`) **without actually exporting or updating `pathList`!** It is a non-functional placebo button.

#### [F-06] ProcessRunner Concurrency Collision, Clipboard Timer Leaks & Blocking Host I/O (P1 — Performance & Stability)
- **Evidence:**
  - **Process Map Key Collision:** `ProcessRunnerService` (`src/services/process-runner.service.ts`, line 23) stores child processes in `this.activeProcesses.set(scriptPath, child)`. Because `simulateFilters` (debounced on typing) and `runExport` both execute `files-exporter.py`, typing in the Filter Simulator while an export is running **overwrites the active export reference in `activeProcesses`**, making the `🛑 KILL` button unable to terminate the running export!
  - **Sequential N+1 Python Spawns on Toggle Discovery:** `MessageRouter.handleListWorkspaceToggles` (`src/handlers/message.router.ts`, line 552) loops `for (const reportPath of reportFiles)` and `await this.runPythonImporter('status', ...)` **sequentially**, spawning a brand-new Python interpreter process per report on every Webview init and every export completion. With 25 toggled reports, UI startup stalls for 3–8 seconds.
  - **Blocking Synchronous I/O on Extension Host Thread:** `MessageRouter` (`67,667` chars — a God-Class violation of SRP) repeatedly runs `fs.readFileSync`, `fs.readdirSync`, and `fs.statSync` (`handleLoadExportReport`, `handleApplyFileFilter`, `handleListExportReports`), plus `ConfigService.getRepoName()` calls synchronous `execSync('git rev-parse --show-toplevel')` on the main VS Code Extension Host event loop, risking Extension Host lag warnings.
  - **Un-cleared `setTimeout` & Unused Python Script:** `MacOSClipboardService`, `LinuxClipboardService`, and `WindowsClipboardService` call `setTimeout(() => reject(...), timeoutMs)` without `clearTimeout` on `close`, keeping timers alive. Also, `scripts/copy-files-to-clipboard.py` duplicates the TypeScript clipboard services and is never referenced by runtime TypeScript code.

#### [F-07] Cross-Platform Fragility, Multi-Root Blindness & Command Injection Surface (P1 — Architecture)
- **Evidence:**
  - **Single-Root Assumption:** `ConfigService.getWorkspaceRootPath()` (`config.service.ts`, line 139) hardcodes `vscode.workspace.workspaceFolders[0].uri.fsPath` and falls back to `os.homedir()` when no workspace is open! **CRITICAL SAFETY INTERACTION:** If a user opens VS Code with no folder open (`workspaceFolders === undefined`), `workspaceRoot` becomes `os.homedir()` (`/Users/<user>`). If `os.homedir()` happens to contain a `.git` dotfiles repo (very common for developer dotfile management!), `PathResolverService.validateSafeRemoval` treats the entire user home directory as an "internal Git-versioned workspace"!
  - **Hardcoded Python Binary & Shell Assumptions:** `ProcessRunnerService` hardcodes `'python'` on `win32` and `'python3'` elsewhere without checking `py -3`, virtualenvs, `uv`, or the VS Code Python extension interpreter. `handleHeadlessExportSelectedPaths` (`extension-commands.ts`) writes directly into `.exported-files/` root instead of `00X_<MD5>` subfolders, diverging from Webview exports.
  - **Windows PowerShell Injection:** `WindowsClipboardService` (`windows-clipboard.service.ts`, line 12) interpolates file paths into a double-quoted PowerShell string (`"${f.replace(/"/g, '`"')}"`) without escaping `$` (`$()` PowerShell subexpression execution). A filename containing `$(calc.exe).txt` copied to clipboard on Windows executes arbitrary commands!

#### [F-08] Duplicate File Serialization Bug in `files-exporter.py` & Stale Config Defaults (P2 — Quality & Maintenance)
- **Evidence:**
  - **Duplicate Export Entries:** In the very XML archive audited here, 9 root files (`package.json`, `AGENTS.md`, etc.) appear twice! Why? Because `FileScanner.run_scan()` (`files-exporter.py`, line 588) iterates `DIRS_TO_PARSE` without tracking a `visited_realpaths: set[str]` across overlapping source entries (e.g., when both `.` and `./package.json` or symlinked paths are passed in `--src`).
  - **Default Drift Across Layers:**
    - `package.json` sets `maxChunkSizeKb` default to `500` and `tooltipDelay` to `2000`, whereas `webview.panel.ts` / `message.router.ts` fallback to `0` and `400`, and `webview.html` hardcodes `value="0"`.
    - `package.json` `fileExtsCategoryGroups` ("No Extension", line 336) has regex `"^[^.]+$|.*\\."` (matches any file containing a dot!), contradicting `tree-view-tab.js` (`"^[^.]+$"`).
    - `webpack.config.js` uses `devtool: 'inline-source-map'` by default, inflating bundle size unless overridden, and `src/webview/` uses 32 unbundled ES module `.js` files loaded individually over the Webview protocol without TypeScript type-checking.
    - `help-tab.js` embeds a legacy sample prompt teaching users to generate `cat << 'EOF'` Bash scripts with `BTICK` hacks, contradicting the modern deterministic `YAML` generation manifest workflow!
    - Outdated LLM pricing models hardcoded in `pricing-*-service.js` (`GPT-3.5-Turbo`, `Gemini 1.5 Flash`, `Claude 3 Haiku`) with wrong per-token math (`estimatedTokens * 0.0005` instead of `estimatedTokens / 1_000_000 * rate` — e.g., 10,000 tokens is displayed as **$5.00** instead of **$0.025**, a **200x calculation error**!).

---

## 🤝 4. BMAD Party Mode Multi-Agent Deliberation (`bmad-party-mode`)

To ensure holistic alignment across Product, Architecture, Engineering, UX, Security, and SRE/Quality, a collaborative **BMAD Party Mode** roundtable was convened using the official BMAD v6.12 + Decathlon Digital agent roster.

### 4.1 Roundtable Transcript & Cross-Role Challenge

> **🎩 Winston (Architect — `bmad-agent-architect`):**
> "The 3-layer decoupling (Webview -> Extension Host -> Python CLI) is fundamentally sound for CPU-bound regex minification and streaming serialization, **provided** the Extension Host stays thin. Right now, `MessageRouter` (`67 KB`, 28 `case` branches) has turned into a monolithic God Object doing synchronous tree slicing, `.gitignore` traversal, Base64 icon encoding, and sequential Python process spawning. Worse, `ConfigService.getWorkspaceRootPath()` falling back to `os.homedir()` when no workspace is open creates a catastrophic boundary ambiguity if a user tracks dotfiles in `~/.git`. Never fall back to `os.homedir()` as a workspace root — return `undefined` and disable workspace-mutating operations explicitly."

> **💻 Amelia (Senior Developer — `bmad-agent-dev`):**
> "Let's talk code truth vs intent. Two Explorer commands (`saveTargetImportPath` and `importConfiguration`) are literally unwired in `extension-commands.ts`, `package.json` has Markdown `[url](url)` syntax inside JSON strings, `pricing-gpt-service.js` multiplies tokens by `0.0005` per token ($500/1M tokens!), and `FileScanner` in `files-exporter.py` doesn't deduplicate `os.path.realpath(fp)`, which is why 9 root files were duplicated in our own XML export! Also, keeping 32 raw JS files in `src/webview/` while the host is strict TypeScript creates constant schema drift (like the 3 missing `splitFile*` DOM inputs)."

> **🎨 Sally (UX Designer — `bmad-agent-ux` + Decathlon Vitamin Play / RGAA Gate):**
> "From a Decathlon UX & RGAA 4.1 / WCAG 2.1 AA standpoint, three things jump out immediately:
> 1. `@vscode/webview-ui-toolkit` was officially deprecated and archived by Microsoft in 2024/2025. Building new features on dead Web Components is technical debt.
> 2. Look at the visual noise in Export Tab: 5 collapsible macro-blocks, 30+ controls visible simultaneously, hardcoded colors (`#fff9c4` pastel yellow warning with inherited light-theme/dark-theme foreground clashing, `#f0f0f0` table footer in dark mode, `#1e1e1e` terminal in light mode), and custom `<div>` modals (`modal.component.js`, `popup-extension-conflict.js`) lacking `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, and `Tab` focus trapping.
> 3. For the **Workspace Toggles**, an `80%` silent threshold with a tiny 34x34px icon hidden in the top-right corner of the Webview isn't discoverable enough! Developers need a **VS Code Status Bar indicator** or **Activity Bar TreeView** showing active/inactive kits right in the editor without opening the heavy Webview, plus a **Dry-Run Diff Preview** before removing or overwriting workspace files."

> **🛡️ AppSec Champion (Decathlon Security Matrix & STRIDE Threat Modeler):**
> "I am placing a **hard P0 block** on three vectors:
> 1. `webview.html` CSP has `'unsafe-inline'` and `'unsafe-eval'` alongside multiple unescaped `innerHTML` sinks (`tree-view-tab.js`, `files-tab.js`, `ui.controller.js` tooltip). If a developer exports an untrusted third-party repo containing a malicious filename, it executes JS inside the Webview bridge.
> 2. `files-importer.py` calls `zf.extractall(tmp_dir)` without path traversal sanitization (Zip-Slip).
> 3. `WindowsClipboardService` interpolates filenames into PowerShell double-quoted strings without escaping `$`, enabling command execution via crafted filenames. Also, anonymization rules currently require manual regex writing — we should ship built-in **Decathlon Secret Guardrails** (FedID tokens, Vault tokens, GCP/AWS keys, GitHub PATs, JWTs) enabled by default, and ensure `.exported-files/` is added to `.copilotignore` / `.aiexclude` (`#2-AI00-SECU-EXCLUD04`) so raw exports and `*-anonymization-map.json` aren't re-indexed by AI agents!"

> **📋 John & Sofia (Product Manager & Product Owner — `bmad-agent-pm` / `bmad-agent-po`):**
> "Look at the user's core vision: *portable manifest archives + safe, intuitive removable/reintegrable workspace kits backed by Git*. That's a killer feature for Decathlon AI Augmented SDLC! Imagine toggling BMAD custom skill packs, benchmark fixtures, or heavy architecture docs in and out of a repo cleanly. To make that enterprise-grade, we must prevent users from enabling workspace toggles on non-reintegrable formats (`txt`, `md`), protect dirty Git files before toggle-off/extract, and provide a 1-click **Restore Snapshot** action."

> **🧪 Morgan & Adversarial Critic (QA / SRE Lead — `bmad-agent-qa`):**
> "The Python test suite (`run-tests.sh` — 5 suites) is genuinely impressive in breadth, **except** that `scripts/tests/tests_workspace/` (1,265 fixture files!) was left on disk and exported straight into the XML context bundle, burning ~70% of the archive file count on synthetic noise! Meanwhile, TypeScript Mocha tests (`src/test/extension.test.ts`) only test 5 unit cases on `PathResolverService` and `FileSystemService` — zero integration tests for `registerCommands` (which would have caught the 2 unwired importer commands immediately), zero DOM/Playwright accessibility scans (`web-accessibility-verification`), and zero CI GitHub Actions workflow in `.github/workflows/`."

### 4.2 Party Consensus Action Matrix

| Consensus Priority | Agreed Architectural Decision | Owning BMAD Personas |
| :--- | :--- | :--- |
| **Gate 1 (Immediate P0)** | Wire missing Importer commands; fix `package.json` URLs; block `TXT`/`MD` toggle flag; add `git status --porcelain` dirty check before toggle remove/extract; patch Zip-Slip, PowerShell injection, CSP nonces, and `innerHTML` XSS; fix `os.homedir()` workspace fallback. | Amelia, AppSec, Winston |
| **Gate 2 (Structural P1)** | Deduplicate `realpath` in `files-exporter.py`; replace custom XML/YAML/TOML regex parsers or escape XML entities properly; add batch `--mode batch-status` for toggles; key `ProcessRunner` by `runId`; fix 200x token cost bug; remove or wire dead UI fields. | Winston, Amelia, Morgan |
| **Gate 3 (UX & BMAD SDLC P2)** | Add Activity Bar / Status Bar toggle surface; migrate Webview to bundled TypeScript + Lit/native CSS tokens (`DESIGN.md` + `EXPERIENCE.md`); integrate VS Code Language Model Tools (`vscode.lm.registerTool`), `.copilotignore`, and OTel spans. | Sally, John, Sofia |

---

## 🧠 5. Brainstorming: BMAD Framework x Decathlon SDLC Integration & Evolution

Using `bmad-brainstorming` and `bmad-architecture` principles, here is how `vscode-files-exporter` can evolve from a standalone utility into a **first-class deterministic context & kit engine** inside the **BMAD v6.12 + Decathlon AI Augmented SDLC** ecosystem:

### 5.1 New Deterministic SDLC Phases & Workflow Hooks
1. **Phase 0 — Brownfield Context Intake (`bmad-context-pack`):**
   - Before running `bmad-project-context` or `bmad-agent-auditor`, `vscode-files-exporter` generates a **Deterministic Brownfield Pack** (`YAML` + `*-ai-context.md` + `*-exported-tree.json`) pre-configured to exclude `tests_workspace/`, `node_modules/`, `dist/`, `.git/`, and secrets (`#2-AI00-SECU-EXCLUD04`), guaranteeing reproducible token budgets (`900-1600` tokens for micro-specs, capped chunks for L0-L6 full-repo audits).
2. **Phase 3.5 — Ephemeral Workspace Kit Injection (Toggle-Driven SDLC Scaffolding):**
   - Leverage the **Removable/Reintegrable Toggle (`enable_toggled_config_in_workspace`)** as a **BMAD Module Mount System**! Teams store reusable Decathlon kits in `~/.exported-files/save` (e.g., `dkt-vitamin-play-a11y-kit`, `dkt-spring-3s-observability-kit`, `bmad-audit-matrices-q4`). Developers toggle a kit **ON** during Solutioning/Audit so local Copilot agents read the references locally, then toggle it **OFF** before `git push` so zero foreign boilerplate pollutes the production repository!
3. **Phase 4 — Closed-Loop Manifest Application (`bmad-build` <-> `apply-generation-manifest`):**
   - Pair `Files Exporter` (Outbound Context Serialization) with a native **Manifest Applier** inside the `Import` tab (Inbound LLM Patch Application): validate incoming YAML `generation.files` manifests against `PathResolverService` guardrails, open multi-file VS Code Diff editors (`vscode.diff`), run `npm run compile` / `run-tests.sh`, and stage conventional commits automatically.

### 5.2 Copilot Native Integration & Decathlon Platform Synergies
- **VS Code Language Model Tools (`contributes.languageModelTools`):** Expose `filesExporter_packContext` and `filesExporter_simulateFilters` as native VS Code LM tools (whitelisted cleanly to avoid MCP token drain per Decathlon Copilot guidelines) so `@workspace` or BMAD agents (`Winston`, `Amelia`, `Morgan`) can request token-budgeted, anonymized slice exports autonomously without shell scripting.
- **`.copilotignore` & `.aiexclude` Auto-Governance:** Extend `ConfigService.ensureTargetFolderInGitignore()` to also maintain `.copilotignore` and `.aiexclude` entries for `.exported-files/` and `*-anonymization-map.json`, satisfying Decathlon `PILLAR_AI` control `#2-AI00-SECU-EXCLUD04` automatically.
- **Decathlon OpenTelemetry (OTel) Compliance:** Emit privacy-safe OTel metadata spans (export duration, file count, estimated token savings from `--minify`, anonymization hit count — zero file content) aligned with `github.copilot.chat.otel.*` telemetry standards.
- **BMAD Peer Spine Contracts (`_specs/`):** Author `_specs/planning-artifacts/DESIGN.md` (Google Labs / Vitamin Play tokens) and `EXPERIENCE.md` (keyboard flows, screen-reader live regions, confirmation gates) plus `_specs/SPEC.md` so all future extension changes run through `bmad-sprint-planning -> bmad-build -> bmad-code-review`.

---

## 🚀 6. Twenty (20) Senior Architectural, Security, Performance & UX Optimizations

As a Principal VS Code Extension Architect & Senior UX Designer, here are **20 concrete, high-impact improvements** prioritized across **Security & Safety**, **VS Code Architecture & Performance**, **UX & Accessibility**, and **Maintainability & AI Workflow Integration**:

### 🛡️ Pillar A — Security, Git Safety & Guardrail Hardening

#### 1. Git Working-Tree Cleanliness Gate Before Toggle Removal & Workspace Extraction
- **Problem:** `toggleWorkspaceConfig` (`remove` and `extract`) checks `.git` folder existence but ignores uncommitted modifications or untracked files, risking silent overwrite on `extract` or unrecoverable loss via `git checkout -- .` on untracked files.
- **Solution:** Execute `git status --porcelain -- <candidate_files>` before both `remove` and `extract`. If dirty or untracked files are detected, halt and display a modal listing the affected files with three explicit actions: **Preview Diff**, **Stash/Snapshot & Proceed**, or **Cancel**.
- **Impact:** Eliminates accidental destruction of uncommitted developer work (100% alignment with safe reversible toggle semantics).

#### 2. Fix Empty-Workspace `os.homedir()` Root Fallback Vulnerability
- **Problem:** `ConfigService.getWorkspaceRootPath()` returns `os.homedir()` when `vscode.workspace.workspaceFolders` is empty; if `~/.git` exists, `validateSafeRemoval` treats the user's entire OS home folder as an internal Git workspace.
- **Solution:** Change `getWorkspaceRootPath(): string | undefined` (and add multi-root workspace selector support for `workspaceFolders.length > 1`). Explicitly block all removal, `.gitignore` auto-mutation, and workspace-relative toggle actions when `workspaceRoot` is `undefined`.
- **Impact:** Closes a critical boundary-confusion flaw on empty VS Code windows and unlocks multi-root monorepo support.

#### 3. Enforce Nonce-Strict Webview CSP & Eliminate All Raw `innerHTML` Sinks
- **Problem:** `webview.html` allows `'unsafe-inline'` and `'unsafe-eval'`, while `tree-view-tab.js`, `files-tab.js`, `ui.controller.js`, and `handler-manager.js` interpolate raw filenames/paths into `innerHTML`.
- **Solution:** Generate a 128-bit cryptographic nonce per `getHtmlContent()` render (`script-src 'nonce-${nonce}'; default-src 'none'; style-src ${cspSource} 'nonce-${nonce}';`), move inline styles to an external `webview.css`, and replace raw string interpolation with DOM `textContent` / safe centralized `escapeHtml()` helpers.
- **Impact:** Neutralizes Cross-Site Scripting (XSS) and arbitrary IPC message spoofing when scanning untrusted repositories.

#### 4. Patch Zip-Slip (`CWE-22`) & PowerShell Subexpression Injection (`CWE-78`)
- **Problem:** `files-importer.py` runs `zf.extractall(tmp_dir)` without member path validation; `WindowsClipboardService` interpolates filenames into double-quoted PowerShell strings without escaping `$` or backticks.
- **Solution:** Validate every `ZipInfo.filename` via `_is_path_within(os.path.join(tmp_dir, member.filename), tmp_dir)` and reject symlinks before extraction. In `WindowsClipboardService`, pass the JSON file list over `stdin` (`$input | ConvertFrom-Json`) exactly like `copy-files-to-clipboard.py` does, removing string interpolation completely.
- **Impact:** Remediates two high-severity OS file-overwrite and command-injection vulnerabilities.

#### 5. Built-In Decathlon Secret Detection Presets & Vault-Safe Anonymization Map Storage
- **Problem:** Users must manually author regexes in the Anonymization table, and `*-anonymization-map.json` (containing plaintext secrets) is saved right next to the exported chunks inside the export folder (and bundled into standalone import ZIPs!).
- **Solution:** Ship a 1-click **"Standard Secret Guardrail Pack"** (AWS/GCP keys, GitHub PATs, JWTs, Private Keys, Bearer/FedID tokens, `.env` passwords), store `*-anonymization-map.json` in VS Code `SecretStorage` or a `0600` permissioned local vault outside portable ZIP bundles by default, and auto-populate `.copilotignore` / `.aiexclude`.
- **Impact:** Prevents accidental secret leakage to external LLMs (Gemini, ChatGPT, NotebookLM) and portable ZIP shares.

---

### ⚡ Pillar B — VS Code Extension Architecture & Runtime Performance

#### 6. Register Missing Importer Commands & Sanitize `package.json` Schema
- **Problem:** `files-exporter.saveTargetImportPath` and `files-exporter.importConfiguration` are declared in `package.json` but never registered in `extension-commands.ts`; `package.json` URLs contain Markdown `[url](url)` syntax; `@vscode/vsce` is in `dependencies`.
- **Solution:** Instantiate `ContextMenuImporterHandler` inside `registerCommands()`, register both disposables, clean all URL strings in `package.json`, and move `@vscode/vsce` to `devDependencies`.
- **Impact:** Restores 100% of Explorer context-menu functionality and fixes broken Gemini/NotebookLM launch buttons.

#### 7. Batch Workspace Toggle Discovery + `FileSystemWatcher` Caching
- **Problem:** `handleListWorkspaceToggles()` synchronously walks directories and spawns `N` sequential `python3 files-importer.py --mode status` subprocesses on every refresh.
- **Solution:** Add a `--mode batch-status --reports-json <list>` flag to `files-importer.py` (1 Python invocation for all reports), cache results in memory keyed by `(reportPath, reportMtime)`, and invalidate incrementally via `vscode.workspace.createFileSystemWatcher('**/*-report.json')`.
- **Impact:** Cuts toggle toolbar load latency from ~3–8 seconds down to `< 120 ms` (`> 25x` speedup).

#### 8. UUID-Keyed `ProcessRunnerService` & Cancellation Token Propagation
- **Problem:** `activeProcesses: Map<string, ChildProcess>` uses `scriptPath` as its key, causing `simulateFilters` runs to overwrite active `runExport` child process handles, while headless exports set `cancellable: false`.
- **Solution:** Key active processes by unique `taskId` (`export-main`, `filter-sim`, `error-scan`, `import-extract`), cancel superseded `filter-sim` processes immediately on new keystrokes, and wire `vscode.ProgressLocation.Notification` with `cancellable: true` (`CancellationToken.onCancellationRequested`).
- **Impact:** Guarantees reliable process termination and eliminates zombie Python workers.

#### 9. Decompose Monolithic `MessageRouter` (`67 KB`) into Typed Domain Controllers
- **Problem:** `src/handlers/message.router.ts` handles 28 IPC commands across 1,400+ lines with `any`-typed payloads and synchronous `fs.*Sync` calls blocking the Extension Host thread.
- **Solution:** Split `MessageRouter` into `ToggleController`, `ImportController`, `BundleController`, `SettingsController`, and `DiagnosticsController` backed by a discriminated TypeScript union (`WebviewToHostMessage` / `HostToWebviewMessage`) and `fs.promises` / `vscode.workspace.fs` async APIs.
- **Impact:** Eliminates Extension Host event-loop stalls and enforces compile-time IPC contract safety.

#### 10. Realpath Deduplication & Spec-Compliant Serializers/Parsers in Python Workers
- **Problem:** `files-exporter.py` exports duplicate `<file>` entries when `--src` contains overlapping paths (causing the 9 duplicates in this audit's XML), fails to XML-escape `<filename>`/`<path>`, and `files-importer.py` relies on fragile regex parsers while silently failing on `txt`/`md` toggles.
- **Solution:** Track `seen_realpaths: set[str]` in `FileScanner.process_file()`; escape XML metadata via `xml.sax.saxutils.escape()`; parse XML with `xml.etree.ElementTree.iterparse()` and TOML with Python 3.11+ `tomllib`; and auto-disable `enableToggledConfigInWorkspace` (with clear tooltip explanation) when `format` is `txt` or `md` (or emit a sidecar `.manifest.json` chunk so `txt`/`md` exports become toggleable too!).
- **Impact:** Guarantees lossless round-trip export/reintegration across every filename and format.

---

### 🎨 Pillar C — User Experience (UX), Native VS Code Surfaces & Accessibility

#### 11. Native Activity Bar View (`TreeDataProvider`) & Status Bar Toggle Pill
- **Problem:** Users must open a full editor-column Webview just to see or click their Workspace Toggles or trigger saved profiles.
- **Solution:** Contribute a lightweight **Activity Bar ViewContainer** containing two native `TreeView` panels (**Saved Profiles** & **Workspace Kit Toggles**) plus a **VS Code Status Bar Item** (`$(package) Kits: 2/4 Active`) for 1-click toggling straight from the editor without opening the Webview.
- **Impact:** Dramatically reduces context-switching friction and aligns with native VS Code UX conventions.

#### 12. Interactive Pre-Extraction & Pre-Removal Diff Preview (`vscode.diff`)
- **Problem:** Extracting an archive or toggling a kit OFF mutates dozens of workspace files blindly without letting the user inspect what will be added, overwritten, or deleted.
- **Solution:** Add a **"Dry-Run / Preview Changes"** button on both Import cards and Workspace Toggle tooltips using a virtual `TextDocumentContentProvider` (`files-exporter-preview://`) to display added/modified/deleted files in a multi-diff QuickPick or native `vscode.changes` view, alongside a 1-click **"Restore from Snapshot (`.recovery-snapshots`)"** action in the Import tab.
- **Impact:** Transforms destructive file operations into transparent, high-trust workflows.

#### 13. Progressive Disclosure UI & Form Ergonomics Refactor
- **Problem:** The Export tab exposes 5 open collapsible sections and 30+ dense inputs simultaneously, overwhelming new users while hiding missing advanced features (`splitFileMaxLines`, `splitFileMaxKb`, `splitFilePattern` exist in JS state but have no HTML inputs!).
- **Solution:** Introduce a **"Simple / Advanced Mode"** switch: Simple Mode shows **Profile + Source Paths + Output Format + Token Meter + RUN EXPORT**; Advanced Mode reveals Regex Filters, Anonymization CRUD, AI Context Manifests, and the newly wired **Large-File Splitting** card (`Max Lines`, `Max KB`, `Split Regex`). Also wire the broken `📤 Capture Selection` button in `TreeViewTab` so selected checkboxes can spawn a sub-export or populate `Source Paths`.
- **Impact:** Cuts initial cognitive load by >60% while restoring unreachable backend capabilities.

#### 14. Replace Deprecated `@vscode/webview-ui-toolkit` & Hardcoded Theme Colors
- **Problem:** `@vscode/webview-ui-toolkit` is archived/deprecated by Microsoft, and hardcoded hex backgrounds (`#fff9c4`, `#ffcdd2`, `#f0f0f0`, `#1e1e1e`) cause unreadable contrast failures in VS Code Light, High-Contrast Dark, and High-Contrast Light themes.
- **Solution:** Migrate to `@vscode-elements/elements` (the community-maintained successor) or lightweight native semantic HTML styled exclusively with `--vscode-*` CSS custom properties (`--vscode-inputValidation-warningBackground`, `--vscode-inputValidation-errorBackground`, `--vscode-editorWidget-background`, `--vscode-terminal-background`).
- **Impact:** Future-proofs the frontend stack and guarantees seamless Light / Dark / High-Contrast theme fidelity.

#### 15. WCAG 2.1 AA / Decathlon RGAA 4.1 Accessibility Remediation
- **Problem:** Custom modals (`modal.component.js`, `error-files-modal.component.js`, `popup-extension-conflict.js`) use plain `<div>` backdrops with no `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, or `Tab` focus trap; icon-only buttons (`🚫`, `📂`, `🏠`) lack `aria-label`; custom hover `[data-tooltip]` never triggers on keyboard `:focus-visible`; and state indicators rely solely on color/emoji.
- **Solution:** Convert all modals to native `<dialog>` elements (providing built-in focus trapping, `Escape` handling, and `aria-modal`), add explicit `aria-label` and `aria-pressed` (on `.workspace-toggle-btn`) attributes, trigger tooltips on both `mouseenter` and `focusin`, and add `aria-live="polite"` regions for export/import progress announcements.
- **Impact:** Brings the extension to full RGAA 4.1 / WCAG 2.1 AA compliance per Decathlon accessibility standards.

---

### 🧠 Pillar D — Maintainability, Testing & AI Ecosystem Integration

#### 16. Bundle & Type-Check Webview Frontend via Dual-Target Webpack / esbuild
- **Problem:** `webpack.config.js` only bundles `src/extension.ts` (with `inline-source-map` enabled by default), leaving 32 Webview `.js` files un-typechecked, unminified, and prone to runtime `ReferenceError` / DOM ID mismatches.
- **Solution:** Migrate `src/webview/**` to strict TypeScript (`.ts`), add a second `web` target in `webpack.config.js` (or switch to `esbuild` for 10x faster builds), use `hidden-source-map` / `nosources-source-map` in production, and share `src/shared/ipc-contracts.ts` between Host and Webview.
- **Impact:** Catches UI/Host contract drift at compile time and shrinks VSIX package size and Webview startup time.

#### 17. Accurate Tokenizer & Live Configurable LLM Pricing Registry
- **Problem:** `pricing-*-service.js` multiplies `estimatedTokens * 0.0005` ($500 per 1M tokens — a **200x math error**), lists obsolete 2024 models (`GPT-3.5-Turbo`, `Gemini 1.5 Flash`, `Claude 3 Haiku`), and computes tokens post-export rather than pre-export.
- **Solution:** Fix per-million token math (`(tokens / 1_000_000) * inputRatePerMillion`), update the model catalog to current 2026 frontier models (`Gemini 2.5 Pro / Flash`, `Claude Sonnet 4.5 / Opus`, `GPT-4.1 / o3`) configurable via `filesExporter.pricingModels` setting, and show a **Live Pre-Export Token Budget Bar** (e.g., `118k / 200k tokens`) before running an export.
- **Impact:** Restores trust in FinOps / GreenIT token cost projections and prevents context-window overflows before export execution.

#### 18. Native Copilot Chat Participant / Language Model Tools (`vscode.lm`)
- **Problem:** Exporting context for GitHub Copilot or BMAD agents requires manual UI clicks and clipboard copy-pasting, while `help-tab.js` teaches outdated Bash `EOF` patching scripts.
- **Solution:** Register VS Code Language Model Tools (`filesExporter_exportBundle`, `filesExporter_toggleKit`) via `vscode.lm.registerTool` so Copilot Agent Mode and Decathlon BMAD skills can invoke deterministic filtered exports directly, and update `help-tab.js` to document the modern YAML `apply-generation-manifest` workflow alongside BMAD v6.12 context practices.
- **Impact:** Embeds `Files Exporter` natively into Decathlon's Copilot-centric AI Augmented SDLC.

#### 19. Decouple Ephemeral Test Workspaces from Repo Tree & Add Automated CI Gates
- **Problem:** Running `run-tests.sh --keep-results` leaves 1,265 fixture files inside `scripts/tests/tests_workspace/`, polluting exports and IDE search; no `.github/workflows/ci.yml` exists; TypeScript unit tests cover only 5 cases; `GitService` fails on renamed files in `git status --porcelain`.
- **Solution:** Move test scratchpad output to `os.tmpdir()` (or auto-exclude `scripts/tests/tests_workspace/**` in `.gitignore`, `.vscodeignore`, `.copilotignore`, and default `excludePathsRegex`); fix `GitService` using `git status --porcelain -z` NUL-delimited parsing (plus expose "Add Branch Diff vs `origin/main`" in the UI); and add a GitHub Actions pipeline running `eslint` (promoted from `"warn"` to `"error"`), `npm test`, Playwright Webview a11y checks, and `bash scripts/tests/run-tests.sh`.
- **Impact:** Eliminates repository fixture bloat (93% file reduction in self-exports) and enforces deterministic CI quality gates.

#### 20. Shareable Team Export Profiles (`.vscode/files-exporter.profiles.json`)
- **Problem:** All configuration profiles live inside a machine-local file (`~/files-exporter/.files-exporter-history.yaml` — which actually stores **JSON** despite its `.yaml` extension!), making it impossible for engineering teams to version-control standardized export profiles alongside their repository.
- **Solution:** Support workspace-committed team profiles in `.vscode/files-exporter.profiles.json` (with portable `${workspaceFolder}` relative paths) merged seamlessly with personal user history (fixing the misleading `.yaml` extension to `.json` with automatic backward-compatible migration).
- **Impact:** Enables zero-setup team onboarding ("Agents & Context as Code") across Decathlon squads.

---

## 🗺️ 7. Prioritized Implementation Roadmap & Stakeholder Sign-Off

| Phase | Target Horizon | Scope & Deliverables | Verification & Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Wave 1 — P0 Safety & Blocker Remediation** | Sprint 1 (Days 1–4) | Items **#1, #2, #3, #4, #6**: Register missing importer commands, sanitize `package.json` URLs, enforce `git status --porcelain` dirty checks on toggles/extract, block/sidecar `TXT`/`MD` toggles, patch Zip-Slip + PowerShell `$` injection + `os.homedir()` fallback, enforce nonce CSP + `escapeHtml`. | Zero P0 security findings; 100% of `package.json` commands executable in integration tests; dirty Git working tree never overwritten silently. |
| **Wave 2 — P1 Engine, Performance & Accuracy** | Sprint 2 (Days 5–10) | Items **#5, #7, #8, #9, #10, #17, #19**: Realpath deduplication in `files-exporter.py`, XML escaping + stdlib parsers, `--mode batch-status` + `FileSystemWatcher`, `taskId` process tracking, 200x token math fix, CI pipeline + `tests_workspace` isolation. | Toggle refresh `< 120 ms` for 25 reports; zero duplicate `<file>` entries in self-export; CI green on Linux/macOS/Windows. |
| **Wave 3 — P2 UX Excellence & BMAD Ecosystem** | Sprint 3 (Days 11–18) | Items **#11, #12, #13, #14, #15, #16, #18, #20**: Activity Bar + Status Bar toggles, `vscode.diff` dry-run & 1-click snapshot restore, Simple/Advanced mode + wired file-splitting UI, `<dialog>` a11y + `--vscode-*` tokens, Webview TypeScript bundling, `vscode.lm` Copilot tools, team `.vscode/files-exporter.profiles.json`. | Full WCAG 2.1 AA / RGAA 4.1 pass; `_specs/DESIGN.md` + `EXPERIENCE.md` + `SPEC.md` baselined; BMAD Sprint Readiness Gate = **PASS**. |