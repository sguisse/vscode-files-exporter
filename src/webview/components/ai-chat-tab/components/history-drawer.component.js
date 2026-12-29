import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el } from '../ai-chat-state.js';
import { initHistoryVerticalSplit } from './split-resizers.component.js';

export class HistoryDrawerComponent {
    constructor(state, { onRestoreEntry } = {}) {
        this.state = state;
        this.onRestoreEntry = onRestoreEntry;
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
            if (panel.contains(target)) return;
            const toggleBtn = el('btn-ai-chat-toggle-history');
            if (toggleBtn && toggleBtn.contains(target)) return;
            if (target.closest?.('.ai-chat-hist-delete, .ai-chat-hist-open-url')) return;
            this.setOpen(false);
        });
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

    renderList(entries) {
        const listEl = el('ai-chat-history-list');
        if (!listEl) return;

        if (!Array.isArray(entries) || entries.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No matching AI Chat execution history entries.</div>';
            return;
        }

        listEl.innerHTML = entries.map((entry) => {
            const preview = (entry.expectedText || entry.commitMessage || '(no prompt text)').split('\n')[0].slice(0, 110);
            const statusClass = entry.status === 'committed' || entry.status === 'validated'
                ? 'ai-chat-pill-warm'
                : (entry.status === 'error' ? 'ai-chat-pill-error' : 'ai-chat-pill-idle');
            const shaBadge = entry.commitSha ? `<span class="ai-chat-file-chip">${escapeHtml(entry.commitSha)}</span>` : '';
            return `
                <div class="ai-chat-history-item" data-history-id="${escapeAttr(entry.id)}">
                    <div class="ai-chat-history-item-main">
                        <div class="ai-chat-history-item-title">${escapeHtml(preview)}</div>
                        <div class="ai-chat-history-item-meta">
                            <span>${escapeHtml(entry.dateKey)} ${escapeHtml(entry.timeKey)}</span>
                            <span>${escapeHtml(entry.sessionName || entry.targetName || '')}</span>
                            <span>${escapeHtml(entry.repo || '')}</span>
                            <span class="ai-chat-pill ${statusClass}">${escapeHtml(entry.status || '')}</span>
                            ${shaBadge}
                        </div>
                    </div>
                    <div class="ai-chat-history-item-actions">
                        ${entry.sessionUrl ? `<vscode-button appearance="icon" class="icon-btn ai-chat-hist-open-url" data-url="${escapeAttr(entry.sessionUrl)}" title="Open Gemini session URL"><span class="codicon codicon-link-external"></span></vscode-button>` : ''}
                        <vscode-button appearance="icon" class="icon-btn ai-chat-hist-delete" data-id="${escapeAttr(entry.id)}" title="Delete entry"><span class="codicon codicon-trash"></span></vscode-button>
                    </div>
                </div>
            `;
        }).join('');

        const entryMap = new Map(entries.map((e) => [e.id, e]));
        listEl.querySelectorAll('.ai-chat-history-item').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.ai-chat-hist-open-url') || e.target.closest('.ai-chat-hist-delete')) {
                    return;
                }
                const selected = entryMap.get(row.dataset.historyId);
                if (selected) {
                    this.onRestoreEntry?.(selected);
                }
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
