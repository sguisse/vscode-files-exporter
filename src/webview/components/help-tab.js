import { bridge } from '../js/core/vscode.bridge.js';

export class HelpTab {
    constructor() {
        this.containerId = 'view-main-help';
    }

    render() {
        const container = document.getElementById(this.containerId);
        if (!container) {
            console.error(`[QA Error] Target container #${this.containerId} not found in DOM.`);
            return;
        }

        container.innerHTML = `
            <div style="width: 100%; display: flex; flex-direction: column; gap: 15px; font-family: var(--vscode-font-family); font-size: 13px; color: var(--vscode-foreground); line-height: 1.5; padding: 10px; box-sizing: border-box;">

    <div class="section-title">📖 User Guide &amp; Cheat Sheet</div>

    <div style="background: var(--vscode-textBlockQuote-background); border-left: 4px solid var(--vscode-textLink-foreground); padding: 10px; margin-bottom: 5px; border-radius: 0 4px 4px 0;">
        <strong>Welcome to Files Exporter!</strong> This tool aggregates and serializes multiple workspace files into unified multi-format text structures (chunks) ideal for LLM context injection, BMAD v6.12 workflows, compliance auditing, and portable workspace kit toggles.
    </div>

    <h3 style="margin: 5px 0 0 0; color: var(--vscode-textLink-foreground); font-size: 14px;">🛑 Prerequisites</h3>
    <ul style="margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 5px;">
        <li><strong>Python 3 (3.8+ recommended, 3.11+ for stdlib <code>tomllib</code>):</strong> Required to execute the local Python export/import engines.</li>
        <li><strong>Git (<code>.git</code> at workspace root):</strong> Required for workspace file removal and dynamic kit toggle-off. Replacing an existing export in a non-Git workspace or outside the workspace requires confirmation.</li>
    </ul>

    <h3 style="margin: 5px 0 0 0; color: var(--vscode-textLink-foreground); font-size: 14px;">➡️ Core Workflows</h3>
    <ul style="margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 5px;">
        <li><strong>Source Specification:</strong> Paste multi-line absolute or relative folder/file paths inside <em>Source Paths</em>, or use quick-add buttons (Open Files, Git Diff, Crash Stack Trace).</li>
        <li><strong>Adaptive &amp; Team Profiles:</strong> Personal profiles auto-save on execution (use <span class="codicon codicon-lock"></span>/<span class="codicon codicon-unlock"></span> to freeze). Shared team profiles can be committed in <code>.vscode/files-exporter.profiles.json</code>.</li>
        <li><strong>Secret Guardrails:</strong> Use <strong>🛡️ Load Secret Guardrails</strong> in the Anonymization card to mask AWS, GCP, GitHub, JWT, Private Key, Bearer, and <code>.env</code> secrets before sharing context with external LLMs.</li>
        <li><strong>Dynamic Workspace Toggles:</strong> Check <em>Toggable config</em> (structured formats: YAML, JSON, XML, TOML) to mount/unmount reusable kits with pre-removal ZIP snapshots and Git dirty-tree protection.</li>
    </ul>

    <h3 style="margin: 10px 0 0 0; color: var(--vscode-textLink-foreground); font-size: 14px;">🎯 Advanced Filtering Regex Specifications</h3>
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px;">
        <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px;">
            <strong style="color: var(--vscode-charts-green);">✅ Path Inclusion / Exclusion Rules</strong>
            <p style="margin: 5px 0; font-size: 12px; color: var(--vscode-descriptionForeground);">Evaluated line-by-line relative to the target directory root:</p>
            <p style="font-family: var(--vscode-editor-font-family); font-size: 11px;">
                .*/node_modules/.* -&gt; Skips dependency trees<br>
                .*/(src|lib)/.* -&gt; Targets business logic only
            </p>
        </div>
        <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px;">
            <strong style="color: var(--vscode-charts-green);">🟢 Extension Inclusion / Exclusion Rules</strong>
            <p style="margin: 5px 0; font-size: 12px; color: var(--vscode-descriptionForeground);">Matches explicit file signatures before executing read routines:</p>
            <p style="font-family: var(--vscode-editor-font-family); font-size: 11px;">
                .*\\.(ts|js|py)$ -&gt; Allows specific languages<br>
                .*\\.(png|jpg|exe|zip)$ -&gt; Disallows binaries
            </p>
        </div>
    </div>

    <h3 style="margin: 10px 0 0 0; color: var(--vscode-textLink-foreground); font-size: 14px;">📦 Optimization Parameters</h3>
    <table style="width: 100%; border-collapse: collapse; font-size: 12px; border: 1px solid var(--vscode-panel-border);">
        <thead>
            <tr style="background: var(--vscode-sideBar-background); color: var(--vscode-textLink-foreground); text-align: left;">
                <th style="padding: 6px; border: 1px solid var(--vscode-panel-border); width: 25%;">Parameter</th>
                <th style="padding: 6px; border: 1px solid var(--vscode-panel-border);">Functional Specification</th>
            </tr>
        </thead>
        <tbody>
            <tr>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);"><strong>Max File (KB)</strong></td>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);">Rejects single source files exceeding this size limit. Rejected counts and min/max sizes appear in the <strong>Size Rejected</strong> column so you can tune limits accurately.</td>
            </tr>
            <tr>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);"><strong>Max Chunk (KB)</strong></td>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);">Automatically rotates output manifests into indexed part files (e.g., <code>_01.yaml</code>, <code>_02.yaml</code>) when hitting the size threshold. Set to <code>0</code> for unlimited.</td>
            </tr>
            <tr>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);"><strong>Split by Ext</strong></td>
                <td style="padding: 5px; border: 1px solid var(--vscode-panel-border);">Partitions output chunks whenever the source file extension changes (e.g., <code>_ts_01.yaml</code>, <code>_py_01.yaml</code>, <code>_md_01.yaml</code>).</td>
            </tr>
        </tbody>
    </table>

    <h3 style="margin: 10px 0 0 0; color: var(--vscode-textLink-foreground); font-size: 14px;">💡 Pro-Tips &amp; BMAD v6.12 Deterministic Manifest Workflow</h3>
    <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px; font-size: 12px;">
        <div>
            💡 <strong>Work with External LLM Clients (Gemini, Claude, ChatGPT) using Deterministic YAML Manifests:</strong>
            <ul>
                <li>Export only the minimal context slice (<code>AGENTS.md</code> + 2–5 target files) to keep token usage lean and prevent context rot.</li>
                <li>Select <strong>YAML</strong> or <strong>XML</strong> as <strong>Output Format</strong> and enable <strong>🛡️ Load Secret Guardrails</strong> if exporting config files.</li>
                <li>After <strong>Run Export</strong>, open the <strong>FILES</strong> tab and drag-and-drop the generated file into your LLM chat.</li>
                <li>Use this deterministic <strong>YAML Generation Manifest</strong> prompt template (applied locally via <code>node apply-generation-manifest.js &lt;manifest.yaml&gt;</code>):
                    <vscode-button id="btn-copy-sample-prompt" appearance="secondary" class="tooltip-right icon-btn" aria-label="Copy sample prompt to OS clipboard" data-tooltip="Copy sample prompt to OS clipboard" style="height: 22px; width: 22px; margin-left: 5px; vertical-align: middle;">
                        <span class="codicon codicon-copy"></span>
                    </vscode-button>
                    <ul id="sample-prompt-content" style="margin-top: 5px;">
                        <li><strong>Role</strong>
                            <ul>
                                <li>Act as a Principal Software Architect and Senior Engineer following BMAD v6.12 and repository invariants in <code>AGENTS.md</code>.</li>
                            </ul>
                        </li>
                        <li><strong>Context</strong>
                            <ul>
                                <li>Analyze the attached exported codebase slice completely before proposing changes.</li>
                            </ul>
                        </li>
                        <li><strong>Expected</strong>
                            <ul>
                                <li>Implement the requested story/batch with complete, production-ready code and unit tests.</li>
                            </ul>
                        </li>
                        <li><strong>Output</strong>
                            <vscode-button id="btn-copy-output-rules" appearance="secondary" class="tooltip-right icon-btn" aria-label="Copy Output guidelines block to clipboard" data-tooltip="Copy Output guidelines block to clipboard" style="height: 22px; width: 22px; margin-left: 5px; vertical-align: middle;">
                                <span class="codicon codicon-copy"></span>
                            </vscode-button>
                            <ul id="sample-output-rules-content" style="margin-top: 5px;">
                                <li>All code, variables, comments, documentation, and log statements MUST be in English.</li>
                                <li>Output MUST be a SINGLE YAML document wrapped in a 4-tilde YAML code block (<code>&tilde;&tilde;&tilde;&tilde;yaml</code>). Do NOT output a bash script.</li>
                                <li>Every entry under <code>generation.files</code> MUST have exact keys: <code>filename</code> (no extension), <code>extension</code> (no leading dot), <code>path</code> (workspace-relative directory), <code>action</code> (<code>create | update | delete</code>), and <code>content: |-</code> (full verbatim file, no placeholders or truncation comments).</li>
                                <li>Batch tightly-coupled files (2–4 files per manifest) and include only changed files.</li>
                                <li>Set <code>commit.message</code> to a single conventional-commit line prefixed with an emoji and echo it at the end.</li>
                            </ul>
                        </li>
                    </ul>
                </li>
            </ul>
        </div>
    </div>

    <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px; font-size: 12px;">
        <div>
            💡 <strong>Work with NotebookLM</strong>
            <ul>
                <li>Select only the needed folders/files to keep the context focused.</li>
                <li>Enable ☑️ <strong>Split by Ext</strong> and select <strong>TXT</strong> or <strong>MD</strong> as <strong>Output Format</strong> for NotebookLM compatibility.</li>
                <li>Click 📂 next to <strong>Destination Directory</strong> and drag-and-drop the generated files into NotebookLM.</li>
            </ul>
        </div>
    </div>

    <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px; font-size: 12px;">
        <div>
            💡 <strong>Other information resources</strong>
            <ul>
                <li><a href="[https://github.com/sguisse/vscode-files-exporter/blob/main/user-guide.md](https://github.com/sguisse/vscode-files-exporter/blob/main/user-guide.md)" target="_blank">Files Exporter - User Guide</a></li>
                <li><a href="[https://github.com/sguisse/vscode-files-exporter/blob/main/scenario.md](https://github.com/sguisse/vscode-files-exporter/blob/main/scenario.md)" target="_blank">Sample complete Use-Case</a></li>
                <li><a href="[https://github.com/sguisse/vscode-files-exporter/blob/main/faq.md](https://github.com/sguisse/vscode-files-exporter/blob/main/faq.md)" target="_blank">FAQ</a></li>
            </ul>
        </div>
    </div>

    <div style="background: var(--vscode-editor-background); border: 1px solid var(--vscode-panel-border); padding: 10px; border-radius: 4px; font-size: 12px;">
        <div>
            💡 <strong>External information resources</strong>
            <ul>
                <li>To use for settings, config, development
                    <ul>
                        <li><a href="https://zonalogo.com/" target="_blank">Zonalogo - Find other brand icons to use in exchange config</a></li>
                        <li><a href="https://simpleicons.org/" target="_blank">SimpleIcons - 3446 SVG icons for popular brands</a></li>
                        <li><a href="https://github.com/microsoft/vscode-codicons" target="_blank">VSCode specific icons - codicons</a></li>
                        <li><a href="https://primer.style/octicons/" target="_blank">Octicons - A scalable set of icons handcrafted by GitHub</a></li>
                        <li><a href="https://icon-sets.iconify.design/" target="_blank">Iconify Design - Search 295307 icons from 212 icon sets...</a></li>
                    </ul>
                </li>
            </ul>
        </div>
    </div>

</div>
        `;

        const copyBtn = document.getElementById('btn-copy-sample-prompt');
        const promptContent = document.getElementById('sample-prompt-content');

        if (copyBtn && promptContent) {
            copyBtn.addEventListener('click', () => {
                const textToCopy = promptContent.innerText || promptContent.textContent;
                navigator.clipboard.writeText(textToCopy).then(() => {
                    bridge.postMessage('showNotification', {
                        type: 'info',
                        text: 'Sample prompt template copied to clipboard successfully!'
                    });
                }).catch((err) => {
                    console.error('Failed to copy sample prompt layout text: ', err);
                    bridge.postMessage('showNotification', {
                        type: 'error',
                        text: 'Failed to access clipboard layout structures.'
                    });
                });
            });
        }

        const copyOutputBtn = document.getElementById('btn-copy-output-rules');
        const outputContent = document.getElementById('sample-output-rules-content');

        if (copyOutputBtn && outputContent) {
            copyOutputBtn.addEventListener('click', () => {
                const textToCopy = outputContent.innerText || outputContent.textContent;
                navigator.clipboard.writeText(textToCopy).then(() => {
                    bridge.postMessage('showNotification', {
                        type: 'info',
                        text: 'Output formatting guidelines copied to clipboard successfully!'
                    });
                }).catch((err) => {
                    console.error('Failed to copy output rules layout text: ', err);
                    bridge.postMessage('showNotification', {
                        type: 'error',
                        text: 'Failed to access clipboard for output guidelines.'
                    });
                });
            });
        }
    }
}
