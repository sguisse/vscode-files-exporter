import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el } from '../ai-chat-state.js';

export const TARGET_CATEGORY_META = {
    'web-chat': {
        id: 'web-chat',
        label: 'Web Chat',
        icon: 'codicon-globe',
        badgeClass: 'is-cat-web-chat',
        order: 0
    },
    sdk: {
        id: 'sdk',
        label: 'SDK',
        icon: 'codicon-plug',
        badgeClass: 'is-cat-sdk',
        order: 1
    },
    local: {
        id: 'local',
        label: 'Local',
        icon: 'codicon-server-environment',
        badgeClass: 'is-cat-local',
        order: 2
    }
};

const TRANSPORT_BADGE_LABELS = {
    'playwright-web': 'Playwright',
    'vscode-lm': 'VS Code LM',
    'copilot-sdk': 'Copilot SDK',
    'claude-agent-sdk': 'Claude SDK',
    ollama: 'Ollama API',
    'openai-compatible': 'OpenAI API'
};

export function inferTargetCategory(target) {
    const explicit = String(target?.category || '').trim();
    if (TARGET_CATEGORY_META[explicit]) {
        return explicit;
    }
    const transport = String(target?.transport || '').trim();
    if (transport === 'vscode-lm' || transport === 'copilot-sdk' || transport === 'claude-agent-sdk') {
        return 'sdk';
    }
    if (transport === 'ollama' || transport === 'openai-compatible') {
        return 'local';
    }
    return 'web-chat';
}

export class TargetComboboxComponent {
    constructor({ onTargetChanged } = {}) {
        this.onTargetChanged = onTargetChanged;
        this.targets = [];
        this.selectedId = '';
        this.isOpen = false;
    }

    init() {
        const trigger = el('btn-ai-chat-target-trigger');
        const menu = el('ai-chat-target-menu');
        const root = el('ai-chat-target-combobox');
        const hiddenSelect = el('ai-chat-target-select');

        trigger?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.setOpen(!this.isOpen);
        });

        trigger?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                this.setOpen(true);
                this.focusActiveOrFirstOption();
            } else if (e.key === 'Escape' && this.isOpen) {
                e.preventDefault();
                this.setOpen(false);
            }
        });

        menu?.addEventListener('keydown', (e) => {
            const options = Array.from(menu.querySelectorAll('.ai-chat-target-option'));
            if (options.length === 0) return;
            const currentIdx = options.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                const next = options[(currentIdx + 1 + options.length) % options.length];
                next?.focus();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                const prev = options[(currentIdx - 1 + options.length) % options.length];
                prev?.focus();
            } else if (e.key === 'Home') {
                e.preventDefault();
                options[0]?.focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                options[options.length - 1]?.focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                this.setOpen(false);
                trigger?.focus();
            } else if (e.key === 'Enter' || e.key === ' ') {
                const focused = document.activeElement;
                if (focused?.classList?.contains('ai-chat-target-option')) {
                    e.preventDefault();
                    this.selectTarget(focused.dataset.targetId, true);
                    this.setOpen(false);
                    trigger?.focus();
                }
            }
        });

        hiddenSelect?.addEventListener('change', (e) => {
            const nextId = String(e.target?.value || '');
            if (nextId && nextId !== this.selectedId) {
                this.selectTarget(nextId, true);
            }
        });

        document.addEventListener('click', (e) => {
            if (!this.isOpen) return;
            const target = e.target;
            if (root && target instanceof Node && root.contains(target)) {
                return;
            }
            if (menu && target instanceof Node && menu.contains(target)) {
                return;
            }
            this.setOpen(false);
        });

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isOpen) {
                this.setOpen(false);
                trigger?.focus();
            }
        });

        window.addEventListener('resize', () => {
            if (this.isOpen) this.positionMenu();
        });
        window.addEventListener('scroll', (e) => {
            if (!this.isOpen) return;
            if (menu && e.target instanceof Node && menu.contains(e.target)) {
                return;
            }
            this.positionMenu();
        }, true);
    }

    setOpen(open) {
        this.isOpen = Boolean(open);
        const trigger = el('btn-ai-chat-target-trigger');
        const menu = el('ai-chat-target-menu');
        const root = el('ai-chat-target-combobox');
        if (menu && this.isOpen && menu.parentElement !== document.body) {
            document.body.appendChild(menu);
        }
        if (menu) menu.hidden = !this.isOpen;
        if (root) root.classList.toggle('is-open', this.isOpen);
        if (trigger) trigger.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
        if (this.isOpen) {
            this.positionMenu();
        }
    }

    positionMenu() {
        const trigger = el('btn-ai-chat-target-trigger');
        const menu = el('ai-chat-target-menu');
        if (!trigger || !menu || menu.hidden) return;

        const rect = trigger.getBoundingClientRect();
        const margin = 8;
        const viewportW = window.innerWidth || document.documentElement.clientWidth || 1000;
        const viewportH = window.innerHeight || document.documentElement.clientHeight || 700;
        const desiredWidth = Math.max(320, Math.min(420, Math.round(rect.width + 80)));
        const finalWidth = Math.min(desiredWidth, Math.max(240, viewportW - margin * 2));
        const left = Math.max(margin, Math.min(Math.round(rect.left), viewportW - finalWidth - margin));
        const spaceBelow = viewportH - rect.bottom - margin - 4;
        const spaceAbove = rect.top - margin - 4;
        const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
        const maxHeight = Math.max(160, Math.min(380, Math.floor(openUpward ? spaceAbove : spaceBelow)));

        menu.style.position = 'fixed';
        menu.style.width = `${finalWidth}px`;
        menu.style.left = `${left}px`;
        menu.style.maxHeight = `${maxHeight}px`;
        if (openUpward) {
            menu.style.top = 'auto';
            menu.style.bottom = `${Math.max(margin, Math.round(viewportH - rect.top + 4))}px`;
        } else {
            menu.style.bottom = 'auto';
            menu.style.top = `${Math.round(rect.bottom + 4)}px`;
        }
    }

    focusActiveOrFirstOption() {
        const menu = el('ai-chat-target-menu');
        if (!menu) return;
        const selected = menu.querySelector('.ai-chat-target-option.is-selected');
        const first = menu.querySelector('.ai-chat-target-option');
        (selected || first)?.focus();
    }

    populate(targets, preferredId) {
        this.targets = Array.isArray(targets) ? targets : [];
        const current = preferredId || this.selectedId || el('ai-chat-target-select')?.value || '';
        const matched = this.targets.find((t) => t.id === current) || this.targets[0];
        this.selectedId = matched?.id || '';

        this.syncHiddenSelect();
        this.renderMenu();
        this.renderTrigger();
    }

    getGroupedTargets() {
        const buckets = new Map([
            ['web-chat', []],
            ['sdk', []],
            ['local', []]
        ]);
        for (const t of this.targets) {
            const cat = inferTargetCategory(t);
            if (!buckets.has(cat)) {
                buckets.set(cat, []);
            }
            buckets.get(cat).push(t);
        }
        return ['web-chat', 'sdk', 'local']
            .map((catId) => ({
                meta: TARGET_CATEGORY_META[catId],
                items: buckets.get(catId) || []
            }))
            .filter((group) => group.items.length > 0);
    }

    syncHiddenSelect() {
        const selectEl = el('ai-chat-target-select');
        if (!selectEl) return;
        selectEl.innerHTML = '';
        for (const group of this.getGroupedTargets()) {
            const optgroup = document.createElement('optgroup');
            optgroup.label = group.meta.label;
            for (const item of group.items) {
                const opt = document.createElement('option');
                opt.value = item.id;
                opt.textContent = item.name || item.id;
                if (item.id === this.selectedId) {
                    opt.selected = true;
                }
                optgroup.appendChild(opt);
            }
            selectEl.appendChild(optgroup);
        }
        if (this.selectedId) {
            selectEl.value = this.selectedId;
        }
    }

    renderTrigger() {
        const target = this.getSelectedTarget();
        const cat = inferTargetCategory(target);
        const meta = TARGET_CATEGORY_META[cat] || TARGET_CATEGORY_META['web-chat'];
        const iconEl = el('ai-chat-target-trigger-icon');
        const nameEl = el('ai-chat-target-trigger-name');
        const badgeEl = el('ai-chat-target-trigger-badge');
        const labelIconEl = el('ai-chat-target-label-icon');

        if (iconEl) iconEl.className = `codicon ${meta.icon} ai-chat-target-trigger-icon`;
        if (labelIconEl) labelIconEl.className = `codicon ${meta.icon}`;
        if (nameEl) nameEl.textContent = target?.name || this.selectedId || 'Select Target';
        if (badgeEl) {
            badgeEl.textContent = meta.label;
            badgeEl.className = `ai-chat-cat-pill ${meta.badgeClass}`;
        }
    }

    renderMenu() {
        const menu = el('ai-chat-target-menu');
        if (!menu) return;
        const groups = this.getGroupedTargets();
        if (groups.length === 0) {
            menu.innerHTML = '<div class="ai-chat-empty-hint">No AI Chat targets configured in targets.yaml.</div>';
            return;
        }

        const html = groups.map((group) => {
            const itemsHtml = group.items.map((item) => {
                const isSelected = item.id === this.selectedId;
                const transportLabel = TRANSPORT_BADGE_LABELS[item.transport] || item.transport || 'Web';
                const desc = item.description || (item.baseUrl ? item.baseUrl : '');
                return `
                    <button type="button" class="ai-chat-target-option ${group.meta.badgeClass}${isSelected ? ' is-selected' : ''}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-target-id="${escapeAttr(item.id)}" tabindex="-1">
                        <span class="codicon ${isSelected ? 'codicon-check' : group.meta.icon} ai-chat-target-option-icon" aria-hidden="true"></span>
                        <span class="ai-chat-target-option-main">
                            <span class="ai-chat-target-option-top">
                                <span class="ai-chat-target-option-name">${escapeHtml(item.name || item.id)}</span>
                                <span class="ai-chat-target-option-transport">${escapeHtml(transportLabel)}</span>
                            </span>
                            ${desc ? `<span class="ai-chat-target-option-desc">${escapeHtml(desc)}</span>` : ''}
                        </span>
                    </button>
                `;
            }).join('');

            return `
                <div class="ai-chat-target-group ${group.meta.badgeClass}" role="group" aria-label="${escapeAttr(group.meta.label)}">
                    <div class="ai-chat-target-group-header">
                        <span class="codicon ${group.meta.icon}" aria-hidden="true"></span>
                        <span>${escapeHtml(group.meta.label)}</span>
                        <span class="ai-chat-target-group-count">${group.items.length}</span>
                    </div>
                    <div class="ai-chat-target-group-items">${itemsHtml}</div>
                </div>
            `;
        }).join('');

        menu.innerHTML = html;
        menu.querySelectorAll('.ai-chat-target-option').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.selectTarget(btn.dataset.targetId, true);
                this.setOpen(false);
                el('btn-ai-chat-target-trigger')?.focus();
            });
        });
    }

    selectTarget(targetId, notify = false) {
        const id = String(targetId || '').trim();
        if (!id) return;
        const changed = id !== this.selectedId;
        this.selectedId = id;
        const selectEl = el('ai-chat-target-select');
        if (selectEl) {
            selectEl.value = id;
        }
        this.renderTrigger();
        this.renderMenu();
        if (notify && changed) {
            this.onTargetChanged?.(id);
        }
    }

    getSelectedTargetId() {
        return this.selectedId || el('ai-chat-target-select')?.value || 'google-gemini';
    }

    setSelectedTargetId(targetId) {
        this.selectTarget(targetId, false);
    }

    getSelectedTarget() {
        const id = this.getSelectedTargetId();
        return this.targets.find((t) => t.id === id) || this.targets[0] || null;
    }
}
