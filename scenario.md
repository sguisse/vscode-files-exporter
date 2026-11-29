# 🎬 AI-Driven Development Use Case & Prompt Engineering Manual

This comprehensive guide shows you how to use **Files Exporter** to compile its own code, feed it to an external AI model (like Google Gemini, Claude, or ChatGPT), and instruct the AI to write a brand new feature for your extension—specifically, a new **"Tokens Estimation" Tab**.

## 📊 Feature Lifecycle Workflow

```mermaid
sequenceDiagram
    actor You as Developer
    participant UI as Files Exporter UI
    participant Py as Python Engine
    participant FS as Local File System
    participant AI as External LLM (Gemini/ChatGPT)

    Note over You, UI: Phase 1: Context Harvesting
    You->>UI: Input path elements targeting /src/webview modules
    You->>UI: Select YAML output format, enable Minify & Use .gitignore
    You->>UI: Click on "RUN EXPORT"
    UI->>Py: Launch process with compiled CLI arguments
    Py->>FS: Crawl directory, filter & minify source files
    FS-->>Py: Return clean token-optimized text streams
    Py->>FS: Save output payload package (00X_MD5/export-TIMESTAMP.yaml)
    FS-->>You: Integrated context file becomes available on disk

    Note over You, AI: Phase 2: Prompt Injection
    You->>AI: Drag and drop export-TIMESTAMP.yaml into AI chat window
    You->>AI: Input the explicitly engineered UI Extension Prompt
    AI-->>You: Returns a fully compiled shell script patch file

    Note over You, UI: Phase 3: Live Workspace Integration
    You->>FS: Create patch.sh, paste code, and run script
    FS->>FS: Overwrite UI layouts and generate tokens-tab.js
    You->>UI: Execute developer window reload sequence
    UI-->>You: The new operational "TOKENS" tab is live!
```

---

## 🛠️ Step-by-Step Implementation Guide

### 🧱 1. Context Harvesting Sequence

First, we must gather the exact code components responsible for the extension's user interface so the AI knows how to add a new tab without breaking existing logic.

1. Open the **Files Exporter Tool** inside your editor.
2. In the **Source Paths** textbox, paste the relative paths of the files we want to update:
   * `src/webview/webview.html` (Controls the UI structure)
   * `src/webview/main.js` (Manages background messages and event bindings)
   * `src/webview/components/report-tab.js` (Provides a blueprint showing the AI how tabs are coded)
3. In **Output Formatting & Rules**:
   * Select `YAML` in **Output Format** (indented layout that AI models read efficiently).
   * **Deactivate** `Split by extension` so all three files are combined into one document.
   * *(Recommended)* Enable **Use .gitignore** and **Minify Content** to strip comments and blank lines, significantly reducing LLM token usage.
   * *(Optional)* Add **Anonymization** rules if your files contain internal hostnames or secrets you want masked before sharing with an external LLM.
4. Click the **🚀 RUN EXPORT** button.
5. Navigate to the **FILES** tab (or the **📥 Import** tab), locate your generated `export-xxxxx.yaml` file inside its `00X_<MD5>` subfolder, and click the folder icon (📂) to reveal it on your machine.
6. *(Bonus)* If you want to reproduce this exact export later from a terminal or CI pipeline without VS Code, open the **TERMINAL** tab and click **Download ZIP** (`codicon-cloud-download`) to export a self-contained bundle.

---

### 🤖 2. The Ideal Prompt (Copy-Paste)

Open your external AI chat window (e.g., Google Gemini). Drag and drop the `export-xxxxx.yaml` file directly into the attachment slot, then copy, paste, and run the following exact engineering prompt:

```markdown
You act as a senior UI engineer expert in VS Code Webview extensions. I have attached the complete user interface context of my application inside the single YAML file payload.

**Expected Feature:**
Add a brand new operational panel tab labeled 'TOKENS' located right after the 'TREE VIEW' tab. The tab must display an estimation of the AI tokens consumed by the current codebase export (Formula: take the total character count of the exported text files and divide it by 4).
Create a completely separate class component module named `tokens-tab.js` inside the `src/webview/components/` folder, matching the structural style, lifecycle hooks, and object architecture seen in `report-tab.js`.

**Strict Output Requirements:**
1. Do not write any structural text introductions, conversational chat explanations, or text conclusions.
2. Provide your complete resolution as a single, valid Bash shell script (`patch.sh`) that can be executed at the root of my workspace.
3. Use clean 'cat << 'EOF' > path/to/file' code blocks to completely overwrite webview.html, main.js, and create the new tokens-tab.js file. Do not truncate code, do not write comments like "... keep previous code here ...", and do not emit partial snippets.
4. Triple backticks (```) in Markdown blocks conflict resolution : All internal triple backticks are replaced with single markers (!!!B3_BASH!!!, !!!B3_MERMAID!!!, !!!B3_CLOSE!!!, etc.). At the end of execution, the script automatically uses a local Python interpreter to restore the real Markdown symbols without any syntax alteration, guaranteeing absolute compatibility on macOS and Linux.
5. Ensure zero regressions on existing theme configurations, CSS rules, or background messaging bindings.
```

#### 🐍 Sample python script for restoring backticks (to be included at the end of the generated patch.sh)

```python
# ───────────────────────────────────────────────────────────────────────────────────────────────────
# Last Step : EXECUTING CROSS-PLATFORM PYTHON CONVERSION (RESTORING LITERAL CODE BLOCKS)
# ───────────────────────────────────────────────────────────────────────────────────────────────────
python3 -c "
import os

files_to_fix = ['scripts/user-guide.md', 'README.md', 'user-guide.md', 'architecture.md', 'scenario.md']

for target in files_to_fix:
    if os.path.exists(target):
        with open(target, 'r', encoding='utf-8') as f:
            text = f.read()

        text = text.replace('!!!B3_BASH!!!', '\`\`\`bash')
        text = text.replace('!!!B3_MARKDOWN!!!', '\`\`\`markdown')
        text = text.replace('!!!B3_MERMAID!!!', '\`\`\`mermaid')
        text = text.replace('!!!B3_CLOSE!!!', '\`\`\`')

        with open(target, 'w', encoding='utf-8') as f:
            f.write(text)
"
```

---

### 📥 3. Running the Integration Patch

1. Copy the generated Bash script from the AI response into a new file named `patch.sh` at the root of your workspace.
2. Run it in the VS Code terminal:
   ```bash
   chmod +x patch.sh
   ./patch.sh
   ```
3. Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and run **Developer: Reload Window**.
4. Open your Files Exporter extension panel to verify your new feature!

---

## 🚑 Alternative Troubleshooting Scenarios

### Scenario A: The AI Output is Truncated or Uses "... Previous Code Here ..."

```markdown
**CRITICAL ERROR:** Your previous output script is broken because it contains placeholders like "... previous code remains unchanged ...". This causes syntax errors when running the shell script.

**Correction Required:**
Regenerate the entire Bash script. You must write out every single line of code completely inside the 'cat << 'EOF'' blocks for webview.html and main.js. Do not skip any sections, functions, or CSS variables. Every file must be complete and fully functional.
```

### Scenario B: The New Tab Appears but Breaks the CSS Visual Layout

```markdown
**VISUAL REGRESSION DETECTED:** The new TOKENS tab was successfully injected, but it broke the visual CSS layout of the surrounding elements or misaligned the native extension headers.

**Correction Required:**
1. Review the exact `vscode-panels` and `vscode-panel-tab` components structure inside `webview.html`. Ensure your new tab matches the Microsoft toolkit design parameters perfectly.
2. Ensure you did not modify or delete any pre-existing CSS classes or toolkit definitions.
3. Regenerate the full, corrected Bash script (`patch.sh`) containing the complete files with fixed CSS alignments. Do not provide partial code snippets.
```

### Step 3: Tuning Extensions and Resolving Conflicts
While reviewing the Tree View, you might notice auto-generated `*.log` or `*.tmp` files creeping into your export context.
1. Switch the Tree View to **Extension Mode** using the <span class="codicon codicon-file"></span> toggle.
2. Locate the unwanted extension group (e.g., `log`) and click the `🚫` icon (located right after the checkbox).
3. If that extension was accidentally hardcoded into your `Include Exts` list, the extension will instantly detect the contradiction and prompt you with a **Conflict Warning**.
4. Click **Move** to safely strip it from the inclusion list and enforce the exclusion, keeping your configuration valid.