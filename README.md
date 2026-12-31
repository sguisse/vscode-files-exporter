# 📁 Files Exporter - VS Code Extension

## ✨ What is Files Exporter?
**Files Exporter** is a VS Code extension built for developers who want to share structured project contexts with AI models (such as Google Gemini, Claude, or ChatGPT), archive reusable workspace configurations, or perform deep code reviews.

Instead of manually copying and pasting files, Files Exporter crawls your directories, applies regex and `.gitignore` filters, optionally minifies and anonymizes content, and packages your codebase into clean, chunked, AI-ready outputs.

## Overview
![main-page](readme.png)

---

## 🚀 Core Capabilities

### 📤 Export & 📥 Import Top-Level Tabs
* **Export Tab:** Full configuration workspace for source paths, regex & `.gitignore` filters, destination management, formatting, anonymization, and live execution.
* **Import Tab:** Scans your export directory (with a 1-click toggle between the local workspace export folder and `USER_HOME/.exported-files/save`), lists `*-report.json` files ordered most recent first with custom icons, and lets you inspect reports smartly:
  * Remove an indexed export folder and its contents with the red trash icon; it moves to the OS Trash without a confirmation. Removal is restricted to the current Git workspace.
  * Summary KPIs (Exported Files, Chunks, Estimated Tokens, Size Rejected, Excluded).
  * Read-only, vertically resizable Sources viewer.
  * Collapsible **Exported Tree View** (lazy-loaded by folder or grouped by extension), **Generated Export Files**, and **Metrics by Extension**.
  * **1-Click Extraction:** Extract archived files back into the current workspace (preserving relative folder hierarchy) or into any custom folder via OS dialog, transparently reassembling split file parts.

### 🔄 Workspace Toggled Configs
* Enable **Enable toggled config in workspace** in the Destination Directory block to register an exported configuration as a quick toggle button next to the top-level **Export / Import** tabs.
* Displays the configured custom icon (emoji, `https://` image URL, or local `file://` path, max `32×32`) and shows the live **workspace correspondence percentage** in its tooltip.
* Adapts archived paths relative to the current workspace using `workspace_folder_name` stored in `report.json`:
  * **Active (`>= 80%` match):** Clicking removes the config's files and cleans up empty folders from the current workspace.
  * **Inactive (`< 80%` match):** Clicking unarchives and restores the full folder/file structure into the current workspace.

### 💾 Indexed Export Folders (`00X_<MD5>`), Override & Custom Icons
* **Indexed Subfolders:** Each export is stored in an indexed `00X_<MD5>` subfolder inside the destination directory based on the MD5 hash of the configuration.
* **Workspace Storage:** Exports default to `.file-exporter/exported-files`; recovery snapshots are stored in `.file-exporter/recovery-snapshots`. On every extension launch, a missing `.file-exporter/.gitignore` is created with `*` (existing files are preserved). Custom export destinations and the home archive are unchanged; existing exports and snapshots are not moved.
* **Override Existing:** Check **Override existing** to overwrite the matching MD5 subfolder instead of creating a new index. Confirm replacement when the export folder is outside the workspace or the workspace has no Git. When a matching folder already exists, the **RUN EXPORT** button switches to an orange-yellow gradient with an override icon and warning tooltip.
* **Timestamp in Filename:** Optionally omit the timestamp from generated filenames (`--no-timestamp`) while always keeping it recorded inside `report.json`.
* **Home / Workspace Shortcut:** Quickly toggle the destination path between the workspace export folder and `USER_HOME/.exported-files/save`.
* **Custom Report Icon:** Assign an emoji, `https://` URL, or local `file://` image path with live inline preview (and `❌` indicator if an image URL fails to load).

### 🧹 High-Performance Minification & AI-Readiness Transforms
* **Multi-Format Serialization:** Export into `YAML`, `JSON`, `XML`, `TOML`, `TXT`, or `Markdown (MD)`.
* **Fast Comment & Whitespace Minification (`--minify`):** Uses pre-compiled C-engine regexes to strip comments and blank lines across Java, JS/TS (preserving regex and template literals), Python (preserving strings and triple-quoted docstrings), YAML, TOML, XML (preserving `CDATA` and compacting extra spaces), JSON/JSONC (compacting extra spaces), and SQL.
* **Optional Content Compression (`--compress`):** DEFLATE-compresses (the algorithm used by ZIP) each final content part and stores it base64-encoded, but only when that makes the part smaller. Each entry is flagged `compressed: true/false`, and the report records `configuration.compression` and the saved bytes. Compression runs last, so `files-importer.py` decompresses entries before reverse anonymization. Compressed content is not readable by an LLM and does not reduce token usage, so use it for storage or transfer, not for AI context.
* **`.gitignore` Awareness (`--use-gitignore`):** Walks upward to the git/workspace root, displays active rules in the Filters panel, and records them under `filters.gitignore` in `report.json`.
* **Source Paths and Filters:** Source paths define search locations, not mandatory inclusions. Include/exclude path regexes match normalized absolute paths, and exclusions also apply to explicitly selected sources. Explorer context-menu exports bypass regex filters.
* **AI Context Manifests:** Optionally generate a dedicated `-ai-context.md` containing a custom **Header Text** (`--header-text`), **Instruction File** (`--instruction-file`), and **ASCII Directory Tree** (`--ascii-tree`), plus **Line Numbers** (`--line-numbers`) and **Stdout Mode** (`--stdout`).

### 🔒 Reversible Regex Anonymization
* Configure regex replacement rules in the **Anonymization** table (Add / Edit / Remove) with a target token prefix and optional comma-separated file extensions (or all extensions if left blank).
* Click table headings to sort; Shift-click adds sort columns without changing rule execution order. Resize the table by dragging its bottom-right corner or focusing it and pressing Alt+Up/Down.
* Marks each exported file with an `anonymized` flag (`true`/`false`) to optimize reverse processing and saves the reversible token mapping in a dedicated `*-anonymization-map.json` file.

### 📦 Smart Chunking & Transparent Large File Splitting
* Automatically slices exports into numbered chunks (`--max-chunk`) and optionally groups chunks by extension (`--group-ext`).
* Transparently splits oversized individual files into ordered parts (`part_index` / `total_parts`), lists split files and part counts in `report.json`, and seamlessly reassembles them into single original files on import/extraction.

### 🎒 Portable Standalone Export Bundles
* From the **Terminal** tab (*Bash command run by the tool*), export a self-contained `files-exporter.py` + `run-export.sh` (using dynamic `${SCRIPT_DIR}` paths) either as a **`.zip` archive** or as **extracted files** to any chosen folder to reproduce exports anywhere outside VS Code.

### ✨ Analysis & Productivity Tools
* **Bilingual Emoji Completion:** Type `::` in any editable text field or text area in the extension UI to open an offline, categorized emoji picker. Search the included catalogue by English or French names (accents optional), use arrow keys and Enter or click to select. Selection replaces the `::` completion and copies the emoji to the clipboard; Escape cancels without changing your text.
* **Unified Split-Pane Analysis:** Export Report table, Cost Estimation table, Pie Chart distribution, and Interactive Tree View (folders, grouped by extension, or grouped by file size).
* **Smart Filter Simulator:** Validates regex rules in real time directly against the Python backend engine.
* **Notebook Chrome Recovery:** In the Notebook sync popup, **Clear Chrome Session** checks the configured profile and asks for confirmation before stopping an identifiable automated Chrome session. An interrupted sync may leave partial changes. Unverifiable or stale locks are reported rather than removed.
* **Intelligent Conflict Resolution:** Detects contradictions between `Include` and `Exclude` extension rules and offers safe resolution.
* **Upstream Git Diff & Error Stack Ingestion:** Add modified files since the last commit or extract file paths from Java, Python, or Browser stack traces.
* **Headless Background Exporting:** Trigger silent exports directly from the VS Code Explorer context menu with automatic OS clipboard staging.

---

## 🖱️ Quick Actions (Context Menu)
Right-click any folder or file in the VS Code Explorer to access quick tools:
* **🎛️ Open UI / Add from Explorer:** Launch the tool or append paths to your active selection.
* **🚫 Exclude paths:** Automatically generate and inject regex exclusions *(dynamically hidden when the Files Exporter UI is closed)*.
* **📥 Export selected paths:** Runs a silent headless export and copies the generated files directly to your clipboard.
* **📋 Copy selected files:** Recursively discovers and copies all underlying absolute file paths to the OS clipboard (with a safety guardrail at 50+ files or 5MB+).

---

## 🛠️ Installation Requirements
To keep the VS Code UI responsive, Files Exporter offloads scanning, minification, and serialization to Python:
1. **Visual Studio Code** `^1.80.0` or newer.
2. **Python 3.8+** available in your system `PATH`.
3. Install **Files Exporter** from the VS Code Extensions Marketplace.

## ⚙️ Extension Settings Customization
Open your editor settings (`settings.json`) and search for `filesExporter`:
* `filesExporter.defaultFormat`: Default output format (Default: `yaml`).
* `filesExporter.maxFileSizeKb`: Skip individual files larger than this limit in KB (Default: `50`).
* `filesExporter.tooltipDelay`: Delay in milliseconds before tooltips appear on hover.

## AI Chat image references

Paste an image into any prompt block to save it as a randomly named `img_*.png` in the extension's storage and attach it to References. Hover over the reference or focus its image icon to preview it. Removing the reference does not delete the saved file. Inline-only targets cannot receive these images.

For Gemini web chat, visible thinking-overlay updates appear in AI Chat progress and the terminal log while the response is generated. They are separate from the captured answer.

## 🧠 Local RAG Index (macOS / Linux)
Indexes the workspace and approved external folders into a dedicated local PostgreSQL 19 + `pgvector` instance. The extension uses a private Unix socket; database tools can also log in on `127.0.0.1` with a password. TypeScript, TSX, JavaScript, Java and Python get symbols and links; other files are inventoried. Monorepo modules are detected from `pom.xml`, Gradle build files, `package.json` (so every npm and pnpm workspace package) and `pyproject.toml`, and from the root `settings.gradle` includes and `tsconfig.json` references. Minified `*.min.js` files are skipped.

Besides calls and imports, the index links:
* **HTTP:** Express, NestJS, Next.js app router, FastAPI, Flask, Django and Spring routes to `fetch`, axios, `requests` and Feign clients; OpenAPI contracts.
* **Events and data:** Kafka topics, AsyncAPI channels, SQL statements, `.sql` schemas, JPA and SQLAlchemy table names.
* **Configuration:** `application*`, `bootstrap*`, `values*` and `config` files, Terraform `environment`/`env` blocks, and Kubernetes `env`, `ConfigMap` and `Secret` entries (key names only, never values) to `@Value`, `process.env` and `os.getenv`. A variable such as `PRICING_URL` also matches the Spring property `pricing.url`. Files of another source do not link.
* **Documents:** real file links in `.md` and `.mmd` files (`[x](../src/a.ts)`, `click Node "../src/a.ts"`), so that a change shows which documents link the file. Names in text or diagram boxes link nothing.
* **Tests:** links from test files, plus LCOV, `coverage.py` JSON and JaCoCo reports already in the repository.

Links come from syntax alone: values built at run time (a URL or topic held in a variable), chained calls and inferred types are missed, unless you run the compiler analysis below.

### Compiler analysis (optional)
**Compiler analysis…** (RAG tab, or **RAG: Run Compiler Analysis**) syncs, then asks the compiler indexers which symbol each call and type refers to. Install the ones you need:

```bash
npm install -g @sourcegraph/scip-typescript @sourcegraph/scip-python   # TypeScript, JavaScript, Python
```

Java needs [`scip-java`](https://sourcegraph.github.io/scip-java/). If VS Code does not find a tool, set `filesExporter.rag.scipTypescriptPath`, `scipPythonPath` or `scipJavaPath`.

* It asks once per source. **`scip-java` runs the Maven or Gradle build of the project, which can run any code it contains**: allow only projects you trust.
* Tools run on a temporary copy of the source in the extension's storage, which is removed afterwards.
* Results apply while the files are unchanged. After a change, run it again.
* A tool that is missing or fails is reported, and the syntax links remain.

### Architecture rules
Put `.rag/arch-rules.yaml` in the workspace and ask an agent to run `rag_query_arch_rules`. Each rule selects symbols with `from` (`source`, `path`, `name` globs and `kind`) and sets exactly one constraint:

```yaml
rules:
  - id: front-not-on-database
    from: { source: front }
    mustNotUse: [READS_TABLE, WRITES_TABLE]   # link kinds
  - id: api-not-on-shared
    from: { path: "orders-api/*" }
    mustNotDependOn: { source: shared }       # direct dependencies only
  - id: handlers-tested
    from: { path: "src/handlers/*", kind: [function] }
    mustBeTested: true                        # a test calls it directly
```

Agents cannot change the index unless you enable `filesExporter.rag.allowWriteTriggers`, which adds `rag_trigger_sync`.

The **RAG** tab (or the status bar item, or **RAG: Open Dashboard**) shows the instance, an installation checklist, the indexed sources and what changed since the last sync, with a query console to search, read redacted source and list dependents. Collapse sections using their headings; the toolbar's collapse-all button keeps the query console open. Sort sources by clicking a column heading; Shift-click adds another sort column. Each source row has **Rebuild** (drops its index and reads it again, keeping its approval) and **Remove**.

Filter query results by file type and reference type before searching; Reset clears the query, filters and results. Sort the displayed results by relevance, dependent count, file type or reference category. Dependent counts are calculated on demand; `+` marks a partial count. A selected result opens on **Dependencies**, showing symbols that depend on it; **Content** shows its redacted source, and the file icon opens it in the editor.

The analyzed commit and branch are those checked out at the last sync; the snapshot can also contain uncommitted changes. Unanalyzed commits are commits reachable from the current HEAD but not the indexed commit; `—` means Git information is unavailable. Files to analyze counts changed, added and renamed indexable files, excluding deletions; a redaction rules change counts all current indexable files. Other analyzer or configuration changes can require additional files to be reprocessed.

1. In the RAG tab, **Initialize** then **Sync** (run it again after changes). The same actions are in the Command Palette: **RAG: Initialize Instance**, **RAG: Sync**.
2. Optional: **Add external source…**, or list paths in `.vscode/files-exporter.rag.json` (`{"externalSources": ["../backend"]}`). Each path needs your approval.
3. Use it:
   * **AI Chat → References → External Files → + RAG** (or the ✨ search icon on that card) attaches files matching the prompt, as redacted text.
   * Agents in VS Code get the `rag_*` MCP tools, including `rag_blast_radius`, `rag_trace_call_path` and `rag_affected_tests`. Every answer says when each source was last synced and whether its redaction rules are outdated. For other agents, run **RAG: Copy MCP Server Configuration**; it copies the configuration and can add it to the workspace `.mcp.json` after showing you the diff. The file holds paths of this machine.

Optionally, set `filesExporter.rag.embeddingModel` to a local Ollama embedding model (e.g. `nomic-embed-text`, after `ollama pull nomic-embed-text`) and run **RAG: Sync**. Search, **+ RAG** and `rag_search` then rank by meaning as well as words. The first embedding of a few hundred files takes about a minute; later syncs embed only changed code. A model the sync had to load is unloaded when it finishes. Without a running model, search falls back to words.

**Summaries (optional).** Tick **Summaries** next to **Sync** (or set `filesExporter.rag.summaries`) to have a local model describe each piece of code before it is embedded. The model is `filesExporter.rag.summaryModel` (default `qwen2.5-coder:7b`, after `ollama pull`). Click **Sync** to apply; until a sync completes, search keeps using the previous vectors. The first run takes much longer and can be stopped and resumed. Code whose summary fails is indexed without one and tried again next time. On small tests the ranking gain was not significant.

Optionally, set `filesExporter.rag.retrieverModel` to a local model (e.g. `qwen3:14b`) served by the AI Chat target in `filesExporter.rag.retrieverTarget` (default `ollama-local`). **+ RAG** then puts the model's picks, with a reason, ahead of the search results; it never removes a result. Only `http://localhost` is contacted, Ollama cloud models are refused, and a model loaded for this is unloaded afterwards.

A sync runs in its own process: **Stop** (next to **Sync**, with the process ID in its tooltip) ends it at any time, and it keeps running if you close VS Code. Only one sync runs per workspace.

**Database tools (DBeaver and others):** the **Instance** card shows the JDBC URL, the user and the masked password, with a copy button. The password is generated once and kept in the data directory. The port is `filesExporter.rag.port` (default `54329`). An instance started before this version must be restarted first. The login has full rights on this instance.

Secrets are redacted by known formats and secret-named assignments; other shapes are not detected. The instance keeps running until **RAG: Stop Instance**; Stop and Restart wait for a running sync. **RAG: Drop Database** (or **Drop database…** in the RAG tab) deletes this workspace's index after you type its database name. To retire the instance, stop it and delete its data directory yourself.

## 📜 License
This extension is distributed under the open-source MIT License.

---

## 📎 Appendix

### Acknowledgements & Inspiration
Some AI-readiness and content-transformation features in **Files Exporter**—including `.gitignore`-aware filtering, comment/whitespace minification, line numbering, ASCII directory tree generation, custom AI context headers/instructions, and `stdout` streaming—were inspired by **[Repomix](https://github.com/yamadashy/repomix)**.
