import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';
import { imageReferenceIcon, initImagePreviews } from '../../components/image-preview.component.js';
import {
    el,
    formatFileSize,
    formatRelativeAge,
    formatFileSourceLabel,
    savePersistedReferencesForRepo
} from '../../ai-chat-state.js';
import {
    bindReferenceCopyButtons,
    copySelectedReferenceTitles,
    referenceCopyButtonHtml,
    referenceTitle
} from './reference-copy.component.js';

const FILE_DRAG_TYPES = ['Files', 'resourceurls', 'codefiles', 'application/vnd.code.uri-list'];

export class ExternalFilesCardComponent {
    constructor(state, { getFileAttachStatus, getLatestExportAttachStatus, onSelectionChanged, onPasteImage } = {}) {
        this.state = state;
        this.getFileAttachStatus = getFileAttachStatus;
        this.getLatestExportAttachStatus = getLatestExportAttachStatus;
        this.onSelectionChanged = onSelectionChanged;
        this.onPasteImage = onPasteImage;
    }

    init() {
        initImagePreviews(el('ai-chat-ref-files-list'));
        el('btn-ai-chat-ref-files-toggle')?.addEventListener('click', () => {
            this.setCollapsed(!this.state.externalFilesCardCollapsed);
        });
        el('btn-ai-chat-ref-paste')?.addEventListener('click', () => {
            this.pasteFromClipboard();
        });
        el('btn-ai-chat-ref-inspect-files')?.addEventListener('click', () => {
            this.resolveLatestExport();
            this.inspectHealth();
        });
        el('btn-ai-chat-ref-add-disk')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPickExternalFiles');
        });
        el('btn-ai-chat-ref-quick-disk')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPickExternalFiles');
        });
        el('btn-ai-chat-ref-toggle-latest-export')?.addEventListener('click', () => {
            this.state.includeLatestExport = !this.state.includeLatestExport;
            savePersistedReferencesForRepo(this.state);
            if (this.state.includeLatestExport) {
                this.resolveLatestExport();
            }
            this.render();
            this.onSelectionChanged?.();
        });
        el('btn-ai-chat-ref-add-active')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'active-editor' });
        });
        el('btn-ai-chat-ref-add-open-tabs')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'open-tabs' });
        });
        el('btn-ai-chat-ref-add-git-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'git-diff' });
        });
        const findWithRag = () => {
            const prompt = ['ai-chat-context-text', 'ai-chat-expected-text'].map((id) => el(id)?.value || '').join('\n');
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'rag', prompt });
        };
        el('btn-ai-chat-ref-add-rag')?.addEventListener('click', findWithRag);
        el('btn-ai-chat-ref-files-rag')?.addEventListener('click', findWithRag);
        el('btn-ai-chat-ref-remove-missing-files')?.addEventListener('click', () => {
            this.removeMissing();
        });
        el('btn-ai-chat-ref-clean-broken')?.addEventListener('click', () => {
            this.removeMissing();
        });
        el('btn-ai-chat-copy-file-titles')?.addEventListener('click', () => {
            const lines = this.selectedReferenceTitles();
            if (lines.length) copySelectedReferenceTitles(lines, 'Selected External File titles');
        });
        el('btn-ai-chat-clear-files')?.addEventListener('click', () => {
            if (!this.state.includeLatestExport && this.state.externalFiles.length === 0) return;
            this.state.includeLatestExport = false;
            this.state.externalFiles = [];
            savePersistedReferencesForRepo(this.state);
            this.render();
            this.onSelectionChanged?.();
        });

        const card = el('ai-chat-ref-files-card');
        const dropzone = el('ai-chat-ref-files-dropzone');
        let dragDepth = 0;
        const setDragHighlight = (active) => {
            card?.classList.toggle('is-dragover', active);
            dropzone?.classList.toggle('is-dragover', active);
        };
        if (card) {
            card.addEventListener('dragenter', (e) => {
                e.preventDefault();
                dragDepth++;
                setDragHighlight(true);
            });
            card.addEventListener('dragover', (e) => {
                e.preventDefault();
                if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
            });
            card.addEventListener('dragleave', () => {
                dragDepth = Math.max(0, dragDepth - 1);
                if (dragDepth === 0) setDragHighlight(false);
            });
            card.addEventListener('drop', (e) => {
                e.preventDefault();
                dragDepth = 0;
                setDragHighlight(false);
                const files = Array.from(e.dataTransfer?.files || []);
                let rawItems = [];
                try {
                    rawItems = JSON.parse(e.dataTransfer?.getData('resourceurls') || '[]');
                } catch {
                    rawItems = [];
                }
                if (rawItems.length === 0) {
                    const text = e.dataTransfer?.getData('text/uri-list')
                        || (files.length ? '' : e.dataTransfer?.getData('text/plain')) || '';
                    rawItems = text.split(/\r?\n/).filter(Boolean);
                }
                files.forEach((f) => {
                    if (f.path) rawItems.push(f.path);
                });
                const fileNames = files.map((f) => f.name).filter(Boolean);
                if (rawItems.length > 0 || fileNames.length > 0) {
                    bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'drop', rawItems, fileNames });
                }
            });
        }
        // VS Code hands an OS file drag to the editor as soon as it reaches window, anywhere on the panel.
        const keepFileDrag = (e) => {
            const types = Array.from(e.dataTransfer?.types || []);
            if (!card?.getClientRects().length || !types.some((type) => FILE_DRAG_TYPES.includes(type))) return;
            e.preventDefault();
            e.stopPropagation();
            if (!card.contains(e.target)) e.dataTransfer.dropEffect = 'none';
        };
        ['dragenter', 'dragover', 'drop'].forEach((type) => document.addEventListener(type, keepFileDrag));
    }

    setCollapsed(collapsed) {
        this.state.externalFilesCardCollapsed = Boolean(collapsed);
        const card = el('ai-chat-ref-files-card');
        const body = el('ai-chat-ref-files-body');
        const btn = el('btn-ai-chat-ref-files-toggle');
        const chev = el('ai-chat-ref-files-chevron');
        if (card) card.classList.toggle('is-collapsed', this.state.externalFilesCardCollapsed);
        if (body) body.hidden = this.state.externalFilesCardCollapsed;
        if (btn) btn.setAttribute('aria-expanded', this.state.externalFilesCardCollapsed ? 'false' : 'true');
        if (chev) chev.className = this.state.externalFilesCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    }

    resolveLatestExport() {
        bridge.postMessage('aiChatResolveLatestExport', {});
    }

    inspectHealth() {
        if (this.state.externalFiles.length === 0) return;
        bridge.postMessage('aiChatInspectExternalFiles', {
            files: this.state.externalFiles.map((f) => ({
                path: f.path,
                label: f.label,
                source: f.source || 'disk'
            }))
        });
    }

    mergeFiles(incomingFiles) {
        const byPath = new Map(this.state.externalFiles.map((f) => [f.path, f]));
        const existingPaths = new Set(byPath.keys());
        const reattachedPaths = this.state.reattachedFilePaths || new Set();
        let added = 0;
        for (const raw of (incomingFiles || [])) {
            const p = String(raw?.path || '').trim();
            if (!p) continue;
            const prev = byPath.get(p);
            if (!prev) added++;
            if (existingPaths.has(p)) reattachedPaths.add(p);
            byPath.set(p, {
                path: p,
                label: String(raw?.label || p.split(/[\\/]/).pop() || p),
                displayPath: String(raw?.displayPath || prev?.displayPath || p),
                source: String(raw?.source || prev?.source || 'disk'),
                exists: raw?.exists !== false,
                isFile: raw?.isFile !== false,
                sizeBytes: Number(raw?.sizeBytes) || 0,
                mtimeMs: raw?.mtimeMs,
                isEmpty: Boolean(raw?.isEmpty),
                pendingInspection: false
            });
        }
        this.state.reattachedFilePaths = reattachedPaths;
        this.state.externalFiles = Array.from(byPath.values());
        savePersistedReferencesForRepo(this.state);
        this.render();
        this.onSelectionChanged?.();
        return added;
    }

    selectedReferenceTitles() {
        return this.state.externalFiles.map((f) => referenceTitle('file', f.label));
    }

    reattachFiles(filePaths) {
        for (const filePath of filePaths) {
            if (filePath) this.state.reattachedFilePaths.add(filePath);
        }
        this.render();
        this.onSelectionChanged?.();
    }

    removeFile(filePath) {
        const target = String(filePath || '');
        this.state.externalFiles = this.state.externalFiles.filter((f) => f.path !== target);
        savePersistedReferencesForRepo(this.state);
        this.render();
        this.onSelectionChanged?.();
    }

    removeMissing() {
        const before = this.state.externalFiles.length;
        this.state.externalFiles = this.state.externalFiles.filter((f) => f.pendingInspection || (f.exists && f.isFile));
        if (this.state.externalFiles.length !== before) {
            savePersistedReferencesForRepo(this.state);
            this.render();
            this.onSelectionChanged?.();
        }
    }

    triggerRefreshLatestExport() {
        if (this.state.isRefreshingExport) return;
        this.state.isRefreshingExport = true;
        this.render();
        bridge.postMessage('aiChatRefreshLatestExport', {});
    }

    async pasteFromClipboard() {
        if (this.state.isBusy) return;
        const image = await this.readClipboardImage();
        if (image) {
            this.onPasteImage?.(image);
            return;
        }
        bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'clipboard' });
    }

    async readClipboardImage() {
        try {
            const items = await navigator.clipboard.read();
            for (const item of items) {
                const type = item.types.find((t) => t.startsWith('image/'));
                if (type) {
                    return new File([await item.getType(type)], 'clipboard.png', { type });
                }
            }
        } catch {
            // Clipboard image access is optional here; files are checked on the host.
        }
        return null;
    }

    render() {
        const listEl = el('ai-chat-ref-files-list');
        const countEl = el('ai-chat-ref-files-count');
        const clearBtn = el('btn-ai-chat-clear-files');
        const toggleExportBtn = el('btn-ai-chat-ref-toggle-latest-export');
        const healthBar = el('ai-chat-ref-files-health');
        const healthText = el('ai-chat-ref-files-health-text');
        const cleanBtn = el('btn-ai-chat-ref-clean-broken');
        const removeMissingIconBtn = el('btn-ai-chat-ref-remove-missing-files');
        if (!listEl) return;

        const exportInfo = this.state.latestExportInfo;
        const exportFiles = Array.isArray(exportInfo?.files) ? exportInfo.files : [];
        const totalSelected = (this.state.includeLatestExport ? 1 : 0) + this.state.externalFiles.length;
        const missingFiles = this.state.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile));
        const emptyFiles = this.state.externalFiles.filter((f) => !f.pendingInspection && f.exists && f.isFile && f.isEmpty);
        const exportMissing = this.state.includeLatestExport && exportFiles.length === 0;
        const totalBytes = this.state.externalFiles.reduce((sum, f) => sum + ((f.exists && f.isFile) ? (Number(f.sizeBytes) || 0) : 0), 0)
            + (this.state.includeLatestExport ? (Number(exportInfo?.totalSizeBytes) || 0) : 0);

        if (countEl) {
            countEl.textContent = `${totalSelected} selected`;
            countEl.className = missingFiles.length > 0 || exportMissing
                ? 'ai-chat-pill ai-chat-pill-error'
                : (totalSelected > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle');
        }
        if (clearBtn) {
            clearBtn.disabled = totalSelected === 0;
        }
        const copyAllBtn = el('btn-ai-chat-copy-file-titles');
        if (copyAllBtn) {
            copyAllBtn.disabled = this.state.externalFiles.length === 0;
        }
        if (toggleExportBtn) {
            toggleExportBtn.classList.toggle('is-active', this.state.includeLatestExport);
            const exportTooltip = exportFiles.length > 0
                ? `Toggle Latest Export: ${exportFiles.map((f) => f.label).join(', ')} (${formatFileSize(exportInfo.totalSizeBytes)})`
                : 'Toggle dynamic Latest Export (auto) attachment';
            toggleExportBtn.setAttribute('data-tooltip', exportTooltip);
        }
        if (removeMissingIconBtn) {
            removeMissingIconBtn.hidden = missingFiles.length === 0;
        }
        if (healthBar && healthText) {
            if (totalSelected === 0) {
                healthBar.hidden = true;
            } else {
                const parts = [`${totalSelected} ref${totalSelected === 1 ? '' : 's'}`, formatFileSize(totalBytes)];
                if (missingFiles.length > 0) parts.push(`${missingFiles.length} missing`);
                if (exportMissing) parts.push('Latest Export missing');
                if (emptyFiles.length > 0) parts.push(`${emptyFiles.length} empty`);
                if (this.state.includeLatestExport && exportInfo?.isStale) parts.push('Export stale');
                healthText.textContent = parts.join(' • ');
                healthBar.className = `ai-chat-ref-health-bar${(missingFiles.length > 0 || exportMissing) ? ' is-error' : ((emptyFiles.length > 0 || (this.state.includeLatestExport && exportInfo?.isStale)) ? ' is-warn' : '')}`;
                healthBar.hidden = false;
                if (cleanBtn) {
                    cleanBtn.hidden = missingFiles.length === 0;
                }
            }
        }

        const htmlParts = [];
        if (this.state.includeLatestExport) {
            const isStale = Boolean(exportInfo?.isStale);
            const ageStr = formatRelativeAge(exportInfo?.latestMtimeMs);
            const previewNames = exportFiles.length === 1
                ? exportFiles[0].label
                : (exportFiles.length > 1 ? `${exportFiles.length} files (${exportFiles.slice(0, 2).map((f) => f.label).join(', ')}${exportFiles.length > 2 ? ', …' : ''})` : 'No export artifact found yet');
            const metaParts = [previewNames];
            if (exportFiles.length > 0) {
                metaParts.push(formatFileSize(exportInfo?.totalSizeBytes || 0));
                if (ageStr) metaParts.push(ageStr);
            }
            const badges = ['<span class="ai-chat-ref-mini-pill is-repo">Auto</span>'];
            if (exportMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="Run an export in the Export tab or click Refresh Export">Missing</span>');
            } else if (isStale) {
                badges.push(`<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="${escapeAttr(exportInfo?.staleReason || 'Workspace changed since last export')}">Stale</span>`);
            }
            const exportStatus = !exportMissing ? this.getLatestExportAttachStatus?.() : null;
            if (exportStatus) {
                badges.push(`<span class="ai-chat-ref-mini-pill ${exportStatus.cls}" data-tooltip="${escapeAttr(exportStatus.title)}">${escapeHtml(exportStatus.label)}</span>`);
            }
            const fullListTip = exportFiles.length > 0
                ? exportFiles.map((f) => `${f.displayPath} (${formatFileSize(f.sizeBytes)})`).join('\n')
                : (exportInfo?.destDir || 'Export directory');
            const refreshConfigName = String(exportInfo?.refreshConfigName || '').trim();
            const refreshTooltip = refreshConfigName
                ? `Re-run Export configuration:<br/><strong>${refreshConfigName}</strong><br/>and update Latest Export`
                : 'Re-run the last Export configuration and update Latest Export';
            const refreshAriaLabel = refreshConfigName
                ? `Refresh Export using configuration ${refreshConfigName}`
                : 'Refresh Export using the last Export configuration';
            htmlParts.push(`
                <div class="ai-chat-ref-row is-latest-export${exportMissing ? ' is-error' : ''}" data-latest-export-row="1">
                    <input type="checkbox" class="ai-chat-ref-row-check" checked tabindex="-1" aria-label="Include Latest Export (auto)" />
                    <div class="ai-chat-ref-row-main">
                        <div class="ai-chat-ref-row-top">
                            <span class="codicon codicon-zap"></span>
                            <span class="ai-chat-ref-row-title" title="${escapeAttr(fullListTip)}">Latest Export (auto)</span>
                            <span class="ai-chat-ref-row-badges">${badges.join('')}</span>
                        </div>
                        <div class="ai-chat-ref-row-meta">
                            <span title="${escapeAttr(fullListTip)}">${escapeHtml(metaParts.join(' • '))}</span>
                        </div>
                    </div>
                    <div class="ai-chat-ref-row-actions">
                        <button type="button" id="btn-ai-chat-ref-refresh-export" class="ai-chat-ref-sync-btn${isStale || exportMissing ? ' is-warn' : ''}" ${this.state.isRefreshingExport ? 'disabled' : ''} aria-label="${escapeAttr(refreshAriaLabel)}" data-tooltip="${escapeAttr(refreshTooltip)}">
                            <span class="codicon codicon-sync${this.state.isRefreshingExport ? ' spin-anim' : ''}"></span>
                            <span>${this.state.isRefreshingExport ? 'Exporting…' : 'Refresh Export'}</span>
                        </button>
                    </div>
                </div>
            `);
        }

        for (const f of this.state.externalFiles) {
            const isMissing = !f.pendingInspection && (!f.exists || !f.isFile);
            const isEmpty = !f.pendingInspection && f.exists && f.isFile && f.isEmpty;
            const metaParts = [f.displayPath || f.path];
            if (f.pendingInspection) {
                metaParts.push('checking…');
            } else if (!isMissing) {
                metaParts.push(formatFileSize(f.sizeBytes));
            }
            const badges = [`<span class="ai-chat-ref-mini-pill">${escapeHtml(formatFileSourceLabel(f.source))}</span>`];
            if (isMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="File not found on disk">Missing</span>');
            } else if (isEmpty) {
                badges.push('<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="File exists but is empty (0 bytes)">Empty</span>');
            }
            const fileStatus = (!isMissing && !f.pendingInspection) ? this.getFileAttachStatus?.(f) : null;
            if (fileStatus) {
                badges.push(`<span class="ai-chat-ref-mini-pill ${fileStatus.cls}" data-tooltip="${escapeAttr(fileStatus.title)}">${escapeHtml(fileStatus.label)}</span>`);
            }
            htmlParts.push(`
                <div class="ai-chat-ref-row${isMissing ? ' is-error' : ''}" data-file-path="${escapeAttr(f.path)}">
                    ${imageReferenceIcon(f, isMissing)}
                    <div class="ai-chat-ref-row-main">
                        <div class="ai-chat-ref-row-top">
                            <span class="ai-chat-ref-row-title" title="${escapeAttr(f.path)}">${escapeHtml(f.label)}</span>
                            <span class="ai-chat-ref-row-badges">${badges.join('')}</span>
                        </div>
                        <div class="ai-chat-ref-row-meta">
                            <span title="${escapeAttr(f.path)}">${escapeHtml(metaParts.join(' • '))}</span>
                        </div>
                    </div>
                    <div class="ai-chat-ref-row-actions">
                        ${isMissing ? `<button type="button" class="ai-chat-ref-icon-btn" data-replace-file-path="${escapeAttr(f.path)}" title="Replace missing file"><span class="codicon codicon-replace"></span></button>` : `<button type="button" class="ai-chat-ref-icon-btn" data-reattach-file-path="${escapeAttr(f.path)}" title="Force file to be reattached on next send" aria-label="Force reattach ${escapeAttr(f.label)}"><span class="codicon codicon-refresh"></span></button><button type="button" class="ai-chat-ref-icon-btn" data-open-file-path="${escapeAttr(f.path)}" title="Open file in VS Code"><span class="codicon codicon-go-to-file"></span></button>`}
                        <button type="button" class="ai-chat-ref-icon-btn is-danger" data-delete-file-path="${escapeAttr(f.path)}" title="Remove file reference"><span class="codicon codicon-close"></span></button>
                        ${referenceCopyButtonHtml('file', f.label)}
                    </div>
                </div>
            `);
        }

        if (htmlParts.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No external files attached. Toggle <strong>+ Latest Export</strong>, add workspace/disk files, or drop files below.</div>';
            return;
        }

        listEl.innerHTML = htmlParts.join('');
        bindReferenceCopyButtons(listEl);
        el('btn-ai-chat-ref-refresh-export')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.triggerRefreshLatestExport();
        });
        listEl.querySelector('[data-latest-export-row]')?.addEventListener('click', (e) => {
            if (e.target.closest('#btn-ai-chat-ref-refresh-export')) return;
            this.state.includeLatestExport = false;
            savePersistedReferencesForRepo(this.state);
            this.render();
            this.onSelectionChanged?.();
        });
        listEl.querySelectorAll('[data-reattach-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.state.reattachedFilePaths.add(btn.dataset.reattachFilePath);
                this.render();
                this.onSelectionChanged?.();
            });
        });
        listEl.querySelectorAll('[data-open-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bridge.postMessage('aiChatOpenExternalFile', { path: btn.dataset.openFilePath });
            });
        });
        listEl.querySelectorAll('[data-replace-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bridge.postMessage('aiChatReplaceExternalFile', { oldPath: btn.dataset.replaceFilePath });
            });
        });
        listEl.querySelectorAll('[data-delete-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.removeFile(btn.dataset.deleteFilePath);
            });
        });
    }
}
