# Refined Requirements, Extension Audit & Workflow Optimization

**Project:** `vscode-files-exporter` (`files-exporter` v1.3.0)

**Audit Date:** 2026-11-29

**Methodologies:** BMAD Framework (v6.11/v6.12 Spec-Driven & Scale-Adaptive Workflows) + Decathlon AI-Augmented SDLC (Track 2 Production-Grade, IDP, 3S Stack, Security & OTel)

## 1. Executive Summary & Mental Model Audit

### 1.1 Architectural & Functional Mental Model

Based on the parsed archive (`vscode-files-exporter-2026-11-29_15-21-48_01.xml`, containing 1,357 file entries across `py`, `json`, `js`, `yaml`, `xml`, `md`, `html`, `ts`, `toml`, `yml`, `sh`, `css`, and `mjs`), `vscode-files-exporter` implements a **three-layer decoupled architecture**:

1. **Presentation Layer (`src/webview/`)**: `webview.html`, `main.js`, tab components (`report-tab.js`, `tree-view-tab.js`, `import-tab.js`, `files-tab.js`, `terminal-tab.js`, `help-tab.js`, `config-tab.js`), and state/service modules (`state.manager.js`, `ui.controller.js`, `anonymization-manager.js`, `filters-manager.js`, `export-manager.js`).

2. **Application / Host Layer (`src/`)**: `extension.ts`, `commands/extension-commands.ts`, `handlers/message.router.ts`, `handlers/export.handler.ts`, `handlers/history.handler.ts`, `handlers/context-menu-importer.handler.ts`, and services (`config.service.ts`, `export-orchestrator.service.ts`, `history.service.ts`, `process-runner.service.ts`, `path-resolver.service.ts`, `file-system.service.ts`, `git.service.ts`, `rich-notification.service.ts`, and OS clipboard services).

3. **Worker Execution Layer (`scripts/`)**: `files-exporter.py`, `files-importer.py`, `error-parser.py`, `copy-files-to-clipboard.py`, and test suites under `scripts/tests/`.

### 1.2 Core Functional Alignment Check

| Core Capability | Current Implementation Status | Coherence & Risk Assessment | 
| ----- | ----- | ----- | 
| **Multi-format manifest export** (`YAML`, `JSON`, `XML`, `TOML`, `TXT`, `MD`) + **portability** (`.zip` / folder bundles, `00X_<MD5>` folders, `files-importer.py`) | Implemented across `StreamExporter`, `ExportOrchestratorService`, `MessageRouter`, and `files-importer.py` with chunking and split-file reassembly. | **High coherence**, with opportunities to standardize manifest portability metadata and verify bundle integrity (SHA-256 checksums). | 
| **Removable / reintegrable workspace config** (`enable_toggled_config_in_workspace` / `enableToggledConfigInWorkspace`, `>= 80%` correspondence toggle button) | Implemented via `handleListWorkspaceToggles`, `handleToggleWorkspaceConfig`, and `files-importer.py` (`status`, `extract`, `remove`), governed by `enable_toggled_config_in_workspace` in `report.json` and `enableToggledConfigInWorkspace` in UI/history state. | **Good**, but needs clearer UX/report signaling for how `enable_toggled_config_in_workspace` governs removal/reintegration and dirty-working-tree protection before toggle removal. | 
| **Non-destructive external paths & `.git` requirement for removal** | Enforced via `PathResolverService.validateSafeRemoval()`, `FileSystemService.clearDirectory()`, and `files-importer.py` (`--require-git`, `--workspace-root`, symlink boundary check). | **Strong foundational guardrail**, though some removal/clear paths in UI/backend can be made even more explicit about Git cleanliness and restoration steps. | 

## 2. Gap Analysis & Inefficiency Findings (Extension & SDLC Workflow)

### 2.1 Extension Design Gaps & Operational Inefficiencies

1. **`enable_toggled_config_in_workspace` (`removable/reintegrable`) State & Correspondence Transparency**

   * **Finding:** The `"removable/reintegrable"` behavior corresponds to the `enable_toggled_config_in_workspace` flag (persisted in `*-report.json` under `configuration.enable_toggled_config_in_workspace` and bound in the UI as `enableToggledConfigInWorkspace`). Currently, workspace correspondence uses a `>= 80%` threshold (`is_active`) in `files-importer.py` (`execute_status`), which can partially match or partially remove files when a user manually edits or adds files in the workspace.

   * **Impact:** Partial file removal or ambiguous toggle states when a config enabled with `enable_toggled_config_in_workspace` is only partially present (`1%–79%`).

2. **Git Cleanliness & Safe Restoration Guidance on Removal**

   * **Finding:** `PathResolverService.validateSafeRemoval()` checks for `isInsideWorkspace` and `hasGitDirectory()`, and `files-importer.py --mode remove` deletes matching files and prunes empty directories. However, it does not check `git status --porcelain` for uncommitted edits on target files before deletion or provide a one-click restoration hint/action (such as `git checkout -- <paths>` or re-running `--mode extract`) in the UI/log output.

   * **Impact:** Deleting a file that had uncommitted local edits in the working tree could lose work unless the user knows to restore via Git or re-extract from the manifest.

3. **Duplicated CLI Argument & Payload Construction Across Layers**

   * **Finding:** Configuration fields (`anonymizeRules`, `splitFileMaxLines`, `splitFileMaxKb`, `splitFilePattern`, `enableToggledConfigInWorkspace`, `includeTimestampInFilename`, etc.) are mapped across `ui.controller.js`, `export-manager.js`, `initialization.manager.js`, `webview.panel.ts`, `history.service.ts`, and `export-orchestrator.service.ts`.

   * **Impact:** Adding a new export option or manifest flag requires touching multiple places, increasing drift risk between UI state, history profiles, MD5 hash inputs, and CLI flags.

4. **Manifest Portability & Schema Drift Risk**

   * **Finding:** `files-exporter.py` writes format-specific containers (`files:` list in YAML/YML, `{"files": [...]}` in JSON, `<export><files><file>...</file></files></export>` in XML, `[[files]]` in TOML), paired with `*-report.json` and companion manifests (`-exported-tree.json`, `-excluded-tree.json`, `-ai-context.md`, `-anonymization-map.json`). Meanwhile, `files-importer.py` parses JSON, XML, YAML/YML, and TOML with custom parsers.

   * **Impact:** Any format change in `StreamExporter` must stay strictly synchronized with `files-importer.py` parsers, and external/ported archives could lack checksum verification.

5. **Repository / Context Hygiene & Test Suite Drift**

   * **Finding:** The XML dump includes `scripts/tests/tests_workspace/` containing historical test artifacts and `test-results.yaml`, and `AGENTS.md` contains an outdated note claiming *"No real test suite exists"* even though `scripts/tests/run-tests.sh` runs 5 suites (281 tests). Also, `webview.html` uses `'unsafe-inline' 'unsafe-eval'` in `script-src` and hardcodes a fallback home path in `modal.component.js` (`const normalizedHome = '/users/mac-sguiss21';`).

   * **Impact:** Stale documentation misleads AI agents (`bmad-project-context`), hardcoded user paths reduce cross-machine portability, and loose CSP weakens Webview hardening.

### 2.2 BMAD v6.11/v6.12 & Decathlon SDLC Integration Gaps

1. **BMAD v6.11+ Command & Artifact Alignment**

   * **Finding:** In BMAD v6.11+, the official implementation flow is `bmad-sprint-planning` (with built-in readiness gate) -> `bmad-build` -> `bmad-code-review`, and project instructions are maintained in `AGENTS.md` (managed `<!-- bmad:context -->` block) alongside `_specs/`.

   * **Impact:** Tooling, prompts, or templates referencing legacy workflows or ad-hoc context dumps risk context drift or non-deterministic agent handoffs.

2. **Decathlon Track 2 Governance, Security & Telemetry Alignment**

   * **Finding:** Decathlon's AI-Augmented SDLC distinguishes Track 1 (Quick prototyping), Track 2 (Production-grade app: mandatory IDP declaration `idp.decathlon.net`, 3S deployment stack, Ops/SRE partner, AI Security Policy & security review before exposure), and Track 3 (Low-criticality internal apps). It also configures VS Code OpenTelemetry (`github.copilot.chat.otel.*`) retaining non-message metadata (model, tokens, duration, skill/tool IDs) while stripping prompt/response payloads.

   * **Impact:** When `vscode-files-exporter` is used to export codebases or specs for AI workflows or shared as a Decathlon internal tool, sensitive/confidential data (`C2`/`C3`) must be masked/excluded prior to external LLM ingestion, and release/production paths must honor Decathlon SDLC stage gates.

## 3. Collaborative Party Audit (BMAD Multi-Agent Perspective)

Applying **BMAD Party Mode** (multi-persona cross-examination across **Product Manager**, **Architect**, **Developer**, **QA / Adversarial Critic**, and **Decathlon SRE / AppSec**):

* **Product Manager (John):** Prioritizes clear behavior and visibility for the `enable_toggled_config_in_workspace` (`removable/reintegrable`) flag on exports/manifests, clear toggle states in the UI, and frictionless export/import across workspaces and teams without exposing users to destructive surprises.

* **Architect (Winston):** Recommends centralizing export/manifest contract schemas and path/removal guardrails (`PathResolverService` + `files-importer.py`), removing hardcoded machine-specific paths in Webview modals, and decoupling manifest serialization from UI state assembly.

* **Developer (Amelia):** Highlights the need for single-source-of-truth option definitions, clean incremental updates (manifest-driven file generation), and deterministic unit/integration tests covering toggle removal, `.git` enforcement, and split-file reassembly.

* **QA & Adversarial Critic:** Challenges edge cases: What happens if a workspace has no `.git`? What if a path is outside the workspace (`../` or `/other/path`)? What if a file is modified locally before toggle removal? What if a ZIP archive contains path traversal entries (`../../etc/passwd`)?

* **Decathlon SRE & AppSec (Morgan / AppSec):** Enforces zero irreversible deletion outside the workspace, mandatory `.git` presence for removal operations, secret/PII anonymization before context export, CSP hygiene, and adherence to Decathlon Track 2 IDP/3S/security gates for production artifacts.

## 4. Brainstormed Improvements & Deterministic Workflow Optimizations

### 4.1 New Phases & Deterministic Gates

* **Pre-Export Governance & Sensitivity Gate (Phase 1/2 Bridge):** Automatically warn or require explicit confirmation when exporting paths containing secrets/config files unless anonymization rules or `.gitignore` exclusions are active.

* **Pre-Removal Safety & Git Verification Gate (Phase 4 / Operational Safety):** Before any file removal (`toggleWorkspaceConfig` disable, `files-importer.py --mode remove`, or `clearDestDirectory`), deterministically verify:

  1. Target is strictly inside the active workspace (`PathResolverService.isPathInsideWorkspace`),

  2. A `.git` directory/file exists at the workspace root (`PathResolverService.hasGitDirectory`),

  3. Warn if target files have uncommitted local changes in `git status`, and emit a ready-to-run restoration command (`git restore` / `git checkout` or re-extract from manifest).

### 4.2 Deterministic Workflow & Plugin Enhancements

* **Explicit `enable_toggled_config_in_workspace` (`removable/reintegrable`) Lifecycle & Status:** Ensure `enable_toggled_config_in_workspace` (`enableToggledConfigInWorkspace` in UI/history) is consistently surfaced in reports, toggle tooltips, and import/extraction flows as the canonical flag controlling whether an exported configuration is removable/reintegrable in the workspace.

* **Manifest Integrity & Portability Metadata:** Include `manifest_version`, `format`, `source_workspace`, `created_at`, `enable_toggled_config_in_workspace`, and per-file/chunk `sha256` digests in `*-report.json` and portable bundles (`.zip` / folder) so `files-importer.py` can verify integrity after transfer.

* **Dynamic Home/Workspace Resolution in Webview Guardrails:** Replace any hardcoded user home string in `modal.component.js` with `state.osHome` passed from `webview.panel.ts` (`os.homedir()`), ensuring cross-user and cross-OS consistency.

* **BMAD + Decathlon SDLC Preset Profiles:** Provide built-in export/filter presets tailored for BMAD phases (`_specs/` planning artifacts, `AGENTS.md`, `src/` implementation slices) and Decathlon Track 2 audits (excluding secrets/binaries, minifying code, and generating `-ai-context.md` + `*-anonymization-map.json`).

## 5. Refined, Actionable Requirements (`REQ-AUD-01` to `REQ-AUD-08`)

### REQ-AUD-01 — Multi-Format Manifest Export & Portable Archive Transfer

* **Requirement:** The extension and Python CLI (`files-exporter.py` + `files-importer.py`) must export selected files/folders into structured manifests (`YAML`, `JSON`, `XML`, `TOML`, `TXT`, `MD`) and support portable transfer via `.zip` archives or standalone folders.

* **Acceptance Criteria:**

  * Generated manifests and `*-report.json` preserve relative path mapping metadata (`workspace_folder_name`, `source_dirs`), chunk ordering (`part_index`/`total_parts`), and optional `sha256` checksums.

  * Portable `.zip` and folder bundles execute self-contained via `${SCRIPT_DIR}` without hardcoding developer-machine paths.

### REQ-AUD-02 — `enable_toggled_config_in_workspace` (`removable/reintegrable`) Flag & Toggle Button Lifecycle

* **Requirement:** Configurations and exported manifests must use the `enable_toggled_config_in_workspace` flag (`enableToggledConfigInWorkspace` in UI and history profiles) as the canonical indicator for whether an exported configuration is removable/reintegrable via the workspace Toggle button.

* **Acceptance Criteria:**

  * Users can toggle `enableToggledConfigInWorkspace` in the UI and persist `enable_toggled_config_in_workspace` (`true`/`false`) in history profiles and `*-report.json`.

  * The top-bar Toggle button displays status and workspace correspondence metrics for configs with `enable_toggled_config_in_workspace` enabled; clicking reintegrates (extracts) when inactive or removes when active.

### REQ-AUD-03 — Mandatory Non-Destructive External Path Guardrail

* **Requirement:** External paths (folders and/or files outside the current workspace) must **never** be deleted or irreversibly removed by any export, import, toggle, or cleanup workflow.

* **Acceptance Criteria:**

  * `PathResolverService.validateSafeRemoval()` and `files-importer.py` resolve canonical/real paths (`path.resolve` / `os.path.realpath`), reject any path outside `workspaceRoot` (including `../` traversal and symlinks escaping the workspace), and block destructive removal with an explicit error/warning.

### REQ-AUD-04 — Mandatory `.git` Presence & Safe Restoration Workflow

* **Requirement:** File/folder removal operations in the current workspace must require a `.git` directory (or worktree `.git` file) in the workspace and support safe restoration of removed files.

* **Acceptance Criteria:**

  * Removal operations fail closed (`exit 3` in CLI / warning in VS Code UI) when `.git` is absent in the workspace.

  * When removing files in a `.git` workspace, the workflow checks for local uncommitted modifications, logs affected paths, and provides clear restoration instructions (via Git and/or re-extraction from the manifest).

### REQ-AUD-05 — Single-Source-of-Truth Option Mapping & State Synchronization

* **Requirement:** Export configuration fields must be defined and mapped through a single canonical schema across Webview UI, `history.service.ts`, `export-orchestrator.service.ts`, and `files-exporter.py`.

* **Acceptance Criteria:**

  * Adding or updating a configuration field (including `enable_toggled_config_in_workspace` and `sha256` metadata) updates UI state, MD5 hash calculation, history persistence, and CLI arguments consistently without silent omissions.

### REQ-AUD-06 — Webview Security, CSP & Cross-Platform Path Hygiene

* **Requirement:** Webview UI code must avoid hardcoded machine-specific user paths and tighten Content Security Policy and input escaping.

* **Acceptance Criteria:**

  * Guardrail modals use `state.osHome` dynamically instead of hardcoded user paths.

  * Dynamic HTML rendering escapes untrusted strings (`escapeHtml`), and CSP avoids `'unsafe-eval'` where not required by toolkit/charting libraries.

### REQ-AUD-07 — BMAD v6.11/v6.12 Workflow & Context Alignment

* **Requirement:** Repository instructions (`AGENTS.md`), specs (`_specs/`), and agent workflows must align with BMAD v6.11/v6.12 (`bmad-sprint-planning` readiness gate -> `bmad-build` -> `bmad-code-review`, and `bmad-project-context` managed blocks).

* **Acceptance Criteria:**

  * `AGENTS.md` accurately reflects the active test runner (`./scripts/tests/run-tests.sh`), build commands (`npm run compile`, `npm run package`), and architecture without stale placeholders.

  * Specs and implementation artifacts stay versioned in the repository and verified before handoffs.

### REQ-AUD-08 — Decathlon AI-Augmented SDLC Governance & Data Protection

* **Requirement:** Usage and distribution of the extension and exported context artifacts must follow Decathlon AI-Augmented SDLC Track 2 standards.

* **Acceptance Criteria:**

  * Sensitive secrets/PII can be anonymized via regex rules (`*-anonymization-map.json`) or excluded via `.gitignore`/filter rules before context export.

  * Production/internal distribution adheres to Decathlon governance checkpoints (IDP declaration, 3S deployment standards, security review, and OTel metadata-only telemetry practices).

## 6. Stakeholder Communication & Implementation Roadmap

| Stakeholder Group | Key Message & Deliverable | Action / Gate | 
| ----- | ----- | ----- | 
| **Extension Maintainers & Developers** | Adopt `REQ-AUD-01` through `REQ-AUD-06`: align `enable_toggled_config_in_workspace` (`removable/reintegrable`) lifecycle & reporting, unify config mapping, remove hardcoded home path in `modal.component.js`, and add Git dirty-check + restoration guidance. | Implement via small, focused YAML manifests and run `./scripts/tests/run-tests.sh` + `npm run compile`. | 
| **QA & Security / AppSec** | Verify `REQ-AUD-03`, `REQ-AUD-04`, and `REQ-AUD-06`: test external path rejection, symlink escape blocking, missing-`.git` blocking, ZIP traversal protection, and anonymization accuracy. | Gate releases on 100% pass rate across Python & TS guardrail test suites + security review. | 
| **Decathlon Digital Product, SRE & Engineering Leads** | Align workflows with `REQ-AUD-07` and `REQ-AUD-08`: use BMAD v6.11/v6.12 spec-driven phases and Track 2 production guardrails (IDP, 3S, AI Security Policy, OTel metadata telemetry). | Review refined requirements (`refined-requirements-auditing-01.md`) and approve Phase 1 implementation scope. | 

### Immediate Next Steps

1. **Review & Approve Requirements:** Confirm priorities for `REQ-AUD-01` through `REQ-AUD-08` (including `enable_toggled_config_in_workspace` toggle behavior and Git dirty-check behavior).

2. **Execute First Targeted Patch:** Generate a focused YAML manifest to refine `enable_toggled_config_in_workspace` / `modal.component.js` dynamic `state.osHome` and `AGENTS.md` test-suite accuracy.

3. **Verify & Audit:** Run `./scripts/tests/run-tests.sh` and `npm run compile` to validate zero regressions.