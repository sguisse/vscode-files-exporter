import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el, estimateTokens, formatFileSize, formatFileSourceLabel, formatTokenCount, populateSelect } from '../ai-chat-state.js';
import { imageReferenceIcon, initImagePreviews } from './image-preview.component.js';

const PINNED_MODELS_STORAGE_KEY = 'vfe.aiChat.pinnedModels.v1';

export class LeftFooterComponent {
    constructor(state, {
        referencesTab,
        onFetchModels,
        onCopyPrompt,
        onRunPrompt,
        onQuickOpenRefs,
        onModelChanged,
        onSetDefaultModel,
        onToggleExchangeContext,
        onExchangeContextModeChanged
    } = {}) {
        this.state = state;
        this.referencesTab = referencesTab;
        this.onFetchModels = onFetchModels;
        this.onCopyPrompt = onCopyPrompt;
        this.onRunPrompt = onRunPrompt;
        this.onQuickOpenRefs = onQuickOpenRefs;
        this.onModelChanged = onModelChanged;
        this.onSetDefaultModel = onSetDefaultModel;
        this.onToggleExchangeContext = onToggleExchangeContext;
        this.onExchangeContextModeChanged = onExchangeContextModeChanged;
        this.activeCapabilities = null;
        this.currentTargetId = '';
        this.pinnedModelsByTarget = this.loadPinnedModels();
        this.measureCanvas = null;
    }

    init() {
        initImagePreviews(el('ai-chat-active-refs-chips'));
        el('ai-chat-model-select')?.addEventListener('change', () => {
            this.refreshDefaultModelStar();
            this.refreshPinModelButton();
            this.onModelChanged?.();
        });
        el('btn-ai-chat-set-default-model')?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            const modelId = this.getSelectedModelId();
            if (!modelId) return;
            this.onSetDefaultModel?.(modelId);
        });
        el('btn-ai-chat-pin-model')?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            this.togglePinSelectedModel();
        });
        el('btn-ai-chat-open-models-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenModelsConfig');
        });
        el('btn-ai-chat-fetch-models')?.addEventListener('click', () => {
            this.onFetchModels?.();
        });
        el('btn-ai-chat-toggle-exchange-ctx')?.addEventListener('click', () => {
            this.onToggleExchangeContext?.();
        });
        el('ai-chat-exchange-ctx-mode')?.addEventListener('change', (e) => {
            const mode = e.target?.value === 'full' ? 'full' : 'compact';
            this.onExchangeContextModeChanged?.(mode);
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
        this.refreshExchangeContextControls();
    }

    getEligibleExchangeEntries() {
        const entries = Array.isArray(this.state.sessionEntries) ? this.state.sessionEntries : [];
        return entries.filter((entry) => {
            if (!entry) return false;
            const hasReply = Boolean(
                (entry.rawResponse || '').trim()
                || (entry.patchText || '').trim()
                || (entry.errorMessage || '').trim()
            );
            const hasReq = Boolean((entry.expectedText || '').trim() || (entry.assembledPrompt || '').trim());
            return hasReq && (hasReply || entry.rating === 'dislike');
        });
    }

    estimateExchangeContextTokens(entries, mode) {
        if (!Array.isArray(entries) || entries.length === 0) {
            return { tokens: 0, excludedDisliked: 0 };
        }
        let chars = 60;
        let excludedDisliked = 0;
        entries.slice(-20).forEach((entry) => {
            const reqText = String(entry.expectedText || '').trim()
                || (mode === 'full' ? String(entry.assembledPrompt || '').trim() : '')
                || String(entry.commitMessage || '').trim();
            const clampedReq = mode === 'compact' ? Math.min(reqText.length, 1600) : reqText.length;
            chars += clampedReq + 80;
            if (entry.rating === 'dislike') {
                excludedDisliked += 1;
                chars += 48;
                return;
            }
            if (mode === 'compact') {
                const patch = String(entry.patchText || '').trim();
                const respLen = patch
                    ? Math.min(1200, (entry.commitMessage || '').length + 180)
                    : Math.min(1200, String(entry.rawResponse || entry.errorMessage || '').length);
                chars += respLen;
            } else {
                chars += String(entry.rawResponse || entry.patchText || entry.errorMessage || '').length;
            }
        });
        return { tokens: estimateTokens('x'.repeat(chars)), excludedDisliked };
    }

    refreshExchangeContextControls() {
        const group = el('ai-chat-exchange-ctx-group');
        const toggleBtn = el('btn-ai-chat-toggle-exchange-ctx');
        const labelEl = el('ai-chat-exchange-ctx-label');
        const modeEl = el('ai-chat-exchange-ctx-mode');
        const copyBtn = el('btn-ai-chat-copy-prompt');
        const eligible = this.getEligibleExchangeEntries();
        const enabled = Boolean(this.state.includeExchangeContext);
        const mode = this.state.exchangeContextMode === 'full' ? 'full' : 'compact';
        const { tokens, excludedDisliked } = this.estimateExchangeContextTokens(eligible, mode);

        if (group) {
            group.hidden = eligible.length === 0 && !enabled;
        }
        if (toggleBtn) {
            toggleBtn.classList.toggle('is-active', enabled);
            toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
            const tokStr = tokens > 0 ? formatTokenCount(tokens) : '0';
            const excludedStr = excludedDisliked > 0 ? `, ${excludedDisliked} disliked excluded` : '';
            const tip = enabled
                ? `Will inject ${eligible.length} prior exchange(s) as <exchange-context mode="${mode}"> (~${tokStr} tok${excludedStr})`
                : `Include ${eligible.length} prior exchange(s) as <exchange-context mode="${mode}"> (~${tokStr} tok${excludedStr}) in Copy Prompt / fork boot`;
            toggleBtn.setAttribute('data-tooltip', tip);
        }
        if (labelEl) {
            const tokStr = enabled && tokens > 0 ? ` · ~${formatTokenCount(tokens)}` : '';
            labelEl.textContent = `+ History (${eligible.length}${tokStr})`;
        }
        if (modeEl) {
            modeEl.value = mode;
            modeEl.disabled = !enabled;
        }
        if (copyBtn) {
            const tip = enabled && eligible.length > 0
                ? `Assemble <exchange-context mode="${mode}"> (${eligible.length} turn(s)) + 3 prompt blocks and copy to OS clipboard`
                : 'Assemble the 3 blocks and copy to OS clipboard';
            copyBtn.setAttribute('data-tooltip', tip);
        }
    }

    populateModelsForTarget(targetId, preferredOptionId) {
        const selectEl = el('ai-chat-model-select');
        if (!selectEl) return;
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = targetId
            ? targets.find((t) => t.targetId === targetId)
            : targets[0];
        this.currentTargetId = targetId || targetCfg?.targetId || '';
        const options = targetCfg?.options || [];
        if (options.length === 0) {
            selectEl.innerHTML = '<option value="">Default (Fetch models to discover)</option>';
            selectEl.disabled = true;
            this.refreshDefaultModelStar(this.currentTargetId);
            this.refreshPinModelButton(this.currentTargetId);
            this.adjustModelSelectWidth(selectEl);
            return;
        }
        const defaultOptionId = targetCfg?.defaultOptionId || options[0]?.id || '';
        const currentVal = preferredOptionId !== undefined ? preferredOptionId : selectEl.value;
        const selectedId = options.some((o) => o.id === currentVal)
            ? currentVal
            : defaultOptionId;
        const optionById = new Map(options.map((o) => [o.id, o]));
        const pinnedIds = this.getPinnedModelIds(this.currentTargetId).filter((id) => optionById.has(id));
        const pinnedSet = new Set(pinnedIds);
        const pinnedOptions = pinnedIds.map((id) => optionById.get(id)).filter(Boolean);
        const regularOptions = options.filter((o) => !pinnedSet.has(o.id));
        const renderOption = (o, isPinned) => {
            const label = this.formatModelOptionLabel(o, defaultOptionId, isPinned);
            const selectedAttr = o.id === selectedId ? ' selected' : '';
            return `<option value="${escapeAttr(o.id)}"${selectedAttr}>${escapeHtml(label)}</option>`;
        };
        if (pinnedOptions.length > 0) {
            const pinnedHtml = `<optgroup label="Pinned">${pinnedOptions.map((o) => renderOption(o, true)).join('')}</optgroup>`;
            const regularHtml = regularOptions.length > 0
                ? `<optgroup label="All Models">${regularOptions.map((o) => renderOption(o, false)).join('')}</optgroup>`
                : '';
            selectEl.innerHTML = `${pinnedHtml}${regularHtml}`;
        } else {
            selectEl.innerHTML = options.map((o) => renderOption(o, false)).join('');
        }
        selectEl.value = selectedId;
        selectEl.disabled = false;
        this.adjustModelSelectWidth(selectEl);
        this.refreshDefaultModelStar(this.currentTargetId);
        this.refreshPinModelButton(this.currentTargetId);
    }

    selectDefaultModelForTarget(targetId) {
        const effectiveTargetId = targetId || this.currentTargetId;
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = effectiveTargetId
            ? targets.find((t) => t.targetId === effectiveTargetId)
            : targets[0];
        const defaultOptionId = targetCfg?.defaultOptionId || targetCfg?.options?.[0]?.id || '';
        this.populateModelsForTarget(effectiveTargetId, defaultOptionId);
    }

    refreshDefaultModelStar(targetId = this.currentTargetId) {
        const btn = el('btn-ai-chat-set-default-model');
        const icon = el('ai-chat-set-default-model-icon');
        if (!btn) return;
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = targetId
            ? targets.find((t) => t.targetId === targetId)
            : targets[0];
        const hasOptions = (targetCfg?.options?.length || 0) > 0;
        const selectedId = this.getSelectedModelId();
        const defaultId = targetCfg?.defaultOptionId || '';
        const isDefault = Boolean(hasOptions && selectedId && selectedId === defaultId);
        btn.disabled = !hasOptions || !selectedId || this.state.isBusy;
        btn.classList.toggle('is-default', isDefault);
        btn.setAttribute('aria-pressed', isDefault ? 'true' : 'false');
        if (icon) {
            icon.className = isDefault ? 'codicon codicon-star-full' : 'codicon codicon-star-empty';
        }
        btn.setAttribute(
            'data-tooltip',
            isDefault
                ? 'Default model for this LLM (selected automatically in new sessions)'
                : 'Set selected model as default for this LLM in models.yaml'
        );
    }

    loadPinnedModels() {
        try {
            const raw = window.localStorage?.getItem(PINNED_MODELS_STORAGE_KEY);
            if (!raw) return {};
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                return {};
            }
            const cleaned = {};
            Object.entries(parsed).forEach(([targetId, list]) => {
                if (Array.isArray(list)) {
                    cleaned[targetId] = [...new Set(list.map((id) => String(id || '').trim()).filter(Boolean))];
                }
            });
            return cleaned;
        } catch {
            return {};
        }
    }

    savePinnedModels() {
        try {
            window.localStorage?.setItem(PINNED_MODELS_STORAGE_KEY, JSON.stringify(this.pinnedModelsByTarget));
        } catch {
            // ignore storage errors
        }
    }

    getPinnedModelIds(targetId = this.currentTargetId) {
        const key = String(targetId || '').trim();
        if (!key) return [];
        const list = this.pinnedModelsByTarget[key];
        return Array.isArray(list) ? list : [];
    }

    isModelPinned(targetId, modelId) {
        const id = String(modelId || '').trim();
        if (!id) return false;
        return this.getPinnedModelIds(targetId).includes(id);
    }

    togglePinSelectedModel() {
        const targetId = String(this.currentTargetId || '').trim();
        const modelId = this.getSelectedModelId();
        if (!targetId || !modelId) return;
        const current = this.getPinnedModelIds(targetId);
        if (current.includes(modelId)) {
            const next = current.filter((id) => id !== modelId);
            if (next.length > 0) {
                this.pinnedModelsByTarget[targetId] = next;
            } else {
                delete this.pinnedModelsByTarget[targetId];
            }
        } else {
            this.pinnedModelsByTarget[targetId] = [...current, modelId];
        }
        this.savePinnedModels();
        this.populateModelsForTarget(targetId, modelId);
    }

    refreshPinModelButton(targetId = this.currentTargetId) {
        const btn = el('btn-ai-chat-pin-model');
        const icon = el('ai-chat-pin-model-icon');
        if (!btn) return;
        const targets = this.state.bundle?.modelsDoc?.targets || [];
        const targetCfg = targetId
            ? targets.find((t) => t.targetId === targetId)
            : targets[0];
        const hasOptions = (targetCfg?.options?.length || 0) > 0;
        const selectedId = this.getSelectedModelId();
        const isPinned = Boolean(hasOptions && selectedId && this.isModelPinned(targetId || targetCfg?.targetId || '', selectedId));
        btn.disabled = !hasOptions || !selectedId || this.state.isBusy;
        btn.classList.toggle('is-pinned', isPinned);
        btn.setAttribute('aria-pressed', isPinned ? 'true' : 'false');
        btn.setAttribute('aria-label', isPinned ? 'Unpin selected model from top' : 'Pin selected model to top');
        if (icon) {
            icon.className = isPinned ? 'codicon codicon-pinned' : 'codicon codicon-pin';
        }
        btn.setAttribute(
            'data-tooltip',
            isPinned
                ? 'Unpin this model from the top of the Models list'
                : 'Pin this model to the top of the Models list (multiple pins supported)'
        );
    }

    formatModelOptionLabel(option, defaultOptionId, isPinned) {
        const prefixes = [];
        if (isPinned) prefixes.push('📌');
        if (option.id === defaultOptionId) prefixes.push('★');
        return prefixes.length > 0 ? `${prefixes.join(' ')} ${option.label}` : String(option.label || option.id || '');
    }

    adjustModelSelectWidth(selectEl) {
        if (!selectEl) return;
        const options = Array.from(selectEl.options || []);
        if (options.length === 0) {
            selectEl.style.width = '';
            return;
        }
        let maxTextWidth = 0;
        const computed = window.getComputedStyle(selectEl);
        const font = computed.font
            || `${computed.fontWeight || '400'} ${computed.fontSize || '12px'} ${computed.fontFamily || 'sans-serif'}`;
        if (!this.measureCanvas) {
            this.measureCanvas = document.createElement('canvas');
        }
        const ctx = this.measureCanvas.getContext('2d');
        if (ctx) {
            ctx.font = font;
            options.forEach((opt) => {
                const text = opt.textContent || '';
                const w = ctx.measureText(text).width;
                if (w > maxTextWidth) maxTextWidth = w;
            });
        } else {
            const maxChars = options.reduce((max, opt) => Math.max(max, (opt.textContent || '').length), 0);
            maxTextWidth = maxChars * 7.2;
        }
        const padLeft = parseFloat(computed.paddingLeft) || 8;
        const padRight = parseFloat(computed.paddingRight) || 8;
        const borderLeft = parseFloat(computed.borderLeftWidth) || 1;
        const borderRight = parseFloat(computed.borderRightWidth) || 1;
        const chevronExtra = 30;
        const desiredWidth = Math.ceil(maxTextWidth + padLeft + padRight + borderLeft + borderRight + chevronExtra);
        const clampedWidth = Math.max(140, Math.min(680, desiredWidth));
        selectEl.style.width = `${clampedWidth}px`;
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
        this.refreshDefaultModelStar();
        this.refreshPinModelButton();
    }

    // A green "attached" dot is a button when it can re-attach its reference on the next send.
    statusDotHtml(status, reattachAttr = '') {
        const base = `ai-chat-ref-chip-dot is-${status.shortDot}`;
        if (!reattachAttr || status.shortDot !== 'attached') return `<span class="${base}"></span>`;
        return `<button type="button" class="${base} is-reattachable" ${reattachAttr} data-tooltip="Attached: click to re-attach, reloading the current content from disk on the next send" aria-label="Re-attach on next send"></button>`;
    }

    renderActiveRefsBar() {
        const chipsEl = el('ai-chat-active-refs-chips');
        const tabBadge = el('ai-chat-references-badge');
        const notebooksSupported = this.activeCapabilities?.supportsNotebooks !== false;
        const totalCount = (notebooksSupported ? this.state.selectedNotebookIds.length : 0)
            + (this.state.includeLatestExport ? 1 : 0)
            + this.state.externalFiles.length
            + this.state.selectedExtraSkillIds.length;

        if (tabBadge) {
            tabBadge.hidden = totalCount === 0;
            tabBadge.textContent = totalCount > 99 ? '99+' : String(totalCount);
        }
        if (!chipsEl) return;

        const notebooks = notebooksSupported ? this.referencesTab.getNotebooksForCurrentTarget() : [];
        const byId = new Map(notebooks.map((nb) => [nb.id, nb]));
        const chips = notebooksSupported ? this.state.selectedNotebookIds.map((id) => {
            const nb = byId.get(id);
            const title = nb?.title || id;
            const isMissing = !nb;
            const st = !isMissing ? this.referencesTab.getNotebookAttachStatus(id) : null;
            const details = nb
                ? [nb.title, st ? st.label : '', typeof nb.sourcesCount === 'number' ? `${nb.sourcesCount} sources` : '', nb.createdLabel || ''].filter(Boolean).join(' • ')
                : `${id} (missing in notebooks.yaml)`;
            return `
                <span class="ai-chat-ref-chip${isMissing ? ' is-missing' : ''}" data-tooltip="${escapeAttr(details)}">
                    <span class="codicon codicon-book"></span>
                    ${st ? `<span class="ai-chat-ref-chip-dot is-${st.shortDot}"></span>` : ''}
                    <span class="ai-chat-ref-chip-text">${escapeHtml(title)}</span>
                    <button type="button" class="ai-chat-ref-chip-remove" data-remove-notebook-id="${escapeAttr(id)}" aria-label="Remove ${escapeAttr(title)}">
                        <span class="codicon codicon-close"></span>
                    </button>
                </span>
            `;
        }) : [];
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
                    ${exportSt ? this.statusDotHtml(exportSt, 'data-reattach-export="1"') : ''}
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
                <span class="ai-chat-ref-chip${isMissing ? ' is-missing' : ''}" ${f.source === 'clipboard' && !isMissing ? '' : `data-tooltip="${escapeAttr(tip)}"`}>
                    ${imageReferenceIcon(f, isMissing)}
                    ${fileSt ? this.statusDotHtml(fileSt, `data-reattach-file-path="${escapeAttr(f.path)}"`) : ''}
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
        chipsEl.querySelectorAll('[data-reattach-file-path]').forEach((dot) => {
            dot.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.reattachFiles([dot.dataset.reattachFilePath]);
            });
        });
        chipsEl.querySelectorAll('[data-reattach-export]').forEach((dot) => {
            dot.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.referencesTab.reattachFiles((this.state.latestExportInfo?.files || []).map((f) => f.path));
            });
        });
        el('btn-ai-chat-quick-open-refs')?.addEventListener('click', () => {
            this.onQuickOpenRefs?.();
        });
    }
}
