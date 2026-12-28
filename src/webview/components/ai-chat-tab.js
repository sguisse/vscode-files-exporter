import { bridge } from '../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../js/core/dom-safe.js';

const BACKTICKS_3 = String.fromCharCode(96).repeat(3);

export class AiChatTab {
    constructor() {
        this.bundle = null;
        this.currentRepo = '';
        this.repoGitInfo = { headTimestampMs: null, recentCommitTimestampsMs: [] };
        this.activeSession = null;
        this.activeHistoryId = '';
        this.activeSkillModalId = '';
        this.activePresetModalKind = '';
        this.activeLeftTab = 'prompt';
        this.terminalUnreadCount = 0;
        this.terminalLines = [];
        this.lastParsed = null;
        this.lastErrorContextForChat = '';
        this.lastMissingFiles = [];
        this.resultMode = 'patch';
        this.hasRevertSnapshot = false;
        this.rawViewOverride = false;
        this.isStreamingResponse = false;
        this.pendingYamlSync = null;
        this.selectedNotebookIds = [];
        this.notebookSearchQuery = '';
        this.notebookSortMode = 'alpha-asc';
        this.notebooksCardCollapsed = true;
        this.persistedRepoKey = '';
        this.includeLatestExport = false;
        this.latestExportInfo = null;
        this.externalFiles = [];
        this.externalFilesCardCollapsed = true;
        this.isRefreshingExport = false;
        this.selectedExtraSkillIds = [];
        this.extraSkillSearchQuery = '';
        this.extraSkillSortMode = 'alpha-asc';
        this.extraSkillsCardCollapsed = true;
        this.selectedReferenceKitId = '';
        this.attachPolicy = 'new-session-or-changed';
        this.sessionLedger = { sessionUrl: '', notebooks: {}, files: {} };
        this.pendingContinueAfterApply = false;
        this.isBusy = false;
        this.initialized = false;
    }

    el(id) {
        return document.getElementById(id);
    }

    init() {
        if (this.initialized) {
            return;
        }
        this.initialized = true;
        this.bindToolbarEvents();
        this.bindLeftTabsEvents();
        this.bindPromptEvents();
        this.bindResultEvents();
        this.bindHistoryEvents();
        this.bindSkillModalEvents();
        this.bindPresetModalEvents();
        this.bindYamlSyncBarEvents();
        this.bindReferencesEvents();
        this.initSplitPane();
        this.initResultVerticalSplit();
        this.initTextareaCopyButtons();
        this.refreshActionButtons();
        bridge.postMessage('aiChatLoadConfig');
    }

    bindToolbarEvents() {
        this.el('btn-ai-chat-open-targets-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'targets' });
        });
        this.el('btn-ai-chat-open-models-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenModelsConfig');
        });
        this.el('btn-ai-chat-fetch-models')?.addEventListener('click', () => {
            if (this.isBusy) return;
            this.hideErrorBanner();
            this.switchLeftTab('terminal');
            this.updateProgress({ step: 1, total: 3, label: 'Starting', detail: 'Fetching models', state: 'running' });
            this.setBusy(true, 'Fetching models from web chat...');
            bridge.postMessage('aiChatFetchModelsFromTarget', {
                targetId: this.el('ai-chat-target-select')?.value || 'google-gemini',
                headless: !!this.el('ai-chat-headless')?.checked
            });
        });
        this.el('ai-chat-target-select')?.addEventListener('change', (e) => {
            this.populateModelsForTarget(e.target.value);
            this.renderNotebooksReferenceList();
            this.renderActiveRefsBar();
        });
        this.el('btn-ai-chat-reload-config')?.addEventListener('click', () => {
            bridge.postMessage('aiChatReloadConfig');
        });
        this.el('btn-ai-chat-skill-patch')?.addEventListener('click', () => {
            this.openSkillModal('git-patch-manifest-builder');
        });
        this.el('btn-ai-chat-skill-missing')?.addEventListener('click', () => {
            this.openSkillModal('missing-files-list-builder');
        });
        this.el('btn-ai-chat-close-browser')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCloseBrowser');
        });
        this.el('btn-ai-chat-open-validators-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'validators' });
        });
        this.el('btn-ai-chat-toggle-history')?.addEventListener('click', () => {
            const panel = this.el('ai-chat-history-panel');
            if (!panel) return;
            this.setHistoryPanelOpen(panel.hidden);
        });
        this.el('btn-ai-chat-open-session')?.addEventListener('click', () => {
            if (this.activeSession?.sessionUrl) {
                bridge.postMessage('aiChatOpenSessionUrl', { url: this.activeSession.sessionUrl });
            }
        });
        this.el('tab-main-ai-chat')?.addEventListener('click', () => {
            if (!this.bundle) {
                bridge.postMessage('aiChatLoadConfig');
            }
        });
    }

    bindLeftTabsEvents() {
        this.el('btn-ai-chat-left-tab-prompt')?.addEventListener('click', () => {
            this.switchLeftTab('prompt');
        });
        this.el('btn-ai-chat-left-tab-references')?.addEventListener('click', () => {
            this.switchLeftTab('references');
        });
        this.el('btn-ai-chat-left-tab-terminal')?.addEventListener('click', () => {
            this.switchLeftTab('terminal');
        });
        this.el('btn-ai-chat-terminal-copy')?.addEventListener('click', () => {
            const text = this.terminalLines.join('\n');
            bridge.postMessage('aiChatCopyText', { text, label: 'AI Chat terminal logs' });
        });
        this.el('btn-ai-chat-terminal-clear')?.addEventListener('click', () => {
            this.clearTerminal();
        });
    }

    bindPromptEvents() {
        this.el('ai-chat-context-select')?.addEventListener('change', (e) => {
            this.applySelectedPreset('contexts', e.target.value);
        });
        this.el('ai-chat-output-select')?.addEventListener('change', (e) => {
            this.applySelectedPreset('outputs', e.target.value, true);
        });
        this.el('ai-chat-inject-skill-patch')?.addEventListener('change', () => {
            this.syncOutputSkillPills();
            this.renderExtraSkillsList();
            this.renderContextBudgetBar();
        });
        this.el('ai-chat-inject-skill-missing')?.addEventListener('change', () => {
            this.syncOutputSkillPills();
            this.renderContextBudgetBar();
        });
        this.el('ai-chat-context-text')?.addEventListener('input', () => this.renderContextBudgetBar());
        this.el('ai-chat-expected-text')?.addEventListener('input', () => this.renderContextBudgetBar());
        this.el('ai-chat-output-text')?.addEventListener('input', () => {
            this.renderExtraSkillsList();
            this.renderContextBudgetBar();
        });
        this.el('btn-ai-chat-add-context-preset')?.addEventListener('click', () => {
            this.openPresetModal('contexts');
        });
        this.el('btn-ai-chat-add-output-preset')?.addEventListener('click', () => {
            this.openPresetModal('outputs');
        });
        this.el('btn-ai-chat-save-context-preset')?.addEventListener('click', () => {
            this.saveCurrentPreset('contexts');
        });
        this.el('btn-ai-chat-save-output-preset')?.addEventListener('click', () => {
            this.saveCurrentPreset('outputs');
        });
        this.el('btn-ai-chat-delete-context-preset')?.addEventListener('click', () => {
            this.deleteCurrentPreset('contexts');
        });
        this.el('btn-ai-chat-delete-output-preset')?.addEventListener('click', () => {
            this.deleteCurrentPreset('outputs');
        });
        this.el('btn-ai-chat-open-contexts-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'contexts' });
        });
        this.el('btn-ai-chat-open-outputs-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'outputs' });
        });
        this.el('btn-ai-chat-copy-prompt')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCopyPrompt', { request: this.collectPromptRequest() });
        });
        this.el('btn-ai-chat-run-playwright')?.addEventListener('click', () => {
            this.runPrompt();
        });
        this.el('btn-ai-chat-stop-run')?.addEventListener('click', () => {
            bridge.postMessage('aiChatStopRun');
        });
        this.el('ai-chat-expected-text')?.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                this.runPrompt();
            }
        });
    }

    bindResultEvents() {
        const patchEl = this.el('ai-chat-patch-output');
        const commitEl = this.el('ai-chat-commit-message');

        patchEl?.addEventListener('input', () => {
            const raw = (patchEl.value || '').trim();
            if (!raw) {
                this.clearResultOutput(false);
            } else {
                this.lastParsed = null;
                const nextMode = this.isDiffContent(raw) ? 'patch' : 'text';
                this.setResultMode(nextMode);
                if (nextMode === 'text' && !this.rawViewOverride) {
                    this.renderHtmlResponse(raw, false);
                }
            }
            this.refreshActionButtons();
        });
        commitEl?.addEventListener('input', () => this.refreshActionButtons());
        this.el('btn-ai-chat-toggle-raw')?.addEventListener('click', () => {
            if (this.resultMode !== 'text') return;
            this.rawViewOverride = !this.rawViewOverride;
            this.setResultMode('text');
            if (!this.rawViewOverride) {
                this.renderHtmlResponse(patchEl?.value || '', this.isStreamingResponse);
            } else if (patchEl) {
                patchEl.focus();
            }
        });
        const htmlEl = this.el('ai-chat-response-html');
        htmlEl?.addEventListener('paste', (e) => {
            const pasted = e.clipboardData?.getData('text/plain') || '';
            if (!pasted) return;
            e.preventDefault();
            if (patchEl) {
                patchEl.value = pasted;
            }
            this.rawViewOverride = false;
            this.isStreamingResponse = false;
            this.parseCurrentResponse(true);
        });
        this.el('btn-ai-chat-clear-response-html')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.clearResultOutput(false);
        });
        const htmlCopyBtn = this.el('btn-ai-chat-copy-response-html');
        let htmlCopyResetTimer = null;
        htmlCopyBtn?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const text = String(htmlEl?.innerText || htmlEl?.textContent || '')
                .replace(/\r\n/g, '\n')
                .trim();
            bridge.postMessage('aiChatCopyText', { text, label: 'LLM Response' });
            if (text) {
                const icon = htmlCopyBtn.querySelector('.codicon');
                htmlCopyBtn.classList.add('is-copied');
                if (icon) icon.className = 'codicon codicon-check';
                if (htmlCopyResetTimer) clearTimeout(htmlCopyResetTimer);
                htmlCopyResetTimer = setTimeout(() => {
                    htmlCopyBtn.classList.remove('is-copied');
                    if (icon) icon.className = 'codicon codicon-copy';
                }, 1500);
            }
        });

        patchEl?.addEventListener('paste', () => {
            setTimeout(() => {
                const raw = patchEl.value || '';
                if (raw.includes(BACKTICKS_3) || /^diff --git /m.test(raw)) {
                    this.parseCurrentResponse(true);
                }
            }, 30);
        });

        this.el('btn-ai-chat-parse-result')?.addEventListener('click', () => {
            this.parseCurrentResponse(true);
        });
        this.el('btn-ai-chat-preview-diff')?.addEventListener('click', () => {
            const patchText = (this.el('ai-chat-patch-output')?.value || '').trim();
            if (!patchText) {
                bridge.postMessage('showNotification', { type: 'warn', text: 'Patch block is empty.' });
                return;
            }
            bridge.postMessage('aiChatPreviewDiff', { patchText });
        });
        this.el('btn-ai-chat-apply-only')?.addEventListener('click', () => {
            this.applyPatch(false);
        });
        this.el('btn-ai-chat-apply-commit')?.addEventListener('click', () => {
            this.applyPatch(true);
        });
        this.el('btn-ai-chat-revert-patch')?.addEventListener('click', () => {
            bridge.postMessage('aiChatRevertLastPatch');
        });
        this.el('btn-ai-chat-fix-error')?.addEventListener('click', () => {
            this.sendErrorBackToChat();
        });
        this.el('btn-ai-chat-attach-missing-to-refs')?.addEventListener('click', () => {
            if (this.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAttachMissingFilesToRefs', {
                    paths: this.lastMissingFiles,
                    autoResend: false
                });
            }
        });
        this.el('btn-ai-chat-attach-missing-and-resend')?.addEventListener('click', () => {
            if (this.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAttachMissingFilesToRefs', {
                    paths: this.lastMissingFiles,
                    autoResend: true
                });
            }
        });
        this.el('btn-ai-chat-add-missing-files')?.addEventListener('click', () => {
            if (this.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAddMissingFilesToExport', {
                    paths: this.lastMissingFiles,
                    autoRunExport: false
                });
            }
        });
        this.el('btn-ai-chat-add-missing-and-switch')?.addEventListener('click', () => {
            if (this.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAddMissingFilesToExport', {
                    paths: this.lastMissingFiles,
                    autoRunExport: true
                });
            }
        });
        this.el('btn-ai-chat-apply-continue')?.addEventListener('click', () => {
            const commitMsg = (this.el('ai-chat-commit-message')?.value || '').trim();
            this.pendingContinueAfterApply = true;
            this.applyPatch(Boolean(commitMsg));
        });
    }

    bindHistoryEvents() {
        const triggerSearch = () => this.searchHistory();
        this.el('btn-ai-chat-history-search')?.addEventListener('click', triggerSearch);
        ['ai-chat-history-query', 'ai-chat-history-session'].forEach((id) => {
            this.el(id)?.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    triggerSearch();
                }
            });
        });
        ['ai-chat-history-date', 'ai-chat-history-time-from', 'ai-chat-history-time-to', 'ai-chat-history-repo'].forEach((id) => {
            this.el(id)?.addEventListener('change', triggerSearch);
        });
        this.el('btn-ai-chat-history-open-file')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'history' });
        });
        this.el('btn-ai-chat-history-clear')?.addEventListener('click', () => {
            bridge.postMessage('aiChatClearHistory');
        });
        this.el('btn-ai-chat-history-close')?.addEventListener('click', () => {
            this.setHistoryPanelOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const panel = this.el('ai-chat-history-panel');
            if (!panel || panel.hidden) return;
            if (document.querySelector('dialog[open]')) return;
            this.setHistoryPanelOpen(false);
        });
        document.addEventListener('click', (e) => {
            const panel = this.el('ai-chat-history-panel');
            if (!panel || panel.hidden) return;
            const target = e.target;
            if (!(target instanceof Node)) return;
            if (panel.contains(target)) return;
            const toggleBtn = this.el('btn-ai-chat-toggle-history');
            if (toggleBtn && toggleBtn.contains(target)) return;
            if (target.closest?.('.ai-chat-hist-delete, .ai-chat-hist-open-url')) return;
            this.setHistoryPanelOpen(false);
        });
        this.initHistoryVerticalSplit();
    }

    initHistoryVerticalSplit() {
        const resizer = this.el('ai-chat-history-resizer');
        const panel = this.el('ai-chat-history-panel');
        const stage = panel?.parentElement;
        if (!resizer || !panel || !stage) {
            return;
        }

        let dragging = false;
        resizer.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragging = true;
            resizer.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        resizer.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const panelRect = panel.getBoundingClientRect();
            const stageRect = stage.getBoundingClientRect();
            const minHeight = 140;
            const maxHeight = Math.max(minHeight, stageRect.height - 24);
            const desiredHeight = e.clientY - panelRect.top;
            const clamped = Math.max(minHeight, Math.min(maxHeight, desiredHeight));
            panel.style.maxHeight = 'none';
            panel.style.height = `${Math.round(clamped)}px`;
        });
        const stopDrag = () => {
            dragging = false;
        };
        resizer.addEventListener('pointerup', stopDrag);
        resizer.addEventListener('pointercancel', stopDrag);
    }

    bindSkillModalEvents() {
        const dialog = this.el('ai-chat-skill-modal');
        const closeModal = () => {
            if (dialog?.open) {
                dialog.close();
            }
            this.activeSkillModalId = '';
        };

        this.el('btn-ai-chat-skill-close')?.addEventListener('click', closeModal);
        dialog?.addEventListener('click', (e) => {
            if (e.target === dialog) {
                closeModal();
            }
        });
        this.el('btn-ai-chat-skill-save')?.addEventListener('click', () => {
            if (!this.activeSkillModalId) return;
            bridge.postMessage('aiChatSaveSkill', {
                skillId: this.activeSkillModalId,
                name: this.el('ai-chat-skill-name')?.value || '',
                description: this.el('ai-chat-skill-description')?.value || '',
                instructions: this.el('ai-chat-skill-instructions')?.value || ''
            });
        });
        this.el('btn-ai-chat-skill-copy')?.addEventListener('click', () => {
            if (!this.activeSkillModalId) return;
            bridge.postMessage('aiChatCopySkill', { skillId: this.activeSkillModalId });
        });
        this.el('btn-ai-chat-skill-open')?.addEventListener('click', () => {
            if (!this.activeSkillModalId) return;
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'skill', skillId: this.activeSkillModalId });
        });
        this.el('btn-ai-chat-skill-sync')?.addEventListener('click', () => {
            if (!this.activeSkillModalId || this.isBusy) return;
            this.setBusy(true, 'Syncing local YAML from Gemini Skill...');
            bridge.postMessage('aiChatSyncSkillFromTarget', {
                targetId: this.el('ai-chat-target-select')?.value || 'google-gemini',
                skillId: this.activeSkillModalId,
                headless: !!this.el('ai-chat-headless')?.checked
            });
        });
    }

    bindPresetModalEvents() {
        const dialog = this.el('ai-chat-preset-modal');
        const closeModal = () => {
            if (dialog?.open) {
                dialog.close();
            }
            this.activePresetModalKind = '';
        };

        this.el('btn-ai-chat-preset-close')?.addEventListener('click', closeModal);
        this.el('btn-ai-chat-preset-cancel')?.addEventListener('click', closeModal);
        dialog?.addEventListener('click', (e) => {
            if (e.target === dialog) {
                closeModal();
            }
        });
        this.el('btn-ai-chat-preset-save')?.addEventListener('click', () => {
            if (!this.activePresetModalKind) return;
            const label = (this.el('ai-chat-preset-label')?.value || '').trim();
            const id = (this.el('ai-chat-preset-id')?.value || '').trim();
            const content = this.el('ai-chat-preset-content')?.value || '';
            const setDefault = !!this.el('ai-chat-preset-default')?.checked;
            if (!label) {
                bridge.postMessage('showNotification', { type: 'warn', text: 'Preset label is required.' });
                this.el('ai-chat-preset-label')?.focus();
                return;
            }
            bridge.postMessage('aiChatAddPreset', {
                kind: this.activePresetModalKind,
                id,
                label,
                content,
                setDefault
            });
            closeModal();
        });
    }

    bindYamlSyncBarEvents() {
        const getKind = () => this.pendingYamlSync?.kind || 'models';
        this.el('btn-ai-chat-models-open-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenYamlDiff', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-copy-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCopyYamlDiff', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-download-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDownloadYamlDiff', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-copy-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCopyYamlProposed', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-download-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDownloadYamlProposed', { kind: getKind() });
        });
        this.el('ai-chat-yaml-ignore-counts')?.addEventListener('change', (e) => {
            if (getKind() !== 'notebooks') return;
            bridge.postMessage('aiChatToggleNotebooksIgnoreCounts', {
                ignoreCountsOnly: Boolean(e.target?.checked)
            });
        });
        this.el('btn-ai-chat-models-reset')?.addEventListener('click', () => {
            const errEl = this.el('ai-chat-models-sync-error');
            if (errEl) {
                errEl.textContent = '';
                errEl.hidden = true;
            }
            bridge.postMessage('aiChatResetYamlProposal', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-cancel')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDiscardYamlSync', { kind: getKind() });
        });
        this.el('btn-ai-chat-models-save')?.addEventListener('click', () => {
            const errEl = this.el('ai-chat-models-sync-error');
            if (errEl) {
                errEl.textContent = '';
                errEl.hidden = true;
            }
            const saveBtn = this.el('btn-ai-chat-models-save');
            if (saveBtn) saveBtn.disabled = true;
            bridge.postMessage('aiChatSaveYamlDiff', { kind: getKind() });
        });
    }

    showYamlSyncBar(payload) {
        const kind = payload?.kind === 'notebooks' ? 'notebooks' : 'models';
        const fileName = payload?.fileName || (kind === 'notebooks' ? 'notebooks.yaml' : 'models.yaml');
        this.pendingYamlSync = { ...(payload || {}), kind, fileName };
        const bar = this.el('ai-chat-models-sync-bar');
        const titleEl = this.el('ai-chat-models-sync-title');
        const summaryEl = this.el('ai-chat-models-sync-summary');
        const errEl = this.el('ai-chat-models-sync-error');
        const saveBtn = this.el('btn-ai-chat-models-save');
        const saveLabel = this.el('ai-chat-models-save-label');
        const ignoreWrap = this.el('ai-chat-yaml-ignore-counts-wrap');
        const ignoreChk = this.el('ai-chat-yaml-ignore-counts');
        if (titleEl) {
            titleEl.textContent = `VS Code Diff Open: ${payload?.targetName || 'Web Chat'} ${fileName}`;
        }
        if (saveLabel) {
            saveLabel.textContent = `Validate & Update ${fileName}`;
        }
        if (saveBtn) {
            saveBtn.setAttribute('data-tooltip', `Validate edited Proposed ${fileName} from VS Code Diff and update ${fileName}`);
            saveBtn.disabled = false;
        }
        this.el('btn-ai-chat-models-copy-diff')?.setAttribute('data-tooltip', `Copy unified diff vs current ${fileName} to clipboard`);
        this.el('btn-ai-chat-models-download-diff')?.setAttribute('data-tooltip', `Download unified diff vs current ${fileName} to Downloads folder`);
        this.el('btn-ai-chat-models-copy-yaml')?.setAttribute('data-tooltip', `Copy live Proposed ${fileName} to clipboard`);
        this.el('btn-ai-chat-models-download-yaml')?.setAttribute('data-tooltip', `Download live Proposed ${fileName} to Downloads folder`);
        this.el('btn-ai-chat-models-reset')?.setAttribute('data-tooltip', `Reset Proposed ${fileName} in VS Code Diff back to fetched values`);
        this.el('btn-ai-chat-models-cancel')?.setAttribute('data-tooltip', `Discard pending ${fileName} update and close diff`);
        if (ignoreWrap) {
            ignoreWrap.hidden = kind !== 'notebooks';
        }
        if (ignoreChk) {
            ignoreChk.checked = Boolean(payload?.notebooksSummary?.ignoreCountsOnly);
        }
        if (summaryEl) {
            if (kind === 'notebooks') {
                const s = payload?.notebooksSummary || { added: 0, removed: 0, countsChanged: 0, total: 0 };
                const pills = [
                    `<span class="ai-chat-pill ${s.added > 0 ? 'ai-chat-pill-warm' : 'ai-chat-pill-idle'}">+${Number(s.added) || 0} added</span>`,
                    `<span class="ai-chat-pill ${s.removed > 0 ? 'ai-chat-pill-error' : 'ai-chat-pill-idle'}">-${Number(s.removed) || 0} removed</span>`,
                    `<span class="ai-chat-pill ${s.countsChanged > 0 ? 'ai-chat-pill-warn' : 'ai-chat-pill-idle'}">~${Number(s.countsChanged) || 0} counts</span>`,
                    `<span class="ai-chat-pill ai-chat-pill-muted">${Number(s.total) || 0} total${payload?.hasChanges ? '' : ' (no diff)'}</span>`
                ];
                summaryEl.innerHTML = pills.join('');
            } else {
                const models = Array.isArray(payload?.detectedModels) ? payload.detectedModels : [];
                const levels = Array.isArray(payload?.detectedLevels) ? payload.detectedLevels : [];
                summaryEl.innerHTML = [
                    `<span class="ai-chat-pill ai-chat-pill-muted">Models: ${escapeHtml(models.join(', ') || 'none')}</span>`,
                    `<span class="ai-chat-pill ai-chat-pill-idle">Levels: ${escapeHtml(levels.join(', ') || 'none')}</span>`,
                    `<span class="ai-chat-pill ${payload?.hasChanges ? 'ai-chat-pill-warm' : 'ai-chat-pill-idle'}">${Number(payload?.optionCount) || 0} option(s)${payload?.hasChanges ? '' : ' (no diff)'}</span>`
                ].join('');
            }
        }
        if (errEl) {
            errEl.textContent = '';
            errEl.hidden = true;
        }
        if (bar) {
            bar.hidden = false;
        }
    }

    hideYamlSyncBar() {
        this.pendingYamlSync = null;
        const bar = this.el('ai-chat-models-sync-bar');
        if (bar) bar.hidden = true;
        const ignoreWrap = this.el('ai-chat-yaml-ignore-counts-wrap');
        if (ignoreWrap) ignoreWrap.hidden = true;
        const errEl = this.el('ai-chat-models-sync-error');
        if (errEl) {
            errEl.textContent = '';
            errEl.hidden = true;
        }
        const saveBtn = this.el('btn-ai-chat-models-save');
        if (saveBtn) saveBtn.disabled = false;
    }

    bindReferencesEvents() {
        this.el('btn-ai-chat-ref-notebooks-toggle')?.addEventListener('click', () => {
            this.notebooksCardCollapsed = !this.notebooksCardCollapsed;
            const card = this.el('ai-chat-ref-notebooks-card');
            const body = this.el('ai-chat-ref-notebooks-body');
            const btn = this.el('btn-ai-chat-ref-notebooks-toggle');
            const chev = this.el('ai-chat-ref-notebooks-chevron');
            if (card) card.classList.toggle('is-collapsed', this.notebooksCardCollapsed);
            if (body) body.hidden = this.notebooksCardCollapsed;
            if (btn) btn.setAttribute('aria-expanded', this.notebooksCardCollapsed ? 'false' : 'true');
            if (chev) chev.className = this.notebooksCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
        });
        this.el('btn-ai-chat-fetch-notebooks')?.addEventListener('click', () => {
            if (this.isBusy) return;
            this.hideErrorBanner();
            this.switchLeftTab('terminal');
            this.updateProgress({ step: 1, total: 3, label: 'Starting', detail: 'Fetching notebooks', state: 'running' });
            this.setBusy(true, 'Fetching notebooks from web chat...');
            bridge.postMessage('aiChatFetchNotebooksFromTarget', {
                targetId: this.el('ai-chat-target-select')?.value || 'google-gemini',
                headless: !!this.el('ai-chat-headless')?.checked
            });
        });
        this.el('btn-ai-chat-open-notebooks-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenNotebooksConfig');
        });
        this.el('btn-ai-chat-clear-notebooks')?.addEventListener('click', () => {
            if (this.selectedNotebookIds.length === 0) return;
            this.selectedNotebookIds = [];
            this.savePersistedReferencesForRepo();
            this.renderNotebooksReferenceList();
            this.renderActiveRefsBar();
        });
        this.el('ai-chat-ref-notebooks-search')?.addEventListener('input', (e) => {
            this.notebookSearchQuery = String(e.target?.value || '');
            this.renderNotebooksReferenceList();
        });
        this.el('ai-chat-ref-notebooks-sort')?.addEventListener('change', (e) => {
            this.notebookSortMode = this.normalizeNotebookSortMode(e.target?.value);
            this.savePersistedReferencesForRepo();
            this.renderNotebooksReferenceList();
        });
        this.el('btn-ai-chat-ref-files-toggle')?.addEventListener('click', () => {
            this.externalFilesCardCollapsed = !this.externalFilesCardCollapsed;
            const card = this.el('ai-chat-ref-files-card');
            const body = this.el('ai-chat-ref-files-body');
            const btn = this.el('btn-ai-chat-ref-files-toggle');
            const chev = this.el('ai-chat-ref-files-chevron');
            if (card) card.classList.toggle('is-collapsed', this.externalFilesCardCollapsed);
            if (body) body.hidden = this.externalFilesCardCollapsed;
            if (btn) btn.setAttribute('aria-expanded', this.externalFilesCardCollapsed ? 'false' : 'true');
            if (chev) chev.className = this.externalFilesCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
        });
        this.el('btn-ai-chat-ref-inspect-files')?.addEventListener('click', () => {
            this.resolveLatestExport();
            this.inspectExternalFilesHealth();
        });
        this.el('btn-ai-chat-ref-add-disk')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPickExternalFiles');
        });
        this.el('btn-ai-chat-ref-quick-disk')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPickExternalFiles');
        });
        this.el('btn-ai-chat-ref-toggle-latest-export')?.addEventListener('click', () => {
            this.includeLatestExport = !this.includeLatestExport;
            this.savePersistedReferencesForRepo();
            if (this.includeLatestExport) {
                this.resolveLatestExport();
            }
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
        });
        this.el('btn-ai-chat-ref-add-active')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'active-editor' });
        });
        this.el('btn-ai-chat-ref-add-open-tabs')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'open-tabs' });
        });
        this.el('btn-ai-chat-ref-add-git-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'git-diff' });
        });
        this.el('btn-ai-chat-ref-remove-missing-files')?.addEventListener('click', () => {
            this.removeMissingExternalFiles();
        });
        this.el('btn-ai-chat-ref-clean-broken')?.addEventListener('click', () => {
            this.removeMissingExternalFiles();
        });
        this.el('btn-ai-chat-clear-files')?.addEventListener('click', () => {
            if (!this.includeLatestExport && this.externalFiles.length === 0) return;
            this.includeLatestExport = false;
            this.externalFiles = [];
            this.savePersistedReferencesForRepo();
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
        });

        const card = this.el('ai-chat-ref-files-card');
        const dropzone = this.el('ai-chat-ref-files-dropzone');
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
                const rawItems = [];
                const uriList = e.dataTransfer?.getData('text/uri-list') || '';
                if (uriList) {
                    rawItems.push(...uriList.split(/\r?\n/));
                }
                const plainText = e.dataTransfer?.getData('text/plain') || '';
                if (rawItems.length === 0 && plainText) {
                    rawItems.push(...plainText.split(/\r?\n/));
                }
                if (e.dataTransfer?.files?.length) {
                    Array.from(e.dataTransfer.files).forEach((f) => {
                        if (f?.path) rawItems.push(f.path);
                    });
                }
                if (rawItems.length > 0) {
                    bridge.postMessage('aiChatAddWorkspaceExternalFiles', { mode: 'drop', rawItems });
                }
            });
        }
        this.el('ai-chat-ref-kit-select')?.addEventListener('change', (e) => {
            this.selectedReferenceKitId = String(e.target?.value || '');
            this.refreshReferenceKitButtons();
            if (this.selectedReferenceKitId) {
                this.applyReferenceKit(this.selectedReferenceKitId);
            }
        });
        this.el('btn-ai-chat-ref-kit-save')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPromptSaveReferenceKit', {
                selectedKitId: this.selectedReferenceKitId || undefined,
                selection: this.collectReferencesSelection()
            });
        });
        this.el('btn-ai-chat-ref-kit-delete')?.addEventListener('click', () => {
            if (!this.selectedReferenceKitId) return;
            bridge.postMessage('aiChatDeleteReferenceKit', { id: this.selectedReferenceKitId });
        });
        this.el('btn-ai-chat-ref-kit-open-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenReferenceKitsConfig');
        });
        this.el('btn-ai-chat-ref-skills-toggle')?.addEventListener('click', () => {
            this.setExtraSkillsCardCollapsed(!this.extraSkillsCardCollapsed);
        });
        this.el('btn-ai-chat-ref-skills-new')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPromptCreateExtraSkill');
        });
        this.el('btn-ai-chat-ref-skills-open-dir')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenSkillsDir');
        });
        this.el('btn-ai-chat-ref-skills-clear')?.addEventListener('click', () => {
            if (this.selectedExtraSkillIds.length === 0) return;
            this.selectedExtraSkillIds = [];
            this.savePersistedReferencesForRepo();
            this.renderExtraSkillsList();
            this.renderActiveRefsBar();
            this.renderContextBudgetBar();
        });
        this.el('ai-chat-ref-skills-search')?.addEventListener('input', (e) => {
            this.extraSkillSearchQuery = String(e.target?.value || '');
            this.renderExtraSkillsList();
        });
        this.el('ai-chat-ref-skills-sort')?.addEventListener('change', (e) => {
            this.extraSkillSortMode = this.normalizeNotebookSortMode(e.target?.value);
            this.savePersistedReferencesForRepo();
            this.renderExtraSkillsList();
        });
        this.el('ai-chat-ref-attach-policy')?.addEventListener('change', (e) => {
            this.attachPolicy = e.target?.value === 'always' ? 'always' : 'new-session-or-changed';
            this.savePersistedReferencesForRepo();
            this.renderNotebooksReferenceList();
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
        });
        this.el('btn-ai-chat-ref-force-reattach')?.addEventListener('click', () => {
            bridge.postMessage('aiChatResetSessionLedger');
        });
        this.el('ai-chat-new-session')?.addEventListener('change', () => {
            this.renderNotebooksReferenceList();
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
        });
        this.el('ai-chat-send-health-pill')?.addEventListener('click', () => {
            this.switchLeftTab('references');
        });
    }

    normalizeNotebookKey(text) {
        const raw = String(text || '').trim();
        const stripped = raw
            .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
            .trim();
        return (stripped || raw)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    sortNotebooksAlpha(list) {
        return [...(list || [])].sort((a, b) => {
            const keyA = this.normalizeNotebookKey(a.title);
            const keyB = this.normalizeNotebookKey(b.title);
            const cmp = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
            if (cmp !== 0) return cmp;
            return String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
        });
    }

    normalizeNotebookSortMode(raw) {
        const allowed = ['alpha-asc', 'alpha-desc', 'created-desc', 'created-asc', 'modified-desc', 'modified-asc'];
        const candidate = String(raw || '').trim();
        return allowed.includes(candidate) ? candidate : 'alpha-asc';
    }

    getNotebookSortMetaLabel(mode) {
        switch (mode) {
            case 'alpha-desc': return 'Z→A';
            case 'created-desc': return 'Created ↓';
            case 'created-asc': return 'Created ↑';
            case 'modified-desc': return 'Modified ↓';
            case 'modified-asc': return 'Modified ↑';
            default: return 'A→Z';
        }
    }

    parseNotebookDateMs(raw) {
        const input = String(raw || '').trim();
        if (!input) return null;
        if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(input)) {
            const parsedIso = Date.parse(input);
            return Number.isFinite(parsedIso) ? parsedIso : null;
        }
        const stripped = input
            .replace(/^(?:date\s+de\s+cr[eé]ation|derni[eè]re\s+modification|last\s+modified|modified|updated|modifi[eé]e?\s*(?:le)?|cr[eé][eé]e?\s*(?:le)?|created(?:\s+on)?)\s*[:\-]?\s*/i, '')
            .trim();
        if (!stripped) return null;
        const monthMap = {
            jan: 0, january: 0, janv: 0, janvier: 0,
            feb: 1, february: 1, fev: 1, fevr: 1, fevrier: 1,
            mar: 2, march: 2, mars: 2,
            apr: 3, april: 3, avr: 3, avril: 3,
            may: 4, mai: 4,
            jun: 5, june: 5, juin: 5,
            jul: 6, july: 6, juil: 6, juillet: 6,
            aug: 7, august: 7, aout: 7,
            sep: 8, sept: 8, september: 8, septembre: 8,
            oct: 9, october: 9, octobre: 9,
            nov: 10, november: 10, novembre: 10,
            dec: 11, december: 11, decembre: 11
        };
        const folded = stripped
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\./g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
        const monthFirst = folded.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
        if (monthFirst) {
            const monthIdx = monthMap[monthFirst[1]];
            const day = Number(monthFirst[2]);
            const year = Number(monthFirst[3]);
            if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
                return Date.UTC(year, monthIdx, day);
            }
        }
        const dayFirst = folded.match(/^(\d{1,2})(?:er|st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})$/);
        if (dayFirst) {
            const day = Number(dayFirst[1]);
            const monthIdx = monthMap[dayFirst[2]];
            const year = Number(dayFirst[3]);
            if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
                return Date.UTC(year, monthIdx, day);
            }
        }
        const slashDate = folded.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        if (slashDate) {
            const day = Number(slashDate[1]);
            const month = Number(slashDate[2]);
            const year = Number(slashDate[3]);
            if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1970) {
                return Date.UTC(year, month - 1, day);
            }
        }
        const fallback = Date.parse(stripped);
        return Number.isFinite(fallback) ? fallback : null;
    }

    compareNullableSortNumbers(a, b, descending) {
        if (a !== null && b !== null) {
            if (a !== b) return descending ? (b - a) : (a - b);
            return 0;
        }
        if (a !== null) return -1;
        if (b !== null) return 1;
        return 0;
    }

    sortNotebooksByMode(list, mode = this.notebookSortMode) {
        const normalized = this.normalizeNotebookSortMode(mode);
        if (normalized === 'alpha-asc') {
            return this.sortNotebooksAlpha(list);
        }
        if (normalized === 'alpha-desc') {
            return this.sortNotebooksAlpha(list).reverse();
        }
        const compareAlpha = (a, b) => {
            const cmp = this.normalizeNotebookKey(a.title).localeCompare(this.normalizeNotebookKey(b.title), undefined, { numeric: true, sensitivity: 'base' });
            return cmp !== 0 ? cmp : String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
        };
        if (normalized === 'created-desc' || normalized === 'created-asc') {
            const desc = normalized === 'created-desc';
            return [...(list || [])].sort((a, b) => {
                const cmp = this.compareNullableSortNumbers(this.parseNotebookDateMs(a.createdLabel), this.parseNotebookDateMs(b.createdLabel), desc);
                return cmp !== 0 ? cmp : compareAlpha(a, b);
            });
        }
        const desc = normalized === 'modified-desc';
        return [...(list || [])].sort((a, b) => {
            const modA = this.parseNotebookDateMs(a.lastModifiedAt) ?? this.parseNotebookDateMs(a.updatedLabel);
            const modB = this.parseNotebookDateMs(b.lastModifiedAt) ?? this.parseNotebookDateMs(b.updatedLabel);
            const modCmp = this.compareNullableSortNumbers(modA, modB, desc);
            if (modCmp !== 0) return modCmp;
            const rankA = (typeof a.recentOrder === 'number' && Number.isFinite(a.recentOrder) && a.recentOrder > 0) ? a.recentOrder : null;
            const rankB = (typeof b.recentOrder === 'number' && Number.isFinite(b.recentOrder) && b.recentOrder > 0) ? b.recentOrder : null;
            const rankCmp = this.compareNullableSortNumbers(rankA, rankB, !desc);
            if (rankCmp !== 0) return rankCmp;
            const createdCmp = this.compareNullableSortNumbers(this.parseNotebookDateMs(a.createdLabel), this.parseNotebookDateMs(b.createdLabel), desc);
            return createdCmp !== 0 ? createdCmp : compareAlpha(a, b);
        });
    }

    getNotebooksForCurrentTarget() {
        const targetId = this.el('ai-chat-target-select')?.value || this.bundle?.targetsDoc?.defaultTargetId || 'google-gemini';
        const targets = this.bundle?.notebooksDoc?.targets || [];
        const targetCfg = targets.find((t) => t.targetId === targetId) || targets[0];
        return this.sortNotebooksByMode(targetCfg?.notebooks || [], this.notebookSortMode);
    }

    tokenizeRepoMatcher(text) {
        return this.normalizeNotebookKey(text)
            .split(/[^a-z0-9]+/)
            .map((tok) => (tok.length > 3 && tok.endsWith('s') ? tok.slice(0, -1) : tok))
            .filter((tok) => tok.length >= 2);
    }

    isCurrentRepoNotebook(notebook) {
        if (!this.currentRepo || this.currentRepo === 'no-workspace' || !notebook) {
            return false;
        }
        const repoTokens = this.tokenizeRepoMatcher(this.currentRepo);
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
        const timestamps = this.repoGitInfo?.recentCommitTimestampsMs || [];
        if (!notebook || timestamps.length === 0) {
            return { commitsBehind: 0, isBehind: false };
        }
        const parsedMs = this.parseNotebookDateMs(notebook.lastModifiedAt)
            ?? this.parseNotebookDateMs(notebook.updatedLabel)
            ?? this.parseNotebookDateMs(notebook.createdLabel);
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

    getRefsStorageKey() {
        return `vfe.aiChat.refs.${this.currentRepo || 'default'}`;
    }

    loadPersistedReferencesForRepo() {
        const key = this.getRefsStorageKey();
        this.persistedRepoKey = key;
        try {
            const raw = window.localStorage.getItem(key);
            if (!raw) {
                this.selectedNotebookIds = [];
                this.includeLatestExport = false;
                this.externalFiles = [];
                this.selectedExtraSkillIds = [];
                this.attachPolicy = 'new-session-or-changed';
                this.notebookSortMode = 'alpha-asc';
                this.extraSkillSortMode = 'alpha-asc';
                return;
            }
            const parsed = JSON.parse(raw);
            this.selectedNotebookIds = Array.isArray(parsed?.notebookIds)
                ? Array.from(new Set(parsed.notebookIds.map((v) => String(v || '').trim()).filter(Boolean)))
                : [];
            this.includeLatestExport = Boolean(parsed?.includeLatestExport);
            this.externalFiles = Array.isArray(parsed?.externalFiles)
                ? parsed.externalFiles
                    .map((f) => {
                        const p = String(f?.path || '').trim();
                        if (!p) return null;
                        return {
                            path: p,
                            label: String(f?.label || p.split(/[\\/]/).pop() || p),
                            displayPath: p,
                            source: String(f?.source || 'disk'),
                            exists: true,
                            isFile: true,
                            sizeBytes: 0,
                            isEmpty: false,
                            pendingInspection: true
                        };
                    })
                    .filter(Boolean)
                : [];
            this.selectedExtraSkillIds = Array.isArray(parsed?.extraSkillIds)
                ? Array.from(new Set(parsed.extraSkillIds.map((v) => String(v || '').trim()).filter(Boolean)))
                : [];
            this.attachPolicy = parsed?.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
            this.notebookSortMode = this.normalizeNotebookSortMode(parsed?.notebookSortMode);
            this.extraSkillSortMode = this.normalizeNotebookSortMode(parsed?.extraSkillSortMode);
        } catch {
            this.selectedNotebookIds = [];
            this.includeLatestExport = false;
            this.externalFiles = [];
            this.selectedExtraSkillIds = [];
            this.attachPolicy = 'new-session-or-changed';
            this.notebookSortMode = 'alpha-asc';
            this.extraSkillSortMode = 'alpha-asc';
        }
    }

    savePersistedReferencesForRepo() {
        try {
            window.localStorage.setItem(this.getRefsStorageKey(), JSON.stringify({
                notebookIds: this.selectedNotebookIds,
                includeLatestExport: Boolean(this.includeLatestExport),
                externalFiles: this.externalFiles.map((f) => ({
                    path: f.path,
                    label: f.label,
                    source: f.source || 'disk'
                })),
                extraSkillIds: [...this.selectedExtraSkillIds],
                attachPolicy: this.attachPolicy,
                notebookSortMode: this.notebookSortMode,
                extraSkillSortMode: this.extraSkillSortMode
            }));
        } catch {
            // ignore storage errors in restricted webviews
        }
    }

    toggleNotebookSelection(notebookId) {
        const id = String(notebookId || '').trim();
        if (!id) return;
        if (this.selectedNotebookIds.includes(id)) {
            this.selectedNotebookIds = this.selectedNotebookIds.filter((item) => item !== id);
        } else {
            this.selectedNotebookIds = [...this.selectedNotebookIds, id];
        }
        this.savePersistedReferencesForRepo();
        this.renderNotebooksReferenceList();
        this.renderActiveRefsBar();
    }

    collectReferencesSelection() {
        return {
            notebookIds: [...this.selectedNotebookIds],
            includeLatestExport: Boolean(this.includeLatestExport),
            externalFiles: this.externalFiles.map((f) => ({
                path: f.path,
                ...(f.label ? { label: f.label } : {}),
                source: f.source || 'disk'
            })),
            extraSkillIds: [...this.selectedExtraSkillIds],
            attachPolicy: this.attachPolicy
        };
    }

    setExtraSkillsCardCollapsed(collapsed) {
        this.extraSkillsCardCollapsed = Boolean(collapsed);
        const card = this.el('ai-chat-ref-skills-card');
        const body = this.el('ai-chat-ref-skills-body');
        const btn = this.el('btn-ai-chat-ref-skills-toggle');
        const chev = this.el('ai-chat-ref-skills-chevron');
        if (card) card.classList.toggle('is-collapsed', this.extraSkillsCardCollapsed);
        if (body) body.hidden = this.extraSkillsCardCollapsed;
        if (btn) btn.setAttribute('aria-expanded', this.extraSkillsCardCollapsed ? 'false' : 'true');
        if (chev) chev.className = this.extraSkillsCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    }

    syncAttachPolicyControl() {
        const selectEl = this.el('ai-chat-ref-attach-policy');
        if (selectEl) {
            selectEl.value = this.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
        }
        const sortEl = this.el('ai-chat-ref-notebooks-sort');
        if (sortEl) {
            sortEl.value = this.normalizeNotebookSortMode(this.notebookSortMode);
        }
        const skillsSortEl = this.el('ai-chat-ref-skills-sort');
        if (skillsSortEl) {
            skillsSortEl.value = this.normalizeNotebookSortMode(this.extraSkillSortMode);
        }
    }

    buildClientFileFingerprint(file) {
        const size = Number.isFinite(Number(file?.sizeBytes)) ? Math.max(0, Math.floor(Number(file.sizeBytes))) : 0;
        const mtime = typeof file?.mtimeMs === 'number' && Number.isFinite(file.mtimeMs) ? Math.floor(file.mtimeMs) : 0;
        return `${file?.path || ''}|${size}|${mtime}`;
    }

    getNotebookAttachStatus(nbId) {
        if (!this.selectedNotebookIds.includes(nbId)) return null;
        const isNew = Boolean(this.el('ai-chat-new-session')?.checked);
        const hasActiveSession = Boolean(this.activeSession?.sessionUrl);
        if (isNew) {
            return { cls: 'is-will-attach', label: 'Will attach (New)', shortDot: 'will-attach', title: 'New chat session enabled — will attach on next send' };
        }
        if (this.attachPolicy === 'always') {
            return { cls: 'is-will-attach', label: 'Will attach (Always)', shortDot: 'will-attach', title: 'Attach policy set to Always' };
        }
        const ledgerMatches = hasActiveSession && this.sessionLedger?.sessionUrl === this.activeSession?.sessionUrl;
        const attachedTurn = ledgerMatches ? this.sessionLedger?.notebooks?.[nbId] : undefined;
        if (attachedTurn) {
            return { cls: 'is-attached', label: `Attached (T${attachedTurn})`, shortDot: 'attached', title: `Already attached in this session on Turn ${attachedTurn} (skipped on next send)` };
        }
        return { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Will attach as delta on next send' };
    }

    getFileAttachStatus(file) {
        if (!file?.path) return null;
        const isNew = Boolean(this.el('ai-chat-new-session')?.checked);
        const hasActiveSession = Boolean(this.activeSession?.sessionUrl);
        if (isNew) {
            return { cls: 'is-will-attach', label: 'Will attach (New)', shortDot: 'will-attach', title: 'New chat session enabled — will upload on next send' };
        }
        if (this.attachPolicy === 'always') {
            return { cls: 'is-will-attach', label: 'Will attach (Always)', shortDot: 'will-attach', title: 'Attach policy set to Always' };
        }
        const ledgerMatches = hasActiveSession && this.sessionLedger?.sessionUrl === this.activeSession?.sessionUrl;
        const prev = ledgerMatches ? this.sessionLedger?.files?.[file.path] : undefined;
        const fp = this.buildClientFileFingerprint(file);
        if (prev && prev.fingerprint === fp) {
            return { cls: 'is-attached', label: `Attached (T${prev.turn})`, shortDot: 'attached', title: `Uploaded unchanged on Turn ${prev.turn} (skipped on next send)` };
        }
        if (prev && prev.fingerprint !== fp) {
            return { cls: 'is-pending', label: 'Pending (Changed)', shortDot: 'pending', title: 'File content changed since previous upload — will re-upload on next send' };
        }
        return { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Will upload as delta on next send' };
    }

    getLatestExportAttachStatus() {
        const files = Array.isArray(this.latestExportInfo?.files) ? this.latestExportInfo.files : [];
        if (!this.includeLatestExport || files.length === 0) return null;
        const statuses = files.map((f) => this.getFileAttachStatus(f)).filter(Boolean);
        if (statuses.length === 0) return null;
        if (statuses.some((s) => s.cls === 'is-will-attach')) {
            return statuses.find((s) => s.cls === 'is-will-attach');
        }
        if (statuses.every((s) => s.cls === 'is-attached')) {
            return statuses[0];
        }
        return statuses.find((s) => s.label.includes('Changed'))
            || { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Latest Export will upload on next send' };
    }

    renderNotebooksReferenceList() {
        const listEl = this.el('ai-chat-ref-notebooks-list');
        const countEl = this.el('ai-chat-ref-notebooks-count');
        const metaEl = this.el('ai-chat-ref-notebooks-meta');
        const clearBtn = this.el('btn-ai-chat-clear-notebooks');
        if (!listEl) return;

        const allNotebooks = this.getNotebooksForCurrentTarget();
        const byId = new Map(allNotebooks.map((nb) => [nb.id, nb]));
        const selectedSet = new Set(this.selectedNotebookIds);
        const queryNorm = this.normalizeNotebookKey(this.notebookSearchQuery);

        const matchesQuery = (nb) => {
            if (!queryNorm) return true;
            const hay = this.normalizeNotebookKey(
                `${nb.title || ''} ${nb.alias || ''} ${nb.createdLabel || ''} ${(nb.tags || []).join(' ')} ${nb.id || ''}`
            );
            return hay.includes(queryNorm);
        };

        const selectedPresent = allNotebooks.filter((nb) => selectedSet.has(nb.id));
        const missingSelected = this.selectedNotebookIds
            .filter((id) => !byId.has(id))
            .map((id) => ({ id, title: id, missingOnTarget: true }));
        const selectedItems = [...selectedPresent, ...missingSelected];
        const unselectedItems = allNotebooks.filter((nb) => !selectedSet.has(nb.id) && matchesQuery(nb));

        if (countEl) {
            countEl.textContent = `${selectedItems.length} selected`;
            countEl.className = selectedItems.length > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle';
        }
        const sortEl = this.el('ai-chat-ref-notebooks-sort');
        if (sortEl && sortEl.value !== this.notebookSortMode) {
            sortEl.value = this.notebookSortMode;
        }
        if (metaEl) {
            metaEl.textContent = `${allNotebooks.length} cached • ${this.getNotebookSortMetaLabel(this.notebookSortMode)}`;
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
                const modMs = this.parseNotebookDateMs(nb.lastModifiedAt);
                if (modMs !== null) {
                    metaParts.push(`Modified ${new Date(modMs).toISOString().slice(0, 10)}`);
                }
            } else if (
                (this.notebookSortMode === 'modified-desc' || this.notebookSortMode === 'modified-asc')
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
            const nbStatus = (isSelected && !isMissing) ? this.getNotebookAttachStatus(nb.id) : null;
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
                    ${syncBtn}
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
        listEl.querySelectorAll('.ai-chat-ref-row').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.ai-chat-ref-sync-btn')) {
                    return;
                }
                this.toggleNotebookSelection(row.dataset.notebookId);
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

    formatFileSize(bytes) {
        const num = Number(bytes) || 0;
        if (num <= 0) return '0 B';
        if (num < 1024) return `${num} B`;
        if (num < 1024 * 1024) return `${(num / 1024).toFixed(num < 10240 ? 1 : 0)} KB`;
        return `${(num / (1024 * 1024)).toFixed(2)} MB`;
    }

    formatRelativeAge(mtimeMs) {
        if (!mtimeMs || !Number.isFinite(mtimeMs)) return '';
        const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
        if (diffSec < 60) return 'just now';
        if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
        if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
        return `${Math.floor(diffSec / 86400)}d ago`;
    }

    formatFileSourceLabel(source) {
        switch (source) {
            case 'latest-export': return 'Latest Export';
            case 'active-editor': return 'Active Editor';
            case 'open-tabs': return 'Open Tabs';
            case 'git-diff': return 'Git Diff';
            case 'missing-files': return 'Missing Files';
            default: return 'Disk';
        }
    }

    resolveLatestExport() {
        bridge.postMessage('aiChatResolveLatestExport', {});
    }

    inspectExternalFilesHealth() {
        if (this.externalFiles.length === 0) return;
        bridge.postMessage('aiChatInspectExternalFiles', {
            files: this.externalFiles.map((f) => ({
                path: f.path,
                label: f.label,
                source: f.source || 'disk'
            }))
        });
    }

    refreshReferencesHealthOnFocus() {
        this.resolveLatestExport();
        this.inspectExternalFilesHealth();
    }

    mergeExternalFiles(incomingFiles) {
        const byPath = new Map(this.externalFiles.map((f) => [f.path, f]));
        let added = 0;
        for (const raw of (incomingFiles || [])) {
            const p = String(raw?.path || '').trim();
            if (!p) continue;
            const prev = byPath.get(p);
            if (!prev) added++;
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
        this.externalFiles = Array.from(byPath.values());
        this.savePersistedReferencesForRepo();
        this.renderExternalFilesList();
        this.renderActiveRefsBar();
        return added;
    }

    removeExternalFile(filePath) {
        const target = String(filePath || '');
        this.externalFiles = this.externalFiles.filter((f) => f.path !== target);
        this.savePersistedReferencesForRepo();
        this.renderExternalFilesList();
        this.renderActiveRefsBar();
    }

    removeMissingExternalFiles() {
        const before = this.externalFiles.length;
        this.externalFiles = this.externalFiles.filter((f) => f.pendingInspection || (f.exists && f.isFile));
        if (this.externalFiles.length !== before) {
            this.savePersistedReferencesForRepo();
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
        }
    }

    triggerRefreshLatestExport() {
        if (this.isRefreshingExport) return;
        this.isRefreshingExport = true;
        this.renderExternalFilesList();
        bridge.postMessage('aiChatRefreshLatestExport', {});
    }

    renderExternalFilesList() {
        const listEl = this.el('ai-chat-ref-files-list');
        const countEl = this.el('ai-chat-ref-files-count');
        const clearBtn = this.el('btn-ai-chat-clear-files');
        const toggleExportBtn = this.el('btn-ai-chat-ref-toggle-latest-export');
        const healthBar = this.el('ai-chat-ref-files-health');
        const healthText = this.el('ai-chat-ref-files-health-text');
        const cleanBtn = this.el('btn-ai-chat-ref-clean-broken');
        const removeMissingIconBtn = this.el('btn-ai-chat-ref-remove-missing-files');
        if (!listEl) return;

        const exportInfo = this.latestExportInfo;
        const exportFiles = Array.isArray(exportInfo?.files) ? exportInfo.files : [];
        const totalSelected = (this.includeLatestExport ? 1 : 0) + this.externalFiles.length;
        const missingFiles = this.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile));
        const emptyFiles = this.externalFiles.filter((f) => !f.pendingInspection && f.exists && f.isFile && f.isEmpty);
        const exportMissing = this.includeLatestExport && exportFiles.length === 0;
        const totalBytes = this.externalFiles.reduce((sum, f) => sum + ((f.exists && f.isFile) ? (Number(f.sizeBytes) || 0) : 0), 0)
            + (this.includeLatestExport ? (Number(exportInfo?.totalSizeBytes) || 0) : 0);

        if (countEl) {
            countEl.textContent = `${totalSelected} selected`;
            countEl.className = missingFiles.length > 0 || exportMissing
                ? 'ai-chat-pill ai-chat-pill-error'
                : (totalSelected > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle');
        }
        if (clearBtn) {
            clearBtn.disabled = totalSelected === 0;
        }
        if (toggleExportBtn) {
            toggleExportBtn.classList.toggle('is-active', this.includeLatestExport);
            const exportTooltip = exportFiles.length > 0
                ? `Toggle Latest Export: ${exportFiles.map((f) => f.label).join(', ')} (${this.formatFileSize(exportInfo.totalSizeBytes)})`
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
                const parts = [`${totalSelected} ref${totalSelected === 1 ? '' : 's'}`, this.formatFileSize(totalBytes)];
                if (missingFiles.length > 0) {
                    parts.push(`${missingFiles.length} missing`);
                }
                if (exportMissing) {
                    parts.push('Latest Export missing');
                }
                if (emptyFiles.length > 0) {
                    parts.push(`${emptyFiles.length} empty`);
                }
                if (this.includeLatestExport && exportInfo?.isStale) {
                    parts.push('Export stale');
                }
                healthText.textContent = parts.join(' • ');
                healthBar.className = `ai-chat-ref-health-bar${(missingFiles.length > 0 || exportMissing) ? ' is-error' : ((emptyFiles.length > 0 || (this.includeLatestExport && exportInfo?.isStale)) ? ' is-warn' : '')}`;
                healthBar.hidden = false;
                if (cleanBtn) {
                    cleanBtn.hidden = missingFiles.length === 0;
                }
            }
        }

        const htmlParts = [];
        if (this.includeLatestExport) {
            const isStale = Boolean(exportInfo?.isStale);
            const ageStr = this.formatRelativeAge(exportInfo?.latestMtimeMs);
            const previewNames = exportFiles.length === 1
                ? exportFiles[0].label
                : (exportFiles.length > 1 ? `${exportFiles.length} files (${exportFiles.slice(0, 2).map((f) => f.label).join(', ')}${exportFiles.length > 2 ? ', …' : ''})` : 'No export artifact found yet');
            const metaParts = [previewNames];
            if (exportFiles.length > 0) {
                metaParts.push(this.formatFileSize(exportInfo?.totalSizeBytes || 0));
                if (ageStr) metaParts.push(ageStr);
            }
            const badges = ['<span class="ai-chat-ref-mini-pill is-repo">Auto</span>'];
            if (exportMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="Run an export in the Export tab or click Refresh Export">Missing</span>');
            } else if (isStale) {
                badges.push(`<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="${escapeAttr(exportInfo?.staleReason || 'Workspace changed since last export')}">Stale</span>`);
            }
            const exportStatus = !exportMissing ? this.getLatestExportAttachStatus() : null;
            if (exportStatus) {
                badges.push(`<span class="ai-chat-ref-mini-pill ${exportStatus.cls}" data-tooltip="${escapeAttr(exportStatus.title)}">${escapeHtml(exportStatus.label)}</span>`);
            }
            const fullListTip = exportFiles.length > 0
                ? exportFiles.map((f) => `${f.displayPath} (${this.formatFileSize(f.sizeBytes)})`).join('\n')
                : (exportInfo?.destDir || 'Export directory');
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
                        <button type="button" id="btn-ai-chat-ref-refresh-export" class="ai-chat-ref-sync-btn${isStale || exportMissing ? ' is-warn' : ''}" ${this.isRefreshingExport ? 'disabled' : ''} data-tooltip="Re-run the last Export configuration and update Latest Export">
                            <span class="codicon codicon-sync${this.isRefreshingExport ? ' spin-anim' : ''}"></span>
                            <span>${this.isRefreshingExport ? 'Exporting…' : 'Refresh Export'}</span>
                        </button>
                    </div>
                </div>
            `);
        }

        for (const f of this.externalFiles) {
            const isMissing = !f.pendingInspection && (!f.exists || !f.isFile);
            const isEmpty = !f.pendingInspection && f.exists && f.isFile && f.isEmpty;
            const metaParts = [f.displayPath || f.path];
            if (f.pendingInspection) {
                metaParts.push('checking…');
            } else if (!isMissing) {
                metaParts.push(this.formatFileSize(f.sizeBytes));
            }
            const badges = [`<span class="ai-chat-ref-mini-pill">${escapeHtml(this.formatFileSourceLabel(f.source))}</span>`];
            if (isMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="File not found on disk">Missing</span>');
            } else if (isEmpty) {
                badges.push('<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="File exists but is empty (0 bytes)">Empty</span>');
            }
            const fileStatus = (!isMissing && !f.pendingInspection) ? this.getFileAttachStatus(f) : null;
            if (fileStatus) {
                badges.push(`<span class="ai-chat-ref-mini-pill ${fileStatus.cls}" data-tooltip="${escapeAttr(fileStatus.title)}">${escapeHtml(fileStatus.label)}</span>`);
            }
            htmlParts.push(`
                <div class="ai-chat-ref-row${isMissing ? ' is-error' : ''}" data-file-path="${escapeAttr(f.path)}">
                    <span class="codicon ${isMissing ? 'codicon-warning' : 'codicon-file'}" style="margin-top: 2px; flex-shrink: 0;"></span>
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
                        ${isMissing ? `<button type="button" class="ai-chat-ref-icon-btn" data-replace-file-path="${escapeAttr(f.path)}" title="Replace missing file"><span class="codicon codicon-replace"></span></button>` : `<button type="button" class="ai-chat-ref-icon-btn" data-open-file-path="${escapeAttr(f.path)}" title="Open file in VS Code"><span class="codicon codicon-go-to-file"></span></button>`}
                        <button type="button" class="ai-chat-ref-icon-btn is-danger" data-delete-file-path="${escapeAttr(f.path)}" title="Remove file reference"><span class="codicon codicon-close"></span></button>
                    </div>
                </div>
            `);
        }

        if (htmlParts.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No external files attached. Toggle <strong>+ Latest Export</strong>, add workspace/disk files, or drop files below.</div>';
            return;
        }

        listEl.innerHTML = htmlParts.join('');
        this.el('btn-ai-chat-ref-refresh-export')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.triggerRefreshLatestExport();
        });
        listEl.querySelector('[data-latest-export-row]')?.addEventListener('click', (e) => {
            if (e.target.closest('#btn-ai-chat-ref-refresh-export')) return;
            this.includeLatestExport = false;
            this.savePersistedReferencesForRepo();
            this.renderExternalFilesList();
            this.renderActiveRefsBar();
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
                this.removeExternalFile(btn.dataset.deleteFilePath);
            });
        });
    }

    estimateTokens(text) {
        const len = String(text || '').length;
        return len > 0 ? Math.max(1, Math.ceil(len / 4)) : 0;
    }

    sortExtraSkillsByMode(list, mode = this.extraSkillSortMode) {
        const normalized = this.normalizeNotebookSortMode(mode);
        const labelOf = (s) => String(s?.name || s?.id || '');
        const compareAlpha = (a, b) => {
            const cmp = this.normalizeNotebookKey(labelOf(a)).localeCompare(this.normalizeNotebookKey(labelOf(b)), undefined, { numeric: true, sensitivity: 'base' });
            return cmp !== 0 ? cmp : labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true, sensitivity: 'variant' });
        };
        if (normalized === 'alpha-asc') {
            return [...(list || [])].sort(compareAlpha);
        }
        if (normalized === 'alpha-desc') {
            return [...(list || [])].sort((a, b) => compareAlpha(b, a));
        }
        if (normalized === 'created-desc' || normalized === 'created-asc') {
            const desc = normalized === 'created-desc';
            return [...(list || [])].sort((a, b) => {
                const cmp = this.compareNullableSortNumbers(this.parseNotebookDateMs(a.createdAt), this.parseNotebookDateMs(b.createdAt), desc);
                return cmp !== 0 ? cmp : compareAlpha(a, b);
            });
        }
        const desc = normalized === 'modified-desc';
        return [...(list || [])].sort((a, b) => {
            const modCmp = this.compareNullableSortNumbers(this.parseNotebookDateMs(a.modifiedAt), this.parseNotebookDateMs(b.modifiedAt), desc);
            if (modCmp !== 0) return modCmp;
            const createdCmp = this.compareNullableSortNumbers(this.parseNotebookDateMs(a.createdAt), this.parseNotebookDateMs(b.createdAt), desc);
            return createdCmp !== 0 ? createdCmp : compareAlpha(a, b);
        });
    }

    getExtraSkills() {
        const list = Array.isArray(this.bundle?.extraSkills) ? this.bundle.extraSkills : [];
        return this.sortExtraSkillsByMode(list, this.extraSkillSortMode);
    }

    findExtraSkillById(skillId) {
        return this.getExtraSkills().find((s) => s.id === skillId) || null;
    }

    hasExtraSkillPatchConflict(skill) {
        if (!skill) return false;
        const patchInjected = Boolean(this.el('ai-chat-inject-skill-patch')?.checked);
        const outputText = String(this.el('ai-chat-output-text')?.value || '');
        const outputIsPatch = patchInjected || /unified\s+git\s+diff|git\s+apply|```diff/i.test(outputText);
        if (!outputIsPatch) return false;
        const body = `${skill.description || ''}\n${skill.instructions || ''}`;
        return /no\s+diff|plain\s+prose|free-?form|markdown\s+report\s+only|do\s+not\s+output\s+a?\s*patch/i.test(body);
    }

    toggleExtraSkillSelection(skillId) {
        const id = String(skillId || '').trim();
        if (!id) return;
        if (this.selectedExtraSkillIds.includes(id)) {
            this.selectedExtraSkillIds = this.selectedExtraSkillIds.filter((item) => item !== id);
        } else {
            this.selectedExtraSkillIds = [...this.selectedExtraSkillIds, id];
        }
        this.savePersistedReferencesForRepo();
        this.renderExtraSkillsList();
        this.renderActiveRefsBar();
        this.renderContextBudgetBar();
    }

    renderExtraSkillsList() {
        const listEl = this.el('ai-chat-ref-skills-list');
        const countEl = this.el('ai-chat-ref-skills-count');
        const metaEl = this.el('ai-chat-ref-skills-meta');
        const clearBtn = this.el('btn-ai-chat-ref-skills-clear');
        if (!listEl) return;

        const allSkills = this.getExtraSkills();
        const byId = new Map(allSkills.map((s) => [s.id, s]));
        const selectedSet = new Set(this.selectedExtraSkillIds);
        const queryNorm = this.normalizeNotebookKey(this.extraSkillSearchQuery);
        const matchesQuery = (s) => {
            if (!queryNorm) return true;
            return this.normalizeNotebookKey(`${s.name || ''} ${s.id || ''} ${s.description || ''}`).includes(queryNorm);
        };

        const selectedPresent = allSkills.filter((s) => selectedSet.has(s.id));
        const missingSelected = this.selectedExtraSkillIds
            .filter((id) => !byId.has(id))
            .map((id) => ({ id, name: id, description: '', instructions: '', missingSkill: true }));
        const selectedItems = [...selectedPresent, ...missingSelected];
        const unselectedItems = allSkills.filter((s) => !selectedSet.has(s.id) && matchesQuery(s));

        if (countEl) {
            countEl.textContent = `${selectedItems.length} selected`;
            countEl.className = selectedItems.length > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle';
        }
        const sortEl = this.el('ai-chat-ref-skills-sort');
        if (sortEl && sortEl.value !== this.extraSkillSortMode) {
            sortEl.value = this.extraSkillSortMode;
        }
        if (metaEl) {
            metaEl.textContent = `${allSkills.length} available • ${this.getNotebookSortMetaLabel(this.extraSkillSortMode)}`;
        }
        if (clearBtn) {
            clearBtn.disabled = selectedItems.length === 0;
        }

        if (allSkills.length === 0 && selectedItems.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No extra skills yet. Click <strong>+</strong> above to create a custom skill YAML (built-in patch and missing-files skills are managed under &lt;output&gt;).</div>';
            return;
        }

        const renderRow = (skill, isSelected) => {
            const isMissing = Boolean(skill.missingSkill);
            const tokens = isMissing ? 0 : this.estimateTokens(`${skill.name}\n${skill.description}\n${skill.instructions}`);
            const hasConflict = !isMissing && isSelected && this.hasExtraSkillPatchConflict(skill);
            const unmatched = isSelected && Boolean(queryNorm) && !matchesQuery(skill);
            const rowClasses = [
                'ai-chat-ref-row',
                isSelected ? 'is-selected' : '',
                unmatched ? 'is-unmatched-selected' : '',
                isMissing ? 'is-missing' : ''
            ].filter(Boolean).join(' ');
            const badges = [];
            if (!isMissing) {
                badges.push(`<span class="ai-chat-ref-mini-pill is-token" data-tooltip="Estimated prompt token cost">~${tokens} tok</span>`);
            }
            if (hasConflict) {
                badges.push('<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="Potential output format conflict with active Git Patch mode">Patch conflict</span>');
            }
            if (isMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="Skill YAML file not found in skillsConfigDir">Missing YAML</span>');
            }
            const metaParts = [skill.description || skill.id];
            if (!isMissing) {
                const createdMs = this.parseNotebookDateMs(skill.createdAt);
                const modifiedMs = this.parseNotebookDateMs(skill.modifiedAt);
                const createdDateStr = createdMs !== null ? new Date(createdMs).toISOString().slice(0, 10) : '';
                const modifiedDateStr = modifiedMs !== null ? new Date(modifiedMs).toISOString().slice(0, 10) : '';
                if (createdDateStr) {
                    metaParts.push(`Created ${createdDateStr}`);
                }
                if (modifiedDateStr && (modifiedDateStr !== createdDateStr || this.extraSkillSortMode === 'modified-desc' || this.extraSkillSortMode === 'modified-asc')) {
                    metaParts.push(`Modified ${modifiedDateStr}`);
                }
            }
            return `
                <div class="${rowClasses}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-extra-skill-id="${escapeAttr(skill.id)}">
                    <input type="checkbox" class="ai-chat-ref-row-check" ${isSelected ? 'checked' : ''} tabindex="-1" aria-label="Select ${escapeAttr(skill.name || skill.id)}" />
                    <div class="ai-chat-ref-row-main">
                        <div class="ai-chat-ref-row-top">
                            <span class="ai-chat-ref-row-title" title="${escapeAttr(skill.name || skill.id)}">${escapeHtml(skill.name || skill.id)}</span>
                            <span class="ai-chat-ref-row-badges">${badges.join('')}</span>
                        </div>
                        <div class="ai-chat-ref-row-meta">
                            <span>${escapeHtml(metaParts.join(' • '))}</span>
                        </div>
                    </div>
                    <div class="ai-chat-ref-row-actions">
                        ${!isMissing ? `<button type="button" class="ai-chat-ref-icon-btn" data-peek-skill-id="${escapeAttr(skill.id)}" title="Peek / Edit Extra Skill"><span class="codicon codicon-eye"></span></button>` : ''}
                        ${!isMissing
                            ? `<button type="button" class="ai-chat-ref-icon-btn is-danger" data-delete-skill-id="${escapeAttr(skill.id)}" title="Delete Extra Skill YAML"><span class="codicon codicon-trash"></span></button>`
                            : `<button type="button" class="ai-chat-ref-icon-btn is-danger" data-remove-missing-skill-id="${escapeAttr(skill.id)}" title="Remove missing skill reference"><span class="codicon codicon-trash"></span></button>`}
                    </div>
                </div>
            `;
        };

        const htmlParts = [];
        if (selectedItems.length > 0) {
            htmlParts.push(...selectedItems.map((s) => renderRow(s, true)));
            htmlParts.push(`<div class="ai-chat-ref-divider">Selected (${selectedItems.length}) above</div>`);
        }
        if (unselectedItems.length > 0) {
            htmlParts.push(...unselectedItems.map((s) => renderRow(s, false)));
        } else if (queryNorm) {
            htmlParts.push('<div class="ai-chat-empty-hint">No other extra skills match your filter.</div>');
        }
        listEl.innerHTML = htmlParts.join('');
        listEl.querySelectorAll('.ai-chat-ref-row').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.ai-chat-ref-row-actions')) return;
                this.toggleExtraSkillSelection(row.dataset.extraSkillId);
            });
        });
        listEl.querySelectorAll('[data-peek-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.openSkillModal(btn.dataset.peekSkillId);
            });
        });
        listEl.querySelectorAll('[data-delete-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bridge.postMessage('aiChatDeleteExtraSkill', { skillId: btn.dataset.deleteSkillId });
            });
        });
        listEl.querySelectorAll('[data-remove-missing-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleExtraSkillSelection(btn.dataset.removeMissingSkillId);
            });
        });
    }

    renderReferenceKitsSelect() {
        const selectEl = this.el('ai-chat-ref-kit-select');
        if (!selectEl) return;
        const kits = this.bundle?.referenceKitsDoc?.items || [];
        const current = this.selectedReferenceKitId;
        selectEl.innerHTML = '<option value="">— Select Reference Kit —</option>';
        kits.forEach((kit) => {
            const opt = document.createElement('option');
            opt.value = kit.id;
            opt.textContent = kit.label;
            if (kit.id === current) opt.selected = true;
            selectEl.appendChild(opt);
        });
        if (!kits.some((k) => k.id === current)) {
            this.selectedReferenceKitId = '';
        }
        this.refreshReferenceKitButtons();
    }

    getReferenceKitDiffParts(kit) {
        if (!kit) return [];
        const normalizeIds = (arr) => Array.from(new Set(
            (Array.isArray(arr) ? arr : []).map((v) => String(v || '').trim()).filter(Boolean)
        )).sort();
        const normalizeFiles = (arr) => Array.from(new Set(
            (Array.isArray(arr) ? arr : [])
                .map((f) => {
                    const p = String(f?.path || '').trim();
                    if (!p) return '';
                    const src = String(f?.source || 'disk').trim().toLowerCase() || 'disk';
                    return `${p}|${src}`;
                })
                .filter(Boolean)
        )).sort();
        const normalizePolicy = (val) => (val === 'always' ? 'always' : 'new-session-or-changed');

        const changed = [];
        if (JSON.stringify(normalizeIds(this.selectedNotebookIds)) !== JSON.stringify(normalizeIds(kit.notebookIds))) {
            changed.push('Notebooks');
        }
        if (Boolean(this.includeLatestExport) !== Boolean(kit.includeLatestExport)) {
            changed.push('Latest Export');
        }
        if (JSON.stringify(normalizeFiles(this.externalFiles)) !== JSON.stringify(normalizeFiles(kit.externalFiles))) {
            changed.push('External Files');
        }
        if (JSON.stringify(normalizeIds(this.selectedExtraSkillIds)) !== JSON.stringify(normalizeIds(kit.extraSkillIds))) {
            changed.push('Extra Skills');
        }
        if (normalizePolicy(this.attachPolicy) !== normalizePolicy(kit.attachPolicy)) {
            changed.push('Attach Policy');
        }
        return changed;
    }

    refreshReferenceKitButtons() {
        const selectEl = this.el('ai-chat-ref-kit-select');
        const saveBtn = this.el('btn-ai-chat-ref-kit-save');
        const hasSelection = Boolean(this.selectedReferenceKitId);
        const delBtn = this.el('btn-ai-chat-ref-kit-delete');
        if (delBtn) delBtn.disabled = !hasSelection;

        const kit = hasSelection
            ? (this.bundle?.referenceKitsDoc?.items || []).find((k) => k.id === this.selectedReferenceKitId)
            : null;
        const diffParts = kit ? this.getReferenceKitDiffParts(kit) : [];
        const isDirty = diffParts.length > 0;
        if (selectEl) {
            selectEl.classList.toggle('is-dirty', isDirty);
            selectEl.setAttribute(
                'data-tooltip',
                isDirty
                    ? `Configuration changed (${diffParts.join(', ')}) — save Reference Kit "${kit.label}" or unsaved changes will be lost on refresh`
                    : 'Select a Reference Kit to immediately apply its Notebooks, External Files, Extra Skills, and Attach Policy'
            );
        }
        if (saveBtn) {
            saveBtn.setAttribute(
                'data-tooltip',
                isDirty
                    ? `Save unsaved changes (${diffParts.join(', ')}) to Reference Kit "${kit.label}" in reference-kits.yaml`
                    : 'Save current References selection as a Reference Kit in reference-kits.yaml'
            );
        }
    }

    applyReferenceKit(kitId) {
        const kit = (this.bundle?.referenceKitsDoc?.items || []).find((k) => k.id === kitId);
        if (!kit) return;
        this.selectedNotebookIds = Array.isArray(kit.notebookIds) ? [...kit.notebookIds] : [];
        this.includeLatestExport = Boolean(kit.includeLatestExport);
        this.externalFiles = Array.isArray(kit.externalFiles)
            ? kit.externalFiles.map((f) => ({
                path: f.path,
                label: f.label || String(f.path || '').split(/[\\/]/).pop() || f.path,
                displayPath: f.path,
                source: f.source || 'disk',
                exists: true,
                isFile: true,
                sizeBytes: 0,
                isEmpty: false,
                pendingInspection: true
            }))
            : [];
        this.selectedExtraSkillIds = Array.isArray(kit.extraSkillIds) ? [...kit.extraSkillIds] : [];
        this.attachPolicy = kit.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
        this.syncAttachPolicyControl();
        if (this.selectedExtraSkillIds.length > 0) {
            this.setExtraSkillsCardCollapsed(false);
        }
        this.savePersistedReferencesForRepo();
        this.renderNotebooksReferenceList();
        this.renderExternalFilesList();
        this.renderExtraSkillsList();
        this.renderActiveRefsBar();
        this.renderContextBudgetBar();
        this.refreshReferencesHealthOnFocus();
        this.setStatus(`Applied Reference Kit "${kit.label}".`);
    }

    syncOutputSkillPills() {
        ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
            const input = this.el(id);
            input?.closest('.ai-chat-output-skill-pill')?.classList.toggle('is-selected', Boolean(input?.checked));
        });
    }

    renderContextBudgetBar() {
        const statusEl = this.el('ai-chat-ref-budget-status');
        const fillEl = this.el('ai-chat-ref-budget-fill');
        const textEl = this.el('ai-chat-ref-budget-text');
        if (!statusEl || !fillEl || !textEl) return;

        const embeddedOutputSkills = [];
        if (this.el('ai-chat-inject-skill-patch')?.checked && this.bundle?.skills?.['git-patch-manifest-builder']) {
            const sk = this.bundle.skills['git-patch-manifest-builder'];
            embeddedOutputSkills.push(`${sk.name}\n${sk.description}\n${sk.instructions}`);
        }
        if (this.el('ai-chat-inject-skill-missing')?.checked && this.bundle?.skills?.['missing-files-list-builder']) {
            const sk = this.bundle.skills['missing-files-list-builder'];
            embeddedOutputSkills.push(`${sk.name}\n${sk.description}\n${sk.instructions}`);
        }
        const promptText = [
            this.el('ai-chat-context-text')?.value || '',
            this.el('ai-chat-expected-text')?.value || '',
            this.el('ai-chat-output-text')?.value || '',
            ...embeddedOutputSkills
        ].join('\n');
        const promptTokens = this.estimateTokens(promptText);
        const skillMap = new Map(this.getExtraSkills().map((s) => [s.id, s]));
        const extraSkillTokens = this.selectedExtraSkillIds.reduce((sum, id) => {
            const sk = skillMap.get(id);
            return sum + (sk ? this.estimateTokens(`${sk.name}\n${sk.description}\n${sk.instructions}`) : 0);
        }, 0);
        const totalTokens = promptTokens + extraSkillTokens;
        const fileBytes = this.externalFiles.reduce((sum, f) => sum + ((f.exists && f.isFile) ? (Number(f.sizeBytes) || 0) : 0), 0)
            + (this.includeLatestExport ? (Number(this.latestExportInfo?.totalSizeBytes) || 0) : 0);
        const availableNbIds = new Set(this.getNotebooksForCurrentTarget().map((nb) => nb.id));
        const missingNotebookCount = this.selectedNotebookIds.filter((id) => !availableNbIds.has(id)).length;
        const missingCount = this.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile)).length
            + (this.includeLatestExport && !(this.latestExportInfo?.files?.length) ? 1 : 0)
            + missingNotebookCount;
        const pct = Math.min(100, Math.round((totalTokens / 32000) * 100));

        fillEl.style.width = `${pct}%`;
        fillEl.className = `ai-chat-ref-budget-fill${missingCount > 0 || totalTokens >= 24000 ? ' is-error' : (totalTokens >= 12000 ? ' is-warn' : '')}`;
        if (missingCount > 0) {
            statusEl.textContent = `${missingCount} Missing`;
            statusEl.className = 'ai-chat-pill ai-chat-pill-error';
        } else if (totalTokens >= 24000) {
            statusEl.textContent = 'High Budget';
            statusEl.className = 'ai-chat-pill ai-chat-pill-error';
        } else if (totalTokens >= 12000) {
            statusEl.textContent = 'Moderate';
            statusEl.className = 'ai-chat-pill ai-chat-pill-warn';
        } else {
            statusEl.textContent = 'Healthy';
            statusEl.className = 'ai-chat-pill ai-chat-pill-warm';
        }
        textEl.textContent = `Prompt: ~${promptTokens} tok • Extra Skills: ~${extraSkillTokens} tok • Files: ${this.formatFileSize(fileBytes)}`;

        const sendHealthPill = this.el('ai-chat-send-health-pill');
        if (sendHealthPill) {
            if (missingCount > 0) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-error ai-chat-send-health-pill';
                sendHealthPill.textContent = `${missingCount} missing ref`;
                sendHealthPill.setAttribute('data-tooltip', 'Missing reference(s) detected — click to review in References');
            } else if (totalTokens >= 24000) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-error ai-chat-send-health-pill';
                sendHealthPill.textContent = `~${Math.round(totalTokens / 1000)}k tok`;
                sendHealthPill.setAttribute('data-tooltip', 'High prompt token budget — click to review References');
            } else if (totalTokens >= 12000) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-warn ai-chat-send-health-pill';
                sendHealthPill.textContent = `~${Math.round(totalTokens / 1000)}k tok`;
                sendHealthPill.setAttribute('data-tooltip', 'Moderate prompt token budget — click to review References');
            } else {
                sendHealthPill.hidden = true;
            }
        }
    }

    renderActiveRefsBar() {
        const chipsEl = this.el('ai-chat-active-refs-chips');
        const tabBadge = this.el('ai-chat-references-badge');
        const totalCount = this.selectedNotebookIds.length
            + (this.includeLatestExport ? 1 : 0)
            + this.externalFiles.length
            + this.selectedExtraSkillIds.length;

        if (tabBadge) {
            tabBadge.hidden = totalCount === 0;
            tabBadge.textContent = totalCount > 99 ? '99+' : String(totalCount);
        }
        if (!chipsEl) return;

        const byId = new Map(this.getNotebooksForCurrentTarget().map((nb) => [nb.id, nb]));
        const chips = this.selectedNotebookIds.map((id) => {
            const nb = byId.get(id);
            const title = nb?.title || id;
            const isMissing = !nb;
            const st = !isMissing ? this.getNotebookAttachStatus(id) : null;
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
        });
        if (this.includeLatestExport) {
            const exportFiles = Array.isArray(this.latestExportInfo?.files) ? this.latestExportInfo.files : [];
            const exportMissing = exportFiles.length === 0;
            const isStale = Boolean(this.latestExportInfo?.isStale);
            const exportSt = !exportMissing ? this.getLatestExportAttachStatus() : null;
            const tip = exportMissing
                ? 'Latest Export (auto) — no export artifact found yet'
                : `Latest Export (auto)${exportSt ? ` [${exportSt.label}]` : ''}: ${exportFiles.map((f) => f.label).join(', ')} (${this.formatFileSize(this.latestExportInfo.totalSizeBytes)})${isStale ? ` — STALE: ${this.latestExportInfo.staleReason || ''}` : ''}`;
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
        this.externalFiles.forEach((f) => {
            const isMissing = !f.pendingInspection && (!f.exists || !f.isFile);
            const fileSt = (!isMissing && !f.pendingInspection) ? this.getFileAttachStatus(f) : null;
            const tip = `${f.displayPath || f.path} • ${this.formatFileSourceLabel(f.source)}${fileSt ? ` • ${fileSt.label}` : ''}${isMissing ? ' • MISSING' : (!f.pendingInspection ? ` • ${this.formatFileSize(f.sizeBytes)}` : '')}`;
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
        const extraSkillMap = new Map(this.getExtraSkills().map((s) => [s.id, s]));
        this.selectedExtraSkillIds.forEach((id) => {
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
                this.toggleNotebookSelection(btn.dataset.removeNotebookId);
            });
        });
        chipsEl.querySelectorAll('[data-remove-latest-export]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.includeLatestExport = false;
                this.savePersistedReferencesForRepo();
                this.renderExternalFilesList();
                this.renderActiveRefsBar();
            });
        });
        chipsEl.querySelectorAll('[data-remove-file-path]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.removeExternalFile(btn.dataset.removeFilePath);
            });
        });
        chipsEl.querySelectorAll('[data-remove-extra-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleExtraSkillSelection(btn.dataset.removeExtraSkillId);
            });
        });
        this.el('btn-ai-chat-quick-open-refs')?.addEventListener('click', () => {
            this.switchLeftTab('references');
            this.el('ai-chat-ref-notebooks-search')?.focus();
        });
        this.renderContextBudgetBar();
        this.refreshReferenceKitButtons();
    }

    openPresetModal(kind) {
        this.activePresetModalKind = kind === 'outputs' ? 'outputs' : 'contexts';
        const isOutput = this.activePresetModalKind === 'outputs';
        this.el('ai-chat-preset-modal-title').textContent = isOutput ? 'Add Output Preset' : 'Add Context Preset';
        this.el('ai-chat-preset-modal-subtitle').textContent = isOutput ? 'Saved directly to outputs.yaml' : 'Saved directly to contexts.yaml';
        this.el('ai-chat-preset-label').value = '';
        this.el('ai-chat-preset-id').value = '';
        this.el('ai-chat-preset-content').value = '';
        this.el('ai-chat-preset-default').checked = false;
        const dialog = this.el('ai-chat-preset-modal');
        if (dialog && !dialog.open) {
            dialog.showModal();
            this.el('ai-chat-preset-label')?.focus();
        }
    }

    deleteCurrentPreset(kind) {
        const selectEl = this.el(kind === 'outputs' ? 'ai-chat-output-select' : 'ai-chat-context-select');
        const id = selectEl?.value || '';
        if (!id) return;
        bridge.postMessage('aiChatDeletePreset', { kind, id });
    }

    refreshPresetDeleteButtons() {
        const ctxCount = this.bundle?.contextsDoc?.items?.length || 0;
        const outCount = this.bundle?.outputsDoc?.items?.length || 0;
        const ctxBtn = this.el('btn-ai-chat-delete-context-preset');
        const outBtn = this.el('btn-ai-chat-delete-output-preset');
        if (ctxBtn) ctxBtn.disabled = ctxCount <= 1;
        if (outBtn) outBtn.disabled = outCount <= 1;
    }

    switchLeftTab(tab) {
        const target = tab === 'terminal' ? 'terminal' : (tab === 'references' ? 'references' : 'prompt');
        this.activeLeftTab = target;
        const promptBtn = this.el('btn-ai-chat-left-tab-prompt');
        const refsBtn = this.el('btn-ai-chat-left-tab-references');
        const termBtn = this.el('btn-ai-chat-left-tab-terminal');
        const promptPanel = this.el('ai-chat-left-panel-prompt');
        const refsPanel = this.el('ai-chat-left-panel-references');
        const termPanel = this.el('ai-chat-left-panel-terminal');

        if (promptBtn) {
            promptBtn.classList.toggle('active', target === 'prompt');
            promptBtn.setAttribute('aria-selected', target === 'prompt' ? 'true' : 'false');
        }
        if (refsBtn) {
            refsBtn.classList.toggle('active', target === 'references');
            refsBtn.setAttribute('aria-selected', target === 'references' ? 'true' : 'false');
        }
        if (termBtn) {
            termBtn.classList.toggle('active', target === 'terminal');
            termBtn.setAttribute('aria-selected', target === 'terminal' ? 'true' : 'false');
        }
        if (promptPanel) promptPanel.hidden = target !== 'prompt';
        if (refsPanel) refsPanel.hidden = target !== 'references';
        if (termPanel) termPanel.hidden = target !== 'terminal';

        if (target === 'terminal') {
            this.terminalUnreadCount = 0;
            const badge = this.el('ai-chat-terminal-badge');
            if (badge) {
                badge.hidden = true;
                badge.textContent = '0';
            }
            const out = this.el('ai-chat-terminal-output');
            if (out) out.scrollTop = out.scrollHeight;
        } else if (target === 'references') {
            this.refreshReferencesHealthOnFocus();
        }
    }

    appendTerminalLog(text, level = 'info', timestamp = '') {
        const out = this.el('ai-chat-terminal-output');
        if (!out) return;
        const lineText = timestamp ? `[${timestamp}] ${text}` : String(text || '');
        this.terminalLines.push(lineText);
        if (this.terminalLines.length > 1000) {
            this.terminalLines.shift();
            if (out.firstChild) out.removeChild(out.firstChild);
        }
        const row = document.createElement('div');
        row.className = `ai-chat-log-line is-${level || 'info'}`;
        row.textContent = lineText;
        out.appendChild(row);
        out.scrollTop = out.scrollHeight;

        if (this.activeLeftTab !== 'terminal') {
            this.terminalUnreadCount += 1;
            const badge = this.el('ai-chat-terminal-badge');
            if (badge) {
                badge.hidden = false;
                badge.textContent = this.terminalUnreadCount > 99 ? '99+' : String(this.terminalUnreadCount);
            }
        }
    }

    clearTerminal() {
        this.terminalLines = [];
        this.terminalUnreadCount = 0;
        const out = this.el('ai-chat-terminal-output');
        if (out) out.textContent = '';
        const badge = this.el('ai-chat-terminal-badge');
        if (badge) {
            badge.hidden = true;
            badge.textContent = '0';
        }
    }

    updateProgress(progress) {
        const wrap = this.el('ai-chat-progress-wrap');
        const stepEl = this.el('ai-chat-progress-step');
        const barEl = this.el('ai-chat-progress-bar');
        const labelEl = this.el('ai-chat-progress-label');
        if (!wrap || !stepEl || !barEl || !labelEl) return;

        if (!progress || !progress.total) {
            wrap.hidden = true;
            return;
        }
        wrap.hidden = false;
        const step = Math.max(0, Math.min(progress.total, Number(progress.step) || 0));
        const total = Math.max(1, Number(progress.total) || 1);
        const pct = Math.round((step / total) * 100);

        stepEl.textContent = `${step}/${total}`;
        barEl.style.width = `${pct}%`;
        barEl.className = `ai-chat-progress-bar${progress.state === 'done' ? ' is-done' : (progress.state === 'error' ? ' is-error' : '')}`;
        const desc = progress.detail ? `${progress.label} — ${progress.detail}` : (progress.label || '');
        labelEl.textContent = desc;
        labelEl.title = desc;
    }

    initSplitPane() {
        const resizer = this.el('ai-chat-split-resizer');
        const left = this.el('ai-chat-split-left');
        const container = resizer?.parentElement;
        if (!resizer || !left || !container) {
            return;
        }

        let dragging = false;
        resizer.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragging = true;
            resizer.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        resizer.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const rect = container.getBoundingClientRect();
            if (rect.width <= 0) return;
            const pct = ((e.clientX - rect.left) / rect.width) * 100;
            const clamped = Math.max(25, Math.min(75, pct));
            left.style.width = `${clamped.toFixed(1)}%`;
        });
        const stopDrag = () => {
            dragging = false;
        };
        resizer.addEventListener('pointerup', stopDrag);
        resizer.addEventListener('pointercancel', stopDrag);
    }

    initResultVerticalSplit() {
        const resizer = this.el('ai-chat-result-resizer');
        const footer = this.el('ai-chat-commit-footer');
        const rightPane = this.el('ai-chat-split-right');
        if (!resizer || !footer || !rightPane) {
            return;
        }

        let dragging = false;
        resizer.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragging = true;
            resizer.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        resizer.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const paneRect = rightPane.getBoundingClientRect();
            if (paneRect.height <= 0) return;
            const desiredFooterHeight = paneRect.bottom - e.clientY;
            const minFooter = 92;
            const maxFooter = Math.max(minFooter, paneRect.height - 200);
            const clamped = Math.max(minFooter, Math.min(maxFooter, desiredFooterHeight));
            footer.style.flex = `0 0 ${Math.round(clamped)}px`;
        });
        const stopDrag = () => {
            dragging = false;
        };
        resizer.addEventListener('pointerup', stopDrag);
        resizer.addEventListener('pointercancel', stopDrag);
    }

    initTextareaCopyButtons() {
        const root = this.el('view-main-ai-chat');
        if (!root) return;

        const labelById = {
            'ai-chat-context-text': 'Context',
            'ai-chat-expected-text': 'Expected prompt',
            'ai-chat-output-text': 'Output contract',
            'ai-chat-patch-output': 'Git Patch / LLM Response',
            'ai-chat-commit-message': 'Git Commit Message',
            'ai-chat-skill-description': 'Skill description',
            'ai-chat-skill-instructions': 'Skill instructions',
            'ai-chat-preset-content': 'Preset content'
        };

        root.querySelectorAll('textarea').forEach((textarea) => {
            if (textarea.parentElement?.classList.contains('ai-chat-textarea-wrap')) {
                return;
            }
            const wrap = document.createElement('div');
            wrap.className = 'ai-chat-textarea-wrap';
            if (textarea.classList.contains('ai-chat-textarea-expected')) {
                wrap.classList.add('is-grow');
            }
            if (
                textarea.classList.contains('ai-chat-textarea-patch') ||
                textarea.classList.contains('ai-chat-textarea-commit')
            ) {
                wrap.classList.add('is-fill');
            }

            const label = labelById[textarea.id] || 'Textarea content';
            const actions = document.createElement('div');
            actions.className = 'ai-chat-textarea-actions';

            const clearBtn = document.createElement('button');
            clearBtn.type = 'button';
            clearBtn.className = 'ai-chat-textarea-action-btn ai-chat-textarea-clear-btn';
            clearBtn.setAttribute('aria-label', `Clear ${label}`);
            clearBtn.setAttribute('data-tooltip', `Clear ${label}`);

            const clearIcon = document.createElement('span');
            clearIcon.className = 'codicon codicon-trash';
            clearBtn.appendChild(clearIcon);

            clearBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (textarea.disabled || textarea.readOnly) {
                    return;
                }
                if (textarea.value) {
                    textarea.value = '';
                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                }
                textarea.focus();
            });

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button';
            copyBtn.className = 'ai-chat-textarea-action-btn ai-chat-textarea-copy-btn';
            copyBtn.setAttribute('aria-label', `Copy ${label} to clipboard`);
            copyBtn.setAttribute('data-tooltip', `Copy ${label} to clipboard`);

            const icon = document.createElement('span');
            icon.className = 'codicon codicon-copy';
            copyBtn.appendChild(icon);

            let resetTimer = null;
            copyBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const value = textarea.value || '';
                const currentLabel = textarea.dataset.copyLabel || label;
                bridge.postMessage('aiChatCopyText', { text: value, label: currentLabel });
                if (value.trim()) {
                    copyBtn.classList.add('is-copied');
                    icon.className = 'codicon codicon-check';
                    if (resetTimer) clearTimeout(resetTimer);
                    resetTimer = setTimeout(() => {
                        copyBtn.classList.remove('is-copied');
                        icon.className = 'codicon codicon-copy';
                    }, 1500);
                }
            });

            textarea.parentNode?.insertBefore(wrap, textarea);
            wrap.appendChild(textarea);
            actions.appendChild(clearBtn);
            actions.appendChild(copyBtn);
            wrap.appendChild(actions);
        });
    }

    openSkillModal(skillId) {
        const skill = this.bundle?.skills?.[skillId] || this.findExtraSkillById(skillId);
        if (!skill) {
            bridge.postMessage('aiChatLoadConfig');
            return;
        }
        this.activeSkillModalId = skillId;
        this.el('ai-chat-skill-modal-title').textContent = `Skill Preset: ${skillId}`;
        this.el('ai-chat-skill-modal-path').textContent = `${skill.filePath}${skill.isOverridden ? ' (local override)' : ' (bundled default)'}`;
        this.el('ai-chat-skill-name').value = skill.name || '';
        this.el('ai-chat-skill-description').value = skill.description || '';
        this.el('ai-chat-skill-instructions').value = skill.instructions || '';
        const dialog = this.el('ai-chat-skill-modal');
        if (dialog && !dialog.open) {
            dialog.showModal();
        }
    }

    populateSelect(selectEl, items, selectedId, labelKey = 'label') {
        if (!selectEl) return;
        selectEl.innerHTML = '';
        (items || []).forEach((item) => {
            const opt = document.createElement('option');
            opt.value = item.id;
            opt.textContent = item[labelKey] || item.id;
            if (item.id === selectedId) {
                opt.selected = true;
            }
            selectEl.appendChild(opt);
        });
    }

    populateModelsForTarget(targetId, preferredOptionId) {
        const selectEl = this.el('ai-chat-model-select');
        if (!selectEl) return;
        const targets = this.bundle?.modelsDoc?.targets || [];
        const targetCfg = targets.find((t) => t.targetId === targetId) || targets[0];
        const options = targetCfg?.options || [];
        const currentVal = preferredOptionId || selectEl.value;
        const selectedId = options.some((o) => o.id === currentVal)
            ? currentVal
            : (targetCfg?.defaultOptionId || options[0]?.id || '');
        this.populateSelect(selectEl, options, selectedId, 'label');
        selectEl.disabled = options.length === 0;
    }

    applySelectedPreset(kind, presetId, selectDefaultSkills = false) {
        const doc = kind === 'outputs' ? this.bundle?.outputsDoc : this.bundle?.contextsDoc;
        const textarea = this.el(kind === 'outputs' ? 'ai-chat-output-text' : 'ai-chat-context-text');
        if (!doc || !textarea) return;
        const found = (doc.items || []).find((item) => item.id === presetId);
        if (found) {
            textarea.value = found.content || '';
            if (kind === 'outputs' && selectDefaultSkills && presetId === 'git-patch-manifest') {
                ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
                    const input = this.el(id);
                    if (input) input.checked = true;
                });
                this.syncOutputSkillPills();
            }
        }
        if (kind === 'outputs') {
            this.renderExtraSkillsList();
        }
        this.renderContextBudgetBar();
    }

    saveCurrentPreset(kind) {
        const doc = kind === 'outputs' ? this.bundle?.outputsDoc : this.bundle?.contextsDoc;
        const selectEl = this.el(kind === 'outputs' ? 'ai-chat-output-select' : 'ai-chat-context-select');
        const textarea = this.el(kind === 'outputs' ? 'ai-chat-output-text' : 'ai-chat-context-text');
        if (!doc || !selectEl || !textarea) return;

        const selectedId = selectEl.value;
        const items = (doc.items || []).map((item) =>
            item.id === selectedId ? { ...item, content: textarea.value } : item
        );
        bridge.postMessage('aiChatSavePresets', {
            kind,
            doc: {
                defaultId: doc.defaultId || selectedId,
                items
            }
        });
    }

    collectPromptRequest(overrideExpected) {
        const injectSkills = [];
        if (this.el('ai-chat-inject-skill-patch')?.checked) {
            injectSkills.push('git-patch-manifest-builder');
        }
        if (this.el('ai-chat-inject-skill-missing')?.checked) {
            injectSkills.push('missing-files-list-builder');
        }

        const rawTimeout = Number(this.el('ai-chat-timeout-seconds')?.value);
        const defaultTimeout = Number(this.bundle?.responseTimeoutSeconds) || 60;
        const responseTimeoutSeconds = Number.isFinite(rawTimeout) && rawTimeout >= 5 ? Math.min(600, Math.round(rawTimeout)) : defaultTimeout;
        return {
            targetId: this.el('ai-chat-target-select')?.value || 'google-gemini',
            modelId: this.el('ai-chat-model-select')?.value || '',
            responseTimeoutSeconds,
            contextPresetId: this.el('ai-chat-context-select')?.value || '',
            contextText: this.el('ai-chat-context-text')?.value || '',
            expectedText: overrideExpected !== undefined ? overrideExpected : (this.el('ai-chat-expected-text')?.value || ''),
            outputPresetId: this.el('ai-chat-output-select')?.value || '',
            outputText: this.el('ai-chat-output-text')?.value || '',
            newSession: !!this.el('ai-chat-new-session')?.checked,
            sessionName: this.el('ai-chat-session-name')?.value || '',
            sessionUrl: this.activeSession?.sessionUrl || '',
            headless: !!this.el('ai-chat-headless')?.checked,
            injectSkills,
            references: this.collectReferencesSelection()
        };
    }

    runPrompt(overrideExpected) {
        if (this.isBusy) return;
        const request = this.collectPromptRequest(overrideExpected);
        if (!request.contextText.trim() && !request.expectedText.trim() && !request.outputText.trim()) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Fill at least one prompt block before sending.' });
            return;
        }
        const missingExt = this.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile));
        const exportMissing = this.includeLatestExport && !(this.latestExportInfo?.files?.length);
        const availableNbIds = new Set(this.getNotebooksForCurrentTarget().map((nb) => nb.id));
        const missingNotebooks = this.selectedNotebookIds.filter((id) => !availableNbIds.has(id));
        if (missingExt.length > 0 || exportMissing || missingNotebooks.length > 0) {
            this.switchLeftTab('references');
            const totalBroken = missingExt.length + (exportMissing ? 1 : 0) + missingNotebooks.length;
            bridge.postMessage('showNotification', {
                type: 'warn',
                text: `Pre-flight check blocked send: ${totalBroken} missing reference(s). Remove, replace, or refresh them in References first.`
            });
            return;
        }
        this.clearResultOutput(true);
        this.isStreamingResponse = true;
        this.renderHtmlResponse('', true);
        this.setResultMode('text');
        this.switchLeftTab('terminal');
        this.updateProgress({ step: 1, total: 5, label: 'Starting', detail: 'Launching Playwright', state: 'running' });
        this.setBusy(true, 'Launching Playwright prompt run...');
        bridge.postMessage('aiChatRunPrompt', { request });
    }

    parseCurrentResponse(saveToHistory) {
        const rawResponse = this.el('ai-chat-patch-output')?.value || '';
        bridge.postMessage('aiChatParseResponse', {
            rawResponse,
            saveToHistory: Boolean(saveToHistory),
            historyId: this.activeHistoryId || undefined,
            request: this.collectPromptRequest()
        });
    }

    applyPatch(commitAfterValidation) {
        if (this.isBusy) return;
        const patchText = (this.el('ai-chat-patch-output')?.value || '').trim();
        const commitMessage = (this.el('ai-chat-commit-message')?.value || '').trim();

        if (!patchText) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Git patch block is empty.' });
            return;
        }
        if (commitAfterValidation && !commitMessage) {
            bridge.postMessage('showNotification', {
                type: 'warn',
                text: 'Commit message in the footer block must be filled before committing.'
            });
            this.el('ai-chat-commit-message')?.focus();
            return;
        }

        this.hideErrorBanner();
        this.setBusy(true, commitAfterValidation ? 'Applying, validating & committing...' : 'Applying & validating...');
        bridge.postMessage('aiChatApplyPatch', {
            patchText,
            commitMessage,
            commitAfterValidation,
            historyId: this.activeHistoryId || undefined
        });
    }

    sendErrorBackToChat() {
        if (!this.lastErrorContextForChat || this.isBusy) return;
        const newSessionEl = this.el('ai-chat-new-session');
        if (newSessionEl) {
            newSessionEl.checked = false;
        }
        const expectedEl = this.el('ai-chat-expected-text');
        if (expectedEl) {
            expectedEl.value = this.lastErrorContextForChat;
        }
        this.runPrompt(this.lastErrorContextForChat);
    }

    collectHistoryFilter() {
        const repoChoice = this.el('ai-chat-history-repo')?.value || 'current';
        return {
            query: this.el('ai-chat-history-query')?.value || '',
            sessionName: this.el('ai-chat-history-session')?.value || '',
            date: this.el('ai-chat-history-date')?.value || '',
            timeFrom: this.el('ai-chat-history-time-from')?.value || '',
            timeTo: this.el('ai-chat-history-time-to')?.value || '',
            repo: repoChoice === 'all' ? 'all' : this.currentRepo,
            limit: 150
        };
    }

    setHistoryPanelOpen(open) {
        const panel = this.el('ai-chat-history-panel');
        const btn = this.el('btn-ai-chat-toggle-history');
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
            this.searchHistory();
        }
    }

    searchHistory() {
        bridge.postMessage('aiChatSearchHistory', { filter: this.collectHistoryFilter() });
    }

    setBusy(busy, statusText) {
        this.isBusy = busy;
        const sendBtn = this.el('btn-ai-chat-run-playwright');
        const stopBtn = this.el('btn-ai-chat-stop-run');
        const fetchModelsBtn = this.el('btn-ai-chat-fetch-models');
        const fetchNotebooksBtn = this.el('btn-ai-chat-fetch-notebooks');
        if (sendBtn) {
            sendBtn.disabled = busy;
            sendBtn.classList.toggle('loading', busy);
        }
        if (stopBtn) {
            stopBtn.hidden = !busy;
            stopBtn.disabled = !busy;
        }
        if (fetchModelsBtn) {
            fetchModelsBtn.disabled = busy;
        }
        if (fetchNotebooksBtn) {
            fetchNotebooksBtn.disabled = busy;
        }
        if (statusText) {
            this.setStatus(statusText);
        }
        this.refreshActionButtons();
    }

    setStatus(text) {
        const statusEl = this.el('ai-chat-status-text');
        if (statusEl) {
            statusEl.textContent = text || 'Ready';
            statusEl.title = text || '';
        }
    }

    isDiffContent(text) {
        const value = String(text || '');
        return /^diff --git /m.test(value) || (/^---\s+\S+/m.test(value) && /^\+\+\+\s+\S+/m.test(value) && /^@@\s+-\d+/m.test(value));
    }

    formatInlineMarkdown(raw) {
        const placeholders = [];
        const stash = (html) => {
            const token = `\u0000MD${placeholders.length}\u0000`;
            placeholders.push(html);
            return token;
        };
        let text = String(raw || '').replace(/\u0000/g, '');
        text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));
        text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
            stash(`<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
        );
        text = escapeHtml(text);
        text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
        text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
        text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
        return text.replace(/\u0000MD(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '');
    }

    renderMarkdownToSafeHtml(markdown) {
        const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
        const out = [];
        const fenceOpenRe = /^(`{3,})([a-zA-Z0-9_-]*)\s*$/;
        const fenceCloseRe = /^(`{3,})\s*$/;
        const tableSepRe = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
        const splitTableRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        let i = 0;
        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                i++;
                continue;
            }
            const fenceOpen = line.match(fenceOpenRe);
            if (fenceOpen) {
                const minLen = fenceOpen[1].length;
                const lang = fenceOpen[2] || '';
                const codeLines = [];
                i++;
                while (i < lines.length) {
                    const closeMatch = lines[i].match(fenceCloseRe);
                    if (closeMatch && closeMatch[1].length >= minLen) {
                        i++;
                        break;
                    }
                    codeLines.push(lines[i]);
                    i++;
                }
                const langAttr = lang ? ` class="language-${escapeAttr(lang)}"` : '';
                out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
                continue;
            }
            const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
            if (headingMatch) {
                const lvl = headingMatch[1].length;
                out.push(`<h${lvl}>${this.formatInlineMarkdown(headingMatch[2].trim())}</h${lvl}>`);
                i++;
                continue;
            }
            if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
                out.push('<hr />');
                i++;
                continue;
            }
            if (i + 1 < lines.length && line.includes('|') && tableSepRe.test(lines[i + 1])) {
                const headers = splitTableRow(line);
                i += 2;
                const rows = [];
                while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
                    rows.push(splitTableRow(lines[i]));
                    i++;
                }
                const thead = `<thead><tr>${headers.map((h) => `<th>${this.formatInlineMarkdown(h)}</th>`).join('')}</tr></thead>`;
                const tbody = rows.length
                    ? `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${this.formatInlineMarkdown(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
                    : '';
                out.push(`<table>${thead}${tbody}</table>`);
                continue;
            }
            if (/^>\s?/.test(line)) {
                const quoteLines = [];
                while (i < lines.length && /^>\s?/.test(lines[i])) {
                    quoteLines.push(lines[i].replace(/^>\s?/, ''));
                    i++;
                }
                out.push(`<blockquote>${quoteLines.map((l) => this.formatInlineMarkdown(l)).join('<br />')}</blockquote>`);
                continue;
            }
            if (/^\s*[-*+]\s+/.test(line)) {
                const items = [];
                while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
                    items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
                    i++;
                }
                out.push(`<ul>${items.map((it) => `<li>${this.formatInlineMarkdown(it)}</li>`).join('')}</ul>`);
                continue;
            }
            if (/^\s*\d+\.\s+/.test(line)) {
                const items = [];
                while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
                    items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
                    i++;
                }
                out.push(`<ol>${items.map((it) => `<li>${this.formatInlineMarkdown(it)}</li>`).join('')}</ol>`);
                continue;
            }
            const paraLines = [];
            while (
                i < lines.length &&
                lines[i].trim() &&
                !fenceOpenRe.test(lines[i]) &&
                !/^(#{1,6})\s+/.test(lines[i]) &&
                !/^(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
                !/^>\s?/.test(lines[i]) &&
                !/^\s*[-*+]\s+/.test(lines[i]) &&
                !/^\s*\d+\.\s+/.test(lines[i]) &&
                !(i + 1 < lines.length && lines[i].includes('|') && tableSepRe.test(lines[i + 1]))
            ) {
                paraLines.push(this.formatInlineMarkdown(lines[i]));
                i++;
            }
            if (paraLines.length > 0) {
                out.push(`<p>${paraLines.join('<br />')}</p>`);
            }
        }
        return out.join('');
    }

    renderHtmlResponse(rawText, streaming = false) {
        const htmlEl = this.el('ai-chat-response-html');
        if (!htmlEl) return;
        const wasNearBottom = (htmlEl.scrollHeight - htmlEl.scrollTop - htmlEl.clientHeight) < 48;
        const text = String(rawText || '');
        htmlEl.innerHTML = text.trim() ? this.renderMarkdownToSafeHtml(text) : '';
        htmlEl.classList.toggle('is-streaming', Boolean(streaming));
        if (streaming && wasNearBottom) {
            htmlEl.scrollTop = htmlEl.scrollHeight;
        }
    }

    clearResultOutput(includeCommit = true) {
        this.rawViewOverride = false;
        this.isStreamingResponse = false;
        this.lastParsed = null;
        this.lastMissingFiles = [];
        this.lastErrorContextForChat = '';
        const patchEl = this.el('ai-chat-patch-output');
        if (patchEl) {
            patchEl.value = '';
        }
        if (includeCommit) {
            const commitEl = this.el('ai-chat-commit-message');
            if (commitEl) {
                commitEl.value = '';
            }
        }
        this.renderHtmlResponse('', false);
        this.hideErrorBanner();
        const missingBanner = this.el('ai-chat-missing-files-banner');
        if (missingBanner) missingBanner.hidden = true;
        const phaseBanner = this.el('ai-chat-phase-banner');
        if (phaseBanner) phaseBanner.hidden = true;
        this.renderAffectedFiles([]);
        this.renderValidators([]);
        this.setResultMode('patch');
        this.refreshActionButtons();
    }

    setResultMode(mode) {
        const isStdResponse = mode === 'text';
        this.resultMode = isStdResponse ? 'text' : 'patch';
        if (!isStdResponse) {
            this.rawViewOverride = false;
        }

        const rightPane = this.el('ai-chat-split-right');
        const titleText = this.el('ai-chat-result-title-text');
        const titleIcon = this.el('ai-chat-result-title-icon');
        const resizer = this.el('ai-chat-result-resizer');
        const commitFooter = this.el('ai-chat-commit-footer');
        const commitEl = this.el('ai-chat-commit-message');
        const patchEl = this.el('ai-chat-patch-output');
        const htmlWrap = this.el('ai-chat-response-html-wrap');
        const toggleRawBtn = this.el('btn-ai-chat-toggle-raw');
        const toggleRawLabel = this.el('ai-chat-toggle-raw-label');
        const toggleRawIcon = this.el('ai-chat-toggle-raw-icon');
        const showRaw = isStdResponse && this.rawViewOverride;
        const showHtml = isStdResponse && !showRaw;

        if (rightPane) {
            rightPane.classList.toggle('is-std-response', isStdResponse);
            rightPane.classList.toggle('is-raw-view', showRaw);
        }
        if (htmlWrap) {
            htmlWrap.hidden = !showHtml;
        }
        if (toggleRawBtn) {
            toggleRawBtn.hidden = !isStdResponse;
        }
        if (toggleRawLabel) {
            toggleRawLabel.textContent = showRaw ? 'HTML' : 'Raw';
        }
        if (toggleRawIcon) {
            toggleRawIcon.className = showRaw ? 'codicon codicon-preview' : 'codicon codicon-code';
        }
        if (titleText) {
            titleText.textContent = isStdResponse ? 'LLM Response' : 'Git Patch / LLM Response';
        }
        if (titleIcon) {
            titleIcon.className = isStdResponse ? 'codicon codicon-comment-discussion' : 'codicon codicon-git-compare';
        }
        if (resizer) {
            resizer.hidden = isStdResponse;
        }
        if (commitFooter) {
            commitFooter.hidden = isStdResponse;
        }
        if (commitEl) {
            commitEl.disabled = isStdResponse;
        }
        if (patchEl) {
            const label = isStdResponse ? 'LLM Response' : 'Git Patch / LLM Response';
            patchEl.dataset.copyLabel = label;
            const copyBtn = patchEl.parentElement?.querySelector('.ai-chat-textarea-copy-btn');
            if (copyBtn) {
                copyBtn.setAttribute('aria-label', `Copy ${label} to clipboard`);
                copyBtn.setAttribute('data-tooltip', `Copy ${label} to clipboard`);
            }
            const clearBtn = patchEl.parentElement?.querySelector('.ai-chat-textarea-clear-btn');
            if (clearBtn) {
                clearBtn.setAttribute('aria-label', `Clear ${label}`);
                clearBtn.setAttribute('data-tooltip', `Clear ${label}`);
            }
        }
        if (isStdResponse) {
            const phaseBanner = this.el('ai-chat-phase-banner');
            if (phaseBanner) phaseBanner.hidden = true;
            const fixBtn = this.el('btn-ai-chat-fix-error');
            if (fixBtn) fixBtn.hidden = true;
        }
    }

    refreshActionButtons() {
        const rawText = (this.el('ai-chat-patch-output')?.value || '').trim();
        const isPatchMode = this.resultMode === 'patch';
        const hasDiffPatch = isPatchMode && Boolean(rawText) && this.isDiffContent(rawText);
        const hasCommit = isPatchMode && Boolean((this.el('ai-chat-commit-message')?.value || '').trim());
        const alreadyParsedAsStd = !isPatchMode && Boolean(this.lastParsed) && rawText === (this.lastParsed.rawResponse || '').trim();

        const parseBtn = this.el('btn-ai-chat-parse-result');
        const previewBtn = this.el('btn-ai-chat-preview-diff');
        const revertBtn = this.el('btn-ai-chat-revert-patch');
        const applyOnlyBtn = this.el('btn-ai-chat-apply-only');
        const applyCommitBtn = this.el('btn-ai-chat-apply-commit');
        const commitEl = this.el('ai-chat-commit-message');

        if (parseBtn) parseBtn.disabled = this.isBusy || !rawText || alreadyParsedAsStd;
        if (previewBtn) previewBtn.disabled = this.isBusy || !hasDiffPatch;
        if (revertBtn) revertBtn.disabled = this.isBusy || !isPatchMode || !this.hasRevertSnapshot;
        if (applyOnlyBtn) applyOnlyBtn.disabled = this.isBusy || !hasDiffPatch;
        if (applyCommitBtn) applyCommitBtn.disabled = this.isBusy || !hasDiffPatch || !hasCommit;
        if (commitEl) commitEl.disabled = this.isBusy || !isPatchMode;
    }

    updateDaemonStatus(daemonStatus) {
        const pill = this.el('ai-chat-daemon-pill');
        if (!pill || !daemonStatus) return;
        if (daemonStatus.running) {
            pill.textContent = `Chrome: Warm (${daemonStatus.openPages || 1} tab${daemonStatus.openPages === 1 ? '' : 's'})`;
            pill.className = 'ai-chat-pill ai-chat-pill-warm';
        } else {
            pill.textContent = 'Chrome: Idle';
            pill.className = 'ai-chat-pill ai-chat-pill-idle';
        }
    }

    updateActiveSession(session) {
        this.activeSession = session || null;
        const openBtn = this.el('btn-ai-chat-open-session');
        const nameEl = this.el('ai-chat-session-name');
        const turnBadge = this.el('ai-chat-turn-badge');

        if (openBtn) {
            openBtn.disabled = !session?.sessionUrl;
        }
        if (nameEl && session?.sessionName) {
            nameEl.value = session.sessionName;
        }
        if (turnBadge) {
            const turns = Number(session?.turnCount || 0);
            if (turns > 0) {
                turnBadge.hidden = false;
                turnBadge.textContent = turns >= 6 ? `Turn ${turns} — consider New Session` : `Turn ${turns}`;
                turnBadge.className = turns >= 6 ? 'ai-chat-pill ai-chat-pill-warn' : 'ai-chat-pill ai-chat-pill-muted';
            } else {
                turnBadge.hidden = true;
            }
        }
    }

    showErrorBanner(message) {
        const banner = this.el('ai-chat-error-banner');
        if (!banner) return;
        banner.textContent = message;
        banner.hidden = false;
    }

    hideErrorBanner() {
        const banner = this.el('ai-chat-error-banner');
        if (banner) {
            banner.textContent = '';
            banner.hidden = true;
        }
        const fixBtn = this.el('btn-ai-chat-fix-error');
        if (fixBtn) {
            fixBtn.hidden = true;
        }
    }

    renderParsedOutput(parsed) {
        if (!parsed) return;
        this.lastParsed = parsed;
        this.isStreamingResponse = false;

        const isPatch = parsed.responseKind === 'patch' && Boolean((parsed.patchText || '').trim());
        const patchEl = this.el('ai-chat-patch-output');
        const commitEl = this.el('ai-chat-commit-message');

        if (patchEl) {
            patchEl.value = isPatch ? parsed.patchText : (parsed.rawResponse || '');
        }
        if (commitEl) {
            commitEl.value = isPatch ? (parsed.commitMessage || '') : '';
        }
        this.rawViewOverride = false;
        this.setResultMode(isPatch ? 'patch' : 'text');
        this.renderHtmlResponse(isPatch ? '' : (parsed.rawResponse || ''), false);

        this.lastMissingFiles = Array.isArray(parsed.missingFiles) ? parsed.missingFiles : [];
        const missingBanner = this.el('ai-chat-missing-files-banner');
        const missingText = this.el('ai-chat-missing-files-text');
        if (missingBanner && missingText) {
            if (this.lastMissingFiles.length > 0) {
                missingText.textContent = `Detected ${this.lastMissingFiles.length} missing file path(s) requested by the LLM.`;
                missingBanner.hidden = false;
            } else {
                missingBanner.hidden = true;
            }
        }

        const phaseBanner = this.el('ai-chat-phase-banner');
        const phaseText = this.el('ai-chat-phase-text');
        if (phaseBanner && phaseText) {
            if (isPatch && parsed.phaseMarker?.hasNext) {
                phaseText.textContent = `Multi-phase patch detected: Phase ${parsed.phaseMarker.current} / ${parsed.phaseMarker.total}.`;
                phaseBanner.hidden = false;
            } else {
                phaseBanner.hidden = true;
            }
        }

        this.renderAffectedFiles(isPatch ? (parsed.affectedFiles || []) : []);
        this.refreshActionButtons();
    }

    renderAffectedFiles(files) {
        const strip = this.el('ai-chat-meta-strip');
        const filesEl = this.el('ai-chat-affected-files');
        const valsEl = this.el('ai-chat-validation-results');
        if (!strip || !filesEl) return;

        filesEl.innerHTML = '';
        if (files.length > 0) {
            const label = document.createElement('span');
            label.className = 'ai-chat-hint-inline';
            label.textContent = `Files (${files.length}):`;
            filesEl.appendChild(label);
            files.forEach((file) => {
                const chip = document.createElement('span');
                chip.className = 'ai-chat-file-chip';
                chip.textContent = file;
                filesEl.appendChild(chip);
            });
        }
        strip.hidden = files.length === 0 && (!valsEl || valsEl.children.length === 0);
    }

    renderValidators(validators) {
        const strip = this.el('ai-chat-meta-strip');
        const valsEl = this.el('ai-chat-validation-results');
        const filesEl = this.el('ai-chat-affected-files');
        if (!strip || !valsEl) return;

        valsEl.innerHTML = '';
        (validators || []).forEach((v) => {
            const pill = document.createElement('span');
            const cls = v.status === 'passed'
                ? 'ai-chat-pill-warm'
                : (v.status === 'failed' ? 'ai-chat-pill-error' : 'ai-chat-pill-idle');
            const symbol = v.status === 'passed' ? '✓' : (v.status === 'failed' ? '✗' : '–');
            pill.className = `ai-chat-pill ${cls}`;
            pill.textContent = `${v.label} ${symbol}`;
            pill.title = v.reason || v.output || v.commandDisplay || '';
            valsEl.appendChild(pill);
        });
        strip.hidden = valsEl.children.length === 0 && (!filesEl || filesEl.children.length === 0);
    }

    renderHistoryList(entries) {
        const listEl = this.el('ai-chat-history-list');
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
                    this.restoreHistoryEntry(selected);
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
                    filter: this.collectHistoryFilter()
                });
            });
        });
    }

    restoreHistoryEntry(entry) {
        this.activeHistoryId = entry.id || '';
        if (entry.targetId && this.el('ai-chat-target-select')) {
            this.el('ai-chat-target-select').value = entry.targetId;
            this.populateModelsForTarget(entry.targetId, entry.modelId);
        }
        if (entry.contextPresetId && this.el('ai-chat-context-select')) {
            this.el('ai-chat-context-select').value = entry.contextPresetId;
        }
        if (entry.outputPresetId && this.el('ai-chat-output-select')) {
            this.el('ai-chat-output-select').value = entry.outputPresetId;
        }
        const hasDiff = Boolean((entry.patchText || '').trim()) || this.isDiffContent(entry.rawResponse || '');
        if (this.el('ai-chat-context-text')) this.el('ai-chat-context-text').value = entry.contextText || '';
        if (this.el('ai-chat-expected-text')) this.el('ai-chat-expected-text').value = entry.expectedText || '';
        if (this.el('ai-chat-output-text')) this.el('ai-chat-output-text').value = entry.outputText || '';
        if (this.el('ai-chat-patch-output')) this.el('ai-chat-patch-output').value = hasDiff ? (entry.patchText || entry.rawResponse || '') : (entry.rawResponse || '');
        if (this.el('ai-chat-commit-message')) this.el('ai-chat-commit-message').value = hasDiff ? (entry.commitMessage || '') : '';
        if (this.el('ai-chat-session-name')) this.el('ai-chat-session-name').value = entry.sessionName || '';
        if (this.el('ai-chat-new-session')) this.el('ai-chat-new-session').checked = false;

        this.isStreamingResponse = false;
        this.rawViewOverride = false;
        this.lastParsed = hasDiff ? null : { rawResponse: entry.rawResponse || '', responseKind: 'text' };
        this.setResultMode(hasDiff ? 'patch' : 'text');
        if (!hasDiff) {
            this.renderHtmlResponse(entry.rawResponse || '', false);
            this.renderAffectedFiles([]);
            this.renderValidators([]);
        } else {
            this.renderHtmlResponse('', false);
        }

        if (entry.sessionUrl) {
            this.updateActiveSession({
                targetId: entry.targetId,
                sessionUrl: entry.sessionUrl,
                sessionName: entry.sessionName,
                turnCount: 0
            });
        }
        if (entry.references) {
            if (Array.isArray(entry.references.notebookIds)) {
                this.selectedNotebookIds = [...entry.references.notebookIds];
            }
            if (typeof entry.references.includeLatestExport === 'boolean') {
                this.includeLatestExport = entry.references.includeLatestExport;
            }
            if (Array.isArray(entry.references.externalFiles)) {
                this.externalFiles = entry.references.externalFiles
                    .map((f) => {
                        const p = String(f?.path || '').trim();
                        if (!p) return null;
                        return {
                            path: p,
                            label: String(f?.label || p.split(/[\\/]/).pop() || p),
                            displayPath: p,
                            source: String(f?.source || 'disk'),
                            exists: true,
                            isFile: true,
                            sizeBytes: 0,
                            isEmpty: false,
                            pendingInspection: true
                        };
                    })
                    .filter(Boolean);
            }
            if (Array.isArray(entry.references.extraSkillIds)) {
                this.selectedExtraSkillIds = [...entry.references.extraSkillIds];
            }
            if (entry.references.attachPolicy === 'always' || entry.references.attachPolicy === 'new-session-or-changed') {
                this.attachPolicy = entry.references.attachPolicy;
                this.syncAttachPolicyControl();
            }
            if (this.selectedExtraSkillIds.length > 0) {
                this.setExtraSkillsCardCollapsed(false);
            }
            this.savePersistedReferencesForRepo();
            this.renderNotebooksReferenceList();
            this.renderExternalFilesList();
            this.renderExtraSkillsList();
            this.renderActiveRefsBar();
            this.renderContextBudgetBar();
            this.refreshReferencesHealthOnFocus();
        }
        this.setHistoryPanelOpen(false);
        this.setStatus(`Loaded history entry (${entry.dateKey} ${entry.timeKey})`);
        this.refreshActionButtons();
    }

    handleMessage(message) {
        switch (message.command) {
            case 'aiChatSettingsChanged':
                bridge.postMessage('aiChatLoadConfig');
                break;
            case 'aiChatConfigLoaded': {
                const firstLoad = !this.bundle;
                this.bundle = message.bundle;
                this.currentRepo = message.currentRepo || '';
                this.repoGitInfo = message.repoGitInfo || { headTimestampMs: null, recentCommitTimestampsMs: [] };
                if (message.latestExport) {
                    this.latestExportInfo = message.latestExport;
                }
                if (message.sessionLedger) {
                    this.sessionLedger = message.sessionLedger;
                }
                const repoKey = this.getRefsStorageKey();
                const repoChanged = firstLoad || this.persistedRepoKey !== repoKey;
                if (repoChanged) {
                    this.loadPersistedReferencesForRepo();
                }
                this.populateSelect(
                    this.el('ai-chat-target-select'),
                    this.bundle?.targetsDoc?.targets || [],
                    this.el('ai-chat-target-select')?.value || this.bundle?.targetsDoc?.defaultTargetId,
                    'name'
                );
                this.populateModelsForTarget(
                    this.el('ai-chat-target-select')?.value,
                    this.el('ai-chat-model-select')?.value
                );
                const prevCtxId = this.el('ai-chat-context-select')?.value || this.bundle?.contextsDoc?.defaultId;
                const prevOutId = this.el('ai-chat-output-select')?.value || this.bundle?.outputsDoc?.defaultId;
                this.populateSelect(this.el('ai-chat-context-select'), this.bundle?.contextsDoc?.items || [], prevCtxId, 'label');
                this.populateSelect(this.el('ai-chat-output-select'), this.bundle?.outputsDoc?.items || [], prevOutId, 'label');

                if (firstLoad || !(this.el('ai-chat-context-text')?.value || '').trim()) {
                    this.applySelectedPreset('contexts', this.el('ai-chat-context-select')?.value);
                }
                if (firstLoad || !(this.el('ai-chat-output-text')?.value || '').trim()) {
                    this.applySelectedPreset('outputs', this.el('ai-chat-output-select')?.value, firstLoad);
                }
                if (firstLoad && this.el('ai-chat-headless')) {
                    this.el('ai-chat-headless').checked = Boolean(this.bundle?.headless);
                }
                if (firstLoad && this.el('ai-chat-timeout-seconds')) {
                    this.el('ai-chat-timeout-seconds').value = String(this.bundle?.responseTimeoutSeconds || 60);
                }
                this.hasRevertSnapshot = Boolean(message.hasRevertSnapshot);
                this.updateDaemonStatus(message.daemonStatus);
                if (message.activeSession) {
                    this.updateActiveSession(message.activeSession);
                }
                if (Array.isArray(message.history)) {
                    this.renderHistoryList(message.history);
                }
                this.syncAttachPolicyControl();
                this.renderNotebooksReferenceList();
                this.renderExternalFilesList();
                this.renderExtraSkillsList();
                this.renderReferenceKitsSelect();
                this.renderActiveRefsBar();
                this.renderContextBudgetBar();
                if (repoChanged && this.externalFiles.length > 0) {
                    this.inspectExternalFilesHealth();
                }
                this.refreshPresetDeleteButtons();
                this.refreshActionButtons();
                break;
            }
            case 'aiChatTerminalLog':
                this.appendTerminalLog(message.text, message.level, message.timestamp);
                break;
            case 'aiChatProgress':
                this.updateProgress(message.progress);
                break;
            case 'aiChatPresetSelected': {
                const kind = message.kind === 'outputs' ? 'outputs' : 'contexts';
                const selectEl = this.el(kind === 'outputs' ? 'ai-chat-output-select' : 'ai-chat-context-select');
                if (selectEl && message.id) {
                    selectEl.value = message.id;
                    this.applySelectedPreset(kind, message.id, true);
                }
                this.refreshPresetDeleteButtons();
                break;
            }
            case 'aiChatRunStatus':
                this.setStatus(message.text);
                break;
            case 'aiChatPromptCopied': {
                this.activeHistoryId = message.historyEntry?.id || '';
                const nbCount = this.selectedNotebookIds.length;
                const fileCount = this.externalFiles.length + (this.includeLatestExport ? 1 : 0);
                const refNote = (nbCount > 0 || fileCount > 0)
                    ? ` (${nbCount} notebook(s) & ${fileCount} file ref(s) require Playwright Send or manual upload.)`
                    : '';
                this.setStatus(`Prompt copied to clipboard.${refNote}`);
                if (!this.el('ai-chat-history-panel')?.hidden) {
                    this.searchHistory();
                }
                break;
            }
            case 'aiChatStreamChunk': {
                const rawText = String(message.rawText || '');
                const patchEl = this.el('ai-chat-patch-output');
                if (patchEl) {
                    patchEl.value = rawText;
                }
                const looksLikeDiff = this.isDiffContent(rawText)
                    || rawText.includes(`${BACKTICKS_3}diff`)
                    || rawText.includes(`${BACKTICKS_3}patch`);
                this.isStreamingResponse = true;
                this.setResultMode(looksLikeDiff ? 'patch' : 'text');
                if (!looksLikeDiff && !this.rawViewOverride) {
                    this.renderHtmlResponse(rawText, true);
                }
                this.refreshActionButtons();
                break;
            }
            case 'aiChatRunResult': {
                this.setBusy(false, `Response captured in ${((message.result?.durationMs || 0) / 1000).toFixed(1)}s`);
                this.activeHistoryId = message.historyEntry?.id || '';
                this.updateDaemonStatus(message.daemonStatus);
                this.updateActiveSession(message.activeSession);
                if (this.el('ai-chat-new-session')) {
                    this.el('ai-chat-new-session').checked = false;
                }
                if (message.sessionLedger) {
                    this.sessionLedger = message.sessionLedger;
                }
                this.renderNotebooksReferenceList();
                this.renderExternalFilesList();
                this.renderActiveRefsBar();
                this.renderParsedOutput(message.result?.parsed);
                this.renderValidators([]);
                this.switchLeftTab('prompt');
                if (!this.el('ai-chat-history-panel')?.hidden) {
                    this.searchHistory();
                }
                break;
            }
            case 'aiChatRunError':
                this.pendingContinueAfterApply = false;
                this.isStreamingResponse = false;
                this.el('ai-chat-response-html')?.classList.remove('is-streaming');
                this.setBusy(false, 'Playwright run failed.');
                this.updateDaemonStatus(message.daemonStatus);
                this.switchLeftTab('terminal');
                this.showErrorBanner(message.error || 'Playwright execution failed.');
                break;
            case 'aiChatResponseParsed':
                if (message.historyEntry?.id) {
                    this.activeHistoryId = message.historyEntry.id;
                }
                this.renderParsedOutput(message.parsed);
                this.setStatus(`Parsed response (${message.parsed?.responseKind || 'text'}).`);
                break;
            case 'aiChatPatchResult': {
                const res = message.result || {};
                this.setBusy(false, res.committed
                    ? `Committed (${res.commitSha || 'HEAD'}).`
                    : (res.applied && res.allValidatorsPassed ? 'Applied & validated (uncommitted).' : 'Apply / validation requires attention.'));
                this.hasRevertSnapshot = Boolean(message.hasRevertSnapshot);
                this.refreshActionButtons();
                this.renderAffectedFiles(res.affectedFiles || []);
                this.renderValidators(res.validators || []);

                if (res.error) {
                    this.pendingContinueAfterApply = false;
                    this.switchLeftTab('terminal');
                    this.showErrorBanner(res.error);
                    this.lastErrorContextForChat = res.errorContextForChat || '';
                    const fixBtn = this.el('btn-ai-chat-fix-error');
                    if (fixBtn) {
                        fixBtn.hidden = !this.lastErrorContextForChat;
                    }
                } else {
                    this.hideErrorBanner();
                    this.lastErrorContextForChat = '';
                    if (this.pendingContinueAfterApply && res.applied && res.allValidatorsPassed) {
                        this.pendingContinueAfterApply = false;
                        const newSessionEl = this.el('ai-chat-new-session');
                        if (newSessionEl) newSessionEl.checked = false;
                        this.runPrompt('Continue');
                    }
                }
                if (!this.el('ai-chat-history-panel')?.hidden) {
                    this.searchHistory();
                }
                break;
            }
            case 'aiChatPatchReverted':
                this.hideErrorBanner();
                this.setStatus('Reverted last patch from recovery snapshot.');
                break;
            case 'aiChatSkillSaved':
                if (message.skill) {
                    this.setStatus(`Saved local skill YAML: ${message.skill.name}`);
                }
                break;
            case 'aiChatSkillSynced':
                this.setBusy(false, `Synced local skill "${message.skill?.name || ''}" from Gemini Skills.`);
                this.updateDaemonStatus(message.daemonStatus);
                if (message.skill && this.activeSkillModalId === message.skill.id) {
                    this.el('ai-chat-skill-name').value = message.skill.name || '';
                    this.el('ai-chat-skill-description').value = message.skill.description || '';
                    this.el('ai-chat-skill-instructions').value = message.skill.instructions || '';
                    this.el('ai-chat-skill-modal-path').textContent = `${message.skill.filePath} (synced from Gemini)`;
                }
                break;
            case 'aiChatYamlSyncPreview': {
                const isNotebooks = message.kind === 'notebooks';
                const statusText = isNotebooks
                    ? `Opened VS Code Diff for ${message.notebooksSummary?.total || 0} notebook(s) from ${message.targetName || 'web chat'}.`
                    : `Opened VS Code Diff for ${message.optionCount || 0} model option(s) from ${message.targetName || 'web chat'}.`;
                this.setBusy(false, statusText);
                this.updateDaemonStatus(message.daemonStatus);
                this.switchLeftTab(isNotebooks ? 'references' : 'prompt');
                this.showYamlSyncBar(message);
                break;
            }
            case 'aiChatYamlSyncSaved': {
                this.hideYamlSyncBar();
                this.setStatus(`Updated ${message.fileName || 'YAML configuration'}.`);
                break;
            }
            case 'aiChatYamlSyncDiscarded':
                this.hideYamlSyncBar();
                this.setStatus(`Discarded pending ${message.fileName || 'YAML'} update.`);
                break;
            case 'aiChatYamlSyncSaveError': {
                const saveBtn = this.el('btn-ai-chat-models-save');
                if (saveBtn) saveBtn.disabled = false;
                const errBanner = this.el('ai-chat-models-sync-error');
                if (errBanner) {
                    errBanner.textContent = message.error || 'Failed to save YAML configuration.';
                    errBanner.hidden = false;
                }
                break;
            }
            case 'aiChatHistoryResults':
                this.renderHistoryList(message.entries || []);
                break;
            case 'aiChatBrowserStatus':
                this.updateDaemonStatus(message.daemonStatus);
                break;
            case 'aiChatLatestExportResolved':
                this.isRefreshingExport = false;
                this.latestExportInfo = message.latestExport || null;
                this.renderExternalFilesList();
                this.renderActiveRefsBar();
                if (message.refreshed) {
                    const cnt = this.latestExportInfo?.files?.length || 0;
                    this.setStatus(`Latest Export refreshed (${cnt} file(s)).`);
                }
                break;
            case 'aiChatLatestExportRefreshError':
                this.isRefreshingExport = false;
                this.renderExternalFilesList();
                this.setStatus(`Latest Export refresh failed: ${message.error || 'unknown error'}`);
                break;
            case 'aiChatExternalFilesAdded': {
                const added = this.mergeExternalFiles(message.files || []);
                this.setStatus(`Attached ${added} new external file(s) (${(message.files || []).length} selected).`);
                break;
            }
            case 'aiChatExternalFileReplaced':
                if (message.oldPath && message.file) {
                    this.externalFiles = this.externalFiles.filter((f) => f.path !== message.oldPath);
                    this.mergeExternalFiles([message.file]);
                    this.setStatus(`Replaced external file with ${message.file.label}.`);
                }
                break;
            case 'aiChatExternalFilesInspected':
                if (Array.isArray(message.files)) {
                    const inspectedMap = new Map(message.files.map((f) => [f.path, f]));
                    this.externalFiles = this.externalFiles.map((f) => {
                        const fresh = inspectedMap.get(f.path);
                        return fresh ? { ...fresh, pendingInspection: false } : f;
                    });
                    this.renderExternalFilesList();
                    this.renderActiveRefsBar();
                }
                break;
            case 'aiChatMissingFilesAttachedToRefs': {
                const incoming = Array.isArray(message.files) ? message.files : [];
                const existing = incoming.filter((f) => f.exists && f.isFile);
                this.mergeExternalFiles(message.autoResend ? existing : incoming);
                if (message.autoResend && existing.length > 0 && !this.isBusy) {
                    const newSessionEl = this.el('ai-chat-new-session');
                    if (newSessionEl) newSessionEl.checked = false;
                    if (existing.length < incoming.length) {
                        bridge.postMessage('showNotification', {
                            type: 'warn',
                            text: `Skipped ${incoming.length - existing.length} non-existent requested path(s); attaching ${existing.length} existing file(s).`
                        });
                    }
                    const pathsList = existing.map((f) => `- ${f.displayPath || f.label}`).join('\n');
                    const followUp = `I attached the requested missing file(s) to References:\n${pathsList}\nPlease continue from the previous turn.`;
                    const expectedEl = this.el('ai-chat-expected-text');
                    if (expectedEl) expectedEl.value = followUp;
                    this.runPrompt(followUp);
                } else {
                    this.switchLeftTab('references');
                    this.setStatus(`Attached ${existing.length}/${incoming.length} missing file(s) to External Files.`);
                }
                break;
            }
            case 'aiChatReferenceKitSaved':
                if (message.kit?.id) {
                    this.selectedReferenceKitId = message.kit.id;
                    this.renderReferenceKitsSelect();
                }
                break;
            case 'aiChatReferenceKitDeleted':
                if (this.selectedReferenceKitId === message.id) {
                    this.selectedReferenceKitId = '';
                }
                this.renderReferenceKitsSelect();
                break;
            case 'aiChatSessionLedgerUpdated':
                this.sessionLedger = message.sessionLedger || { sessionUrl: '', notebooks: {}, files: {} };
                this.renderNotebooksReferenceList();
                this.renderExternalFilesList();
                this.renderActiveRefsBar();
                break;
            case 'aiChatExtraSkillCreated':
                if (message.skill?.id) {
                    if (!this.selectedExtraSkillIds.includes(message.skill.id)) {
                        this.selectedExtraSkillIds = [...this.selectedExtraSkillIds, message.skill.id];
                        this.savePersistedReferencesForRepo();
                    }
                    this.setExtraSkillsCardCollapsed(false);
                    this.renderExtraSkillsList();
                    this.renderActiveRefsBar();
                    this.renderContextBudgetBar();
                    this.openSkillModal(message.skill.id);
                }
                break;
            case 'aiChatExtraSkillDeleted':
                if (message.skillId) {
                    const id = String(message.skillId);
                    if (this.selectedExtraSkillIds.includes(id)) {
                        this.selectedExtraSkillIds = this.selectedExtraSkillIds.filter((item) => item !== id);
                        this.savePersistedReferencesForRepo();
                    }
                    if (this.activeSkillModalId === id) {
                        const dialog = this.el('ai-chat-skill-modal');
                        if (dialog?.open) {
                            dialog.close();
                        }
                        this.activeSkillModalId = '';
                    }
                    this.renderExtraSkillsList();
                    this.renderActiveRefsBar();
                    this.renderContextBudgetBar();
                    this.setStatus(`Deleted Extra Skill "${id}".`);
                }
                break;
            case 'aiChatMissingFilesAdded':
                if (message.autoRunExport) {
                    const panels = document.getElementById('main-mode-panels');
                    if (panels) {
                        panels.setAttribute('activeid', 'tab-main-export');
                    }
                    document.getElementById('tab-main-export')?.click();
                }
                break;
        }
    }
}
