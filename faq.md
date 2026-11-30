# ❓ Frequently Asked Questions (FAQ)

## Explain the difference between include and exclude regex filters

**Include Regex Filters** and **Exclude Regex Filters** serve opposite functions in determining which files the Files Exporter processes, effectively acting as whitelist and blacklist systems.

### 🟢 Include Regex Filters (The Whitelist)
These filters determine what files the tool is allowed to process. If an include filter is defined, a file must match it to be exported; otherwise, it is skipped.
* **Include Paths (`includePathsRegex`)**: By default, set to `.*` to include all paths in your workspace.
* **Include Extensions (`includeExtensionsRegex`)**: Targets common development files (`.java`, `.ts`, `.js`, `.py`, `.json`, `.yaml`, etc.).

### 🔴 Exclude Regex Filters (The Blacklist)
These filters define what the tool must explicitly ignore. If a file matches an exclude filter, it is instantly rejected even if it matched the Include filters.
* **Exclude Paths (`excludePathsRegex`)**: Bypasses heavy or irrelevant directories (`node_modules`, `target`, `.git`, `dist`, `.idea`, `.vscode`).
* **Exclude Extensions (`excludeExtensionsRegex`)**: Skips binaries, archives, images, and logs (`.log`, `.tmp`, `.zip`, `.png`, `.pyc`).

### ⚙️ How they work together (and with `.gitignore`)
A file is only exported if it matches `include paths` and `include extensions`, **AND** does not match `exclude paths`, `exclude extensions`, or any active `.gitignore` rule (when **Use .gitignore** is enabled). Active `.gitignore` patterns are also saved under `filters.gitignore` in `report.json`.

---

## 💾 How are exports organized in `00X_<MD5>` folders, and what does "Override existing" do?
Each export is stored inside an indexed subfolder named `00X_<MD5>` (e.g., `001_a1b2c3...`) inside your Destination Directory, where `<MD5>` is computed from all configuration fields (excluding the history dropdown).
* When **Override existing** is unchecked, every run creates a new sequential folder (`002_...`, `003_...`).
* When **Override existing** is checked and a matching MD5 folder already exists, the **RUN EXPORT** button turns **orange-yellow** with an override icon and warning tooltip. Running the export overwrites that existing subfolder cleanly.

---

## 🔄 How do "Workspace Toggled Configs" work?
When you check **Enable toggled config in workspace** in the Destination Directory block and run an export, a quick toggle button (using your custom icon) appears on the right side of the top **Export / Import** tabs.
* It scans both `USER_HOME/.exported-files/save` and the local workspace export directory, adapts archived paths relative to the current workspace using `workspace_folder_name` saved in `report.json`, and computes the **workspace correspondence percentage** (displayed in the button tooltip).
* **Active (`>= 80%` match):** Clicking removes the config's files and cleans up empty directories from the current workspace.
* **Inactive (`< 80%` match):** Clicking unarchives and restores the full folder/file structure into the current workspace.

---

## 🔒 How does Anonymization work, and can it be reversed?
In **Output Formatting & Rules -> Anonymization**, you can add, edit, or remove regex replacement rules (with optional comma-separated extensions, or all extensions if blank).
* Each exported file receives an `anonymized: true/false` flag to optimize reverse processing.
* All replaced values are stored in a dedicated `*-anonymization-map.json` file alongside the export so original values can be restored accurately.

---

## 📦 Can I compress the exported content?
Yes. Enable **Compress Content** in **Content & Filtering** (CLI: `--compress`, off by default).
* Each content part is compressed with DEFLATE (the algorithm used by ZIP) and stored base64-encoded, but only when that makes it smaller.
* Each entry gets a `compressed: true/false` flag, and the report records the setting and saved bytes.
* `files-importer.py` restores the original text automatically on extract, including before reverse anonymization.
* Compressed content is not readable by an LLM and does not reduce token usage. Use it to reduce storage or transfer size.

---

## 📦 What happens if a single file is too big for one chunk?
The Python engine transparently splits oversized files into ordered parts (`part_index` / `total_parts`) without requiring extra UI configuration. The split files and their part counts are listed in `report.json`, and the **Import** tab's extraction engine automatically reassembles all parts back into a single original file.

---

## 🖼️ Why can I use `file://` URLs for custom icons?
VS Code Webviews block direct `file://` image URLs for security reasons. Files Exporter automatically resolves local `file://` URLs and filesystem paths on the backend into Base64 `data:image/...` URIs (capped at `32×32` max) and displays a live preview inside the Icon field (or `❌` if the path/URL cannot be loaded).

---

## 🎒 How can I run an export outside of VS Code?
In the **TERMINAL** tab (*Bash command run by the tool*), click the **Download ZIP** button (`codicon-cloud-download`) or **Export Folder** button (`codicon-folder-library`). Both package `files-exporter.py` and a portable `run-export.sh` (using `${SCRIPT_DIR}`) together so you can reproduce the export on any machine or CI pipeline.

---

## 💾 How can a configuration be saved and locked in history?
* Every export run automatically saves your active configuration in the history file (`~/files-exporter/.files-exporter-history.yaml` by default, configurable via `filesExporter.historyYamlPath`).
* Clicking the **Lock** icon (`frozen: true`) protects a profile from accidental overwrites—tweaking settings on a locked profile runs in test/tuning mode without altering the saved entry.

---

## ❓ Why is "Exclude paths" missing from my right-click menu?
To keep your VS Code Explorer context menu clean, `Files Exporter --> 🚫 Exclude paths` is dynamically hidden when the Files Exporter UI panel is closed. Open the UI and it will reappear.

## ❓ What happens to my clipboard when I click "Export selected paths" from the Explorer?
Headless exports automatically copy the **generated output files** directly to your OS clipboard for instant pasting into an LLM.

## ❓ Why does the Filter Simulator show a ⏳ loading hourglass?
It debounces your input and queries the real Python backend engine (`--mode filter-check`) so the ✅ or ❌ result matches the actual export behavior 1:1.