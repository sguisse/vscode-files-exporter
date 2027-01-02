export const HELP_SUBTABS = [
    { id: 'overview', label: 'Overview', icon: 'codicon-book', accentClass: 'is-overview' },
    { id: 'export', label: 'Export', icon: 'codicon-cloud-upload', accentClass: 'is-export' },
    { id: 'ai-chat', label: 'AI Chat', icon: 'codicon-comment-discussion', accentClass: 'is-ai-chat' },
    { id: 'import', label: 'Import', icon: 'codicon-cloud-download', accentClass: 'is-import' },
    { id: 'config', label: 'Config & Themes', icon: 'codicon-settings-gear', accentClass: 'is-config' }
];

const renderCard = ({ id, icon, title, accentClass = '', collapsed = false, bodyHtml }) => `
    <div class="collapsible-block help-collapsible help-card ${accentClass}" id="${id}">
        <div class="collapsible-block-header">
            <div class="collapsible-title-group">
                <span class="codicon ${collapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}" id="icon-${id}"></span>
                <span class="codicon ${icon} help-card-icon" aria-hidden="true"></span>
                <span>${title}</span>
            </div>
        </div>
        <div class="collapsible-block-content help-card-body" id="content-${id}" style="display: ${collapsed ? 'none' : 'block'};">
            ${bodyHtml}
        </div>
    </div>
`;

const renderOverviewPanel = () => `
    <div class="help-tab-intro">
        <div class="help-tab-intro-main">
            <div class="help-tab-intro-title">
                <span class="codicon codicon-book" aria-hidden="true"></span>
                <span>Files Exporter — User Guide &amp; Quick Reference</span>
            </div>
            <div class="help-tab-intro-desc">
                Aggregate workspace slices into LLM-ready chunks, drive multi-provider AI Chat patch/commit loops (Web Chat, SDK, and Local LLMs), inspect or restore export archives, and share reusable workspace kits.
            </div>
        </div>
    </div>

    ${renderCard({
        id: 'help-overview-workflow',
        icon: 'codicon-milestone',
        title: 'End-to-End 4-Tab Workflow',
        accentClass: 'is-sky',
        bodyHtml: `
            <div class="help-steps-grid">
                <div class="help-step-card">
                    <div class="help-step-num">1. Export</div>
                    <div class="help-step-text">Select source folders/files, apply regex &amp; <code>.gitignore</code> filters, mask secrets, and generate chunked context files or sync to Gemini Notebook.</div>
                </div>
                <div class="help-step-card">
                    <div class="help-step-num">2. AI Chat</div>
                    <div class="help-step-text">Compose <code>&lt;context&gt;</code>, <code>&lt;expected&gt;</code>, and <code>&lt;output&gt;</code> blocks, attach Notebooks or Latest Export, run via Web Chat (Gemini), SDK (Copilot / Claude Agent), or Local LLM (Ollama / OpenAI API), then preview, validate, and commit patches.</div>
                </div>
                <div class="help-step-card">
                    <div class="help-step-num">3. Import</div>
                    <div class="help-step-text">Browse workspace or home-directory export reports, inspect KPIs and lazy-loaded file trees, extract back into any folder, or export standalone CLI/ZIP bundles.</div>
                </div>
                <div class="help-step-card">
                    <div class="help-step-num">4. Config</div>
                    <div class="help-step-text">Configure Workspace or Global defaults, regex presets, kit search paths, and switch between Calm Workbench, Pastel (UX-1/2/3), and Classic VS Code themes.</div>
                </div>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-overview-prereqs',
        icon: 'codicon-checklist',
        title: 'Prerequisites & Top Toolbar Controls',
        accentClass: 'is-amber',
        bodyHtml: `
            <div class="help-grid-2">
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-tools" aria-hidden="true"></span> Runtime Prerequisites</div>
                    <ul class="help-list">
                        <li><strong>Python 3 (3.8+ recommended, 3.11+ for stdlib <code>tomllib</code>):</strong> Executes local export/import engines.</li>
                        <li><strong>Git (<code>.git</code> at workspace root):</strong> Required for workspace file removal, dynamic kit toggle-off, and AI Chat patch apply/commit. Replacing an export outside Git prompts for confirmation.</li>
                    </ul>
                </div>
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-layout-menubar" aria-hidden="true"></span> Main Header Toolbar</div>
                    <ul class="help-list">
                        <li><strong>Workspace Kit Toggles:</strong> Mount or unmount <em>Toggable config</em> bundles directly into the active workspace, plus <span class="codicon codicon-refresh"></span> to rescan search paths.</li>
                        <li><strong>Collapse / Expand All:</strong> <span class="codicon codicon-collapse-all"></span> and <span class="codicon codicon-expand-all"></span> toggle all collapsible sections in the active tab.</li>
                        <li><strong>Theme Combobox:</strong> <span class="codicon codicon-symbol-color"></span> switches all tabs between <strong>Calm Workbench</strong>, <strong>Pastel (UX-1/2/3)</strong>, and <strong>Classic VS Code</strong> (persisted locally).</li>
                        <li><strong>Git Identity:</strong> Hover or focus <span class="codicon codicon-account"></span> to see and copy the active workspace's Git name, email, and extension version.</li>
                    </ul>
                </div>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-overview-bmad',
        icon: 'codicon-sparkle',
        title: 'Pro-Tips: BMAD v6.12 Deterministic Manifest & NotebookLM',
        accentClass: 'is-lavender',
        bodyHtml: `
            <div class="help-callout">
                <strong>External LLM Clients (Gemini, Claude, ChatGPT):</strong> Export only the minimal context slice (<code>AGENTS.md</code> + 2–5 target files) in <strong>YAML</strong> or <strong>XML</strong> with <strong>Secret Guardrails</strong> enabled, then drag-and-drop from the <strong>FILES</strong> tab or apply via <code>node apply-generation-manifest.js &lt;manifest.yaml&gt;</code>.
            </div>
            <div class="help-prompt-box">
                <div class="help-prompt-toolbar">
                    <strong>Deterministic YAML Generation Manifest Prompt</strong>
                    <div class="help-prompt-actions">
                        <vscode-button id="btn-copy-sample-prompt" appearance="secondary" class="tooltip-left" aria-label="Copy sample prompt to OS clipboard" data-tooltip="Copy sample prompt to OS clipboard">
                            <span class="codicon codicon-copy" style="margin-right: 4px;"></span>Copy Prompt
                        </vscode-button>
                        <vscode-button id="btn-copy-output-rules" appearance="secondary" class="tooltip-left" aria-label="Copy Output guidelines block to clipboard" data-tooltip="Copy Output guidelines block to clipboard">
                            <span class="codicon codicon-list-selection" style="margin-right: 4px;"></span>Copy Output Rules
                        </vscode-button>
                    </div>
                </div>
                <ul id="sample-prompt-content" class="help-list">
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
                        <ul id="sample-output-rules-content">
                            <li>All code, variables, comments, documentation, and log statements MUST be in English.</li>
                            <li>Output MUST be a SINGLE YAML document wrapped in a 4-tilde YAML code block (<code>&tilde;&tilde;&tilde;&tilde;yaml</code>). Do NOT output a bash script.</li>
                            <li>Every entry under <code>generation.files</code> MUST have exact keys: <code>filename</code> (no extension), <code>extension</code> (no leading dot), <code>path</code> (workspace-relative directory), <code>action</code> (<code>create | update | delete</code>), and <code>content: |-</code> (full verbatim file, no placeholders or truncation comments).</li>
                            <li>Batch tightly-coupled files (2–4 files per manifest) and include only changed files.</li>
                            <li>Set <code>commit.message</code> to a single conventional-commit line prefixed with an emoji and echo it at the end.</li>
                        </ul>
                    </li>
                </ul>
            </div>
            <div class="help-subcard" style="margin-top: 8px;">
                <div class="help-subcard-title"><span class="codicon codicon-notebook" aria-hidden="true"></span> Working with NotebookLM</div>
                <ul class="help-list">
                    <li>Select only the needed folders/files to keep sources focused.</li>
                    <li>Enable <strong>Notebook</strong> mode (or <strong>Split by extension</strong> with <strong>TXT</strong> / <strong>MD</strong> format) for optimal NotebookLM ingestion.</li>
                    <li>Use <strong>Auto Sync</strong> with a <strong>Notebook ID</strong>, or open the Destination folder and drag-and-drop generated files manually.</li>
                </ul>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-overview-resources',
        icon: 'codicon-link-external',
        title: 'Documentation & External Icon Resources',
        accentClass: 'is-mint',
        bodyHtml: `
            <div class="help-grid-2">
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-file-text" aria-hidden="true"></span> Project Documentation</div>
                    <ul class="help-list">
                        <li><a href="https://github.com/sguisse/vscode-files-exporter/blob/main/user-guide.md" target="_blank">Files Exporter — User Guide</a></li>
                        <li><a href="https://github.com/sguisse/vscode-files-exporter/blob/main/scenario.md" target="_blank">Sample Complete Use-Case</a></li>
                        <li><a href="https://github.com/sguisse/vscode-files-exporter/blob/main/faq.md" target="_blank">Frequently Asked Questions (FAQ)</a></li>
                    </ul>
                </div>
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-symbol-misc" aria-hidden="true"></span> Brand &amp; UI Icon Catalogs</div>
                    <ul class="help-list">
                        <li><a href="https://zonalogo.com/" target="_blank">Zonalogo</a> — Brand icons for exchange buttons</li>
                        <li><a href="https://simpleicons.org/" target="_blank">SimpleIcons</a> — 3400+ SVG brand icons</li>
                        <li><a href="https://github.com/microsoft/vscode-codicons" target="_blank">VS Code Codicons</a> — Native editor icons</li>
                        <li><a href="https://primer.style/octicons/" target="_blank">GitHub Octicons</a> — Scalable UI icon set</li>
                        <li><a href="https://icon-sets.iconify.design/" target="_blank">Iconify Design</a> — 295k+ icons across 212 sets</li>
                    </ul>
                </div>
            </div>
        `
    })}
`;

const renderExportPanel = () => `
    <div class="help-tab-intro">
        <div class="help-tab-intro-main">
            <div class="help-tab-intro-title">
                <span class="codicon codicon-cloud-upload" aria-hidden="true"></span>
                <span>Export Tab — User Guide</span>
            </div>
            <div class="help-tab-intro-desc">
                Configure repeatable source slices, filter with regex or <code>.gitignore</code>, sanitize secrets, sync directly to Gemini Notebooks, and inspect token costs and file trees.
            </div>
        </div>
        <vscode-button appearance="secondary" class="help-jump-btn" data-jump-tab="tab-main-export">
            <span class="codicon codicon-go-to-file" style="margin-right: 4px;"></span>Open Export Tab
        </vscode-button>
    </div>

    ${renderCard({
        id: 'help-export-profiles',
        icon: 'codicon-history',
        title: '1. Configuration History & Source Paths',
        accentClass: 'is-sky',
        bodyHtml: `
            <div class="help-grid-2">
                <div class="help-subcard">
                    <div class="help-subcard-title">Sticky Configuration History</div>
                    <ul class="help-list">
                        <li><strong>Scope Toggle:</strong> Switch between Current Repo (<code>🏠</code>) and All Repos (<code>🌐</code>).</li>
                        <li><strong>Freeze / Lock (<span class="codicon codicon-lock"></span> / <span class="codicon codicon-unlock"></span>):</strong> Frozen profiles protect saved parameters from being overwritten on run; unfreeze to rename or update.</li>
                        <li><strong>Team Profiles:</strong> Commit shared presets in <code>.vscode/files-exporter.profiles.json</code>.</li>
                    </ul>
                </div>
                <div class="help-subcard">
                    <div class="help-subcard-title">Source Paths &amp; Quick-Add Actions</div>
                    <ul class="help-list">
                        <li>Paste absolute or workspace-relative files/folders (one per line) or add from VS Code Explorer context menu.</li>
                        <li><strong>Quick Buttons:</strong> Sort A→Z, Copy file paths, Export &amp; Copy YAML, Add Open Files, Add <code>git diff</code> modified files, or extract paths from Crash Logs/Stack Traces.</li>
                        <li><strong>Cursor Helpers:</strong> Reveal or open the exact path under your text cursor, or watch the amber banner for paths blocked by active filters.</li>
                    </ul>
                </div>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-export-filters',
        icon: 'codicon-filter',
        title: '2. Filters, .gitignore & Regex Specifications',
        accentClass: 'is-lavender',
        bodyHtml: `
            <ul class="help-list" style="margin-bottom: 10px;">
                <li><strong>Max File (KB) &amp; Use <code>.gitignore</code>:</strong> Skip oversized assets and automatically inspect active <code>.gitignore</code> rules in a side-by-side read-only panel.</li>
                <li><strong>Filter Helpers:</strong> Sort alphabetically, group extensions by category (<span class="codicon codicon-library"></span>), explode regexes into individual lines (<span class="codicon codicon-unfold"></span>), or insert predefined sets (<span class="codicon codicon-kebab-vertical"></span>).</li>
                <li><strong>Filters Simulator:</strong> Type any relative path to test inclusion/exclusion rules in real time before running an export.</li>
            </ul>
            <div class="help-grid-2">
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-pass" aria-hidden="true"></span> Path Inclusion / Exclusion Regex</div>
                    <div class="help-hint">Evaluated line-by-line relative to the target directory root:</div>
                    <pre class="help-code-box"><code>.*/node_modules/.*   # Skip dependency trees
.*/(src|lib)/.*      # Target business logic only</code></pre>
                </div>
                <div class="help-subcard">
                    <div class="help-subcard-title"><span class="codicon codicon-file-code" aria-hidden="true"></span> Extension Inclusion / Exclusion Regex</div>
                    <div class="help-hint">Matches explicit file extensions before reading content:</div>
                    <pre class="help-code-box"><code>.*\\.(ts|js|py)$      # Allow source languages
.*\\.(png|jpg|zip)$   # Skip binary archives</code></pre>
                </div>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-export-destination',
        icon: 'codicon-folder-opened',
        title: '3. Destination Directory, Workspace Kits & Notebook Auto Sync',
        accentClass: 'is-cyan',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Directory Scope (<span class="codicon codicon-home"></span>):</strong> Toggle between the local workspace export folder and your persistent <code>USER_HOME/.exported-files/save</code> archive.</li>
                <li><strong>Base Filename &amp; Icon:</strong> Customize export prefixes and assign an emoji, HTTPS URL, or <code>file://</code> icon shown in the Import list and top toolbar toggle.</li>
                <li><strong>Toggable config:</strong> For structured formats (YAML, JSON, XML, TOML), exposes a quick mount/unmount icon in the top toolbar with pre-removal ZIP snapshots and Git dirty-tree safety.</li>
                <li><strong>Override existing &amp; Timestamp:</strong> Reuse the <code>00X_&lt;Base Filename&gt;</code> folder for the same Base Filename (replacing its contents), or keep timestamped output filenames.</li>
                <li><strong>Gemini Notebook Integration:</strong> Check <strong>Notebook</strong> to generate TXT-compatible sources; enable <strong>Auto Sync</strong> (optionally <strong>Headless Sync</strong>) with your <strong>Notebook ID</strong> to replace matching sources automatically, preview diffs via <strong>Interactive</strong>, or download a standalone <code>notebook_autonomous_sync.zip</code> via <strong>Export script</strong>.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-export-options',
        icon: 'codicon-settings',
        title: '4. Output Formatting, Anonymization & Optimization Parameters',
        accentClass: 'is-mint',
        bodyHtml: `
            <table class="help-table">
                <thead>
                    <tr>
                        <th style="width: 26%;">Option / Parameter</th>
                        <th>Behavior &amp; Best Practice</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td><strong>Output Format</strong></td>
                        <td>Choose <code>YAML</code>, <code>JSON</code>, <code>XML</code>, <code>TOML</code>, <code>TXT</code>, or <code>MD</code>. Structured formats support Import re-extraction and Workspace Toggles.</td>
                    </tr>
                    <tr>
                        <td><strong>Max File (KB)</strong></td>
                        <td>Skips single files above the threshold. Rejected counts and min/max sizes are reported in the <strong>Size Rejected</strong> column.</td>
                    </tr>
                    <tr>
                        <td><strong>Max Chunk (KB)</strong></td>
                        <td>Splits outputs into indexed parts (<code>_01.yaml</code>, <code>_02.yaml</code>). Set <code>0</code> for unlimited single-file output.</td>
                    </tr>
                    <tr>
                        <td><strong>Split by extension</strong></td>
                        <td>Partitions output chunks whenever file extensions change (e.g., <code>_ts_01.yaml</code>, <code>_py_01.yaml</code>).</td>
                    </tr>
                    <tr>
                        <td><strong>Content Optimisation</strong></td>
                        <td>Enable <strong>Minify Content</strong> to reduce tokens, <strong>Line Numbers</strong> for exact AI references, or <strong>Compress Content</strong> (DEFLATE base64, auto-restored by <code>files-importer.py</code>).</td>
                    </tr>
                    <tr>
                        <td><strong>Anonymization</strong></td>
                        <td>Define custom regex/token rules or load <strong>Secret Guardrails</strong> (AWS, GCP, GitHub, JWT, Private Keys, Bearer, <code>.env</code>) with a reversible <code>-anonymization-map.json</code>.</td>
                    </tr>
                    <tr>
                        <td><strong>AI Context &amp; Manifests</strong></td>
                        <td>Embed an <strong>ASCII Tree</strong>, custom <strong>Header Text</strong>, or local <strong>Instruction File</strong> (e.g., <code>AGENTS.md</code>) into the dedicated AI context manifest.</td>
                    </tr>
                </tbody>
            </table>
        `
    })}

    ${renderCard({
        id: 'help-export-results',
        icon: 'codicon-graph',
        title: '5. Results Tabs (REPORT, FILES, TERMINAL)',
        accentClass: 'is-sky',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>REPORT:</strong> Inspect multi-LLM <strong>Cost Estimation</strong>, sort the <strong>Export Report</strong> table alongside the resizable <strong>Tree View</strong> (Standard/Extension modes, regex search, Name/Size sort, and <em>Max parent exclusion level</em> for quick exclusions), and view the extension <strong>Pie Chart</strong>.</li>
                <li><strong>FILES:</strong> Open generated Reports, Exported Files (filterable by File Name and File Content regexes), Auxiliary Manifests, and Logs directly in VS Code.</li>
                <li><strong>TERMINAL:</strong> Inspect the exact Bash command, copy it, export a runnable standalone <code>.zip</code> or folder bundle, and stream live Python execution logs.</li>
            </ul>
        `
    })}
`;

const renderAiChatPanel = () => `
    <div class="help-tab-intro">
        <div class="help-tab-intro-main">
            <div class="help-tab-intro-title">
                <span class="codicon codicon-comment-discussion" aria-hidden="true"></span>
                <span>AI Chat Tab — User Guide</span>
            </div>
            <div class="help-tab-intro-desc">
                Run multi-provider AI Chat sessions across Web Chat (Google Gemini), SDK (GitHub Copilot / Claude Agent), and Local LLMs (Ollama / OpenAI-compatible APIs), manage prompt presets and Reference Kits, and preview, validate, and commit Git patches safely.
            </div>
        </div>
        <vscode-button appearance="secondary" class="help-jump-btn" data-jump-tab="tab-main-ai-chat">
            <span class="codicon codicon-go-to-file" style="margin-right: 4px;"></span>Open AI Chat Tab
        </vscode-button>
    </div>

    ${renderCard({
        id: 'help-aichat-header',
        icon: 'codicon-globe',
        title: '1. Multi-Provider Target Combobox, Runtime Status & History',
        accentClass: 'is-lavender',
        bodyHtml: `
            <table class="help-table" style="margin-bottom: 10px;">
                <thead>
                    <tr>
                        <th style="width: 18%;">Category</th>
                        <th style="width: 30%;">Built-in Targets</th>
                        <th>Transport, Model Discovery &amp; Session Behavior</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td><strong>Web Chat</strong></td>
                        <td>Google Gemini (<code>playwright-web</code>)</td>
                        <td>Warm persistent Chrome tab, NotebookLM modal, Gemini Skills sync, Headless/SSO toggle, and browser file uploads.</td>
                    </tr>
                    <tr>
                        <td><strong>SDK</strong></td>
                        <td>GitHub Copilot (<code>vscode-lm</code>), Claude Agent (<code>claude-agent-sdk</code>)</td>
                        <td>Native VS Code LM streaming &amp; token counting, or out-of-process Claude CLI bridge (<code>Patch Only</code> read-only tools + <code>--resume</code>).</td>
                    </tr>
                    <tr>
                        <td><strong>Local</strong></td>
                        <td>Ollama (<code>ollama</code>), LM Studio / OpenAI API (<code>openai-compatible</code>)</td>
                        <td>Native Ollama REST (<code>/api/tags</code>, <code>/api/show</code>, <code>/api/ps</code>, NDJSON <code>/api/chat</code> with <code>num_ctx</code> &amp; Thinking, VRAM unload) or <code>/v1</code> HTTP SSE endpoints.</td>
                    </tr>
                </tbody>
            </table>
            <ul class="help-list">
                <li><strong>Target Combobox &amp; YAML Configs:</strong> Switch between <strong>Web Chat</strong>, <strong>SDK</strong>, and <strong>Local</strong> providers (<code>targets.yaml</code>), reload all AI Chat YAML files (<span class="codicon codicon-refresh"></span>), or open <code>validators.yaml</code> (<span class="codicon codicon-checklist"></span>) for polyglot pre-commit checks.</li>
                <li><strong>Runtime Pill &amp; Disconnect:</strong> Displays live status (<code>Chrome: Warm</code>, <code>Copilot: Ready</code>, <code>Ollama: N loaded</code>, <code>Claude Agent: Active</code>). Click <span class="codicon codicon-debug-disconnect"></span> to close Chrome, unload Ollama models from VRAM (<code>keep_alive: 0</code>), or reset an active CLI session.</li>
                <li><strong>Encrypted API Keys (<span class="codicon codicon-key"></span>):</strong> Shown whenever the active target defines <code>secretRef</code> in <code>targets.yaml</code>. Stores tokens encrypted in VS Code <code>SecretStorage</code> (or reads <code>env:VAR_NAME</code>) without writing secrets to YAML.</li>
                <li><strong>Capability-Aware Session Bar:</strong> Shows session title, Turn counter, and <strong>New chat session</strong> (replays multi-turn transcript automatically for stateless SDK/Local APIs). Browser URL (<span class="codicon codicon-link-external"></span>) and <strong>Headless</strong> toggle appear only for Web Chat targets.</li>
                <li><strong>Add:</strong> Starts a new session with empty prompt fields and default settings, clears reference selections and terminal logs, and keeps saved Reference Kits. <strong>Duplicate</strong> keeps the current configuration without the session history. <strong>Reset</strong> clears all fields and starts a new session without deleting saved history.</li>
                <li><strong>Floating History Drawer:</strong> Toggle <strong>History</strong> to search previous runs by text, prompt, commit, patch, SHA, session, date, time range, or repo scope. Drag the bottom pill grip to resize or press <kbd class="help-kbd">Esc</kbd> to close.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-aichat-prompt',
        icon: 'codicon-edit',
        title: '2. Left Pane — Context & Prompt Authoring',
        accentClass: 'is-sky',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Prompt Presets:</strong> Load, add, save, delete, or edit <code>&lt;context&gt;</code>, <code>&lt;expected&gt;</code>, and <code>&lt;output&gt;</code> presets in their YAML files.</li>
                <li><strong><code>&lt;expected&gt;</code> Prompt Box:</strong> Automatically fills all remaining vertical space as you resize <code>&lt;context&gt;</code> or <code>&lt;output&gt;</code>. Press <kbd class="help-kbd">Ctrl</kbd>/<kbd class="help-kbd">Cmd</kbd> + <kbd class="help-kbd">Enter</kbd> to send immediately.</li>
                <li><strong>Pasted images:</strong> PNG images pasted into prompt blocks are attached to GitHub Copilot (VS Code Language Model API) and Ollama. Select a model that supports image input (for Ollama, <code>ollama show &lt;model&gt;</code> lists <code>vision</code>); images remain attached while selected in References.</li>
                <li><strong>Output Skills:</strong> Check <code>git-patch-manifest-builder</code> or <code>missing-files-list-builder</code> to embed instructions (mapped to the system role on SDK/Local targets), or click <span class="codicon codicon-edit"></span> to inspect, edit YAML, or sync live from Gemini Skills (Web Chat only).</li>
                <li><strong>Pinned Footer &amp; Model Discovery:</strong> Review <strong>Active Refs</strong> chips, pick a target-scoped <strong>Model</strong> (click <span class="codicon codicon-cloud-download"></span> to discover models from Gemini, VS Code LM, Ollama <code>/api/tags</code>, or <code>/v1/models</code> and review <code>models.yaml</code> in VS Code Diff), adjust <strong>Timeout (s)</strong> (a stalled Gemini web reply is stopped early: no data for 90s, or only keep-alives for 150s), copy the prompt, or run via the dynamic <strong>Send (...)</strong> / <strong>Stop</strong> button.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-aichat-refs',
        icon: 'codicon-references',
        title: '3. Left Pane — References, Kits, Budget & Terminal',
        accentClass: 'is-cyan',
        bodyHtml: `
            <div class="help-grid-2">
                <div class="help-subcard">
                    <div class="help-subcard-title">Reference Kits &amp; Attach Policy</div>
                    <ul class="help-list">
                        <li><strong>Reference Kits:</strong> Save and one-click apply combinations of Notebooks, External Files, Extra Skills, and Attach Policy (<code>reference-kits.yaml</code>). An amber selector warns when modified unsaved changes exist.</li>
                        <li><strong>Attach Policy:</strong> Use <em>New session or changed only (delta)</em> to avoid redundant uploads on follow-up turns. Re-select a file or skill, use its re-attach button, or click a green dot in <strong>References attached to this prompt</strong>, to provide its latest content on the next send; <strong>Force re-attach</strong> resets the whole session ledger.</li>
                    </ul>
                </div>
                <div class="help-subcard">
                    <div class="help-subcard-title">Sources, Health &amp; Context Budget</div>
                    <ul class="help-list">
                        <li><strong>Notebooks (Web Chat only):</strong> Search/sort cached notebooks or fetch updates with VS Code Diff review (<code>notebooks.yaml</code>). Automatically collapses on SDK/Local targets — use <strong>+ Latest Export</strong> or <strong>External Files</strong> instead.</li>
                        <li><strong>Polymorphic File Injection:</strong> Toggle <strong>+ Latest Export</strong>, attach from Disk, Active Editor, Open Tabs, Git Diff, or drag-and-drop (drop Finder files directly; from the VS Code Explorer hold <strong>Shift</strong> while dropping, otherwise VS Code opens the file in the editor). On macOS, pasting into a prompt block also adds files copied in Finder; previously selected files are marked for re-attachment. Web Chat uploads files to the browser (<code>dom-upload</code>); VS Code LM, Ollama, and OpenAI-compatible targets pack text files into budget-guarded <code>&lt;attached_file&gt;</code> envelopes (skipping binaries); Claude Agent receives a workspace path manifest.</li>
                        <li><strong>Extra Skills &amp; Dynamic Budget:</strong> Inject domain skills and watch the <strong>Pre-flight Context Budget</strong> gauge (scaled automatically to the active model&apos;s <code>maxInputTokens</code> / <code>num_ctx</code>) and <strong>Terminal</strong> sub-tab for real-time provider logs.</li>
                    </ul>
                </div>
            </div>
        `
    })}

    ${renderCard({
        id: 'help-aichat-delivery',
        icon: 'codicon-git-compare',
        title: '4. Right Pane — Delivery, Patch Preview, Validation & Commit',
        accentClass: 'is-mint',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Git Patch / LLM Response:</strong> Streams live from any Web Chat, SDK, or Local provider into the conversation thread. Each response card can parse the reply, preview its diff, or switch between rendered and raw text. After <strong>Copy Prompt</strong>, copy the LLM reply and click <strong>Paste Reply</strong> on that card to read it from the clipboard.</li>
                <li><strong>Quick Message:</strong> Type below the thread and press <strong>Cmd/Ctrl+Enter</strong> or the <strong>&gt;</strong> icon to send the text as <code>&lt;expected&gt;</code>, without context or output. It shares the <code>&lt;expected&gt;</code> presets and history. Attached references are still sent. Pasting a file or image attaches it, <code>::</code> opens the emoji picker, and the handle above the block resizes it.</li>
                <li><strong>Prompt History:</strong> Each sent or copied <code>&lt;context&gt;</code>, <code>&lt;expected&gt;</code> and <code>&lt;output&gt;</code> content is kept, up to 100 per block, without blanks or back-to-back repeats. Pick one in the <strong>History</strong> list, or press <strong>↑</strong> at the very start of a text area and <strong>↓</strong> at its end; your unsent draft comes back at the bottom. The two icons beside the list remove the selected entry or save it as a new preset. Files: <code>contexts-history.yaml</code>, <code>expecteds-history.yaml</code> and <code>outputs-history.yaml</code> in the extension's <code>ai-chat</code> storage folder.</li>
                <li><strong>Smart Recovery:</strong> When the LLM requests missing files, use the icons in its response footer to attach them, re-send, add them to Export, or ignore them. Toggle the <strong>YAML manifest</strong> icon to attach an export instead of individual files. Multi-phase patches offer <strong>Apply &amp; Send &quot;Continue&quot;</strong>; <strong>Fix in Chat</strong> attaches existing patch files individually below 10 files or as one YAML manifest at 10 or more. Manifest files must be UTF-8; inline targets must have enough context space.</li>
                <li><strong>Safe Patch Pipeline:</strong> Select a patch response to edit its commit message in its response card. Use the card header to parse or preview it, then <strong>Apply &amp; Validate</strong> or <strong>Apply &amp; Commit</strong> (requires a commit message and passing validators). Changed <code>.sh</code> files appear in a validation section below the response; after applying the patch, click <strong>Run validation</strong> to execute one explicitly from the workspace root. Results are saved on the response. The selected latest validated or committed patch can be reverted from its header; this restores its snapshot and validates restored files, but does not remove a Git commit. Applied patches cannot be applied again until reverted.</li>
                <li><strong>Progress:</strong> The response footer shows the current task; expand it to see observed steps and their statuses.</li>
            </ul>
        `
    })}
`;

const renderImportPanel = () => `
    <div class="help-tab-intro">
        <div class="help-tab-intro-main">
            <div class="help-tab-intro-title">
                <span class="codicon codicon-cloud-download" aria-hidden="true"></span>
                <span>Import Tab — User Guide</span>
            </div>
            <div class="help-tab-intro-desc">
                Explore historical export reports from your workspace or home archive, inspect token and extension metrics, browse lazy-loaded trees, and extract files or standalone import bundles.
            </div>
        </div>
        <vscode-button appearance="secondary" class="help-jump-btn" data-jump-tab="tab-main-import">
            <span class="codicon codicon-go-to-file" style="margin-right: 4px;"></span>Open Import Tab
        </vscode-button>
    </div>

    ${renderCard({
        id: 'help-import-browse',
        icon: 'codicon-file-submodule',
        title: '1. Browsing Archives & Resizable Reports Sidebar',
        accentClass: 'is-cyan',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Archive Scope Toggle (<span class="codicon codicon-home"></span>):</strong> Switch between the workspace target export directory and <code>USER_HOME/.exported-files/save</code> (the path input highlights when browsing the home archive).</li>
                <li><strong>Search &amp; Sort:</strong> Filter reports by configuration name or timestamp keywords, toggle Newest/Oldest order (<span class="codicon codicon-arrow-down"></span> / <span class="codicon codicon-arrow-up"></span>), and drag the vertical split handle to resize the sidebar.</li>
                <li><strong>Compressed Indicators &amp; Cleanup:</strong> Compressed exports display a ZIP icon and highlighted title. Click <span class="codicon codicon-trash"></span> on any item to move its export folder safely to OS Trash.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-import-inspect',
        icon: 'codicon-graph-line',
        title: '2. Inspecting Report KPIs, Tree View & Generated Files',
        accentClass: 'is-lavender',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>KPI Strip &amp; Summary Card:</strong> Review Exported Files, Chunks, Estimated Tokens, Size Rejected, and Excluded counts at a glance, along with original Source directories, Destination path, Limits, and AI option badges.</li>
                <li><strong>Lazy-Loaded Tree View:</strong> Expand directories on demand in 50-item pages, switch between <strong>Folder Hierarchy</strong> and <strong>Grouped by Extension</strong>, and click any file to open or reveal it.</li>
                <li><strong>Generated Files &amp; Metrics Table:</strong> Click any generated chunk to inspect it in VS Code, or review per-extension token estimates and rejection counts.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-import-extract',
        icon: 'codicon-desktop-download',
        title: '3. Extracting Files & Exporting Standalone CLI Bundles',
        accentClass: 'is-mint',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Extract to Workspace:</strong> Restores exported files relatively into the currently open VS Code workspace and streams progress in <strong>Python script Logs</strong>.</li>
                <li><strong>Extract to Folder...:</strong> Prompts for any external directory so you can unpack an export snapshot cleanly outside your repo.</li>
                <li><strong>Standalone Import Bundle:</strong> In the <strong>Bash command</strong> card, copy the CLI command, download a self-contained <code>.zip</code> (<span class="codicon codicon-cloud-download"></span>), or copy to a folder (<span class="codicon codicon-folder-library"></span>) with <code>files-importer.py</code>, <code>run-import.sh</code>, and all export chunks.</li>
            </ul>
        `
    })}
`;

const renderConfigPanel = () => `
    <div class="help-tab-intro">
        <div class="help-tab-intro-main">
            <div class="help-tab-intro-title">
                <span class="codicon codicon-settings-gear" aria-hidden="true"></span>
                <span>Config &amp; Themes — User Guide</span>
            </div>
            <div class="help-tab-intro-desc">
                Manage workspace vs. user-level extension settings, configure default regex filters and kit discovery paths, and customize visual themes across every tab.
            </div>
        </div>
        <vscode-button appearance="secondary" class="help-jump-btn" data-jump-tab="tab-main-config">
            <span class="codicon codicon-go-to-file" style="margin-right: 4px;"></span>Open Config Tab
        </vscode-button>
    </div>

    ${renderCard({
        id: 'help-config-scope',
        icon: 'codicon-save',
        title: '1. Workspace vs. Global Settings Scope',
        accentClass: 'is-mint',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>Save Scope Dropdown:</strong> Choose <strong>Workspace</strong> to write project-specific defaults into <code>.vscode/settings.json</code>, or <strong>Global (User)</strong> to share defaults across all repositories.</li>
                <li><strong>Native VS Code Settings:</strong> Click <strong>Open in VS Code Settings</strong> to access advanced properties such as <code>filesExporter.aiChat.*</code>, exchange buttons, and category extension groups.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-config-defaults',
        icon: 'codicon-sliders',
        title: '2. General Defaults, Kit Search Paths & Default Regex Filters',
        accentClass: 'is-sky',
        bodyHtml: `
            <ul class="help-list">
                <li><strong>General &amp; Import Defaults:</strong> Set default Output Format, Max File Size (KB), Import target path (<code>\${workspaceFolder}/import</code>), Max Parent Exclusion Level (0–10), Tooltip Delay, Clipboard Timeout, History YAML path, and Notebook Base URL.</li>
                <li><strong>Toggled Config Search Paths:</strong> List one directory per line (supports <code>\${workspaceFolder}</code>, <code>\${targetExportedFilesFolder}</code>, and <code>~</code>) scanned for exports with <em>Toggable config</em> enabled.</li>
                <li><strong>Default Regex Filters:</strong> Pre-seed Include/Exclude Paths and Extensions for new profiles, using <span class="codicon codicon-unfold"></span> to explode compact regex groups into readable lines.</li>
            </ul>
        `
    })}

    ${renderCard({
        id: 'help-config-themes',
        icon: 'codicon-symbol-color',
        title: '3. UI Themes & Accessibility',
        accentClass: 'is-lavender',
        bodyHtml: `
            <table class="help-table">
                <thead>
                    <tr>
                        <th style="width: 24%;">Theme Preset</th>
                        <th>Visual Design &amp; Intended Use</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td><strong>Calm Workbench</strong></td>
                        <td>Low-fatigue 2-hue neutral workbench (soft canvas, elevated cards, brand blue focus accent, flat WCAG-AA CTAs, adaptive light/dark terminals). Recommended for long coding sessions.</td>
                    </tr>
                    <tr>
                        <td><strong>Pastel (UX-1/2/3)</strong></td>
                        <td>Semantic color-coded zones across all tabs (Sky, Lavender, Cyan, Mint/Sage) with left accent stripes for quick spatial recognition.</td>
                    </tr>
                    <tr>
                        <td><strong>Classic VS Code</strong></td>
                        <td>Standard native VS Code borders and surfaces with zero elevation shadows for minimalists and strict native theme matching.</td>
                    </tr>
                </tbody>
            </table>
            <div class="help-callout" style="margin-top: 8px;">
                <strong>Consistent Input Contrast:</strong> Editable inputs stay crisp white on Light themes across every preset (while reserving the blue tint exclusively for AI Chat <code>&lt;expected&gt;</code>), and automatically adapt to VS Code Dark and High-Contrast themes.
            </div>
        `
    })}
`;

const PANEL_RENDERERS = {
    overview: renderOverviewPanel,
    export: renderExportPanel,
    'ai-chat': renderAiChatPanel,
    import: renderImportPanel,
    config: renderConfigPanel
};

export function renderHelpLayout(activeSubTab = 'overview') {
    const tabButtonsHtml = HELP_SUBTABS.map((tab) => {
        const isActive = tab.id === activeSubTab;
        return `
            <button id="btn-help-subtab-${tab.id}" type="button" class="help-subtab ${tab.accentClass} ${isActive ? 'active' : ''}" role="tab" aria-selected="${isActive ? 'true' : 'false'}" aria-controls="help-panel-${tab.id}" data-help-tab="${tab.id}">
                <span class="codicon ${tab.icon}" aria-hidden="true"></span>
                <span>${tab.label}</span>
                <span id="help-subtab-badge-${tab.id}" class="help-subtab-badge" hidden>0</span>
            </button>
        `;
    }).join('');

    const panelsHtml = HELP_SUBTABS.map((tab) => {
        const isActive = tab.id === activeSubTab;
        const body = PANEL_RENDERERS[tab.id]?.() || '';
        return `
            <section id="help-panel-${tab.id}" class="help-tabpanel" role="tabpanel" aria-labelledby="btn-help-subtab-${tab.id}" data-help-panel="${tab.id}" ${isActive ? '' : 'hidden'}>
                ${body}
                <div class="help-empty-search" hidden>
                    <span class="codicon codicon-search" aria-hidden="true"></span>
                    <span>No matching guide sections in <strong>${tab.label}</strong>. Try another tab badge above or clear the filter.</span>
                </div>
            </section>
        `;
    }).join('');

    return `
        <div class="help-root">
            <div class="help-header-shell">
                <div class="help-hero-bar">
                    <div class="help-hero-title-group">
                        <span class="codicon codicon-book help-hero-icon" aria-hidden="true"></span>
                        <div>
                            <div class="help-hero-title">User Guide &amp; Tab Reference</div>
                            <div class="help-hero-subtitle">Interactive guide organized by tab — aligned with Calm Workbench, Pastel, and Classic VS Code themes</div>
                        </div>
                    </div>
                    <div class="help-hero-controls">
                        <div class="help-search-wrap">
                            <span class="codicon codicon-search help-search-icon" aria-hidden="true"></span>
                            <input id="help-search-input" type="search" class="help-search-input" placeholder="Filter guide topics..." aria-label="Filter Help guide topics" />
                            <button id="btn-help-search-clear" type="button" class="help-search-clear" aria-label="Clear guide filter" hidden>
                                <span class="codicon codicon-close"></span>
                            </button>
                        </div>
                        <div class="vertical-divider"></div>
                        <vscode-button id="btn-help-collapse-all" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Collapse all guide sections in this Help tab" aria-label="Collapse all guide sections">
                            <span class="codicon codicon-collapse-all"></span>
                        </vscode-button>
                        <vscode-button id="btn-help-expand-all" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Expand all guide sections in this Help tab" aria-label="Expand all guide sections">
                            <span class="codicon codicon-expand-all"></span>
                        </vscode-button>
                    </div>
                </div>
                <div class="help-subtabs" role="tablist" aria-label="User Guide Tabs">
                    ${tabButtonsHtml}
                </div>
            </div>
            <div class="help-content-stage">
                ${panelsHtml}
            </div>
        </div>
    `;
}
