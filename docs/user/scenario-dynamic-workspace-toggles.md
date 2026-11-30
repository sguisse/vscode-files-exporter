# 🎛️ Scenario: Dynamic Workspace Toggle Buttons (`enable_toggled_config_in_workspace`)

This scenario walks through how **Files Exporter** discovers, activates, removes, and reintegrates exported configurations via the **Dynamic Workspace Toggle Toolbar**, comparing a **workspace-internal folder** (`src/main/java`) against an **external folder** (`/Users/mac-SGUISS21/90-temp/split-01`).

---

## ⚙️ 1. Prerequisites & Configuration

* **Current Workspace Root:** `/Users/mac-SGUISS21/my-java-app` (must contain a `.git` directory or worktree `.git` file to allow any file removal).
* **Toggled Config Search Paths** (`filesExporter.toggledConfigSearchPaths` in **Config** tab / VS Code Settings):
  ```text
  ${workspaceFolder}/${targetWorkspaceFolderName}
  ~/.exported-files/save
  ```
* **Toggle Flag:** `Enable toggled config in workspace` checked in the **Export** tab (persisted as `"enable_toggled_config_in_workspace": true` in `*-report.json`).

---

## 🔄 2. Architecture Flow

```mermaid
sequenceDiagram
    participant UI as Webview Toolbar (#workspace-toggles-container)
    participant Router as MessageRouter (message.router.ts)
    participant Guard as PathResolverService
    participant Importer as files-importer.py

    UI->>Router: listWorkspaceToggles
    Router->>Router: Scan toggledConfigSearchPaths for *-report.json<br/>where enable_toggled_config_in_workspace == true
    Router->>Importer: --mode status --report <report> --target-dir <wsRoot>
    Importer-->>Router: { is_active (>=80%), correspondence_percent, existing_files, total_files }
    Router-->>UI: workspaceTogglesResult (renders active/inactive icon buttons)

    alt Click ACTIVE toggle (Remove from workspace)
        UI->>Router: toggleWorkspaceConfig { reportPath, enable: false }
        Router->>Guard: validateSafeRemoval(wsRoot, wsRoot)
        Guard-->>Router: Check workspace boundary + .git presence
        Router->>Importer: --mode remove --require-git --workspace-root <wsRoot> --require-toggle-flag --backup-before-remove
        Importer-->>Router: { removed_count, recovery_snapshot, git_restore_hint }
    else Click INACTIVE toggle (Reintegrate into workspace)
        UI->>Router: toggleWorkspaceConfig { reportPath, enable: true }
        Router->>Importer: --mode extract --report <report> --target-dir <wsRoot>
        Importer-->>Router: { extracted_count }
    end
    Router->>Router: handleListWorkspaceToggles() (refresh button state)
```

---

## 📂 3. Scenario A — Workspace Folder (`src/main/java`)

### Step 1: Export with Toggle Enabled
1. In the **Export** tab, enter `src/main/java` in **Source Paths**.
2. Set **Base Filename** to `java-core` and **Icon** to `☕` (or a local/HTTP image URL).
3. Check **Enable toggled config in workspace** (`enable_toggled_config_in_workspace: true`).
4. Click **RUN EXPORT**.
   * The exporter generates an indexed folder (e.g., `.exported-files/001_<MD5>/`) containing the archive chunks and `java-core-<timestamp>-report.json`.
   * `report.json` records:
     ```json
     "configuration": {
       "source_dirs": ["/Users/mac-SGUISS21/my-java-app/src/main/java"],
       "workspace_folder_name": "my-java-app",
       "enable_toggled_config_in_workspace": true
     }
     ```

### Step 2: Automatic Toggle Button Discovery
* The toolbar automatically refreshes (`listWorkspaceToggles`).
* `files-importer.py --mode status` maps each archived file relative to `workspace_folder_name` (`my-java-app` -> `src/main/java/...`) and checks disk presence inside `/Users/mac-SGUISS21/my-java-app`.
* Because 100% of files exist (`>= 80%` threshold), the `☕` button appears **highlighted (active)** with tooltip:
  > **java-core**
  > Active in workspace (>= 80%) — click to remove files
  > Workspace match: **100%** (12/12 files)

### Step 3: Toggle OFF (Safe Removal)
1. Click the active `☕` button.
2. **Guardrails verified before deletion:**
   * Target is strictly inside `/Users/mac-SGUISS21/my-java-app`.
   * `.git` exists at `/Users/mac-SGUISS21/my-java-app/.git`.
   * `enable_toggled_config_in_workspace` is `true` (`--require-toggle-flag`).
3. **Pre-Removal Recovery Snapshot:**
   * `files-importer.py` archives all files about to be deleted into `<report-dir>/.recovery-snapshots/pre-remove-<UTC>.zip`.
4. **Deletion & Feedback:**
   * Files under `src/main/java` are removed and empty subdirectories are pruned.
   * VS Code displays:
     `🗑️ Removed 12 file(s) from workspace. Snapshot: pre-remove-20261129T152148Z.zip. Restore via Git: git checkout -- .`
   * The `☕` button dims to **inactive (0%)**.

### Step 4: Toggle ON (Reintegration)
1. Click the dimmed `☕` button.
2. `files-importer.py --mode extract` reassembles any split parts and writes all 12 files back into `/Users/mac-SGUISS21/my-java-app/src/main/java/...`.
3. The `☕` button returns to **active (100%)**.

---

## 📦 4. Scenario B — External Folder (`/Users/mac-SGUISS21/90-temp/split-01`)

### Step 1: Export with Toggle Enabled
1. In the **Export** tab, enter `/Users/mac-SGUISS21/90-temp/split-01` in **Source Paths**.
   * The input field highlights in yellow with the warning: `⚠️ You reference a folder outside current Workspace`.
   * Note: If the path is outside the user home directory (`state.osHome`), the Performance & Scope Warning modal prompts for confirmation.
2. Set **Base Filename** to `split-01-kit` and **Icon** to `📦`.
3. Check **Enable toggled config in workspace**.
4. Click **RUN EXPORT**.
   * `report.json` records:
     ```json
     "configuration": {
       "source_dirs": ["/Users/mac-SGUISS21/90-temp/split-01"],
       "workspace_folder_name": "my-java-app",
       "enable_toggled_config_in_workspace": true
     }
     ```

### Step 2: How Path Resolution Works for External Folders
When `files-importer.py` evaluates `status`, `extract`, or `remove` against the current workspace (`/Users/mac-SGUISS21/my-java-app`):
* `resolve_entry_relative_dir()` checks whether `workspace_folder_name` (`my-java-app`) appears in the archived path (`/Users/mac-SGUISS21/90-temp/split-01`). It does **not**.
* It falls back to computing the path relative to `source_dirs` (`/Users/mac-SGUISS21/90-temp/split-01`), mapping files into the **current workspace root** (`/Users/mac-SGUISS21/my-java-app/<relative-file>`).
* **Crucial Safety Invariant:** The original external folder `/Users/mac-SGUISS21/90-temp/split-01` is **never targeted for deletion**.

### Step 3: Toggle ON (Import External Kit into Workspace)
1. Initially, the files from `split-01` do not exist in `/Users/mac-SGUISS21/my-java-app`, so the `📦` button appears **inactive (0%)**.
2. Click `📦` to activate it:
   * `files-importer.py --mode extract` copies/extracts the archived files from `split-01` **into the current workspace** (`/Users/mac-SGUISS21/my-java-app/...`).
   * The `📦` button turns **active (100%)**.

### Step 4: Toggle OFF (Remove Only the Workspace Copy)
1. Click the active `📦` button:
   * Guardrails verify that removal is strictly confined to `/Users/mac-SGUISS21/my-java-app` and that `.git` is present.
   * Only the copies extracted inside `/Users/mac-SGUISS21/my-java-app` are removed (after creating a `.recovery-snapshots/pre-remove-<UTC>.zip` backup).
   * `/Users/mac-SGUISS21/90-temp/split-01` remains **100% untouched**.

---

## 📊 5. Summary Comparison

| Behavior | Workspace Folder (`src/main/java`) | External Folder (`/Users/mac-SGUISS21/90-temp/split-01`) |
| :--- | :--- | :--- |
| **Initial Toggle State After Export** | Active (`100%` match in workspace) | Inactive (`0%` match in workspace until toggled ON) |
| **Toggle ON (Extract)** | Restores `src/main/java/...` in workspace | Imports `split-01` files into current workspace root |
| **Toggle OFF (Remove)** | Removes `src/main/java/...` in workspace (requires `.git`) | Removes only the workspace copy; external folder is **never deleted** |
| **External Path Deletion Attempt** | N/A | **Hard-blocked** by `PathResolverService.validateSafeRemoval` & `files-importer.py` (exit code `3`) |
| **Recovery Mechanisms** | Pre-removal ZIP snapshot + `git checkout -- .` | Pre-removal ZIP snapshot + `git checkout -- .` + intact external source |
