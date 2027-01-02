import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';
import {
    el,
    normalizeNotebookKey,
    normalizeNotebookSortMode,
    getNotebookSortMetaLabel,
    parseNotebookDateMs,
    compareNullableSortNumbers,
    savePersistedReferencesForRepo
} from '../../ai-chat-state.js';
import {
    bindReferenceCopyButtons,
    copySelectedReferenceTitles,
    referenceCopyButtonHtml,
    referenceTitle
} from './reference-copy.component.js';

export class NotebooksCardComponent {
    constructor(state, { getNotebookAttachStatus, onFetchNotebooks, onSelectionChanged } = {}) {
        this.state = state;
        this.getNotebookAttachStatus = getNotebookAttachStatus;
        this.onFetchNotebooks = onFetchNotebooks;
        this.onSelectionChanged = onSelectionChanged;
        this.supportsNotebooks = true;
        this.collapsedBeforeDisable = undefined;
    }

    init() {
        el('btn-ai-chat-ref-notebooks-toggle')?.addEventListener('click', () => {
            this.setCollapsed(!this.state.notebooksCardCollapsed);
        });
        el('btn-ai-chat-fetch-notebooks')?.addEventListener('click', () => {
            if (!this.supportsNotebooks) return;
            this.onFetchNotebooks?.();
        });
        el('btn-ai-chat-open-notebooks-yaml')?.addEventListener('click', () => {
            if (!this.supportsNotebooks) return;
            bridge.postMessage('aiChatOpenNotebooksConfig');
        });
        el('btn-ai-chat-clear-notebooks')?.addEventListener('click', () => {
            if (!this.supportsNotebooks) return;
            if (this.state.selectedNotebookIds.length === 0) return;
            this.state.selectedNotebookIds = [];
            savePersistedReferencesForRepo(this.state);
            this.render();
            this.onSelectionChanged?.();
        });
        el('btn-ai-chat-copy-notebook-titles')?.addEventListener('click', () => {
            if (!this.supportsNotebooks) return;
            const lines = this.selectedReferenceTitles();
            if (lines.length) copySelectedReferenceTitles(lines, 'Selected Notebook titles');
        });
        el('ai-chat-ref-notebooks-search')?.addEventListener('input', (e) => {
            if (!this.supportsNotebooks) return;
            this.state.notebookSearchQuery = String(e.target?.value || '');
            this.render();
        });
        el('ai-chat-ref-notebooks-sort')?.addEventListener('change', (e) => {
            if (!this.supportsNotebooks) return;
            this.state.notebookSortMode = normalizeNotebookSortMode(e.target?.value);
            savePersistedReferencesForRepo(this.state);
            this.render();
        });
    }

    applyCapabilities(capabilities) {
        const prevSupported = this.supportsNotebooks;
        const supported = capabilities ? Boolean(capabilities.supportsNotebooks) : false;
        this.supportsNotebooks = supported;
        const card = el('ai-chat-ref-notebooks-card');
        const fetchBtn = el('btn-ai-chat-fetch-notebooks');
        const openYamlBtn = el('btn-ai-chat-open-notebooks-yaml');
        const searchEl = el('ai-chat-ref-notebooks-search');
        const sortEl = el('ai-chat-ref-notebooks-sort');
        if (card) {
            card.classList.toggle('is-unsupported', !supported);
            card.setAttribute('aria-disabled', supported ? 'false' : 'true');
        }
        if (fetchBtn) {
            fetchBtn.disabled = this.state.isBusy || !supported;
        }
        if (openYamlBtn) {
            openYamlBtn.disabled = !supported;
        }
        if (searchEl) {
            searchEl.disabled = !supported;
        }
        if (sortEl) {
            sortEl.disabled = !supported;
        }
        if (!supported) {
            if (prevSupported) {
                this.collapsedBeforeDisable = Boolean(this.state.notebooksCardCollapsed);
            }
            this.setCollapsed(true);
        } else if (!prevSupported && typeof this.collapsedBeforeDisable === 'boolean') {
            this.setCollapsed(this.collapsedBeforeDisable);
            this.collapsedBeforeDisable = undefined;
        }
        this.render();
    }

    setCollapsed(collapsed) {
        this.state.notebooksCardCollapsed = Boolean(collapsed);
        const card = el('ai-chat-ref-notebooks-card');
        const body = el('ai-chat-ref-notebooks-body');
        const btn = el('btn-ai-chat-ref-notebooks-toggle');
        const chev = el('ai-chat-ref-notebooks-chevron');
        if (card) card.classList.toggle('is-collapsed', this.state.notebooksCardCollapsed);
        if (body) body.hidden = this.state.notebooksCardCollapsed;
        if (btn) btn.setAttribute('aria-expanded', this.state.notebooksCardCollapsed ? 'false' : 'true');
        if (chev) chev.className = this.state.notebooksCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    }

    syncSortControl() {
        const sortEl = el('ai-chat-ref-notebooks-sort');
        if (sortEl) {
            sortEl.value = normalizeNotebookSortMode(this.state.notebookSortMode);
        }
    }

    sortNotebooksAlpha(list) {
        return [...(list || [])].sort((a, b) => {
            const keyA = normalizeNotebookKey(a.title);
            const keyB = normalizeNotebookKey(b.title);
            const cmp = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
            if (cmp !== 0) return cmp;
            return String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
        });
    }

    sortNotebooksByMode(list, mode = this.state.notebookSortMode) {
        const normalized = normalizeNotebookSortMode(mode);
        if (normalized === 'alpha-asc') {
            return this.sortNotebooksAlpha(list);
        }
        if (normalized === 'alpha-desc') {
            return this.sortNotebooksAlpha(list).reverse();
        }
        const compareAlpha = (a, b) => {
            const cmp = normalizeNotebookKey(a.title).localeCompare(normalizeNotebookKey(b.title), undefined, { numeric: true, sensitivity: 'base' });
            return cmp !== 0 ? cmp : String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
        };
        if (normalized === 'created-desc' || normalized === 'created-asc') {
            const desc = normalized === 'created-desc';
            return [...(list || [])].sort((a, b) => {
                const cmp = compareNullableSortNumbers(parseNotebookDateMs(a.createdLabel), parseNotebookDateMs(b.createdLabel), desc);
                return cmp !== 0 ? cmp : compareAlpha(a, b);
            });
        }
        const desc = normalized === 'modified-desc';
        return [...(list || [])].sort((a, b) => {
            const modA = parseNotebookDateMs(a.lastModifiedAt) ?? parseNotebookDateMs(a.updatedLabel);
            const modB = parseNotebookDateMs(b.lastModifiedAt) ?? parseNotebookDateMs(b.updatedLabel);
            const modCmp = compareNullableSortNumbers(modA, modB, desc);
            if (modCmp !== 0) return modCmp;
            const rankA = (typeof a.recentOrder === 'number' && Number.isFinite(a.recentOrder) && a.recentOrder > 0) ? a.recentOrder : null;
            const rankB = (typeof b.recentOrder === 'number' && Number.isFinite(b.recentOrder) && b.recentOrder > 0) ? b.recentOrder : null;
            const rankCmp = compareNullableSortNumbers(rankA, rankB, !desc);
            if (rankCmp !== 0) return rankCmp;
            const createdCmp = compareNullableSortNumbers(parseNotebookDateMs(a.createdLabel), parseNotebookDateMs(b.createdLabel), desc);
            return createdCmp !== 0 ? createdCmp : compareAlpha(a, b);
        });
    }

    getNotebooksForCurrentTarget() {
        if (!this.supportsNotebooks) {
            return [];
        }
        const targetId = el('ai-chat-target-select')?.value || this.state.bundle?.targetsDoc?.defaultTargetId || 'google-gemini';
        const targets = this.state.bundle?.notebooksDoc?.targets || [];
        const targetCfg = targets.find((t) => t.targetId === targetId);
        return this.sortNotebooksByMode(targetCfg?.notebooks || [], this.state.notebookSortMode);
    }

    tokenizeRepoMatcher(text) {
        return normalizeNotebookKey(text)
            .split(/[^a-z0-9]+/)
            .map((tok) => (tok.length > 3 && tok.endsWith('s') ? tok.slice(0, -1) : tok))
            .filter((tok) => tok.length >= 2);
    }

    isCurrentRepoNotebook(notebook) {
        if (!this.state.currentRepo || this.state.currentRepo === 'no-workspace' || !notebook) {
            return false;
        }
        const repoTokens = this.tokenizeRepoMatcher(this.state.currentRepo);
        if (repoTokens.length === 0) return false;
        const candidateText = `${notebook.title || ''} ${notebook.alias || ''} ${notebook.id || ''}`;
        const nbTokens = new Set(this.tokenizeRepoMatcher(candidateText));
        if (repoTokens.every((t) => nbTokens.has(t))) {
            return true;
        }
        const coreTitle = String(notebook.title || '').replace(/\s*[-–—]\s*codebase\s*sync.*$/i, '');
        const coreTokens = this.tokenizeRepoMatcher(coreTitle);
        const repoSet = new Set(repoTokens);
        return coreTokens.length >= 2 && coreTokens.every((t) => repoSet.has(t));
    }

    computeNotebookFreshness(notebook) {
        const timestamps = this.state.repoGitInfo?.recentCommitTimestampsMs || [];
        if (!notebook || timestamps.length === 0) {
            return { commitsBehind: 0, isBehind: false };
        }
        const parsedMs = parseNotebookDateMs(notebook.lastModifiedAt)
            ?? parseNotebookDateMs(notebook.updatedLabel)
            ?? parseNotebookDateMs(notebook.createdLabel);
        if (parsedMs === null || !Number.isFinite(parsedMs)) {
            return { commitsBehind: 0, isBehind: false };
        }
        const endOfDayMs = parsedMs + (24 * 60 * 60 * 1000) - 1;
        const commitsBehind = timestamps.filter((ts) => ts > endOfDayMs).length;
        return { commitsBehind, isBehind: commitsBehind > 0 };
    }

    triggerRepoNotebookSync() {
        const panels = document.getElementById('main-mode-panels');
        if (panels) {
            panels.setAttribute('activeid', 'tab-main-export');
        }
        document.getElementById('tab-main-export')?.click();
        const openNbBtn = document.getElementById('openNotebook');
        if (openNbBtn && !openNbBtn.classList.contains('is-disabled')) {
            setTimeout(() => openNbBtn.click(), 60);
        } else {
            bridge.postMessage('showNotification', {
                type: 'info',
                text: 'Configure a Notebook ID in the Export tab to run Notebook Auto Sync for this repository.'
            });
        }
    }

    toggleSelection(notebookId) {
        if (!this.supportsNotebooks) return;
        const id = String(notebookId || '').trim();
        if (!id) return;
        if (this.state.selectedNotebookIds.includes(id)) {
            this.state.selectedNotebookIds = this.state.selectedNotebookIds.filter((item) => item !== id);
        } else {
            this.state.selectedNotebookIds = [...this.state.selectedNotebookIds, id];
        }
        savePersistedReferencesForRepo(this.state);
        this.render();
        this.onSelectionChanged?.();
    }

    // Selected notebooks in display order, then selected ids no longer on the target.
    getSelectedItems(allNotebooks) {
        const byId = new Map(allNotebooks.map((nb) => [nb.id, nb]));
        const selectedSet = new Set(this.state.selectedNotebookIds);
        const selectedPresent = allNotebooks.filter((nb) => selectedSet.has(nb.id));
        const missingSelected = this.state.selectedNotebookIds
            .filter((id) => !byId.has(id))
            .map((id) => ({ id, title: id, missingOnTarget: true }));
        return [...selectedPresent, ...missingSelected];
    }

    selectedReferenceTitles() {
        return this.getSelectedItems(this.getNotebooksForCurrentTarget())
            .map((nb) => referenceTitle('notebook', nb.title));
    }

    render() {
        const listEl = el('ai-chat-ref-notebooks-list');
        const countEl = el('ai-chat-ref-notebooks-count');
        const metaEl = el('ai-chat-ref-notebooks-meta');
        const clearBtn = el('btn-ai-chat-clear-notebooks');
        if (!listEl) return;

        if (!this.supportsNotebooks) {
            if (countEl) {
                countEl.textContent = 'Google Gemini only';
                countEl.className = 'ai-chat-pill ai-chat-pill-muted';
            }
            if (metaEl) {
                metaEl.textContent = 'Disabled — select Google Gemini (Web Chat)';
            }
            if (clearBtn) {
                clearBtn.disabled = true;
            }
            listEl.innerHTML = '<div class="ai-chat-empty-hint">Notebooks are only enabled and used when <strong>Google Gemini</strong> (Web Chat) is selected. For other targets, attach <strong>External Files</strong> or <strong>+ Latest Export</strong> below.</div>';
            return;
        }

        const allNotebooks = this.getNotebooksForCurrentTarget();
        const selectedSet = new Set(this.state.selectedNotebookIds);
        const queryNorm = normalizeNotebookKey(this.state.notebookSearchQuery);

        const matchesQuery = (nb) => {
            if (!queryNorm) return true;
            const hay = normalizeNotebookKey(
                `${nb.title || ''} ${nb.alias || ''} ${nb.createdLabel || ''} ${(nb.tags || []).join(' ')} ${nb.id || ''}`
            );
            return hay.includes(queryNorm);
        };

        const selectedItems = this.getSelectedItems(allNotebooks);
        const unselectedItems = allNotebooks.filter((nb) => !selectedSet.has(nb.id) && matchesQuery(nb));
        const copyAllBtn = el('btn-ai-chat-copy-notebook-titles');
        if (copyAllBtn) copyAllBtn.disabled = selectedItems.length === 0;

        if (countEl) {
            countEl.textContent = `${selectedItems.length} selected`;
            countEl.className = selectedItems.length > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle';
        }
        const sortEl = el('ai-chat-ref-notebooks-sort');
        if (sortEl && sortEl.value !== this.state.notebookSortMode) {
            sortEl.value = this.state.notebookSortMode;
        }
        if (metaEl) {
            metaEl.textContent = `${allNotebooks.length} cached • ${getNotebookSortMetaLabel(this.state.notebookSortMode)}`;
        }
        if (clearBtn) {
            clearBtn.disabled = selectedItems.length === 0;
        }

        if (allNotebooks.length === 0 && selectedItems.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No cached notebooks yet. Click the cloud-download icon above to sync from Gemini and review notebooks.yaml in VS Code Diff.</div>';
            return;
        }

        const renderRow = (nb, isSelected) => {
            const isMissing = Boolean(nb.missingOnTarget);
            const isCurrentRepo = !isMissing && this.isCurrentRepoNotebook(nb);
            const freshness = isCurrentRepo ? this.computeNotebookFreshness(nb) : { commitsBehind: 0, isBehind: false };
            const unmatchedWhileSearching = isSelected && Boolean(queryNorm) && !matchesQuery(nb);
            const rowClasses = [
                'ai-chat-ref-row',
                isSelected ? 'is-selected' : '',
                unmatchedWhileSearching ? 'is-unmatched-selected' : '',
                isMissing ? 'is-missing' : ''
            ].filter(Boolean).join(' ');

            const metaParts = [];
            if (typeof nb.sourcesCount === 'number') {
                metaParts.push(`${nb.sourcesCount} source${nb.sourcesCount === 1 ? '' : 's'}`);
            }
            if (nb.createdLabel) {
                metaParts.push(nb.createdLabel);
            }
            if (nb.updatedLabel) {
                metaParts.push(nb.updatedLabel);
            } else if (nb.lastModifiedAt) {
                const modMs = parseNotebookDateMs(nb.lastModifiedAt);
                if (modMs !== null) {
                    metaParts.push(`Modified ${new Date(modMs).toISOString().slice(0, 10)}`);
                }
            } else if (
                (this.state.notebookSortMode === 'modified-desc' || this.state.notebookSortMode === 'modified-asc')
                && typeof nb.recentOrder === 'number'
                && nb.recentOrder > 0
            ) {
                metaParts.push(`Recent #${nb.recentOrder}`);
            }
            if (nb.alias) {
                metaParts.push(`Alias: ${nb.alias}`);
            }

            const badges = [];
            if (isCurrentRepo) {
                badges.push('<span class="ai-chat-ref-mini-pill is-repo" data-tooltip="Matches active VS Code repository">Current Repo</span>');
            }
            if (freshness.isBehind) {
                const lbl = freshness.commitsBehind >= 50 ? '50+ commits' : `${freshness.commitsBehind} commit${freshness.commitsBehind === 1 ? '' : 's'}`;
                badges.push(`<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="Local Git HEAD has newer commits than this notebook date">Behind HEAD (${escapeHtml(lbl)})</span>`);
            }
            if (isMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="Not found in current notebooks.yaml">Missing on Gemini</span>');
            }
            const nbStatus = (isSelected && !isMissing) ? this.getNotebookAttachStatus?.(nb.id) : null;
            if (nbStatus) {
                badges.push(`<span class="ai-chat-ref-mini-pill ${nbStatus.cls}" data-tooltip="${escapeAttr(nbStatus.title)}">${escapeHtml(nbStatus.label)}</span>`);
            }

            const syncBtn = isCurrentRepo
                ? '<button type="button" class="ai-chat-ref-sync-btn" data-tooltip="Open Notebook Auto Sync in Export tab"><span class="codicon codicon-sync"></span><span>Sync Notebook</span></button>'
                : '';

            return `
                <div class="${rowClasses}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-notebook-id="${escapeAttr(nb.id)}">
                    <input type="checkbox" class="ai-chat-ref-row-check" ${isSelected ? 'checked' : ''} tabindex="-1" aria-label="Select ${escapeAttr(nb.title)}" />
                    <div class="ai-chat-ref-row-main">
                        <div class="ai-chat-ref-row-top">
                            <span class="ai-chat-ref-row-title" title="${escapeAttr(nb.title)}">${escapeHtml(nb.title)}</span>
                            ${badges.length > 0 ? `<span class="ai-chat-ref-row-badges">${badges.join('')}</span>` : ''}
                        </div>
                        <div class="ai-chat-ref-row-meta">
                            <span>${escapeHtml(metaParts.join(' • ') || (isMissing ? 'Previously selected notebook' : 'Cached notebook'))}</span>
                        </div>
                    </div>
                    <div class="ai-chat-ref-row-actions">${syncBtn}${referenceCopyButtonHtml('notebook', nb.title)}</div>
                </div>
            `;
        };

        const htmlParts = [];
        if (selectedItems.length > 0) {
            htmlParts.push(...selectedItems.map((nb) => renderRow(nb, true)));
            htmlParts.push(`<div class="ai-chat-ref-divider">Selected (${selectedItems.length}) above</div>`);
        }
        if (unselectedItems.length > 0) {
            htmlParts.push(...unselectedItems.map((nb) => renderRow(nb, false)));
        } else if (queryNorm) {
            htmlParts.push('<div class="ai-chat-empty-hint">No other notebooks match your search.</div>');
        }

        listEl.innerHTML = htmlParts.join('');
        bindReferenceCopyButtons(listEl);
        listEl.querySelectorAll('.ai-chat-ref-row').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.ai-chat-ref-sync-btn')) {
                    return;
                }
                this.toggleSelection(row.dataset.notebookId);
            });
        });
        listEl.querySelectorAll('.ai-chat-ref-sync-btn').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.triggerRepoNotebookSync();
            });
        });
    }
}
