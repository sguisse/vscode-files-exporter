import { bridge } from '../../js/core/vscode.bridge.js';
import { state } from '../../js/core/state.manager.js';
import { UIController } from '../../js/core/ui.controller.js';
import { escapeHtml, escapeAttr } from '../../js/core/dom-safe.js';
import { TerminalTab } from '../terminal-tab.js';
import { applyImportBlockState, refreshImportBlockSummary } from './import-layout-helper.js';

const commandFormatter = new TerminalTab();

export class ImportReportDetailView {
    constructor() {
        this.currentImportCommand = '';
    }

    showEmpty() {
        this.currentImportCommand = '';
        const detailEl = document.getElementById('import-report-detail');
        if (detailEl) {
            detailEl.innerHTML = `
                <div class="import-empty-state">
                    <span class="codicon codicon-cloud-download import-empty-state-icon" aria-hidden="true"></span>
                    <div class="import-empty-state-title">No Export Report Selected</div>
                    <div class="import-empty-state-hint">Select an export report on the left to inspect its summary, generated files, lazy-loaded tree view, and terminal import command.</div>
                </div>
            `;
        }
    }

    showLoading() {
        const detailEl = document.getElementById('import-report-detail');
        if (detailEl) {
            detailEl.innerHTML = '<div class="import-empty-state is-loading"><span class="codicon codicon-loading spin-anim import-empty-state-icon" aria-hidden="true"></span><div class="import-empty-state-hint">Loading report details...</div></div>';
        }
    }

    updateImportCommand(cmdText, treeViewMode) {
        this.currentImportCommand = cmdText || '';
        const cmdEl = document.getElementById('import-terminal-cmd');
        if (cmdEl) {
            cmdEl.innerHTML = commandFormatter.splitCommandToMultiLine(this.currentImportCommand);
        }
        const cmdBlock = document.getElementById('import-block-cmd');
        const cmdContent = cmdBlock?.querySelector(':scope > .collapsible-block-content');
        if (cmdBlock && cmdContent && cmdContent.style.display === 'none') {
            refreshImportBlockSummary(cmdBlock, true, treeViewMode);
        }
    }

    showAndAppendImportLog(text, reset = false, treeViewMode = 'standard') {
        const logBlock = document.getElementById('import-block-python-logs');
        const logTerminal = document.getElementById('import-terminal-logs');

        if (logBlock) {
            logBlock.style.display = 'block';
            applyImportBlockState(logBlock, 'Expanded', treeViewMode);
        }
        if (logTerminal) {
            if (reset) logTerminal.textContent = '';
            logTerminal.textContent += text;
            logTerminal.scrollTop = logTerminal.scrollHeight;
        }
    }

    render(payload, { selectedReportPath, treeViewMode, pageSize, onToggleTreeMode, onTreeReady }) {
        const detailEl = document.getElementById('import-report-detail');
        if (!detailEl) return;

        if (payload.error) {
            detailEl.innerHTML = `<div class="import-detail-error"><span class="codicon codicon-error"></span><span>${escapeHtml(payload.error)}</span></div>`;
            return;
        }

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
            .map(([key]) => `<span class="import-badge">${escapeHtml(key)}</span>`)
            .join(' ');

        const extRows = Object.entries(metrics)
            .sort((a, b) => (b[1].exported || 0) - (a[1].exported || 0))
            .map(([ext, m]) => {
                const rej = m.size_rejected?.count || 0;
                const rejStr = rej > 0 ? `${rej} (${m.size_rejected.min} / ${m.size_rejected.max})` : '-';
                return `
                    <tr>
                        <td>${escapeHtml(ext || 'no_ext')}</td>
                        <td>${m.exported || '-'}</td>
                        <td>${m.estimated_tokens ? m.estimated_tokens.toLocaleString() : '-'}</td>
                        <td>${escapeHtml(rejStr)}</td>
                        <td>${m.regex_excluded || '-'}</td>
                    </tr>
                `;
            }).join('');

        const exportFilesList = (generated.exports || []).map((fp) => {
            const name = fp.split(/[\\/]/).pop() || fp;
            return `
                <div class="import-file-row">
                    <span class="import-open-file" data-path="${escapeAttr(fp)}"><span class="codicon codicon-file"></span><span>${escapeHtml(name)}</span></span>
                    <vscode-button appearance="icon" class="import-reveal-file tooltip-left icon-btn" data-path="${escapeAttr(fp)}" data-tooltip="Reveal in OS Explorer" aria-label="Reveal in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                </div>
            `;
        }).join('') || '<div class="import-list-hint">No export chunks listed.</div>';

        const treeSectionHtml = payload.hasTree
            ? `
                <div class="import-tree-toolbar">
                    <vscode-button id="btn-import-tree-toggle-mode" appearance="icon" class="tooltip-right icon-btn" data-tooltip="Toggle Tree View mode (Folders / By Extension)" aria-label="Toggle Tree View mode">
                        <span class="codicon ${treeViewMode === 'extension' ? 'codicon-file' : 'codicon-list-flat'}"></span>
                    </vscode-button>
                    <span id="import-tree-mode-label" class="import-tree-mode-label">
                        Mode: <strong>${treeViewMode === 'extension' ? 'Grouped by Extension' : 'Folder Hierarchy'}</strong>
                    </span>
                </div>
                <div id="import-lazy-tree" class="import-lazy-tree-box"></div>
            `
            : '<div class="import-list-hint">No tree manifest available for this report (enable Tree View during export to browse files here).</div>';

        detailEl.innerHTML = `
            <div class="import-detail-body">
                <div class="import-detail-header">
                    <div class="import-detail-heading">
                        <div class="import-detail-title">
                            <span class="codicon codicon-graph"></span>
                            <span class="import-reveal-report tooltip-bottom" data-path="${escapeAttr(payload.reportPath || '')}" data-tooltip="Select this file in the workspace Explorer (or reveal in Finder if outside the workspace)">${escapeHtml(payload.fileName || 'Export Report')}</span>
                        </div>
                        <div class="import-detail-subtitle">Timestamp: ${escapeHtml(report.timestamp || '-')} • Format: ${(config.format || 'yaml').toUpperCase()}</div>
                    </div>
                    <div class="import-detail-actions">
                        <vscode-button id="btn-import-extract-workspace" appearance="primary" class="tooltip-left" data-tooltip="Extract exported files relatively into the current workspace"><span class="codicon codicon-desktop-download" style="margin-right: 4px;"></span>Extract to Workspace</vscode-button>
                        <vscode-button id="btn-import-extract-folder" appearance="secondary" class="tooltip-left" data-tooltip="Choose a destination folder to extract exported files"><span class="codicon codicon-folder-opened" style="margin-right: 4px;"></span>Extract to Folder...</vscode-button>
                        <vscode-button id="btn-import-open-raw" appearance="secondary"><span class="codicon codicon-json" style="margin-right: 4px;"></span>Open JSON</vscode-button>
                        <vscode-button id="btn-import-reveal-raw" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Reveal report in OS Explorer" aria-label="Reveal report in OS Explorer"><span class="codicon codicon-folder-opened"></span></vscode-button>
                    </div>
                </div>

                <div class="import-kpi-grid">
                    <div class="import-kpi-card"><div class="import-kpi-label">Exported Files</div><div class="import-kpi-value">${summary.total_exported ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Chunks</div><div class="import-kpi-value">${summary.chunks_generated ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Est. Tokens</div><div class="import-kpi-value">${estTokens.toLocaleString()}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Size Rejected</div><div class="import-kpi-value is-warn">${summary.total_size_rejected ?? 0}</div></div>
                    <div class="import-kpi-card"><div class="import-kpi-label">Excluded</div><div class="import-kpi-value is-error">${summary.total_regex_excluded ?? 0}</div></div>
                </div>

                <div class="import-summary-card">
                    <div>
                        <div class="import-summary-label">Sources:</div>
                        <vscode-text-area id="import-sources-textarea" class="full-width" rows="3" resize="vertical" readonly></vscode-text-area>
                    </div>
                    <div class="import-summary-row"><strong>Destination:</strong> <code>${escapeHtml(config.dest_dir || '-')}</code>
                        <vscode-button appearance="icon" class="import-reveal-dest tooltip-right icon-btn" data-path="${escapeAttr(config.dest_dir || '')}" data-tooltip="Select this folder in the workspace Explorer (or reveal in Finder if outside the workspace)" aria-label="Reveal destination"><span class="codicon codicon-folder-opened"></span></vscode-button>
                    </div>
                    <div><strong>Limits:</strong> Max File: ${config.max_file_size_kb ?? '-'} KB • Max Chunk: ${config.max_output_size_kb ? config.max_output_size_kb + ' KB' : 'Unlimited'}</div>
                    ${activeAiFlags ? `<div class="import-summary-options"><strong>Options:</strong> ${activeAiFlags}</div>` : ''}
                </div>

                <div class="collapsible-block import-collapsible import-card-cmd" id="import-block-cmd">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-cmd"></span>
                            <span class="codicon codicon-terminal"></span>
                            <span>Bash command to run to import files (like for a zip archive)</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-cmd"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-cmd" style="display: block;">
                        <div class="import-terminal-row">
                            <div class="terminal import-terminal-box" id="import-terminal-cmd"></div>
                            <div class="import-terminal-actions">
                                <vscode-button id="btn-import-copy-cmd" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Copy import command to clipboard">
                                    <span class="codicon codicon-copy"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-download-cmd-zip" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Download complete standalone import bundle (.zip) with files-importer.py, run-import.sh, and all exported configuration files">
                                    <span class="codicon codicon-cloud-download"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-export-cmd-folder" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Copy complete standalone import bundle (files-importer.py, run-import.sh, and all exported configuration files) to a selected folder">
                                    <span class="codicon codicon-folder-library"></span>
                                </vscode-button>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible import-card-tree" id="import-block-tree">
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

                <div class="collapsible-block import-collapsible import-card-files" id="import-block-files">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-files"></span>
                            <span class="codicon codicon-files"></span>
                            <span>Generated Export Files (${(generated.exports || []).length})</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-files"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-files" style="display: block;">
                        <div class="paths-list import-files-list">${exportFilesList}</div>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible import-card-metrics" id="import-block-metrics">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="icon-import-block-metrics"></span>
                            <span class="codicon codicon-graph-line"></span>
                            <span>Metrics by Extension</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-metrics"></span>
                    </div>
                    <div class="collapsible-block-content" id="content-import-block-metrics" style="display: block;">
                        <table class="import-metrics-table">
                            <thead>
                                <tr>
                                    <th>Extension</th>
                                    <th>Exported</th>
                                    <th>Est. Tokens</th>
                                    <th>Size Rejected</th>
                                    <th>Excluded</th>
                                </tr>
                            </thead>
                            <tbody>${extRows || '<tr><td colspan="5" class="import-list-hint">No metrics</td></tr>'}</tbody>
                        </table>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible import-card-logs" id="import-block-python-logs">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-down" id="import-icon-python-logs"></span>
                            <span class="codicon codicon-output"></span>
                            <span>Python script Logs</span>
                        </div>
                        <span class="collapsible-summary-text" id="summary-import-block-python-logs"></span>
                    </div>
                    <div class="collapsible-block-content" id="import-content-python-logs" style="display: block;">
                        <div class="import-terminal-row">
                            <div class="terminal import-terminal-box is-logs" id="import-terminal-logs"></div>
                            <div class="import-terminal-actions">
                                <vscode-button id="btn-import-copy-logs" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Copy Python import logs to clipboard">
                                    <span class="codicon codicon-copy"></span>
                                </vscode-button>
                                <vscode-button id="btn-import-clear-logs" appearance="icon" class="tooltip-left icon-btn" data-tooltip="Clear Python import logs">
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

        this.updateImportCommand(this.currentImportCommand, treeViewMode);

        detailEl.querySelectorAll('.import-collapsible').forEach((block) => {
            const header = block.querySelector(':scope > .collapsible-block-header');
            const content = block.querySelector(':scope > .collapsible-block-content');
            const savedStatus = state.blocLayout?.[block.id] === 'Collapsed' ? 'Collapsed' : 'Expanded';
            applyImportBlockState(block, savedStatus, treeViewMode);

            header?.addEventListener('click', () => {
                if (!content) return;
                const nextStatus = content.style.display === 'none' ? 'Expanded' : 'Collapsed';
                applyImportBlockState(block, nextStatus, treeViewMode);
                UIController.persistBlocLayout();
            });
        });

        this.bindDetailActions(detailEl, payload, { selectedReportPath, treeViewMode, pageSize, onToggleTreeMode });

        if (payload.hasTree && payload.rootNode) {
            onTreeReady?.(payload.rootNode);
        }
    }

    bindDetailActions(detailEl, payload, { selectedReportPath, treeViewMode, pageSize, onToggleTreeMode }) {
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
                reportPath: payload.reportPath || selectedReportPath
            });
        });

        document.getElementById('btn-import-export-cmd-folder')?.addEventListener('click', () => {
            const rawCommand = document.getElementById('import-terminal-cmd')?.innerText || '';
            bridge.postMessage('exportStandaloneImportBundle', {
                mode: 'folder',
                rawCommand,
                reportPath: payload.reportPath || selectedReportPath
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
                this.showAndAppendImportLog('⏳ Starting extraction to current workspace...\n', true, treeViewMode);
                bridge.postMessage('extractExportReport', { reportPath: payload.reportPath, mode: 'workspace' });
            }
        });

        document.getElementById('btn-import-extract-folder')?.addEventListener('click', () => {
            if (payload.reportPath) {
                this.showAndAppendImportLog('⏳ Selecting destination folder and starting extraction...\n', true, treeViewMode);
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
            const nextMode = onToggleTreeMode ? onToggleTreeMode() : (treeViewMode === 'standard' ? 'extension' : 'standard');
            const btn = document.getElementById('btn-import-tree-toggle-mode');
            const lbl = document.getElementById('import-tree-mode-label');
            if (btn) {
                btn.innerHTML = `<span class="codicon ${nextMode === 'extension' ? 'codicon-file' : 'codicon-list-flat'}"></span>`;
            }
            if (lbl) {
                lbl.innerHTML = `Mode: <strong>${nextMode === 'extension' ? 'Grouped by Extension' : 'Folder Hierarchy'}</strong>`;
            }
            const container = document.getElementById('import-lazy-tree');
            if (container) {
                container.innerHTML = '<div style="padding: 8px; font-style: italic; color: var(--vscode-descriptionForeground);">⏳ Switching tree view mode...</div>';
            }
            bridge.postMessage('loadImportTreeChildren', {
                nodePath: [],
                offset: 0,
                limit: pageSize,
                viewMode: nextMode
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
    }
}