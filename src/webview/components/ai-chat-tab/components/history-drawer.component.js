import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el } from '../ai-chat-state.js';
import { initHistoryVerticalSplit } from './split-resizers.component.js';

const HISTORY_PREFS_KEY = 'vfe.aiChat.historyPrefs.v1';
const DEFAULT_SORT_RULES = [{ col: 'timestamp', dir: 'desc' }];

const SORT_COLUMNS = {
    timestamp: { label: 'Time', defaultDir: 'desc' },
    session: { label: 'Session', defaultDir: 'asc' },
    target: { label: 'Provider / Model', defaultDir: 'asc' },
    status: { label: 'Status', defaultDir: 'asc' },
    repo: { label: 'Repo', defaultDir: 'asc' },
    prompt: { label: 'Prompt / Commit', defaultDir: 'asc' }
};

const STATUS_RANK = {
    committed: 1,
    validated: 2,
    received: 3,
    copied: 4,
    sent: 5,
    error: 6
};

const STATUS_ICONS = {
    committed: 'codicon-git-commit',
    validated: 'codicon-pass',
    received: 'codicon-check',
    copied: 'codicon-copy',
    sent: 'codicon-send',
    error: 'codicon-error'
};

const CATEGORY_META = {
    'web-chat': { label: 'Web', icon: 'codicon-globe', cls: 'is-cat-web-chat' },
    sdk: { label: 'SDK', icon: 'codicon-plug', cls: 'is-cat-sdk' },
    local: { label: 'Local', icon: 'codicon-server-environment', cls: 'is-cat-local' }
};

export class HistoryDrawerComponent {
    constructor(state, { onRestoreEntry, onRateEntry, onForkEntry } = {}) {
        this.state = state;
        this.onRestoreEntry = onRestoreEntry;
        this.onRateEntry = onRateEntry;
        this.onForkEntry = onForkEntry;
        this.lastEntries = [];
        this.groupBySession = false;
        this.sortRules = DEFAULT_SORT_RULES.map((r) => ({ ...r }));
        this.collapsedGroups = new Set();
        this.lastGroupKeys = [];
        this.loadPreferences();
    }

    init() {
        const triggerSearch = () => this.search();
        el('btn-ai-chat-history-search')?.addEventListener('click', triggerSearch);
        ['ai-chat-history-query', 'ai-chat-history-session'].forEach((id) => {
            el(id)?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerSearch();
                }
            });
        });
        ['ai-chat-history-date', 'ai-chat-history-time-from', 'ai-chat-history-time-to', 'ai-chat-history-repo'].forEach((id) => {
            el(id)?.addEventListener('change', triggerSearch);
        });
        el('ai-chat-history-status')?.addEventListener('change', () => {
            this.renderCurrent();
        });
        el('ai-chat-history-rating')?.addEventListener('change', () => {
            this.renderCurrent();
            triggerSearch();
        });
        el('ai-chat-history-forked-only')?.addEventListener('change', () => {
            this.renderCurrent();
            triggerSearch();
        });
        el('btn-ai-chat-history-group-session')?.addEventListener('click', () => {
            this.groupBySession = !this.groupBySession;
            this.savePreferences();
            this.syncViewControls();
            this.renderCurrent();
        });
        el('btn-ai-chat-history-expand-all')?.addEventListener('click', () => {
            this.collapsedGroups.clear();
            this.renderCurrent();
        });
        el('btn-ai-chat-history-collapse-all')?.addEventListener('click', () => {
            this.lastGroupKeys.forEach((key) => this.collapsedGroups.add(key));
            this.renderCurrent();
        });
        el('ai-chat-history-sort-add')?.addEventListener('change', (e) => {
            const col = String(e.target?.value || '').trim();
            if (e.target) {
                e.target.value = '';
            }
            if (!col || !SORT_COLUMNS[col]) return;
            this.addOrToggleSortRule(col, true);
        });
        el('btn-ai-chat-history-sort-reset')?.addEventListener('click', () => {
            this.sortRules = DEFAULT_SORT_RULES.map((r) => ({ ...r }));
            this.savePreferences();
            this.syncViewControls();
            this.renderCurrent();
        });
        el('ai-chat-history-col-header')?.querySelectorAll('.ai-chat-history-col-btn').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                const col = btn.dataset.sortCol;
                if (!col || !SORT_COLUMNS[col]) return;
                this.addOrToggleSortRule(col, Boolean(e.shiftKey));
            });
        });
        el('btn-ai-chat-history-open-file')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'history' });
        });
        el('btn-ai-chat-history-clear')?.addEventListener('click', () => {
            bridge.postMessage('aiChatClearHistory');
        });
        el('btn-ai-chat-history-close')?.addEventListener('click', () => {
            this.setOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const panel = el('ai-chat-history-panel');
            if (!panel || panel.hidden) return;
            if (document.querySelector('dialog[open]')) return;
            this.setOpen(false);
        });
        document.addEventListener('click', (e) => {
            const panel = el('ai-chat-history-panel');
            if (!panel || panel.hidden) return;
            const target = e.target;
            if (!(target instanceof Node)) return;
            if (!target.isConnected) return;
            if (panel.contains(target)) return;
            const toggleBtn = el('btn-ai-chat-toggle-history');
            if (toggleBtn && toggleBtn.contains(target)) return;
            if (target.closest?.('.ai-chat-hist-delete, .ai-chat-hist-open-url, .ai-chat-hist-copy-prompt, .ai-chat-hist-like, .ai-chat-hist-dislike, .ai-chat-hist-fork, .ai-chat-sort-chip-toggle, .ai-chat-sort-chip-remove')) return;
            this.setOpen(false);
        });
        this.syncViewControls();
        initHistoryVerticalSplit();
    }

    collectFilter() {
        const repoChoice = el('ai-chat-history-repo')?.value || 'current';
        return {
            query: el('ai-chat-history-query')?.value || '',
            sessionName: el('ai-chat-history-session')?.value || '',
            date: el('ai-chat-history-date')?.value || '',
            timeFrom: el('ai-chat-history-time-from')?.value || '',
            timeTo: el('ai-chat-history-time-to')?.value || '',
            repo: repoChoice === 'all' ? 'all' : this.state.currentRepo,
            rating: el('ai-chat-history-rating')?.value || 'all',
            forkedOnly: Boolean(el('ai-chat-history-forked-only')?.checked),
            limit: 150
        };
    }

    isOpen() {
        const panel = el('ai-chat-history-panel');
        return Boolean(panel && !panel.hidden);
    }

    toggle() {
        const panel = el('ai-chat-history-panel');
        if (!panel) return;
        this.setOpen(panel.hidden);
    }

    setOpen(open) {
        const panel = el('ai-chat-history-panel');
        const btn = el('btn-ai-chat-toggle-history');
        const isOpen = Boolean(open);
        if (panel) {
            panel.hidden = !isOpen;
        }
        if (btn) {
            btn.classList.toggle('active', isOpen);
            btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');
            btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
        }
        if (isOpen) {
            this.search();
        }
    }

    search() {
        bridge.postMessage('aiChatSearchHistory', { filter: this.collectFilter() });
    }

    searchIfOpen() {
        if (this.isOpen()) {
            this.search();
        }
    }

    loadPreferences() {
        try {
            const raw = window.localStorage?.getItem(HISTORY_PREFS_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (typeof parsed?.groupBySession === 'boolean') {
                this.groupBySession = parsed.groupBySession;
            }
            if (Array.isArray(parsed?.sortRules)) {
                const valid = parsed.sortRules
                    .filter((r) => r && SORT_COLUMNS[r.col] && (r.dir === 'asc' || r.dir === 'desc'))
                    .map((r) => ({ col: r.col, dir: r.dir }));
                if (valid.length > 0) {
                    this.sortRules = valid;
                }
            }
        } catch {
            // ignore storage errors
        }
    }

    savePreferences() {
        try {
            window.localStorage?.setItem(HISTORY_PREFS_KEY, JSON.stringify({
                groupBySession: this.groupBySession,
                sortRules: this.sortRules
            }));
        } catch {
            // ignore storage errors
        }
    }

    isDefaultSort() {
        return this.sortRules.length === 1
            && this.sortRules[0].col === 'timestamp'
            && this.sortRules[0].dir === 'desc';
    }

    addOrToggleSortRule(col, appendMulti) {
        const existingIdx = this.sortRules.findIndex((r) => r.col === col);
        if (appendMulti) {
            if (existingIdx >= 0) {
                const cur = this.sortRules[existingIdx];
                this.sortRules[existingIdx] = { col, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
            } else {
                this.sortRules.push({ col, dir: SORT_COLUMNS[col].defaultDir });
            }
        } else if (this.sortRules.length === 1 && existingIdx === 0) {
            const cur = this.sortRules[0];
            this.sortRules = [{ col, dir: cur.dir === 'asc' ? 'desc' : 'asc' }];
        } else {
            const nextDir = existingIdx === 0
                ? (this.sortRules[0].dir === 'asc' ? 'desc' : 'asc')
                : SORT_COLUMNS[col].defaultDir;
            this.sortRules = [{ col, dir: nextDir }];
        }
        this.savePreferences();
        this.syncViewControls();
        this.renderCurrent();
    }

    removeSortRule(col) {
        const next = this.sortRules.filter((r) => r.col !== col);
        this.sortRules = next.length > 0 ? next : DEFAULT_SORT_RULES.map((r) => ({ ...r }));
        this.savePreferences();
        this.syncViewControls();
        this.renderCurrent();
    }

    syncViewControls() {
        const groupBtn = el('btn-ai-chat-history-group-session');
        if (groupBtn) {
            groupBtn.classList.toggle('is-active', this.groupBySession);
            groupBtn.setAttribute('aria-pressed', this.groupBySession ? 'true' : 'false');
        }
        const groupActions = el('ai-chat-history-group-actions');
        if (groupActions) {
            groupActions.hidden = !this.groupBySession;
        }
        const resetBtn = el('btn-ai-chat-history-sort-reset');
        if (resetBtn) {
            resetBtn.hidden = this.isDefaultSort();
        }

        const chipsEl = el('ai-chat-history-sort-chips');
        if (chipsEl) {
            chipsEl.innerHTML = this.sortRules.map((rule, idx) => {
                const meta = SORT_COLUMNS[rule.col] || { label: rule.col };
                const dirIcon = rule.dir === 'asc' ? 'codicon-arrow-up' : 'codicon-arrow-down';
                const dirLabel = rule.dir === 'asc' ? 'ASC' : 'DESC';
                const showRemove = this.sortRules.length > 1 || !this.isDefaultSort();
                return `
                    <span class="ai-chat-sort-chip" data-sort-col="${escapeAttr(rule.col)}">
                        <span class="ai-chat-sort-chip-priority">${idx + 1}</span>
                        <button type="button" class="ai-chat-sort-chip-toggle" data-sort-col="${escapeAttr(rule.col)}" data-tooltip="Toggle ${escapeAttr(meta.label)} direction (${dirLabel})">
                            <span>${escapeHtml(meta.label)}</span>
                            <span class="codicon ${dirIcon}" aria-hidden="true"></span>
                        </button>
                        ${showRemove ? `<button type="button" class="ai-chat-sort-chip-remove" data-sort-col="${escapeAttr(rule.col)}" aria-label="Remove ${escapeAttr(meta.label)} sort" data-tooltip="Remove ${escapeAttr(meta.label)} from sort"><span class="codicon codicon-close" aria-hidden="true"></span></button>` : ''}
                    </span>
                `;
            }).join('');

            chipsEl.querySelectorAll('.ai-chat-sort-chip-toggle').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const col = btn.dataset.sortCol;
                    if (col && SORT_COLUMNS[col]) {
                        this.addOrToggleSortRule(col, true);
                    }
                });
            });
            chipsEl.querySelectorAll('.ai-chat-sort-chip-remove').forEach((btn) => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const col = btn.dataset.sortCol;
                    if (col) {
                        this.removeSortRule(col);
                    }
                });
            });
        }

        const headerEl = el('ai-chat-history-col-header');
        if (headerEl) {
            headerEl.querySelectorAll('.ai-chat-history-col-btn').forEach((btn) => {
                const col = btn.dataset.sortCol;
                const idx = this.sortRules.findIndex((r) => r.col === col);
                const ind = btn.querySelector('.ai-chat-sort-ind');
                btn.classList.toggle('is-sorted', idx >= 0);
                if (!ind) return;
                if (idx < 0) {
                    ind.innerHTML = '';
                } else {
                    const rule = this.sortRules[idx];
                    const icon = rule.dir === 'asc' ? 'codicon-arrow-up' : 'codicon-arrow-down';
                    const badge = this.sortRules.length > 1
                        ? `<span class="ai-chat-sort-ind-num">${idx + 1}</span>`
                        : '';
                    ind.innerHTML = `<span class="codicon ${icon}" aria-hidden="true"></span>${badge}`;
                }
            });
        }
    }

    inferEntryCategory(entry) {
        const transport = String(entry?.transport || '').trim();
        if (transport === 'vscode-lm' || transport === 'copilot-sdk' || transport === 'claude-agent-sdk') {
            return 'sdk';
        }
        if (transport === 'ollama' || transport === 'openai-compatible') {
            return 'local';
        }
        if (entry?.executionMode === 'sdk') return 'sdk';
        if (entry?.executionMode === 'local') return 'local';
        const targetCfg = (this.state.bundle?.targetsDoc?.targets || []).find((t) => t.id === entry?.targetId);
        if (targetCfg?.category && CATEGORY_META[targetCfg.category]) {
            return targetCfg.category;
        }
        return 'web-chat';
    }

    getEntryTimestampMs(entry) {
        const ts = Date.parse(entry?.timestamp || '');
        if (Number.isFinite(ts)) return ts;
        const combined = Date.parse(`${entry?.dateKey || ''}T${entry?.timeKey || '00:00:00'}`);
        return Number.isFinite(combined) ? combined : 0;
    }

    getEntrySessionKey(entry) {
        const url = String(entry?.sessionUrl || '').trim();
        const name = String(entry?.sessionName || '').trim();
        const targetId = String(entry?.targetId || entry?.targetName || 'default').trim();
        if (url && !/^https?:\/\/gemini\.google\.com\/app\/?$/i.test(url)) {
            return `${targetId}::${url}`;
        }
        return `${targetId}::${(name || 'Unnamed Session').toLowerCase()}`;
    }

    getEntryPromptPreview(entry) {
        return String(entry?.expectedText || entry?.commitMessage || entry?.assembledPrompt || '(no prompt text)')
            .replace(/\s+/g, ' ')
            .trim();
    }

    compareEntriesByCol(a, b, col) {
        switch (col) {
            case 'timestamp':
                return this.getEntryTimestampMs(a) - this.getEntryTimestampMs(b);
            case 'session':
                return String(a.sessionName || a.targetName || '').localeCompare(
                    String(b.sessionName || b.targetName || ''),
                    undefined,
                    { numeric: true, sensitivity: 'base' }
                );
            case 'target': {
                const aLabel = `${a.targetName || a.targetId || ''} ${a.modelLabel || a.modelId || ''}`.trim();
                const bLabel = `${b.targetName || b.targetId || ''} ${b.modelLabel || b.modelId || ''}`.trim();
                return aLabel.localeCompare(bLabel, undefined, { numeric: true, sensitivity: 'base' });
            }
            case 'status': {
                const aRank = STATUS_RANK[a.status] || 99;
                const bRank = STATUS_RANK[b.status] || 99;
                if (aRank !== bRank) return aRank - bRank;
                return String(a.status || '').localeCompare(String(b.status || ''));
            }
            case 'repo':
                return String(a.repo || '').localeCompare(String(b.repo || ''), undefined, { numeric: true, sensitivity: 'base' });
            case 'prompt':
                return this.getEntryPromptPreview(a).localeCompare(
                    this.getEntryPromptPreview(b),
                    undefined,
                    { numeric: true, sensitivity: 'base' }
                );
            default:
                return 0;
        }
    }

    sortEntries(entries) {
        const rules = this.sortRules.length > 0 ? this.sortRules : DEFAULT_SORT_RULES;
        return [...entries].sort((a, b) => {
            for (const rule of rules) {
                const cmp = this.compareEntriesByCol(a, b, rule.col);
                if (cmp !== 0) {
                    return rule.dir === 'asc' ? cmp : -cmp;
                }
            }
            return this.getEntryTimestampMs(b) - this.getEntryTimestampMs(a);
        });
    }

    renderKpis(entries) {
        const kpisEl = el('ai-chat-history-kpis');
        if (!kpisEl) return;
        const total = entries.length;
        const sessionKeys = new Set(entries.map((e) => this.getEntrySessionKey(e)));
        const committed = entries.filter((e) => e.status === 'committed' || e.status === 'validated').length;
        const errors = entries.filter((e) => e.status === 'error').length;
        const liked = entries.filter((e) => e.rating === 'like').length;
        const forked = entries.filter((e) => Boolean(e.isForked)).length;
        kpisEl.innerHTML = [
            `<span class="ai-chat-history-kpi"><span class="codicon codicon-list-flat" aria-hidden="true"></span>${total} run${total === 1 ? '' : 's'}</span>`,
            `<span class="ai-chat-history-kpi is-sessions"><span class="codicon codicon-comment-discussion" aria-hidden="true"></span>${sessionKeys.size} session${sessionKeys.size === 1 ? '' : 's'}</span>`,
            committed > 0 ? `<span class="ai-chat-history-kpi is-committed"><span class="codicon codicon-git-commit" aria-hidden="true"></span>${committed} ok</span>` : '',
            liked > 0 ? `<span class="ai-chat-history-kpi is-liked"><span class="codicon codicon-thumbsup" aria-hidden="true"></span>${liked} liked</span>` : '',
            forked > 0 ? `<span class="ai-chat-history-kpi is-forked"><span class="codicon codicon-repo-forked" aria-hidden="true"></span>${forked} forked</span>` : '',
            errors > 0 ? `<span class="ai-chat-history-kpi is-error"><span class="codicon codicon-error" aria-hidden="true"></span>${errors} err</span>` : ''
        ].filter(Boolean).join('');
    }

    renderEntryRowHtml(entry) {
        const preview = this.getEntryPromptPreview(entry).slice(0, 120);
        const status = String(entry.status || 'sent').toLowerCase();
        const statusIcon = STATUS_ICONS[status] || 'codicon-circle-outline';
        const cat = this.inferEntryCategory(entry);
        const catMeta = CATEGORY_META[cat] || CATEGORY_META['web-chat'];
        const isExternalUrl = /^https?:\/\//i.test(String(entry.sessionUrl || '').trim());
        const subtitleText = entry.errorMessage
            ? entry.errorMessage
            : (entry.commitMessage && entry.commitMessage.trim() !== preview ? entry.commitMessage : (entry.validationSummary || ''));
        const shaBadge = entry.commitSha ? `<span class="ai-chat-file-chip">${escapeHtml(entry.commitSha)}</span>` : '';
        const modelLabel = entry.modelLabel || entry.modelId || entry.executionMode || '';
        const liked = entry.rating === 'like';
        const disliked = entry.rating === 'dislike';
        const forkBadge = entry.isForked ? '<span class="ai-chat-hist-fork-chip" title="Forked session turn"><span class="codicon codicon-repo-forked" aria-hidden="true"></span>Fork</span>' : '';

        return `
            <div class="ai-chat-history-item is-status-${escapeAttr(status)}" data-history-id="${escapeAttr(entry.id)}">
                <div class="ai-chat-hist-cell ai-chat-hist-time">
                    <span class="ai-chat-hist-time-date">${escapeHtml(entry.dateKey || '')}</span>
                    <span class="ai-chat-hist-time-clock">${escapeHtml(entry.timeKey || '')}</span>
                </div>
                <div class="ai-chat-hist-cell">
                    <div class="ai-chat-hist-prompt-main" title="${escapeAttr(preview)}">${escapeHtml(preview)}</div>
                    ${subtitleText ? `<div class="ai-chat-hist-prompt-sub${entry.errorMessage ? ' is-error' : ''}" title="${escapeAttr(subtitleText)}"><span class="codicon ${entry.errorMessage ? 'codicon-warning' : 'codicon-git-commit'}" aria-hidden="true"></span><span class="ai-chat-hist-truncate">${escapeHtml(subtitleText.split('\n')[0].slice(0, 110))}</span></div>` : ''}
                </div>
                <div class="ai-chat-hist-cell">
                    <span class="ai-chat-hist-session-text" title="${escapeAttr(entry.sessionName || entry.targetName || '')}">
                        <span class="codicon codicon-comment-discussion" aria-hidden="true"></span>
                        <span class="ai-chat-hist-truncate">${escapeHtml(entry.sessionName || entry.targetName || 'Session')}</span>
                    ${forkBadge}
                    </span>
                </div>
                <div class="ai-chat-hist-cell ai-chat-hist-provider">
                    <span class="ai-chat-hist-provider-top">
                        <span class="ai-chat-cat-pill ${catMeta.cls}">${escapeHtml(catMeta.label)}</span>
                        <span class="ai-chat-hist-truncate">${escapeHtml(entry.targetName || entry.targetId || '')}</span>
                    </span>
                    ${modelLabel ? `<span class="ai-chat-hist-model-label" title="${escapeAttr(modelLabel)}">${escapeHtml(modelLabel)}</span>` : ''}
                </div>
                <div class="ai-chat-hist-cell is-col-repo">
                    ${entry.repo ? `<span class="ai-chat-hist-repo-chip" title="${escapeAttr(entry.repo)}">${escapeHtml(entry.repo)}</span>` : ''}
                </div>
                <div class="ai-chat-hist-cell ai-chat-hist-status-cell">
                    <span class="ai-chat-hist-status-pill is-${escapeAttr(status)}">
                        <span class="codicon ${statusIcon}" aria-hidden="true"></span>
                        <span>${escapeHtml(status)}</span>
                    </span>
                    ${shaBadge}
                </div>
                <div class="ai-chat-history-item-actions">
                <button type="button" class="ai-chat-hist-action-btn ai-chat-hist-like${liked ? ' is-active' : ''}" data-id="${escapeAttr(entry.id)}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="Like response" data-tooltip="Like response"><span class="codicon codicon-thumbsup" aria-hidden="true"></span></button>
                <button type="button" class="ai-chat-hist-action-btn ai-chat-hist-dislike${disliked ? ' is-active' : ''}" data-id="${escapeAttr(entry.id)}" aria-pressed="${disliked ? 'true' : 'false'}" aria-label="Dislike response" data-tooltip="Dislike response (excluded from future exchange-context)"><span class="codicon codicon-thumbsdown" aria-hidden="true"></span></button>
                <button type="button" class="ai-chat-hist-action-btn ai-chat-hist-fork" data-id="${escapeAttr(entry.id)}" aria-label="Fork session from this turn" data-tooltip="Fork session from this turn"><span class="codicon codicon-repo-forked" aria-hidden="true"></span></button>
                    <vscode-button appearance="icon" class="icon-btn ai-chat-hist-copy-prompt" data-id="${escapeAttr(entry.id)}" title="Copy assembled prompt"><span class="codicon codicon-copy"></span></vscode-button>
                    ${isExternalUrl ? `<vscode-button appearance="icon" class="icon-btn ai-chat-hist-open-url" data-url="${escapeAttr(entry.sessionUrl)}" title="Open web session URL"><span class="codicon codicon-link-external"></span></vscode-button>` : ''}
                    <vscode-button appearance="icon" class="icon-btn ai-chat-hist-delete" data-id="${escapeAttr(entry.id)}" title="Delete entry"><span class="codicon codicon-trash"></span></vscode-button>
                </div>
            </div>
        `;
    }

    renderList(entries) {
        this.lastEntries = Array.isArray(entries) ? entries : [];
        this.renderCurrent();
    }

    updateEntryRating(entryId, rating) {
        if (!entryId) return;
        const entry = this.lastEntries.find((item) => item && item.id === entryId);
        if (entry) {
            entry.rating = rating;
        }
        this.renderCurrent();
    }

    renderCurrent() {
        const listEl = el('ai-chat-history-list');
        if (!listEl) return;
        this.syncViewControls();

        const statusFilter = String(el('ai-chat-history-status')?.value || 'all').toLowerCase();
        const ratingFilter = String(el('ai-chat-history-rating')?.value || 'all').toLowerCase();
        const forkedOnly = Boolean(el('ai-chat-history-forked-only')?.checked);
        const filtered = this.lastEntries.filter((e) => {
            if (statusFilter !== 'all' && String(e?.status || '').toLowerCase() !== statusFilter) {
                return false;
            }
            if (ratingFilter === 'like' && e?.rating !== 'like') return false;
            if (ratingFilter === 'dislike' && e?.rating !== 'dislike') return false;
            if (ratingFilter === 'unrated' && (e?.rating === 'like' || e?.rating === 'dislike')) return false;
            if (forkedOnly && !e?.isForked) return false;
            return true;
        });

        this.renderKpis(filtered);

        if (filtered.length === 0) {
            this.lastGroupKeys = [];
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No matching AI Chat execution history entries.</div>';
            return;
        }

        const sorted = this.sortEntries(filtered);
        const entryMap = new Map(sorted.map((e) => [e.id, e]));

        if (!this.groupBySession) {
            this.lastGroupKeys = [];
            listEl.innerHTML = sorted.map((entry) => this.renderEntryRowHtml(entry)).join('');
        } else {
            const groupMap = new Map();
            for (const entry of sorted) {
                const key = this.getEntrySessionKey(entry);
                if (!groupMap.has(key)) {
                    groupMap.set(key, {
                        key,
                        entries: [],
                        lead: entry
                    });
                }
                const g = groupMap.get(key);
                g.entries.push(entry);
                if (this.getEntryTimestampMs(entry) > this.getEntryTimestampMs(g.lead)) {
                    g.lead = entry;
                }
            }

            const groups = Array.from(groupMap.values());
            groups.sort((ga, gb) => {
                for (const rule of this.sortRules) {
                    const cmp = this.compareEntriesByCol(ga.lead, gb.lead, rule.col);
                    if (cmp !== 0) {
                        return rule.dir === 'asc' ? cmp : -cmp;
                    }
                }
                return this.getEntryTimestampMs(gb.lead) - this.getEntryTimestampMs(ga.lead);
            });
            this.lastGroupKeys = groups.map((g) => g.key);

            listEl.innerHTML = groups.map((group) => {
                const isCollapsed = this.collapsedGroups.has(group.key);
                const lead = group.lead;
                const cat = this.inferEntryCategory(lead);
                const catMeta = CATEGORY_META[cat] || CATEGORY_META['web-chat'];
                const title = lead.sessionName || lead.targetName || 'Session';
                const isExternalUrl = /^https?:\/\//i.test(String(lead.sessionUrl || '').trim());
                const rowsHtml = group.entries.map((entry) => this.renderEntryRowHtml(entry)).join('');
                return `
                    <div class="ai-chat-history-group ${catMeta.cls}${isCollapsed ? ' is-collapsed' : ''}" data-group-key="${escapeAttr(group.key)}">
                        <div class="ai-chat-history-group-header" role="button" tabindex="0" aria-expanded="${isCollapsed ? 'false' : 'true'}">
                            <div class="ai-chat-history-group-left">
                                <span class="codicon ${isCollapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'}" aria-hidden="true"></span>
                                <span class="codicon ${catMeta.icon}" aria-hidden="true"></span>
                                <span class="ai-chat-history-group-title" title="${escapeAttr(title)}">${escapeHtml(title)}</span>
                                <span class="ai-chat-cat-pill ${catMeta.cls}">${escapeHtml(lead.targetName || catMeta.label)}</span>
                            ${lead.isForked ? '<span class="ai-chat-hist-fork-chip" title="Forked session"><span class="codicon codicon-repo-forked" aria-hidden="true"></span>Fork</span>' : ''}
                                <span class="ai-chat-history-kpi">${group.entries.length} turn${group.entries.length === 1 ? '' : 's'}</span>
                            </div>
                            <div class="ai-chat-history-group-right">
                                <span class="ai-chat-history-group-meta">${escapeHtml(lead.dateKey || '')} ${escapeHtml(lead.timeKey || '')}</span>
                                ${isExternalUrl ? `<vscode-button appearance="icon" class="icon-btn ai-chat-hist-open-url" data-url="${escapeAttr(lead.sessionUrl)}" title="Open web session URL"><span class="codicon codicon-link-external"></span></vscode-button>` : ''}
                            </div>
                        </div>
                        <div class="ai-chat-history-group-body">
                            ${rowsHtml}
                        </div>
                    </div>
                `;
            }).join('');

            listEl.querySelectorAll('.ai-chat-history-group-header').forEach((header) => {
                const toggleGroup = () => {
                    const groupEl = header.closest('.ai-chat-history-group');
                    const key = groupEl?.dataset.groupKey;
                    if (!key) return;
                    if (this.collapsedGroups.has(key)) {
                        this.collapsedGroups.delete(key);
                    } else {
                        this.collapsedGroups.add(key);
                    }
                    this.renderCurrent();
                };
                header.addEventListener('click', (e) => {
                    if (e.target.closest('.ai-chat-hist-open-url')) return;
                    toggleGroup();
                });
                header.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleGroup();
                    }
                });
            });
        }

        listEl.querySelectorAll('.ai-chat-history-item').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (
                    e.target.closest('.ai-chat-hist-open-url')
                    || e.target.closest('.ai-chat-hist-delete')
                    || e.target.closest('.ai-chat-hist-copy-prompt')
                    || e.target.closest('.ai-chat-hist-like')
                    || e.target.closest('.ai-chat-hist-dislike')
                    || e.target.closest('.ai-chat-hist-fork')
                ) {
                    return;
                }
                const selected = entryMap.get(row.dataset.historyId);
                if (selected) {
                    this.onRestoreEntry?.(selected);
                }
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-like').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const selected = entryMap.get(btn.dataset.id);
                if (!selected) return;
                const nextRating = selected.rating === 'like' ? null : 'like';
                this.onRateEntry?.(selected.id, nextRating);
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-dislike').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const selected = entryMap.get(btn.dataset.id);
                if (!selected) return;
                const nextRating = selected.rating === 'dislike' ? null : 'dislike';
                this.onRateEntry?.(selected.id, nextRating);
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-fork').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const selected = entryMap.get(btn.dataset.id);
                if (selected) {
                    this.onForkEntry?.(selected);
                }
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-copy-prompt').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const selected = entryMap.get(btn.dataset.id);
                const text = selected?.assembledPrompt || selected?.expectedText || '';
                bridge.postMessage('aiChatCopyText', { text, label: 'History Prompt' });
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-open-url').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                bridge.postMessage('aiChatOpenSessionUrl', { url: btn.dataset.url });
            });
        });
        listEl.querySelectorAll('.ai-chat-hist-delete').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                bridge.postMessage('aiChatDeleteHistoryEntry', {
                    id: btn.dataset.id,
                    filter: this.collectFilter()
                });
            });
        });
    }
}
