# 📖 Extension Interface User Guide for Beginners

Welcome to the **Files Exporter** interface! This reference guide explains every tab, button, and setting so you can prepare AI-ready context packages and manage reusable workspace archives effortlessly.

<img src="assets/vscode-explorer-menuitems.png" alt="Interface access Overview" style="width: 80%; border: 1px solid var(--vscode-panel-border); border-radius: 4px; margin: 10px 0;">

---

## 🗂️ Top-Level Navigation: Export, Import & Workspace Toggles

The navigation stays visible at the top while scrolling:
Use the collapse and expand buttons on the right to close or open sections in the selected main tab. Collapsing Export leaves Configuration History open; running an export expands Export Report & Tree View and the export command section.
* **📤 Export Tab**: The main configuration cockpit and execution dashboard.
* **📥 Import Tab**: Browse, inspect, and extract previously exported reports.
* **🔄 Workspace Toggle Buttons (Top-Right)**: Quick toggle buttons for any exported config that has **Enable toggled config in workspace** checked. Hovering shows the config name and live **workspace correspondence %**; clicking either unarchives the config's folder/file structure into your current workspace (`< 80%` match) or removes it (`>= 80%` match).

---

## 🎛️ Export Tab — Main Control Cockpit

### 1. Configuration History Profiles
* **Scope Toggle (`🏠` / `🌐`)**: Switch between profiles for the current repository or all repositories.
* **Dropdown Registry**: Select a saved profile or `< Default Configuration >`.
* **Lock/Unlock (`codicon-unlock` / `codicon-lock`)**: Protect a profile from accidental overwrites.
* **Reset / Rename / Duplicate / Add / Open / Reveal / Clear**: Full lifecycle management for saved profiles.

### 2. Source Paths
* **Source Paths Textbox (`pathList`)**: Enter folders or files (separated by newlines, commas, or semicolons). Non-existent paths highlight in red.
* **Quick Inserters**: Add all open editor tabs (`codicon-go-to-file`), add modified files since last Git commit (`codicon-git-compare`), extract file paths from crash logs/stack traces (`codicon-bug`), open the path at the cursor line (`codicon-link-external`), or clear all paths.

### 3. Filters & Scope Constraints
* **Max File (KB)**: Files larger than this limit are skipped.
* **Include / Exclude Paths & Extensions**: Regex filters with Sort, Group by Category, Explode, Clear, and Predefined Menu helpers.
* **🛡️ `.gitignore` Panel**: Appears automatically (read-only) when **Use .gitignore** is checked, showing the active patterns discovered up to the git/workspace root.
* **🧪 Filters Simulator**: Tests any sample path directly against the Python backend engine (`✅` / `❌` / `⏳`).

### 4. Destination Directory
When collapsed, the header summarizes the destination, filename, icon, enabled checkboxes, and Notebook ID when present.
* **Home / Workspace Toggle (`codicon-home` / `codicon-folder-library`)**: One-click switch between your workspace export folder and `USER_HOME/.exported-files/save`.
* **Destination Field & Actions**: Copy latest exported files to clipboard, reveal an existing workspace folder in VS Code Explorer, open in OS Finder/Explorer, or clean the directory. Exports are automatically organized into indexed `00X_<MD5>` subfolders.
* **Base Filename & Icon**: Customize the file prefix and assign an optional **Icon** (emoji, `https://` URL, or local `file://` path). Non-emoji URLs show a live `32×32` max preview inside the field (or `❌` if invalid).
* **Toggable config**: Registers this config as a quick toggle button next to the top tabs.
* **Override existing**: Overwrites an existing matching `00X_<MD5>` folder instead of creating a new index. If the folder is outside the workspace or the workspace has no `.git`, confirm replacement in the warning dialog; cancel to leave it untouched. An active workspace other than the home or filesystem root is required. When a match exists, **RUN EXPORT** turns **orange-yellow** with an override icon and warning tooltip.
* **Notebook**: Enables override, selects TXT, and disables timestamps and compression. These options remain locked until Notebook is unchecked. Store a Notebook ID in a configuration profile; the link copies the matching indexed export folder path and opens the notebook in your default browser. If no matching folder exists, the link warns you and still opens the notebook. When a successful export changes the number of TXT files in its destination folder, including on the first export, a warning offers to open the notebook so you can review its configuration. Set **Notebook Base URL** in the Config tab or VS Code settings.
  When Notebook is enabled, the Notebook exchange button beside **RUN EXPORT** uses the same open-and-copy action; any configured Notebook link is reused. Other exchange links keep their normal behavior.
* **Timestamp in filename**: Toggle whether timestamps appear in generated filenames (timestamps are always kept inside `report.json`).

### 5. Output Formatting & Rules
Organized into five cards:
* **📦 Format & Chunking**: Choose `YAML`, `JSON`, `XML`, `TOML`, `TXT`, or `Markdown (MD)`, set **Max Chunk (KB)** (oversized individual files are transparently split into ordered parts), and toggle **Split by extension** / **Tree View**.
* **🔒 Anonymization**: Add, edit, or remove regex replacement rules (Pattern, Token prefix, optional comma-separated Extensions). Saves reversible mappings to `*-anonymization-map.json` and marks affected files with `anonymized: true`.
* **🧹 Content & Filtering**: Toggle **Use .gitignore**, **Minify Content** (fast pre-compiled regex comment & whitespace stripping for Java, JS/TS, Python, YAML, TOML, XML, JSON, SQL), **Line Numbers**, and **Compress Content** (`--compress`: DEFLATE/ZIP-style compression, base64-encoded, applied last to each content part and only where it shrinks it). Each entry is flagged `compressed: true/false`, and `files-importer.py` restores the original text automatically on extract. Compressed content is for storage or transfer, not LLM context: it does not reduce token usage.
* **📋 Output & Logging**: Toggle **Copy to clip**, **Log Console**, **Log File**, and **Stdout Mode** (`--stdout`).
* **🧠 AI Context & Manifests**: Toggle **ASCII Tree** and configure optional **Header Text** and **Instruction File** exported to a dedicated `-ai-context.md`.

---

## 📊 Export Results Dashboard (Bottom Tabs)

### 1. REPORT Tab
* **💰 Cost Estimation** (collapsed by default): Displays estimated input tokens and projected costs across Gemini, GPT, and Claude models.
* **📊 Export Report & Tree View Split-Pane**: Horizontally resizable table (multi-column Shift-click sorting) paired with the interactive 3-state Tree View.
  * **Tree View Controls**: Cycle between Folder Hierarchy, Extension, and Size modes for both exported and excluded paths. Size mode groups files into non-overlapping thresholds from `< 10 KB` to `>= 5 MB` (KB = 1024 bytes); excluded folders whose sizes are unavailable appear separately. Search (with regex), Expand/Collapse All, and exclude items using the `🚫` button placed right after each checkbox. A folder's `🚫` adds a regex for its full relative path (`.*/<folder path>(?:/.*)?$`) to Exclude Paths; the *MaxParent exclusion level* setting only shortens file patterns.
* **🥧 Distribution (Pie Chart)**: Visual breakdown of exported files by extension.

### 2. FILES Tab
Lists generated export chunks, logs, and reports (displaying your custom report icon if configured), with regex filename and content filtering.

### 3. TERMINAL Tab
* **⚙️ Bash command run by the tool**: Displays the exact CLI command with three actions:
  * **Copy** (`codicon-copy`): Copy the command to clipboard.
  * **Download Standalone ZIP** (`codicon-cloud-download`): Packages `files-exporter.py` + portable `run-export.sh` into a `.zip` archive in a folder of your choice (defaults to workspace root).
  * **Export Standalone Folder** (`codicon-folder-library`): Copies the same portable scripts directly as extracted files to a chosen folder.
* **🐍 Python script Logs**: Live execution trace with Copy and Clear buttons.

---

## 📥 Import Tab — Inspect & Extract Reports

1. **Export Reports Path**: Defaults to your workspace export folder; click the **Home / Workspace** toggle button to switch to `USER_HOME/.exported-files/save` (highlighted in blue). Reveal an existing workspace folder in VS Code Explorer or open it in OS Explorer.
2. **Export Reports List**: Displays all `*-report.json` files (including `00X_<MD5>` subfolders) ordered **most recent first**, showing each report's custom icon.
3. **Report Detail Pane**:
   * **Extraction Actions**: Click **📥 Extract to Workspace** to restore files relatively into the current workspace, or **📂 Extract to Folder...** to pick any destination folder. Split file parts are automatically reassembled.
   * **KPIs & Sources**: View file/chunk/token/rejected/excluded counts and inspect original sources in a read-only resizable textarea.
   * **Collapsible Sections (expanded by default)**:
     * **🌲 Exported Tree View**: Lazy-loaded by folder (50 items per page) with a toggle for **Grouped by Extension** mode.
     * **📂 Generated Export Files**: Click to open or reveal chunks.
     * **📈 Metrics by Extension**: Per-extension breakdown including estimated tokens.

---

## 🖱️ Explorer Context Menu
Right-click files or folders in the VS Code Explorer:
* **🎛️ Open UI / ➕ Sources Paths**: Launch the tool or append paths.
* **🚫 Exclude paths**: Injects regex exclusions *(visible only when the UI is open)*. A warning under the Source Paths list names each selected source that matches an Exclude Paths rule (or a `.gitignore` pattern when **Use .gitignore** is checked). Such a source is still exported, because a listed source takes precedence over exclusions; the rule only applies to items found inside it.
* **📥 Export selected paths**: Silent headless export with automatic clipboard staging.
* **📋 Copy selected files**: Recursively copies absolute file paths (with a safety guardrail at 50+ files or 5MB+).