# 🤝 Contributor Guide & Development Manual

First off, welcome! Thank you for considering contributing to the **Files Exporter** extension. Whether you are fixing a bug, adding a new feature, or improving the documentation, your help is incredibly valuable.

This guide is written specifically to be **beginner-friendly**. Even if this is your first time contributing to a VS Code extension or an Open Source project, just follow these steps, and you will be up and running in no time!

---

## 🛠️ 1. Prerequisites (What you need installed)
Before writing any code, make sure your computer has the following tools installed:
* **Visual Studio Code**: The editor itself (version 1.80.0 or higher).
* **Node.js & npm**: Needed to install dependencies and compile TypeScript. (Download from [nodejs.org](https://nodejs.org/)).
* **Python 3.8+**: The engine that powers fast file extraction, minification, and anonymization.
* **Git**: To download the code and share your changes.

---

## 🏗️ 2. Local Setup (Getting the code running)

### Step-by-Step Installation
1. **Fork the Repository**: Go to the project's GitHub page and click the **Fork** button in the top right corner.
2. **Clone your Fork**:
   ```bash
   git clone https://github.com/YOUR-USERNAME/vscode-files-exporter.git
   cd vscode-files-exporter
   ```
3. **Install Dependencies**:
   ```bash
   npm install
   ```
4. **Compile the Code**:
   ```bash
   npm run compile
   ```

### How to Test the Extension Locally
1. Open the `vscode-files-exporter` folder in VS Code.
2. Press **`F5`** on your keyboard (or go to `Run` -> `Start Debugging`).
3. A **new** VS Code window (**Extension Development Host**) will open.
4. Open any project, press `Cmd+Shift+P` (Mac) or `Ctrl+Shift+P` (Windows), type **Files Exporter: Open UI**, and test your changes live!

### Running the Python Engine Test Suites
The Python exporter engine includes two automated test suites (`files_exporter_test.py` for core CLI/formats and `files_exporter_ai_context_test.py` for AI context, `.gitignore`, minification, edge cases, and performance benchmarks). Run them with:
```bash
./scripts/tests/run-tests.sh
```
Add `--keep-results` to preserve generated test workspaces for inspection.

---

## 🗺️ 3. Project Structure (Where things live)
We use a decoupled three-layer architecture (see `architecture.md` for details):

* 🖥️ **User Interface (Frontend)**: `src/webview/`
  * `webview.html`: Visual layout (Export & Import tabs, Workspace Toggles, Anonymization table, Terminal bundle actions).
  * `main.js`: Bootstraps tabs and wires the VS Code IPC message listener.
  * `components/`: Modular tab components (`report-tab.js`, `tree-view-tab.js`, `import-tab.js`, `files-tab.js`, `terminal-tab.js`, `help-tab.js`).
  * `js/core/` & `js/services/`: State management, UI controller, validation, history, and `anonymization-manager.js`.
* 🧠 **VS Code Logic (Backend)**: `src/`
  * `extension.ts`: Main entry point of the extension.
  * `handlers/message.router.ts`: Routes webview messages, lazy-loaded import trees, workspace toggles, icon Base64 resolution, and standalone bundle generation.
  * `services/export-orchestrator.service.ts`: Computes `00X_<MD5>` folders, checks override status, spawns Python, and enriches `report.json`.
* ⚙️ **The File Scanner (Python Engine)**: `scripts/`
  * `files-exporter.py`: Streaming exporter, pre-compiled regex minifier, reversible anonymizer, and transparent large-file splitter.
  * `tests/`: Automated Python test suites and runner (`run-tests.sh`).

---

## 🔄 4. The Git Contribution Workflow

```mermaid
sequenceDiagram
    actor You as Contributor
    participant Local as Your Local Computer
    participant Fork as Your GitHub Fork
    participant Main as Main Official Repo

    You->>Local: git checkout -b feature/my-new-tab
    Note over Local: Write code, run tests & test with F5
    You->>Local: git commit -m "feat: add new feature"
    You->>Fork: git push origin feature/my-new-tab
    Fork->>Main: Open Pull Request (PR)
    Note over Main: Maintainer Reviews Code
    Main-->>Fork: Approves & Merges!
```

### Step-by-Step Contribution:
1. **Create a Branch**: Always create a new branch for your work. Never code directly on `main`.
   ```bash
   git checkout -b feature/your-feature-name
   # OR if fixing a bug:
   git checkout -b fix/your-bug-name
   ```
2. **Make your changes**: Write your code and verify with `npm run compile` and `./scripts/tests/run-tests.sh`.
3. **Commit your changes**:
   ```bash
   git add .
   git commit -m "feat: describe your change"
   ```
4. **Push to your Fork**:
   ```bash
   git push origin feature/your-feature-name
   ```
5. **Open a Pull Request (PR)** on GitHub explaining what you added and how you tested it.

---

## 🧑‍⚖️ 5. Coding Guidelines & Rules
1. **SOLID Principles**: Keep concerns separated. Add new UI tabs or services as dedicated files under `src/webview/components/` or `src/webview/js/services/`.
2. **No UI Freezes**: Offload heavy scanning, minification, and serialization to `scripts/files-exporter.py`, and use lazy loading for large tree views in the Import tab.
3. **Design System**: Use official Microsoft `<vscode-button>`, `<vscode-text-field>`, and CSS theme variables (`var(--vscode-editor-background)`, `var(--vscode-font-family)`).
   * Reference: [VS Code Codicons](https://microsoft.github.io/vscode-codicons/dist/codicon.html)
4. **AI-Assisted Coding**: We encourage using LLMs to assist with PRs—use **Files Exporter** itself (with `--minify` and `--use-gitignore`) to build clean context payloads (see `scenario.md`).

Thank you for helping us build an amazing tool for the developer community! 🚀