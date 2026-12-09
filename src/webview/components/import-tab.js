import { bridge } from '../js/core/vscode.bridge.js';
import { state } from '../js/core/state.manager.js';
import { UIController } from '../js/core/ui.controller.js';
import { TerminalTab } from './terminal-tab.js';

const commandFormatter = new TerminalTab();

export class ImportTab {
    constructor() {
        this.currentDir = '';
        this.selectedReportPath = '';
        this.hasLoadedOnce = false;
        this.pageSize = 50;
        this.treeViewMode = 'standard';
        this.currentImportCommand = '';
        this.reports = [];
        this.sortDir = 'desc';
        this.searchQuery = '';
    }

    buildIconHtml(iconSpec, fallback = '<span class="codicon codicon-file-code"></span>') {
        const raw = (iconSpec || '').trim();
        if (!raw) return fallback;
        if (/^(https?:\/\/|data:image\/)/i.test(raw)) {
            const safeUrl = raw.replace(/"/g, '&quot;');
            return `<img src="${safeUrl}" alt="report icon" style="max-width: 20px; max-height: 20px; object-fit: contain; vertical-align: middle;" />`;
        }
        return `<span>${this.escapeHtml(raw)}</span>`;
    }

    syncHomeFieldHighlight(dirValue) {
        const dirInput = document.getElementById('importDestDir');
        if (!dirInput) return;
        const home = (state.osHome || '').replace(/[\\/]+$/, '');
        const sep = home.includes('\\') ? '\\' : '/';
        const homeSaveDir = home ? `${home}${sep}.exported-files${sep}save` : '~/.exported-files/save';
        const isHome = (dirValue || '').trim() === homeSaveDir;
        dirInput.classList.toggle('import-home-dir', isHome);
    }

    computeImportBlockSummary(blockId) {
        switch (blockId) {
            case 'import-block-cmd': {
                const len = (document.getElementById('import-terminal-cmd')?.innerText || '').length;
                return `<strong>CmdSize: </strong>${len} chars`;
            }
            case 'import-block-tree': {
                const modeLabel = this.treeViewMode === 'extension' ? 'By Extension' : 'Folder Hierarchy';
                return `<strong>Mode: </strong>${this.escapeHtml(modeLabel)}`;
            }
            case 'import-block-files': {
                const count = document.querySelectorAll('#import-block-files .import-open-file').length;
                return `<strong>Files: </strong>${count} item(s)`;
            }
            case 'import-block-metrics': {
                const rows = document.querySelectorAll('#import-block-metrics tbody tr').length;
                return `<strong>Rows: </strong>${rows}`;
            }
            case 'import-block-python-logs': {
                const lines = (document.getElementById('import-terminal-logs')?.innerText || '')
                    .split('\n')
                    .filter((l) => l.trim()).length;
                return `<strong>Lines: </strong>${lines} log rows`;
            }
            default:
                return '';
        }
    }

    refreshImportBlockSummary(block, isCollapsed) {
        if (!block?.id) return;
        const summaryEl = document.getElementById(`summary-${block.id}`);
        if (!summaryEl) return;
        if (isCollapsed) {
            summaryEl.innerHTML = this.computeImportBlockSummary(block.id);
            summaryEl.style.display = 'inline-block';
        } else {
            summaryEl.innerHTML = '';
            summaryEl.style.display = 'none';
        }
    }

    applyImportBlockState(block, status) {
        if (!block) return;
        const content = block.querySelector(':scope > .collapsible-block-content');
        const icon = block.querySelector(':scope > .collapsible-block-header .collapsible-title-group .codicon');
        if (!content || !icon) return;

        const isCollapsed = status === 'Collapsed';
        content.style.display = isCollapsed ? 'none' : 'block';
        icon.className = isCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
        this.refreshImportBlockSummary(block, isCollapsed);

        if (block.id) {
            if (!state.blocLayout || typeof state.blocLayout !== 'object') {
                state.blocLayout = {};
            }
            state.blocLayout[block.id] = isCollapsed ? 'Collapsed' : 'Expanded';
        }
    }

    applyBlocLayout(blocLayout) {
        const detailEl = document.getElementById('import-report-detail');
        if (!detailEl) return;
        const layout = blocLayout && typeof blocLayout === 'object' ? blocLayout : {};
        detailEl.querySelectorAll('.import-collapsible').forEach((block) => {
            if (!block.id) return;
            const desired = layout[block.id] === 'Collapsed' ? 'Collapsed' : 'Expanded';
            this.applyImportBlockState(block, desired);
        });
    }

    init() {
        const refreshBtn = document.getElementById('btn-import-refresh');
        const revealDirBtn = document.getElementById('btn-import-reveal-dir');
        const openDirBtn = document.getElementById('btn-import-open-dir');
        const sortBtn = document.getElementById('btn-import-sort-reports');
        const searchInput = document.getElementById('importReportsSearchInput');
        const dirInput = document.getElementById('importDestDir');

        refreshBtn?.addEventListener('click', () => {
            this.requestReportsList(dirInput?.value?.trim() || '');
        });

        revealDirBtn?.addEventListener('click', () => {
            const target = dirInput?.value?.trim() || this.currentDir;
            if (target) {
                bridge.postMessage('revealDestinationInExplorer', { path: target });
            }
        });

        openDirBtn?.addEventListener('click', () => {
            const target = dirInput?.value?.trim() || this.currentDir;
            if (target) {
                bridge.postMessage('openFinder', { path: target });
            }
        });

        searchInput?.addEventListener('input', (e) => {
            this.searchQuery = (e.target.value || '').trim().toLowerCase();
            this.renderSortedReportsItems();
        });

        sortBtn?.addEventListener('click', () => {
            this.sortDir = this.sortDir === 'desc' ? 'asc' : 'desc';
            sortBtn.setAttribute('data-dir', this.sortDir);
            sortBtn.innerHTML = this.sortDir === 'desc'
                ? '<span class="codicon codicon-arrow-down"></span>'
                : '<span class="codicon codicon-arrow-up"></span>';
            sortBtn.setAttribute(
                'data-tooltip',
                this.sortDir === 'desc'
                    ? 'Sort by timestamp: Newest first (DESC) — click for Oldest first (ASC)'
                    : 'Sort by timestamp: Oldest first (ASC) — click for Newest first (DESC)'
            );
            this.renderSortedReportsItems();
        });

        dirInput?.addEventListener('input', () => {
            this.syncHomeFieldHighlight(dirInput.value);
        });

        dirInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                this.requestReportsList(dirInput.value.trim());
            }
        });
    }

    onTabActivated() {
        if (!this.hasLoadedOnce) {
            const dirInput = document.getElementById('importDestDir');
            this.requestReportsList(dirInput?.value?.trim() || '');
        }
    }

    requestReportsList(destDir = '') {
        const listEl = document.getElementById('import-reports-list');
        if (listEl) {
            listEl.innerHTML = '<div style="padding: 10px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Scanning export reports...</div>';
        }
        this.syncHomeFieldHighlight(destDir);
        bridge.postMessage('listExportReports', { destDir });
    }

    renderReportsList(payload) {
        this.hasLoadedOnce = true;
        this.currentDir = payload.destDir || '';
        this.reports = Array.isArray(payload.reports) ? [...payload.reports] : [];

        const dirInput = document.getElementById('importDestDir');
        if (dirInput && !dirInput.value.trim() && this.currentDir) {
            dirInput.value = this.currentDir;
        }
        this.syncHomeFieldHighlight(dirInput?.value || this.currentDir);

        this.renderSortedReportsItems();
    }

    renderSortedReportsItems() {
        const listEl = document.getElementById('import-reports-list');
        const countBadge = document.getElementById('import-reports-count');
        if (!listEl) return;

        if (this.reports.length === 0) {
            if (countBadge) countBadge.textContent = '(0)';
            listEl.innerHTML = `<div style="padding: 12px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 12px;">No <code>*-report.json</code> files found in:<br/><code>${this.escapeHtml(this.currentDir || '(unknown)')}</code></div>`;
            return;
        }

        const keywords = this.searchQuery ? this.searchQuery.split(/\s+/).filter(Boolean) : [];
        const filtered = keywords.length === 0
            ? [...this.reports]
            : this.reports.filter((r) => {
                const haystack = `${r.fileName || ''} ${r.modifiedAt || ''}`.toLowerCase();
                return keywords.every((kw) => haystack.includes(kw));
            });

        if (countBadge) {
            countBadge.textContent = keywords.length > 0
                ? `(${filtered.length}/${this.reports.length})`
                : `(${this.reports.length})`;
        }

        if (filtered.length === 0) {
            listEl.innerHTML = `<div style="padding: 12px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 12px;">No configurations match "<strong>${this.escapeHtml(this.searchQuery)}</strong>".</div>`;
            return;
        }

        const dirMult = this.sortDir === 'asc' ? 1 : -1;
        const sorted = filtered.sort((a, b) => {
            const timeA = Number(a.mtimeMs || 0);
            const timeB = Number(b.mtimeMs || 0);
            if (timeA !== timeB) {
                return dirMult * (timeA - timeB);
            }
            if (a.tsKey && b.tsKey && a.tsKey !== b.tsKey) {
                return dirMult * a.tsKey.localeCompare(b.tsKey);
            }
            return dirMult * a.fileName.localeCompare(b.fileName);
        });

        listEl.innerHTML = sorted.map((r) => {
            const isSelected = r.filePath === this.selectedReportPath;
            const sizeKb = (r.sizeBytes / 1024).toFixed(1);
            const iconHtml = this.buildIconHtml(r.reportIcon, r.compressed ? '<span class="codicon codicon-file-zip"></span>' : '<span class="codicon codicon-file-code"></span>');
            return `
                <div class="import-report-item ${isSelected ? 'selected-row' : ''}"
                     data-path="${this.escapeAttr(r.filePath)}"
                     style="padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border); cursor: pointer; display: flex; flex-direction: column; gap: 3px;">
                    <div class="${r.compressed ? 'import-report-compressed' : ''}" style="font-weight: 600; font-size: 12px; word-break: break-all; display: flex; align-items: center; gap: 6px;">${iconHtml}<span>${this.escapeHtml(r.fileName)}</span></div>
                    <div class="import-report-meta">
                        <span><span class="codicon codicon-history" style="font-size: 11px; vertical-align: middle;"></span> ${this.escapeHtml(r.modifiedAt)}</span>
                        <span>${sizeKb} KB</span>
                    </div>
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('.import-report-item').forEach((item) => {
            item.addEventListener('click', () => {
                const filePath = item.getAttribute('data-path');
                if (!filePath) return;
                this.selectedReportPath = filePath;
                listEl.querySelectorAll('.import-report-item').forEach((el) => el.classList.remove('selected-row'));
                item.classList.add('selected-row');
                this.loadReport(filePath);
            });
        });
    }

    loadReport(reportPath) {
        const detailEl = document.getElementById('import-report-detail');
        if (detailEl) {
            detailEl.innerHTML = '<div style="padding: 16px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Loading report details...</div>';
        }
        bridge.postMessage('loadExportReport', { reportPath, pageSize: this.pageSize, viewMode: this.treeViewMode });
    }

    updateImportCommand(cmdText) {
        this.currentImportCommand = cmdText || '';
        const cmdEl = document.getElementById('import-terminal-cmd');
        if (cmdEl) {
            cmdEl.innerHTML = commandFormatter.splitCommandToMultiLine(this.currentImportCommand);
        }
        const cmdBlock = document.getElementById('import-block-cmd');
        const cmdContent = cmdBlock?.querySelector(':scope > .collapsible-block-content');
        if (cmdBlock && cmdContent && cmdContent.style.display === 'none') {
            this.refreshImportBlockSummary(cmdBlock, true);
        }
    }

    showAndAppendImportLog(text, reset = false) {
        const logBlock = document.getElementById('import-block-python-logs');
        const logTerminal = document.getElementById('import-terminal-logs');

        if (logBlock) {
            logBlock.style.display = 'block';
            this.applyImportBlockState(logBlock, 'Expanded');
        }
        if (logTerminal) {
            if (reset) logTerminal.textContent = '';
            logTerminal.textContent += text;
            logTerminal.scrollTop = logTerminal.scrollHeight;
        }
    }

    renderReportDetail(payload) {
        const detailEl = document.getElementById('import-report-detail');
        if (!detailEl) return;

        if (payload.error) {
            detailEl.innerHTML = `<div style="padding: 16px; color: #f44336;">❌ ${this.escapeHtml(payload.error)}</div>`;
            return;
        }

        this.treeViewMode = payload.viewMode === 'extension' ? 'extension' : 'standard';
        this.currentImportCommand = payload.importCommand || '';

        const report = payload.report || {};
        const config = report.configuration || {};
        const results = report.results || {};
        const summary = results.summary || {};
        const metrics = results.metrics_per_extension || {};
        const generated = results.generated_files || {};
        const aiFeatures = config.ai_features || {};

        const estTokens = Number(summary.total_estimated_tokens || results.estimatedInputTokens || 0);
        const sourcesText = (config.source_dirs || []).join('\n');

        const activeAiFlags = Object.entries(aiFeatures)
            .filter(([, val]) => Boolean(val))
            .map(([key]) => `<span class="import-badge">${this.escapeHtml(key)}</span>`)
            .join(' ');

        const extRows = Object.entries(metrics)
            .sort((a, b) => (b[1].exported || 0) - (a[1].exported || 0))
            .map(([ext, m]) => {
                const rej = m.size_rejected?.count || 0;
                const rejStr = rej > 0 ? `${rej} (${m.size_rejected.min} / ${m.size_rejected.max})` : '-';
                return `
                    <tr>
                        <td style="padding: 4px 8px; border: 1px solid var(--vscode-panel-border);">${this.escapeHtml(ext || 'no_ext')}</td>
                        <td style="padding: 4px 8px; border: 1px solid var(--vscode-panel-border);">${m.exported || '-'}</td>
                        <td style="padding: 4px 8px; border: 1px solid var(--vscode-panel-border);">${m.estimated_tokens ? m.estimated_tokens.toLocaleString() : '-'}</td>
                        <td style="padding: 4px 8px; border: 1px solid var(--vscode-panel-border);">${this.escapeHtml(rejStr)}</td>
                        <td style="padding: 4px 8px; border: 1px solid var(--vscode-panel-border);">${m.regex_excluded || '-'}</td>
                    </tr>
                `;
            }).join('');

        const exportFilesList = (generated.exports || []).map((fp) => {
            const name = fp.split(/[\\/]/).pop() || fp;
            return `
                <div style="display: flex; align-items: center; justify-content: space-between; padding: 3px 6px; border-bottom: 1px solid var(--vscode-panel-border);">
                    <span class="import-open-file" data-path="${this.escapeAttr(fp)}" style="color: var(--vscode-textLink-foreground); cursor: pointer; font-family: var(--vscode-font-family); font-size: 11px;"><span class="codicon codicon-file" style="vertical-align: middle; margin-right: 4px;"></span>${this.escapeHtml(name)}</span>
                    <vscode-button appearance="icon" class="import-reveal-file" data-path="${this.escapeAttr(fp)}" style="height: 20px; width: 20px;" title="Reveal in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                </div>
            `;
        }).join('') || '<div style="padding: 6px; font-style: italic; color: var(--vscode-descriptionForeground);">No export chunks listed.</div>';

        const treeSectionHtml = payload.hasTree
            ? `
                <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px;">
                    <vscode-button id="btn-import-tree-toggle-mode" appearance="icon" class="icon-btn" title="Toggle Tree View mode (Folders / By Extension)">
                        <span class="codicon ${this.treeViewMode === 'extension' ? 'codicon-file' : 'codicon-list-flat'}"></span>
                    </vscode-button>
                    <span id="import-tree-mode-label" style="font-size: 11px; color: var(--vscode-descriptionForeground);">
                        Mode: <strong>${this.treeViewMode === 'extension' ? 'Grouped by Extension' : 'Folder Hierarchy'}</strong>
                    </span>
                </div>
                <div id="import-lazy-tree" style="font-family: var(--vscode-font-family); font-size: 11px; max-height: 420px; overflow-y: auto; border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 8px; background: var(--vscode-editor-background);"></div>
            `
            : `<div style="padding: 10px; font-style: italic; color: var(--vscode-descriptionForeground); font-size: 12px;">No tree manifest available for this report (enable Tree View during export to browse files here).</div>`;

        detailEl.innerHTML = `
            <div style="display: flex; flex-direction: column; gap: 12px; padding: 10px;">
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 8px;">
                    <div>
                        <div style="font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px;">
                            <span class="codicon codicon-graph"></span>
                            <span class="import-reveal-report" data-path="${this.escapeAttr(payload.reportPath || '')}" style="cursor: pointer;" title="Select this file in the workspace Explorer (or reveal in Finder if outside the workspace)">${this.escapeHtml(payload.fileName || 'Export Report')}</span>
                        </div>
                        <div style="font-size: 11px; color: var(--vscode-descriptionForeground);">Timestamp: ${this.escapeHtml(report.timestamp || '-')} • Format: ${(config.format || 'yaml').toUpperCase()}</div>
                    </div>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        <vscode-button id="btn-import-extract-workspace" appearance="primary" title="Extract exported files relatively into the current workspace"><span class="codicon codicon-desktop-download" style="margin-right: 4px;"></span>Extract to Workspace</vscode-button>
                        <vscode-button id="btn-import-extract-folder" appearance="secondary" title="Choose a destination folder to extract exported files"><span class="codicon codicon-folder-opened" style="margin-right: 4px;"></span>Extract to Folder...</vscode-button>
                        <vscode-button id="btn-import-open-raw" appearance="secondary"><span class="codicon codicon-json" style="margin-right: 4px;"></span>Open JSON</vscode-button>
                        <vscode-button id="btn-import-reveal-raw" appearance="icon" title="Reveal report in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                    </div>
                </div>

                <div class="import-kpi-grid">
                    <div class="import-kpi-card"><div class="import-kpi-label">Exported Files</div><div class="import-kpi-value">${summary.total_exported ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Chunks</div><div class="import-kpi-value">${summary.chunks_generated ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Est. Tokens</div><div class="import-kpi-value">${estTokens.toLocaleString()}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Size Rejected</div><div class="import-kpi-value" style="color: #ffc107;">${summary.total_size_rejected ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Excluded</div><div class="import-kpi-value" style="color: #f44336;">${summary.total_regex_excluded ?? 0}</div></div>
                </div>

                <div style="background: var(--vscode-sideBar-background); border: 1px solid var(--vscode-panel-border); border-radius: 4px; padding: 8px 10px; font-size: 12px; display: flex; flex-direction: column; gap: 6px;">
                    <div>
                        <div style="font-weight: 600; margin-bottom: 4px;">Sources:</div>
                        <vscode-text-area id="import-sources-textarea" class="full-width" rows="3" resize="vertical" readonly></vscode-text-area>
                    </div>
                    <div style="display: flex; align-items: center; gap: 4px;"><strong>Destination:</strong> <code>${this.escapeHtml(config.dest_dir || '-')}</code>
                        <vscode-button appearance="icon" class="import-reveal-dest" data-path="${this.escapeAttr(config.dest_dir || '')}" style="height: 20px; width: 20px;" title="Select this folder in the workspace Explorer (or reveal in Finder if outside the workspace)"><span class="codicon codicon-folder-opened"></span></vscode-button>
                    </div>
                    <div><strong>Limits:</strong> Max File: ${config.max_file_size_kb ?? '-'} KB • Max Chunk: ${config.max_output_size_kb ? config.max_output_size_kb + ' KB' : 'Unlimited'}</div>
                    ${activeAiFlags ? `<div style="margin-top: 2px;"><strong>Options:</strong> ${activeAiFlags}</div>` : ''}
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-cmd">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-cmd"></span>
                            <span class="codicon codicon-terminal"></span>
                            <span>Bash command to run to import files (like for a zip archive)</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-cmd"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-cmd" style="display: block; padding-top: 5px;">
                        <div style="display: flex; flex-direction: row; align-items: flex-start; gap: 8px; width: 100%; box-sizing: border-box;">
                            <div class="terminal" id="import-terminal-cmd" style="flex: 1; min-width: 0; box-sizing: border-box; background: #1e1e1e; color: #d4d4d4; border-radius: 4px; border: 1px solid var(--vscode-panel-border); padding: 12px; min-height: 90px; height: 130px; resize: vertical; overflow: auto; font-family: var(--vscode-font-family); font-size: 12px; margin: 0;"></div>
                            <div style="flex-shrink: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; padding-top: 2px;">
                                <vscode-button id="btn-import-copy-cmd" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Copy import command to clipboard">
                                    <span class="codicon codicon-copy"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-download-cmd-zip" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Download complete standalone import bundle (.zip) with files-importer.py, run-import.sh, and all exported configuration files">
                                    <span class="codicon codicon-cloud-download"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-export-cmd-folder" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Copy complete standalone import bundle (files-importer.py, run-import.sh, and all exported configuration files) to a selected folder">
                                    <span class="codicon codicon-folder-library"></span>
                                </vscode-button>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-tree">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-tree"></span>
                            <span class="codicon codicon-list-tree"></span>
                            <span>Exported Tree View (Lazy Loaded by Folder)</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-tree"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-tree" style="display: block;">
                        ${treeSectionHtml}
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-files">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-files"></span>
                            <span class="codicon codicon-files"></span>
                            <span>Generated Export Files (${(generated.exports || []).length})</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-files"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-files" style="display: block;">
                        <div class="paths-list" style="max-height: 180px;">${exportFilesList}</div>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-metrics">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-metrics"></span>
                            <span class="codicon codicon-graph-line"></span>
                            <span>Metrics by Extension</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-metrics"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-metrics" style="display: block;">
                        <table style="width: 100%; border-collapse: collapse; font-family: var(--vscode-font-family); font-size: 11px;">
                            <thead>
                                <tr style="background: var(--vscode-sideBar-background); color: #00bcd4; text-align: left;">
                                    <th style="padding: 6px 8px; border: 1px solid var(--vscode-panel-border);">Extension</th>
                                    <th style="padding: 6px 8px; border: 1px solid var(--vscode-panel-border);">Exported</th>
                                    <th style="padding: 6px 8px; border: 1px solid var(--vscode-panel-border);">Est. Tokens</th>
                                    <th style="padding: 6px 8px; border: 1px solid var(--vscode-panel-border);">Size Rejected</th>
                                    <th style="padding: 6px 8px; border: 1px solid var(--vscode-panel-border);">Excluded</th>
                                </tr>
                            </thead>
                            <tbody>${extRows || '<tr><td colspan="5" style="padding: 8px; font-style: italic;">No metrics</td></tr>'}</tbody>
                        </table>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-python-logs">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="import-icon-python-logs"></span>
                            <span class="codicon codicon-output"></span>
                            <span>Python script Logs</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-python-logs"></span>
                    </div>
                    <div class="collapsible-block-content" id="import-content-python-logs" style="display: block; padding-top: 5px;">
                        <div style="display: flex; flex-direction: row; align-items: flex-start; gap: 8px; width: 100%; box-sizing: border-box;">
                            <div class="terminal" id="import-terminal-logs" style="flex: 1; min-width: 0; box-sizing: border-box; background: #1e1e1e; color: #d4d4d4; border-radius: 4px; border: 1px solid var(--vscode-panel-border); padding: 12px; min-height: 120px; height: 180px; resize: vertical; overflow: auto; font-family: var(--vscode-font-family); font-size: 12px; margin: 0;"></div>
                            <div style="flex-shrink: 0; display: flex; flex-direction: column; align-items: center; gap: 6px; padding-top: 2px;">
                                <vscode-button id="btn-import-copy-logs" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Copy Python import logs to clipboard">
                                    <span class="codicon codicon-copy"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-clear-logs" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Clear Python import logs">
                                    <span class="codicon codicon-trash"></span>
                                </vscode-button>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        const sourcesTextarea = document.getElementById('import-sources-textarea');
        if (sourcesTextarea) {
            sourcesTextarea.value = sourcesText;
        }

        this.updateImportCommand(this.currentImportCommand);

        detailEl.querySelectorAll('.import-collapsible').forEach((block) => {
            const header = block.querySelector(':scope > .collapsible-block-header');
            const content = block.querySelector(':scope > .collapsible-block-content');
            const savedStatus = state.blocLayout?.[block.id] === 'Collapsed' ? 'Collapsed' : 'Expanded';
            this.applyImportBlockState(block, savedStatus);

            header?.addEventListener('click', () => {
                if (!content) return;
                const nextStatus = content.style.display === 'none' ? 'Expanded' : 'Collapsed';
                this.applyImportBlockState(block, nextStatus);
                UIController.persistBlocLayout();
            });
        });

        document.getElementById('btn-import-copy-cmd')?.addEventListener('click', () => {
            const cmdEl = document.getElementById('import-terminal-cmd');
            if (cmdEl && cmdEl.innerText) {
                navigator.clipboard.writeText(cmdEl.innerText).then(() => {
                    bridge.postMessage('showNotification', { type: 'info', text: 'Import command copied to clipboard.' });
                });
            }
        });

        document.getElementById('btn-import-download-cmd-zip')?.addEventListener('click', () => {
            const rawCommand = document.getElementById('import-terminal-cmd')?.innerText || '';
            bridge.postMessage('exportStandaloneImportBundle', {
                mode: 'zip',
                rawCommand,
                reportPath: payload.reportPath || this.selectedReportPath
            });
        });

        document.getElementById('btn-import-export-cmd-folder')?.addEventListener('click', () => {
            const rawCommand = document.getElementById('import-terminal-cmd')?.innerText || '';
            bridge.postMessage('exportStandaloneImportBundle', {
                mode: 'folder',
                rawCommand,
                reportPath: payload.reportPath || this.selectedReportPath
            });
        });

        document.getElementById('btn-import-copy-logs')?.addEventListener('click', () => {
            const logEl = document.getElementById('import-terminal-logs');
            if (logEl && logEl.innerText) {
                navigator.clipboard.writeText(logEl.innerText).then(() => {
                    bridge.postMessage('showNotification', { type: 'info', text: 'Import logs copied to clipboard.' });
                });
            }
        });

        document.getElementById('btn-import-clear-logs')?.addEventListener('click', () => {
            const logEl = document.getElementById('import-terminal-logs');
            if (logEl) logEl.textContent = '';
        });

        document.getElementById('btn-import-extract-workspace')?.addEventListener('click', () => {
            if (payload.reportPath) {
                this.showAndAppendImportLog('⏳ Starting extraction to current workspace...\n', true);
                bridge.postMessage('extractExportReport', { reportPath: payload.reportPath, mode: 'workspace' });
            }
        });
        document.getElementById('btn-import-extract-folder')?.addEventListener('click', () => {
            if (payload.reportPath) {
                this.showAndAppendImportLog('⏳ Selecting destination folder and starting extraction...\n', true);
                bridge.postMessage('extractExportReport', { reportPath: payload.reportPath, mode: 'custom' });
            }
        });
        document.getElementById('btn-import-open-raw')?.addEventListener('click', () => {
            if (payload.reportPath) bridge.postMessage('openFile', { path: payload.reportPath });
        });
        document.getElementById('btn-import-reveal-raw')?.addEventListener('click', () => {
            if (payload.reportPath) bridge.postMessage('openFinder', { path: payload.reportPath });
        });

        document.getElementById('btn-import-tree-toggle-mode')?.addEventListener('click', () => {
            this.treeViewMode = this.treeViewMode === 'standard' ? 'extension' : 'standard';
            const btn = document.getElementById('btn-import-tree-toggle-mode');
            const lbl = document.getElementById('import-tree-mode-label');
            if (btn) {
                btn.innerHTML = `<span class="codicon ${this.treeViewMode === 'extension' ? 'codicon-file' : 'codicon-list-flat'}"></span>`;
            }
            if (lbl) {
                lbl.innerHTML = `Mode: <strong>${this.treeViewMode === 'extension' ? 'Grouped by Extension' : 'Folder Hierarchy'}</strong>`;
            }
            const container = document.getElementById('import-lazy-tree');
            if (container) {
                container.innerHTML = '<div style="padding: 8px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Switching tree view mode...</div>';
            }
            bridge.postMessage('loadImportTreeChildren', {
                nodePath: [],
                offset: 0,
                limit: this.pageSize,
                viewMode: this.treeViewMode
            });
        });

        detailEl.querySelectorAll('.import-open-file').forEach((el) => {
            el.addEventListener('click', () => {
                const fp = el.getAttribute('data-path');
                if (fp) bridge.postMessage('openFile', { path: fp });
            });
        });
        detailEl.querySelectorAll('.import-reveal-report, .import-reveal-dest').forEach((el) => {
            el.addEventListener('click', () => {
                const fp = el.getAttribute('data-path');
                if (fp) bridge.postMessage('revealInWorkspaceOrFinder', { path: fp });
            });
        });
        detailEl.querySelectorAll('.import-reveal-file').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const fp = btn.getAttribute('data-path');
                if (fp) bridge.postMessage('openFinder', { path: fp });
            });
        });

        if (payload.hasTree && payload.rootNode) {
            this.renderLazyTreeRoot(payload.rootNode);
        }
    }

    renderLazyTreeRoot(rootNode) {
        const container = document.getElementById('import-lazy-tree');
        if (!container) return;

        const rootKey = JSON.stringify([]);
        container.innerHTML = `
            <div class="tree-folder expanded" data-node-path='${this.escapeAttr(rootKey)}' data-loaded="true">
                <div class="tree-folder-header">
                    <span class="tree-toggle">▶</span>
                    <span class="tree-icon">📁</span>
                    <span class="tree-name" style="font-weight: 600;">${this.escapeHtml(rootNode.name)}</span>
                    <span style="margin-left: 6px; font-size: 11px; color: var(--vscode-descriptionForeground);">(${rootNode.totalCount} items)</span>
                </div>
                <div class="tree-children"></div>
            </div>
        `;

        const rootHeader = container.querySelector('.tree-folder-header');
        rootHeader?.addEventListener('click', () => {
            container.querySelector('.tree-folder')?.classList.toggle('expanded');
        });

        this.appendTreeChildren({
            nodePath: [],
            children: rootNode.children || [],
            totalCount: rootNode.totalCount || 0,
            offset: 0,
            hasMore: Boolean(rootNode.hasMore),
            viewMode: this.treeViewMode
        });
    }

    appendTreeChildren(payload) {
        const container = document.getElementById('import-lazy-tree');
        if (!container) return;

        const pathKey = JSON.stringify(payload.nodePath || []);
        if (pathKey === '[]' && (payload.offset || 0) === 0 && !container.querySelector('.tree-folder[data-node-path="[]"]')) {
            this.renderLazyTreeRoot({
                name: payload.rootName || (this.treeViewMode === 'extension' ? 'Workspace grouped by Extension' : 'Workspace'),
                children: payload.children || [],
                totalCount: payload.totalCount || 0,
                hasMore: Boolean(payload.hasMore)
            });
            return;
        }

        const folderEl = Array.from(container.querySelectorAll('.tree-folder')).find(
            (el) => el.getAttribute('data-node-path') === pathKey
        );
        if (!folderEl) return;

        const childrenEl = folderEl.querySelector(':scope > .tree-children');
        if (!childrenEl) return;

        childrenEl.querySelector('.import-tree-loading')?.remove();
        childrenEl.querySelector('.import-tree-load-more')?.remove();

        folderEl.setAttribute('data-loaded', 'true');

        const items = Array.isArray(payload.children) ? payload.children : [];
        items.forEach((child) => {
            if (child.type === 'directory') {
                const childPathKey = JSON.stringify(child.nodePath);
                const div = document.createElement('div');
                div.className = 'tree-folder';
                div.setAttribute('data-node-path', childPathKey);
                div.setAttribute('data-loaded', 'false');
                div.innerHTML = `
                    <div class="tree-folder-header">
                        <span class="tree-toggle">▶</span>
                        <span class="tree-icon">📁</span>
                        <span class="tree-name">${this.escapeHtml(child.name)}</span>
                        <span style="margin-left: 6px; font-size: 11px; color: var(--vscode-descriptionForeground);">(${child.childCount})</span>
                    </div>
                    <div class="tree-children"></div>
                `;

                const header = div.querySelector('.tree-folder-header');
                header?.addEventListener('click', () => {
                    const isExpanding = !div.classList.contains('expanded');
                    div.classList.toggle('expanded');
                    if (isExpanding && div.getAttribute('data-loaded') !== 'true') {
                        const subContainer = div.querySelector(':scope > .tree-children');
                        if (subContainer) {
                            subContainer.innerHTML = '<div class="import-tree-loading" style="padding: 2px 14px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Loading...</div>';
                        }
                        bridge.postMessage('loadImportTreeChildren', {
                            nodePath: child.nodePath,
                            offset: 0,
                            limit: this.pageSize,
                            viewMode: this.treeViewMode
                        });
                    }
                });

                childrenEl.appendChild(div);
            } else {
                const fullName = child.extension && child.extension !== 'no_ext'
                    ? `${child.name}.${child.extension}`
                    : child.name;
                const div = document.createElement('div');
                div.className = 'tree-item';
                div.innerHTML = `
                    <span class="tree-icon">📄</span>
                    <span class="import-tree-file-link" style="color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: underline;">${this.escapeHtml(fullName)}</span>
                    <vscode-button appearance="icon" class="import-tree-file-reveal" style="height: 18px; width: 18px; margin-left: 8px;" title="Reveal in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                `;
                div.querySelector('.import-tree-file-link')?.addEventListener('click', () => {
                    if (child.absolute_path) bridge.postMessage('openFile', { path: child.absolute_path });
                });
                div.querySelector('.import-tree-file-reveal')?.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (child.absolute_path) bridge.postMessage('openFinder', { path: child.absolute_path });
                });
                childrenEl.appendChild(div);
            }
        });

        if (payload.hasMore) {
            const nextOffset = (payload.offset || 0) + items.length;
            const remaining = (payload.totalCount || 0) - nextOffset;
            const moreBtn = document.createElement('div');
            moreBtn.className = 'import-tree-load-more';
            moreBtn.style.cssText = 'padding: 4px 14px;';
            moreBtn.innerHTML = `<vscode-button appearance="secondary" style="font-size: 11px;">Load more (${remaining} remaining)...</vscode-button>`;
            moreBtn.querySelector('vscode-button')?.addEventListener('click', () => {
                moreBtn.innerHTML = '<span style="font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Loading more...</span>';
                bridge.postMessage('loadImportTreeChildren', {
                    nodePath: payload.nodePath || [],
                    offset: nextOffset,
                    limit: this.pageSize,
                    viewMode: this.treeViewMode
                });
            });
            childrenEl.appendChild(moreBtn);
        }
    }

    escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    escapeAttr(str) {
        return this.escapeHtml(str).replace(/'/g, '&#39;');
    }
}