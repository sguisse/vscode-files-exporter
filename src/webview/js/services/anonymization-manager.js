import { UIController } from '../core/ui.controller.js';

export const AnonymizationManager = {
    rules: [],
    editingIndex: -1,

    init() {
        document.getElementById('btn-anon-save')?.addEventListener('click', () => this.saveRuleFromInputs());
        document.getElementById('btn-anon-cancel')?.addEventListener('click', () => this.resetInputs());
        this.renderTable();
    },

    getRules() {
        return this.rules.map((r) => ({
            pattern: r.pattern,
            replacement: r.replacement,
            extensions: r.extensions
        }));
    },

    setRules(newRules) {
        this.rules = Array.isArray(newRules)
            ? newRules.map((r) => ({
                pattern: String(r.pattern || '').trim(),
                replacement: String(r.replacement || '').trim(),
                extensions: String(r.extensions || '').trim()
            })).filter((r) => r.pattern)
            : [];
        this.resetInputs();
        this.renderTable();
    },

    saveRuleFromInputs() {
        const patternEl = document.getElementById('anonPatternInput');
        const replacementEl = document.getElementById('anonReplacementInput');
        const extensionsEl = document.getElementById('anonExtensionsInput');

        const pattern = (patternEl?.value || '').trim();
        const replacement = (replacementEl?.value || '').trim() || 'ANON';
        const extensions = (extensionsEl?.value || '').trim();

        if (!pattern) return;
        try {
            new RegExp(pattern);
        } catch {
            patternEl?.classList.add('field-invalid');
            return;
        }
        patternEl?.classList.remove('field-invalid');

        const rule = { pattern, replacement, extensions };
        if (this.editingIndex >= 0 && this.editingIndex < this.rules.length) {
            this.rules[this.editingIndex] = rule;
        } else {
            this.rules.push(rule);
        }

        this.resetInputs();
        this.renderTable();
        UIController.checkSyncStatus();
        if (typeof window.forceGlobalSummariesUpdate === 'function') {
            window.forceGlobalSummariesUpdate();
        }
    },

    editRule(index) {
        const rule = this.rules[index];
        if (!rule) return;
        this.editingIndex = index;
        const patternEl = document.getElementById('anonPatternInput');
        const replacementEl = document.getElementById('anonReplacementInput');
        const extensionsEl = document.getElementById('anonExtensionsInput');
        const saveBtn = document.getElementById('btn-anon-save');
        const cancelBtn = document.getElementById('btn-anon-cancel');

        if (patternEl) patternEl.value = rule.pattern;
        if (replacementEl) replacementEl.value = rule.replacement;
        if (extensionsEl) extensionsEl.value = rule.extensions;
        if (saveBtn) saveBtn.textContent = 'Update';
        if (cancelBtn) cancelBtn.style.display = 'inline-flex';
    },

    removeRule(index) {
        this.rules.splice(index, 1);
        if (this.editingIndex === index) {
            this.resetInputs();
        } else if (this.editingIndex > index) {
            this.editingIndex -= 1;
        }
        this.renderTable();
        UIController.checkSyncStatus();
        if (typeof window.forceGlobalSummariesUpdate === 'function') {
            window.forceGlobalSummariesUpdate();
        }
    },

    resetInputs() {
        this.editingIndex = -1;
        const patternEl = document.getElementById('anonPatternInput');
        const replacementEl = document.getElementById('anonReplacementInput');
        const extensionsEl = document.getElementById('anonExtensionsInput');
        const saveBtn = document.getElementById('btn-anon-save');
        const cancelBtn = document.getElementById('btn-anon-cancel');

        if (patternEl) {
            patternEl.value = '';
            patternEl.classList.remove('field-invalid');
        }
        if (replacementEl) replacementEl.value = '';
        if (extensionsEl) extensionsEl.value = '';
        if (saveBtn) saveBtn.textContent = 'Add';
        if (cancelBtn) cancelBtn.style.display = 'none';
    },

    escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    },

    renderTable() {
        const tbody = document.getElementById('anonRulesTableBody');
        if (!tbody) return;

        if (this.rules.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" style="padding: 6px; font-style: italic; font-weight: normal; font-family: inherit; font-size: inherit; color: var(--vscode-descriptionForeground); text-align: center;">No anonymization rules configured</td></tr>';
            return;
        }

        tbody.innerHTML = this.rules.map((rule, idx) => `
            <tr>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal; word-break: break-all;">${this.escapeHtml(rule.pattern)}</td>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${this.escapeHtml(rule.replacement)}</td>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${this.escapeHtml(rule.extensions || 'All')}</td>
                <td style="padding: 3px 4px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal; white-space: nowrap; text-align: center;">
                    <vscode-button appearance="icon" class="btn-anon-edit" data-idx="${idx}" style="height: 20px; width: 20px;" title="Edit rule"><span class="codicon codicon-edit"></span></vscode-button>
                    <vscode-button appearance="icon" class="btn-anon-delete" data-idx="${idx}" style="height: 20px; width: 20px;" title="Remove rule"><span class="codicon codicon-trash"></span></vscode-button>
                </td>
            </tr>
        `).join('');

        tbody.querySelectorAll('.btn-anon-edit').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.getAttribute('data-idx'), 10);
                if (!isNaN(idx)) this.editRule(idx);
            });
        });
        tbody.querySelectorAll('.btn-anon-delete').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.getAttribute('data-idx'), 10);
                if (!isNaN(idx)) this.removeRule(idx);
            });
        });
    }
};