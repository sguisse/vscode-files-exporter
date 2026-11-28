import { bridge } from '../js/core/vscode.bridge.js';
import { state } from '../js/core/state.manager.js';

export class ImportTab {
    constructor() {
        this.currentDir = '';
        this.selectedReportPath = '';
        this.hasLoadedOnce = false;
        this.pageSize = 50;
        this.treeViewMode = 'standard';
    }

    buildIconHtml(iconSpec, fallback = '📑') {
        const raw = (iconSpec || '').trim();
        if (!raw) return fallback;
        if (/^https?:\/\//i.test(raw) || raw.startsWith('data:image/')) {
            const safeUrl = raw.replace(/"/g, '&quot;');
            return `<img src="${safeUrl}" alt="report icon" style="width: 14px; height: 14px; object-fit: contain; vertical-align: middle;" />`;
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

    init() {
        const refreshBtn = document.getElementById('btn-import-refresh');
        const openDirBtn = document.getElementById('btn-import-open-dir');
        const dirInput = document.getElementById('importDestDir');

        refreshBtn?.addEventListener('click', () => {
            this.requestReportsList(dirInput?.value?.trim() || '');
        });

        openDirBtn?.addEventListener('click', () => {
            const target = dirInput?.value?.trim() || this.currentDir;
            if (target) {
                bridge.postMessage('openFinder', { path: target });
            }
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

        const dirInput = document.getElementById('importDestDir');
        if (dirInput && !dirInput.value.trim() && this.currentDir) {
            dirInput.value = this.currentDir;
        }
        this.syncHomeFieldHighlight(dirInput?.value || this.currentDir);

        const countBadge = document.getElementById('import-reports-count');
        const reports = Array.isArray(payload.reports) ? payload.reports : [];
        if (countBadge) {
            countBadge.textContent = `(${reports.length})`;
        }

        const listEl = document.getElementById('import-reports-list');
        if (!listEl) return;

        if (reports.length === 0) {
            listEl.innerHTML = `<div style="padding: 12px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 12px;">No <code>*-report.json</code> files found in:<br/><code>${this.escapeHtml(this.currentDir || '(unknown)')}</code></div>`;
            return;
        }

        listEl.innerHTML = reports.map((r) => {
            const isSelected = r.filePath === this.selectedReportPath;
            const sizeKb = (r.sizeBytes / 1024).toFixed(1);
            const iconHtml = this.buildIconHtml(r.reportIcon, '📑');
            return `
                <div class="import-report-item ${isSelected ? 'selected-row' : ''}"
                     data-path="${this.escapeAttr(r.filePath)}"
                     style="padding: 8px 10px; border-bottom: 1px solid var(--vscode-panel-border); cursor: pointer; display: flex; flex-direction: column; gap: 3px;">
                    <div style="font-weight: 600; font-size: 12px; word-break: break-all; display: flex; align-items: center; gap: 5px;">${iconHtml}<span>${this.escapeHtml(r.fileName)}</span></div>
                    <div style="font-size: 11px; color: var(--vscode-descriptionForeground); display: flex; justify-content: space-between;">
                        <span>🕒 ${this.escapeHtml(r.modifiedAt)}</span>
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

    renderReportDetail(payload) {
        const detailEl = document.getElementById('import-report-detail');
        if (!detailEl) return;

        if (payload.error) {
            detailEl.innerHTML = `<div style="padding: 16px; color: #f44336;">❌ ${this.escapeHtml(payload.error)}</div>`;
            return;
        }

        this.treeViewMode = payload.viewMode === 'extension' ? 'extension' : 'standard';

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
                    <span class="import-open-file" data-path="${this.escapeAttr(fp)}" style="color: var(--vscode-textLink-foreground); cursor: pointer; font-family: var(--vscode-font-family); font-size: 11px;">📄 ${this.escapeHtml(name)}</span>
                    <vscode-button appearance="icon" class="import-reveal-file" data-path="${this.escapeAttr(fp)}" style="height: 20px; width: 20px;" title="Reveal in OS Explorer">📂</vscode-button>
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
                        <div style="font-size: 14px; font-weight: 600;">📊 ${this.escapeHtml(payload.fileName || 'Export Report')}</div>
                        <div style="font-size: 11px; color: var(--vscode-descriptionForeground);">Timestamp: ${this.escapeHtml(report.timestamp || '-')} • Format: ${(config.format || 'yaml').toUpperCase()}</div>
                    </div>
                    <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                        <vscode-button id="btn-import-extract-workspace" appearance="primary" title="Extract exported files relatively into the current workspace">📥 Extract to Workspace</vscode-button>
                        <vscode-button id="btn-import-extract-folder" appearance="secondary" title="Choose a destination folder to extract exported files">📂 Extract to Folder...</vscode-button>
                        <vscode-button id="btn-import-open-raw" appearance="secondary">Open JSON</vscode-button>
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
                    <div><strong>Destination:</strong> <code>${this.escapeHtml(config.dest_dir || '-')}</code></div>
                    <div><strong>Limits:</strong> Max File: ${config.max_file_size_kb ?? '-'} KB • Max Chunk: ${config.max_output_size_kb ? config.max_output_size_kb + ' KB' : 'Unlimited'}</div>
                    ${activeAiFlags ? `<div style="margin-top: 2px;"><strong>Options:</strong> ${activeAiFlags}</div>` : ''}
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-tree">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-right"></span>
                            <span>🌲 Exported Tree View (Lazy Loaded by Folder)</span>
                        </div>
                    </div>
                    <div class="collapsible-block-content" style="display: none;">
                        ${treeSectionHtml}
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-files">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-right"></span>
                            <span>📂 Generated Export Files (${(generated.exports || []).length})</span>
                        </div>
                    </div>
                    <div class="collapsible-block-content" style="display: none;">
                        <div class="paths-list" style="max-height: 180px;">${exportFilesList}</div>
                    </div>
                </div>

                <div class="collapsible-block import-collapsible" id="import-block-metrics">
                    <div class="collapsible-block-header">
                        <div class="collapsible-title-group">
                            <span class="codicon codicon-chevron-right"></span>
                            <span>📈 Metrics by Extension</span>
                        </div>
                    </div>
                    <div class="collapsible-block-content" style="display: none;">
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
            </div>
        `;

        const sourcesTextarea = document.getElementById('import-sources-textarea');
        if (sourcesTextarea) {
            sourcesTextarea.value = sourcesText;
        }

        detailEl.querySelectorAll('.import-collapsible').forEach((block) => {
            const header = block.querySelector('.collapsible-block-header');
            const content = block.querySelector('.collapsible-block-content');
            const icon = block.querySelector('.collapsible-title-group .codicon');
            header?.addEventListener('click', () => {
                if (!content || !icon) return;
                const isClosed = content.style.display === 'none';
                content.style.display = isClosed ? 'block' : 'none';
                icon.className = isClosed ? 'codicon codicon-chevron-down' : 'codicon codicon-chevron-right';
            });
        });

        document.getElementById('btn-import-extract-workspace')?.addEventListener('click', () => {
            if (payload.reportPath) {
                bridge.postMessage('extractExportReport', { reportPath: payload.reportPath, mode: 'workspace' });
            }
        });
        document.getElementById('btn-import-extract-folder')?.addEventListener('click', () => {
            if (payload.reportPath) {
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