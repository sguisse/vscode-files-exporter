import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el, formatFileSize, formatFileSourceLabel, populateSelect } from '../ai-chat-state.js';

export class LeftFooterComponent {
    constructor(state, {
        referencesTab,
        onFetchModels,
        onCopyPrompt,
        onRunPrompt,
        onQuickOpenRefs,
        onModelChanged
    } = {}) {
        this.state = state;
        this.referencesTab = referencesTab;
        this.onFetchModels = onFetchModels;
        this.onCopyPrompt = onCopyPrompt;
        this.onRunPrompt = onRunPrompt;
        this.onQuickOpenRefs = onQuickOpenRefs;
        this.onModelChanged = onModelChanged;
        this.activeCapabilities = null;
    }

    init() {
        el('ai-chat-model-select')?.addEventListener('change', () => {
            this.onModelChanged?.();
        });
        el('btn-ai-chat-open-models-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenModelsConfig');
        });
        el('btn-ai-chat-fetch-models')?.addEventListener('click', () => {
            this.onFetchModels?.();
        });
        el('btn-ai-chat-copy-prompt')?.addEventListener('click', () => {
            this.onCopyPrompt?.();
        });
        el('btn-ai-chat-run-playwright')?.addEventListener('click', () => {
            this.onRunPrompt?.();
        });
        el('btn-ai-chat-stop-run')?.addEventListener('click', () => {
            bridge.postMessage('aiChatStopRun');
        });
    }

    populateModelsForTarget(targetId, preferredOptionId) {
        const selectEl = el('ai-chat-model-select');
        if (!selectEl) return;
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = targetId
            ? targets.find((t) => t.targetId === targetId)
            : targets[0];
        const options = targetCfg?.options || [];
        if (options.length === 0) {
            selectEl.innerHTML = '<option value="">Default (Fetch models to discover)</option>';
            selectEl.disabled = true;
            return;
        }
        const currentVal = preferredOptionId || selectEl.value;
        const selectedId = options.some((o) => o.id === currentVal)
            ? currentVal
            : (targetCfg?.defaultOptionId || options[0]?.id || '');
        populateSelect(selectEl, options, selectedId, 'label');
        selectEl.disabled = false;
    }

    getSelectedModelId() {
        return el('ai-chat-model-select')?.value || '';
    }

    getSelectedModelOption(targetId) {
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = targetId
            ? targets.find((t) => t.targetId === targetId)
            : targets[0];
        const options = targetCfg?.options || [];
        const selectedId = this.getSelectedModelId();
        return options.find((o) => o.id === selectedId)
            || options.find((o) => o.id === targetCfg?.defaultOptionId)
            || options[0]
            || null;
    }

    applyCapabilities(capabilities) {
        if (!capabilities) return;
        this.activeCapabilities = capabilities;
        const sendBtn = el('btn-ai-chat-run-playwright');
        const sendLabel = sendBtn?.querySelector('span:not(.codicon)');
        if (sendLabel) {
            sendLabel.textContent = capabilities.sendButtonLabel || 'Send';
        }
        if (sendBtn) {
            const tip = capabilities.category === 'sdk'
                ? 'Send prompt via selected local SDK / VS Code Language Model'
                : (capabilities.category === 'local'
                    ? 'Send prompt to local LLM server and stream response'
                    : 'Send prompt via warm Playwright Chrome session and capture response');
            sendBtn.setAttribute('data-tooltip', tip);
        }
        const fetchModelsBtn = el('btn-ai-chat-fetch-models');
        if (fetchModelsBtn) {
            fetchModelsBtn.hidden = capabilities.supportsModelDiscovery === false;
            const fetchTip = capabilities.transport === 'ollama'
                ? 'Query installed Ollama models (/api/tags) and preview models.yaml diff'
                : (capabilities.transport === 'vscode-lm'
                    ? 'Discover available VS Code LM / GitHub Copilot models and preview models.yaml diff'
                    : 'Fetch available models from target and preview models.yaml diff');
            fetchModelsBtn.setAttribute('data-tooltip', fetchTip);
        }
        const fetchNotebooksBtn = el('btn-ai-chat-fetch-notebooks');
        if (fetchNotebooksBtn) {
            fetchNotebooksBtn.disabled = this.state.isBusy || capabilities.supportsNotebooks === false;
        }
    }

    getResponseTimeoutSeconds() {
        const rawTimeout = Number(el('ai-chat-timeout-seconds')?.value);
        const defaultTimeout = Number(this.state.bundle?.responseTimeoutSeconds) || 60;
        return Number.isFinite(rawTimeout) && rawTimeout >= 5
            ? Math.min(600, Math.round(rawTimeout))
            : defaultTimeout;
    }

    setResponseTimeoutSeconds(seconds) {
        const timeoutEl = el('ai-chat-timeout-seconds');
        if (timeoutEl) {
            timeoutEl.value = String(seconds || 60);
        }
    }

    setBusy(busy) {
        const sendBtn = el('btn-ai-chat-run-playwright');
        const stopBtn = el('btn-ai-chat-stop-run');
        const fetchModelsBtn = el('btn-ai-chat-fetch-models');
        const fetchNotebooksBtn = el('btn-ai-chat-fetch-notebooks');
        if (sendBtn) {
            sendBtn.disabled = busy;
            sendBtn.classList.toggle('loading', busy);
        }
        if (stopBtn) {
            stopBtn.hidden = !busy;
            stopBtn.disabled = !busy;
        }
        if (fetchModelsBtn) fetchModelsBtn.disabled = busy;
        const notebooksUnsupported = this.activeCapabilities?.supportsNotebooks === false;
        if (fetchNotebooksBtn) fetchNotebooksBtn.disabled = busy || notebooksUnsupported;
    }

    renderActiveRefsBar() {
        const chipsEl = el('ai-chat-active-refs-chips');
        const tabBadge = el('ai-chat-references-badge');
        const totalCount = this.state.selectedNotebookIds.length
            + (this.state.includeLatestExport ? 1 : 0)
            + this.state.externalFiles.length
            + this.state.selectedExtraSkillIds.length;

        if (tabBadge) {
            tabBadge.hidden = totalCount === 0;
            tabBadge.textContent = totalCount > 99 ? '99+' : String(totalCount);
        }
        if (!chipsEl) return;

        const notebooksSupported = this.activeCapabilities?.supportsNotebooks !== false;
        const notebooks = this.referencesTab.getNotebooksForCurrentTarget();
        const byId = new Map(notebooks.map((nb) => [nb.id, nb]));
        const chips = this.state.selectedNotebookIds.map((id) => {
            const nb = byId.get(id);
            const title = nb?.title || id;
            const isMissing = notebooksSupported && !nb;
            const st = (notebooksSupported && !isMissing) ? this.referencesTab.getNotebookAttachStatus(id) : null;
            const details = !notebooksSupported
                ? `${title} — Web Chat only (ignored by active SDK/Local target)`
                : (nb
                    ? [nb.title, st ? st.label : '', typeof nb.sourcesCount === 'number' ? `${nb.sourcesCount} sources` : '', nb.createdLabel || ''].filter(Boolean).join(' • ')
                    : `${id} (missing in notebooks.yaml)`);
            return `
                <span class="ai-chat-ref-chip${isMissing ? ' is-missing' : ''}${!notebooksSupported ? ' is-unsupported' : ''}" data-tooltip="${escapeAttr(details)}">
                    <span class="codicon codicon-book"></span>
                    ${st ? `<span class="ai-chat-ref-chip-dot is-${st.shortDot}"></span>` : ''}
                    <span class="ai-chat-ref-chip-text">${escapeHtml(title)}</span>
                    <button type="button" class="ai-chat-ref-chip-remove" data-remove-notebook-id="${escapeAttr(id)}" aria-label="Remove ${escapeAttr(title)}">
                        <span class="codicon codicon-close"></span>
                    </button>
                </span>
            `;
        });
        if (this.state.includeLatestExport) {
            const exportFiles = Array.isArray(this.state.latestExportInfo?.files) ? this.state.latestExportInfo.files : [];
            const exportMissing = exportFiles.length === 0;
            const isStale = Boolean(this.state.latestExportInfo?.isStale);
            const exportSt = !exportMissing ? this.referencesTab.getLatestExportAttachStatus() : null;
            const tip = exportMissing
                ? 'Latest Export (auto) — no export artifact found yet'
                : `Latest Export (auto)${exportSt ? ` [${exportSt.label}]` : ''}: ${exportFiles.map((f) => f.label).join(', ')} (${formatFileSize(this.state.latestExportInfo.totalSizeBytes)})${isStale ? ` — STALE: ${this.state.latestExportInfo.staleReason || ''}` : ''}`;
            chips.push(`
                <span class="ai-chat-ref-chip is-export${exportMissing ? ' is-missing' : (isStale ? ' is-stale' : '')}" data-tooltip="${escapeAttr(tip)}">
                    <span class="codicon codicon-zap"></span>
                    ${exportSt ? `<span class="ai-chat-ref-chip-dot is-${exportSt.shortDot}"></span>` : ''}
                    <span class="ai-chat-ref-chip-text">Latest Export</span>
                    <button type="button" class="ai-chat-ref-chip-remove" data-remove-latest-export="1" aria-label="Remove Latest Export">
                        <span class="codicon codicon-close"></span>
                    </button>
                </span>
            `);
        }
        this.state.externalFiles.forEach((f) => {
            const isMissing = !f.pendingInspection && (!f.exists || !f.isFile);
            const fileSt = (!isMissing && !f.pendingInspection) ? this.referencesTab.getFileAttachStatus(f) : null;
            const tip = `${f.displayPath || f.path} • ${formatFileSourceLabel(f.source)}${fileSt ? ` • ${fileSt.label}` : ''}${isMissing ? ' • MISSING' : (!f.pendingInspection ? ` • ${formatFileSize(f.sizeBytes)}` : '')}`;
            chips.push(`
                <span class="ai-chat-ref-chip${isMissing ? ' is-missing' : ''}" data-tooltip="${escapeAttr(tip)}">
                    <span class="codicon ${isMissing ? 'codicon-warning' : 'codicon-file'}"></span>
                    ${fileSt ? `<span class="ai-chat-ref-chip-dot is-${fileSt.shortDot}"></span>` : ''}
                    <span class="ai-chat-ref-chip-text">${escapeHtml(f.label)}</span>
                    <button type="button" class="ai-chat-ref-chip-remove" data-remove-file-path="${escapeAttr(f.path)}" aria-label="Remove ${escapeAttr(f.label)}">
                        <span class="codicon codicon-close"></span>
                    </button>
                </span>
            `);
        });
        const extraSkillMap = new Map(this.referencesTab.getExtraSkills().map((s) => [s.id, s]));
        this.state.selectedExtraSkillIds.forEach((id) => {
            const sk = extraSkillMap.get(id);
            const label = sk?.name || id;
            const isMissing = !sk;
            const tip = isMissing ? `${id} (missing YAML in skills dir)` : `${label} — ${sk.description || 'Extra Skill'}`;
            chips.push(`
                <span class="ai-chat-ref-chip is-skill${isMissing ? ' is-missing' : ''}" data-tooltip="${escapeAttr(tip)}">
                    <span class="codicon codicon-sparkle"></span>
                    <span class="ai-chat-ref-chip-text">${escapeHtml(label)}</span>
                    <button type="button" class="ai-chat-ref-chip-remove" data-remove-extra-skill-id="${escapeAttr(id)}" aria-label="Remove ${escapeAttr(label)}">
                        <span class="codicon codicon-close"></span>
                    </button>
                </span>
            `);
        });

        if (chips.length === 0) {
            chips.push('<span class="ai-chat-hint-inline">No active references</span>');
        }
        chips.push('<button id="btn-ai-chat-quick-open-refs" type="button" class="ai-chat-ref-chip-add" data-tooltip="Manage Notebooks and References"><span class="codicon codicon-add"></span><span>Ref</span></button>');

        chipsEl.innerHTML = chips.join('');
        chipsEl.querySelectorAll('[data-remove-notebook-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.toggleNotebookSelection(btn.dataset.removeNotebookId);
            });
        });
        chipsEl.querySelectorAll('[data-remove-latest-export]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.disableLatestExport();
            });
        });
        chipsEl.querySelectorAll('[data-remove-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.removeExternalFile(btn.dataset.removeFilePath);
            });
        });
        chipsEl.querySelectorAll('[data-remove-extra-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.toggleExtraSkillSelection(btn.dataset.removeExtraSkillId);
            });
        });
        el('btn-ai-chat-quick-open-refs')?.addEventListener('click', () => {
            this.onQuickOpenRefs?.();
        });
    }
}
