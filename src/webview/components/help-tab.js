import { bridge } from '../js/core/vscode.bridge.js';
import { HELP_SUBTABS, renderHelpLayout } from './help-tab/help-content.js';

const HELP_SUBTAB_STORAGE_KEY = 'vfe.helpSubTab';
const VALID_HELP_SUBTABS = HELP_SUBTABS.map((t) => t.id);

export class HelpTab {
    constructor() {
        this.containerId = 'view-main-help';
        this.activeSubTab = this.loadSavedSubTab();
    }

    loadSavedSubTab() {
        try {
            const stored = window.localStorage.getItem(HELP_SUBTAB_STORAGE_KEY);
            if (stored && VALID_HELP_SUBTABS.includes(stored)) {
                return stored;
            }
        } catch {
            // ignore storage errors in restricted webviews
        }
        return 'overview';
    }

    setActiveSubTab(container, tabId) {
        const nextTab = VALID_HELP_SUBTABS.includes(tabId) ? tabId : 'overview';
        this.activeSubTab = nextTab;
        try {
            window.localStorage.setItem(HELP_SUBTAB_STORAGE_KEY, nextTab);
        } catch {
            // ignore storage errors in restricted webviews
        }

        container.querySelectorAll('.help-subtab').forEach((btn) => {
            const isActive = btn.getAttribute('data-help-tab') === nextTab;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
        container.querySelectorAll('.help-tabpanel').forEach((panel) => {
            const isActive = panel.getAttribute('data-help-panel') === nextTab;
            panel.hidden = !isActive;
        });

        const stage = container.querySelector('.help-content-stage');
        if (stage) {
            stage.scrollTop = 0;
        }
    }

    setCardCollapsed(card, collapsed) {
        const content = card.querySelector(':scope > .collapsible-block-content');
        const chevron = card.querySelector(':scope > .collapsible-block-header .collapsible-title-group > .codicon');
        if (!content || !chevron) return;
        content.style.display = collapsed ? 'none' : 'block';
        chevron.className = collapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    }

    applySearchFilter(container, rawQuery) {
        const query = String(rawQuery || '').trim().toLowerCase();
        const terms = query ? query.split(/\s+/).filter(Boolean) : [];
        const clearBtn = container.querySelector('#btn-help-search-clear');
        if (clearBtn) {
            clearBtn.hidden = terms.length === 0;
        }

        HELP_SUBTABS.forEach((tab) => {
            const panel = container.querySelector(`#help-panel-${tab.id}`);
            const badge = container.querySelector(`#help-subtab-badge-${tab.id}`);
            if (!panel) return;

            const cards = Array.from(panel.querySelectorAll('.help-card'));
            let visibleCount = 0;
            cards.forEach((card) => {
                const text = (card.textContent || '').toLowerCase();
                const matches = terms.length === 0 || terms.every((term) => text.includes(term));
                card.hidden = !matches;
                if (matches) {
                    visibleCount++;
                    if (terms.length > 0) {
                        this.setCardCollapsed(card, false);
                    }
                }
            });

            const emptyHint = panel.querySelector('.help-empty-search');
            if (emptyHint) {
                emptyHint.hidden = !(terms.length > 0 && visibleCount === 0);
            }

            if (badge) {
                if (terms.length > 0) {
                    badge.textContent = String(visibleCount);
                    badge.hidden = false;
                    badge.classList.toggle('is-zero', visibleCount === 0);
                } else {
                    badge.hidden = true;
                    badge.classList.remove('is-zero');
                }
            }
        });
    }

    bindCopyAction(buttonId, sourceId, successText, errorText) {
        const btn = document.getElementById(buttonId);
        const sourceEl = document.getElementById(sourceId);
        if (!btn || !sourceEl) return;

        btn.addEventListener('click', () => {
            const textToCopy = sourceEl.innerText || sourceEl.textContent || '';
            navigator.clipboard.writeText(textToCopy).then(() => {
                bridge.postMessage('showNotification', { type: 'info', text: successText });
            }).catch((err) => {
                console.error(errorText, err);
                bridge.postMessage('showNotification', { type: 'error', text: errorText });
            });
        });
    }

    render() {
        const container = document.getElementById(this.containerId);
        if (!container) {
            console.error(`[QA Error] Target container #${this.containerId} not found in DOM.`);
            return;
        }

        container.innerHTML = renderHelpLayout(this.activeSubTab);

        container.querySelectorAll('.help-subtab').forEach((btn) => {
            btn.addEventListener('click', () => {
                const target = btn.getAttribute('data-help-tab');
                if (target) {
                    this.setActiveSubTab(container, target);
                }
            });
        });

        container.querySelectorAll('.help-collapsible > .collapsible-block-header').forEach((header) => {
            header.addEventListener('click', () => {
                const card = header.parentElement;
                const content = card?.querySelector(':scope > .collapsible-block-content');
                if (!card || !content) return;
                this.setCardCollapsed(card, content.style.display !== 'none');
            });
        });

        container.querySelector('#btn-help-collapse-all')?.addEventListener('click', () => {
            const panel = container.querySelector(`#help-panel-${this.activeSubTab}`);
            panel?.querySelectorAll('.help-card').forEach((card) => this.setCardCollapsed(card, true));
        });

        container.querySelector('#btn-help-expand-all')?.addEventListener('click', () => {
            const panel = container.querySelector(`#help-panel-${this.activeSubTab}`);
            panel?.querySelectorAll('.help-card').forEach((card) => this.setCardCollapsed(card, false));
        });

        const searchInput = container.querySelector('#help-search-input');
        searchInput?.addEventListener('input', (e) => {
            this.applySearchFilter(container, e.target?.value || '');
        });
        container.querySelector('#btn-help-search-clear')?.addEventListener('click', () => {
            if (searchInput) {
                searchInput.value = '';
                searchInput.focus();
            }
            this.applySearchFilter(container, '');
        });

        container.querySelectorAll('.help-jump-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const mainTabId = btn.getAttribute('data-jump-tab');
                if (mainTabId) {
                    document.getElementById(mainTabId)?.click();
                }
            });
        });

        this.bindCopyAction(
            'btn-copy-sample-prompt',
            'sample-prompt-content',
            'Sample prompt template copied to clipboard successfully!',
            'Failed to copy sample prompt template to clipboard.'
        );
        this.bindCopyAction(
            'btn-copy-output-rules',
            'sample-output-rules-content',
            'Output formatting guidelines copied to clipboard successfully!',
            'Failed to copy output guidelines to clipboard.'
        );
    }
}
