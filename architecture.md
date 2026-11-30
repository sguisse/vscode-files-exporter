# 🏗️ System Architecture & SOLID Blueprints

This document outlines the software engineering principles and component separations applied across the **Files Exporter** architecture.

## 🗺️ High-Level Component Topology
To ensure that processing gigabytes of text files never freezes the editor, the application is strictly decoupled into three layers:

```mermaid
flowchart TD
    subgraph Client [Presentation Layer - Webview UI iFrame]
        Canvas[webview.html Canvas - Export & Import Tabs] --> Ctrl[ui.controller.js Engine]
        Ctrl <--> Memory[state.manager.js Local State]
        Memory --> Modules[report-tab.js / tree-view-tab.js / import-tab.js / anonymization-manager.js]
    end

    subgraph Host [Application Layer - VS Code Node.js Process]
        Router[message.router.ts Switchboard]
        History[history.service.ts JSON I/O]
        Orchestrator[export-orchestrator.service.ts]
        Env[config.service.ts Workspace Provider]
    end

    subgraph Execution [Worker Layer - Isolated Native OS Shell]
        Core[files-exporter.py CLI Core]
        Stream[Regex Scanner, C-Engine Minifier & Anonymizer]
        Disk[(Host File System OS)]
    end

    Client <-->|IPC Bridge: vscode.postMessage| Router
    Router <--> History
    Router <--> Env
    Router --> Orchestrator
    Orchestrator -->|spawn async child_process| Core
    Core --> Stream
    Stream <--> Disk
    Stream -->|Atomic Flush| Output[(00X_MD5 Subfolders: Chunks, Reports & Maps)]
```

---

## 🧩 Architectural Layer Responsibilities

### 1. Presentation Layer (WebView Framework)
Runs inside a sandbox environment managed by VS Code.
* **Strict Theme Compliance**: `webview.html` utilizes standard VS Code theme tokens (e.g., `var(--vscode-editor-background)`, `var(--vscode-font-family)`) and prevents global horizontal overflow (`overflow-x: hidden`) so the tool adapts cleanly to light, dark, or high-contrast setups.
* **Top-Level Mode Tabs & Workspace Toggles**: The UI is organized into top-level **Export** and **Import** tabs, flanked on the right by quick **Workspace Toggle** buttons reflecting active/inactive archived configurations (`>= 80%` workspace correspondence).
* **State Encapsulation**: `state.manager.js` retains a lightweight in-memory mirror of the parameters currently visible on screen, including override-detection status (`overrideMatch`).
* **Component Isolation**: Each tab and feature acts as an independent module (`report-tab.js`, `tree-view-tab.js`, `import-tab.js`, `anonymization-manager.js`). This obeys the **Single Responsibility Principle (SRP)**.

### 2. Application Layer (TypeScript Host Services)
Operates inside the core extension process.
* **`message.router.ts`**: Implements a decoupled messaging switchboard. Beyond standard export/history routing, it handles:
  * **Import & Lazy Tree Pagination**: Scans `*-report.json` files (including `00X_<MD5>` subfolders), caches tree manifests in memory, and streams folder children on demand (`loadImportTreeChildren`) in both folder hierarchy and extension-grouped modes.
  * **Extraction & Transparent Part Reassembly**: Parses exported archives (YAML, JSON, XML), adapts paths relative to the current workspace via `workspace_folder_name`, and reassembles split file parts (`part_index`) into single original files.
  * **Workspace Toggles**: Evaluates file presence (`>= 80%` threshold) across `USER_HOME/.exported-files/save` and the local workspace export directory, restoring or removing config file structures on toggle.
  * **Local Icon Resolution**: Converts `file://` URLs and local filesystem image paths into Base64 `data:image/...` URIs to comply with Webview CSP restrictions.
  * **Portable Standalone Bundles**: Generates self-contained `files-exporter.py` + `run-export.sh` (with dynamic `${SCRIPT_DIR}` paths) as a `.zip` archive or raw folder export.
* **`history.service.ts`**: Manages profile persistence atomically using `JSON.stringify`, including anonymization rules, custom icons, override/timestamp flags, and workspace toggle preferences.
* **`export-orchestrator.service.ts`**: Computes the deterministic configuration MD5 hash, resolves indexed `00X_<MD5>` subfolders (or overrides existing ones), detects override collisions (`checkOverrideTarget`), spawns `files-exporter.py`, and persists enriched metadata (`workspace_folder_name`, token estimates, icons) into `report.json`.

### 3. Worker Execution Layer (Python Engine)
Operates as an independent native operating system sub-process (`scripts/files-exporter.py`).
* **Memory Safety & Streaming**: Reads and writes files using streaming exporters across `YAML`, `JSON`, `XML`, `TOML`, `TXT`, and `Markdown`.
* **High-Throughput Minification (`--minify`)**: Uses pre-compiled single-pass C-engine regexes (`STRIP_PATTERNS_BY_EXTENSION` and `EXTRA_SPACES`) to strip comments and extra whitespace while preserving string literals, JS/TS regex & template literals, Python triple-quoted docstrings, and XML `CDATA` blocks.
* **Optional Content Compression (`--compress`)**: Runs as the last content transform. Each part is DEFLATE-compressed and base64-encoded only when smaller, flagged `compressed: true/false` per entry, and summarized in `report.json` (`configuration.compression`, `results.summary.total_compressed_parts`, `total_compression_saved_bytes`). `files-importer.py` decompresses each compressed part before reverse anonymization; a corrupt payload aborts extraction.
* **Reversible Anonymization (`--anonymize-rules`)**: Applies per-extension regex replacements, flags each exported file with `anonymized: true/false`, and writes reversible mappings to `*-anonymization-map.json`.
* **Transparent Large-File Splitting**: Splits oversized files into ordered parts (`part_index` / `total_parts`) and records split statistics in `report.json`.
* **Upward `.gitignore` Discovery (`--use-gitignore`)**: Walks upward to the git/workspace root, applies exclusion patterns, and persists raw rules under `filters.gitignore` in `report.json`.

---

## 🔄 Two-Way Asynchronous State Synchronization
Maintaining clean data synchronization between the visual iFrame window and the backend host process is vital:
1. When a user edits a path or toggles a setting, a `change` / `input` event fires, updating `state.manager.js` and triggering `UIController.checkSyncStatus()`.
2. If **Override existing** is checked, `UIController.requestOverrideCheck()` queries `checkOverrideStatus` on the backend to highlight the **RUN EXPORT** button in orange-yellow when a matching MD5 folder exists.
3. Path updates push `syncPaths` across the IPC bridge so `ExtensionState` stays synchronized, and `.gitignore` patterns refresh automatically when enabled.
4. Backend routines (such as `addGitDiffFiles` or `toggleWorkspaceConfig`) update state securely and push `updatePaths` or `workspaceTogglesResult` back to re-render the UI.

### 🖥️ Frontend (Webview Components)
The UI adheres strictly to SOLID principles, isolating logic into dedicated modular components:
* `report-tab.js`: Manages the statistical export table (with multi-column sorting) and cost estimation tables/charts inside the Split-Pane layout.
* `tree-view-tab.js`: Renders the interactive 3-state file explorer with folder/extension modes and inline exclude buttons positioned right after each checkbox.
* `import-tab.js`: Lists exported reports (most recent first with custom icons), displays KPIs, collapsible lazy-loaded tree views, and triggers workspace/custom-folder extraction.
* `anonymization-manager.js`: Manages the interactive CRUD table (Add, Edit, Remove) for regex anonymization rules and extension scopes.
* `split-pane.js`: Lightweight utility managing horizontal resizing between the Report Table and Tree View.
* `popup-extension-conflict.js`: Externalized modal handling "Move vs Add" conflict resolution between inclusion and exclusion extension lists.
* `filters-simulator.js`: Debounces user input and delegates regex evaluation via the VS Code bridge to the Python engine.
* `files-tab.js`: Displays generated export chunks, logs, and reports (with custom report icons) and supports regex filename/content filtering.
* `terminal-tab.js`: Streams CLI output and hosts the portable bundle download (`.zip` / folder) actions.
* `help-tab.js`: Powers inline user manual layouts and prompt references.
* `pricing-service.js`: Aggregates modular sub-calculators (`pricing-gemini-service.js`, `pricing-gpt-service.js`, `pricing-claude-service.js`) for token cost projections.

### ⚙️ Backend (Extension Host Services)
* **`ExportOrchestratorService`**: Builds CLI arguments, manages `00X_<MD5>` indexed folders and override checks, spawns `python3` for exports and `simulateFilters`, and enriches `report.json`.
* **`RichNotificationService`**: Routes notifications as interactive HTML toasts when the Webview is open, or native VS Code popups during headless exports.

### 🔄 Context Keys & Lifecycle Management
* `filesExporter.isToolOpened`: Managed by `ExporterWebviewPanel`. Toggles to `true` when the UI initializes and `false` upon disposal, dynamically showing/hiding the "Exclude paths" command in the Explorer context menu.