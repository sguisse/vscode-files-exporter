import { bridge } from '../../js/core/vscode.bridge.js';
import { state } from '../../js/core/state.manager.js';
import { escapeHtml, escapeAttr } from '../../js/core/dom-safe.js';

export class ImportReportsSidebar {
    constructor(onSelectReport) {
        this.onSelectReport = onSelectReport;
        this.currentDir = '';
        this.selectedReportPath = '';
        this.hasLoadedOnce = false;
        this.reports = [];
        this.sortDir = 'desc';
        this.searchQuery = '';
        this.pendingRemovals = new Set();
    }

    buildIconHtml(iconSpec, fallback = '<span class="codicon codicon-file-code"></span>') {
        const raw = (iconSpec || '').trim();
        if (!raw) return fallback;
        if (/^(https?:\/\/|data:image\/)/i.test(raw)) {
            const safeUrl = raw.replace(/"/g, '&quot;');
            return `<img src="${safeUrl}" alt="report icon" style="max-width: 20px; max-height: 20px; object-fit: contain; vertical-align: middle;" />`;
        }
        return `<span>${escapeHtml(raw)}</span>`;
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
            listEl.innerHTML = `<div style="padding: 12px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 12px;">No <code>*-report.json</code> files found in:<br/><code>${escapeHtml(this.currentDir || '(unknown)')}</code></div>`;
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
            listEl.innerHTML = `<div style="padding: 12px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 12px;">No configurations match "<strong>${escapeHtml(this.searchQuery)}</strong>".</div>`;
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
                     data-path="${escapeAttr(r.filePath)}"
                     style="position: relative; padding: 8px 34px 8px 10px; border-bottom: 1px solid var(--vscode-panel-border); cursor: pointer; display: flex; flex-direction: column; gap: 3px;">
                    <button type="button" class="import-report-delete" title="Move this export folder and its contents to Trash" aria-label="Remove export ${escapeAttr(r.fileName)}" ${this.pendingRemovals.has(r.filePath) ? 'disabled' : ''}><span class="codicon codicon-trash"></span></button>
                    <div class="${r.compressed ? 'import-report-compressed' : ''}" style="font-weight: 600; font-size: 12px; word-break: break-all; display: flex; align-items: center; gap: 6px;">${iconHtml}<span>${escapeHtml(r.fileName)}</span></div>
                    <div class="import-report-meta">
                        <span><span class="codicon codicon-history" style="font-size: 11px; vertical-align: middle;"></span> ${escapeHtml(r.modifiedAt)}</span>
                        <span>${sizeKb} KB</span>
                    </div>
                </div>
            `;
        }).join('');

        listEl.querySelectorAll('.import-report-item').forEach((item) => {
            item.querySelector('.import-report-delete')?.addEventListener('click', (event) => {
                event.stopPropagation();
                const filePath = item.getAttribute('data-path');
                if (!filePath || this.pendingRemovals.has(filePath)) return;
                this.pendingRemovals.add(filePath);
                event.currentTarget.disabled = true;
                bridge.postMessage('removeExportReport', { reportPath: filePath });
            });
            item.addEventListener('click', () => {
                const filePath = item.getAttribute('data-path');
                if (!filePath) return;
                this.selectedReportPath = filePath;
                listEl.querySelectorAll('.import-report-item').forEach((el) => el.classList.remove('selected-row'));
                item.classList.add('selected-row');
                this.onSelectReport?.(filePath);
            });
        });
    }

    handleRemovalResult({ reportPath, removedPaths }) {
        this.pendingRemovals.delete(reportPath);
        if (Array.isArray(removedPaths)) {
            this.reports = this.reports.filter(report => !removedPaths.includes(report.filePath));
            if (removedPaths.includes(this.selectedReportPath)) {
                this.selectedReportPath = '';
                this.onSelectReport?.('');
            }
        }
        this.renderSortedReportsItems();
    }
}