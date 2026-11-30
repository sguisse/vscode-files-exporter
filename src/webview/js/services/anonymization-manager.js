import { UIController } from '../core/ui.controller.js';
import { escapeHtml } from '../core/dom-safe.js';

const STANDARD_SECRET_GUARDRAILS = [
    {
        pattern: 'AKIA[0-9A-Z]{16}',
        replacement: 'AWS_ACCESS_KEY',
        extensions: ''
    },
    {
        pattern: 'AIza[0-9A-Za-z\\-_]{35}',
        replacement: 'GCP_API_KEY',
        extensions: ''
    },
    {
        pattern: '(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36}|github_pat_[A-Za-z0-9_]{22,}',
        replacement: 'GITHUB_TOKEN',
        extensions: ''
    },
    {
        pattern: 'eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}',
        replacement: 'JWT_TOKEN',
        extensions: ''
    },
    {
        pattern: '-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\\s\\S]*?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----',
        replacement: 'PRIVATE_KEY',
        extensions: ''
    },
    {
        pattern: 'Bearer\\s+[A-Za-z0-9\\-._~+/]+=*',
        replacement: 'BEARER_TOKEN',
        extensions: ''
    },
    {
        pattern: '(?:password|secret|api_key|client_secret)\\s*[:=]\\s*[\'"]?[^\\s\'"]{8,}[\'"]?',
        replacement: 'ENV_SECRET',
        extensions: 'env, properties, yaml, yml, json, toml, ini, cfg'
    }
];

export const AnonymizationManager = {
    rules: [],
    editingIndex: -1,

    init() {
        const saveBtn = document.getElementById('btn-anon-save');
        const cancelBtn = document.getElementById('btn-anon-cancel');
        saveBtn?.addEventListener('click', () => this.saveRuleFromInputs());
        cancelBtn?.addEventListener('click', () => this.resetInputs());

        // Inject 1-click Standard Secret Guardrails preset button next to Add/Cancel
        if (saveBtn && saveBtn.parentElement && !document.getElementById('btn-anon-load-presets')) {
            const presetBtn = document.createElement('vscode-button');
            presetBtn.id = 'btn-anon-load-presets';
            presetBtn.setAttribute('appearance', 'secondary');
            presetBtn.setAttribute('style', 'font-size: 11px; margin-left: auto;');
            presetBtn.setAttribute(
                'data-tooltip',
                'Load standard secret detection regexes (AWS, GCP, GitHub, JWT, Private Keys, Bearer, .env secrets)'
            );
            presetBtn.textContent = '🛡️ Load Secret Guardrails';
            presetBtn.addEventListener('click', () => this.loadStandardSecretGuardrails());
            saveBtn.parentElement.appendChild(presetBtn);
        }

        this.renderTable();
    },

    loadStandardSecretGuardrails() {
        const existingPatterns = new Set(this.rules.map((r) => r.pattern));
        let added = 0;

        for (const preset of STANDARD_SECRET_GUARDRAILS) {
            if (!existingPatterns.has(preset.pattern)) {
                this.rules.push({ ...preset });
                existingPatterns.add(preset.pattern);
                added += 1;
            }
        }

        if (added > 0) {
            this.renderTable();
            UIController.checkSyncStatus();
            if (typeof window.forceGlobalSummariesUpdate === 'function') {
                window.forceGlobalSummariesUpdate();
            }
        }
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

    renderTable() {
        const tbody = document.getElementById('anonRulesTableBody');
        if (!tbody) return;

        if (this.rules.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" style="padding: 6px; font-style: italic; font-weight: normal; font-family: inherit; font-size: inherit; color: var(--vscode-descriptionForeground); text-align: center;">No anonymization rules configured</td></tr>';
            return;
        }

        tbody.innerHTML = this.rules.map((rule, idx) => `
            <tr>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal; word-break: break-all;">${escapeHtml(rule.pattern)}</td>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${escapeHtml(rule.replacement)}</td>
                <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${escapeHtml(rule.extensions || 'All')}</td>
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