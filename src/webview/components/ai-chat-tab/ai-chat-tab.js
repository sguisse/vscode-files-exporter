import { bridge } from '../../js/core/vscode.bridge.js';
import {
    createAiChatState,
    el,
    extractAllPromptBlocksFromText,
    extractPromptBlockFromText,
    getRefsStorageKey,
    loadPersistedReferencesForRepo,
    savePersistedReferencesForRepo
} from './ai-chat-state.js';
import { initTextareaCopyButtons } from './components/textarea-actions.component.js';
import { initSplitPane, initResultVerticalSplit } from './components/split-resizers.component.js';
import { HeaderToolbarComponent } from './components/header-toolbar.component.js';
import { SessionBarComponent } from './components/session-bar.component.js';
import { ModelsSyncBarComponent } from './components/models-sync-bar.component.js';
import { HistoryDrawerComponent } from './components/history-drawer.component.js';
import { LeftTabsNavComponent } from './components/left-tabs-nav.component.js';
import { LeftFooterComponent } from './components/left-footer.component.js';
import { handleClipboardImagePreview } from './components/image-preview.component.js';
import { PresetModalComponent } from './components/preset-modal.component.js';
import { SkillModalComponent } from './components/skill-modal.component.js';
import { ContextPromptTab } from './context-prompt-tab/context-prompt-tab.js';
import { ReferencesTab } from './references-tab/references-tab.js';
import { AiChatTerminalTab } from './terminal-tab/terminal-tab.js';
import { LlmResultPane } from './llm-result/llm-result-pane.js';

export class AiChatTab {
    constructor() {
        this.state = createAiChatState();

        this.terminalTab = new AiChatTerminalTab(this.state);
        this.presetModal = new PresetModalComponent(this.state);
        this.modelsSyncBar = new ModelsSyncBarComponent(this.state);

        this.headerToolbar = new HeaderToolbarComponent(this.state, {
            onTargetChanged: (targetId) => {
                this.leftFooter.selectDefaultModelForTarget(targetId);
                this.applyActiveTargetCapabilities();
                this.referencesTab.renderNotebooks();
                this.syncActiveRefsDisplay();
                bridge.postMessage('aiChatProbeTarget', { targetId });
            },
            onToggleHistory: () => this.historyDrawer.toggle()
        });

        this.sessionBar = new SessionBarComponent(this.state, {
            onNewSessionChanged: () => {
                if (this.sessionBar.isNewSession()) {
                    this.leftFooter.selectDefaultModelForTarget(this.headerToolbar.getSelectedTargetId());
                }
                this.referencesTab.renderNotebooks();
                this.referencesTab.renderExternalFiles();
                this.referencesTab.renderExtraSkills();
                this.syncActiveRefsDisplay();
            },
            onLoadSession: (sessionKey) => {
                if (!sessionKey || this.state.isBusy) return;
                bridge.postMessage('aiChatLoadSession', { sessionKey });
            },
            onAddSession: (preserveName) => {
                if (this.state.isBusy) return;
                this.resetAllFieldsToDefaults(preserveName || '', true);
                this.sessionBar.setStatus(
                    preserveName
                        ? `New session "${preserveName}" ready (fields reset).`
                        : 'New session ready (fields reset).'
                );
            },
            onDuplicateSession: (name) => {
                if (this.state.isBusy) return;
                this.duplicateSessionConfig(name);
                this.sessionBar.setStatus(`Session duplicated as "${name}" (configuration only).`);
            },
            onResetSession: () => {
                if (this.state.isBusy) return;
                this.resetAllFieldsToDefaults();
                this.sessionBar.setStatus('All fields reset; new session ready.');
            },
            onRemoveSession: ({ sessionKey, sessionName }) => {
                if (this.state.isBusy || !sessionKey) return;
                bridge.postMessage('aiChatDeleteSession', { sessionKey, sessionName });
            }
        });

        this.leftTabsNav = new LeftTabsNavComponent(this.state, {
            onTabActivated: (target) => {
                if (target === 'terminal') {
                    this.terminalTab.onActivated();
                } else if (target === 'references') {
                    this.referencesTab.refreshHealthOnFocus();
                }
            }
        });

        this.referencesTab = new ReferencesTab(this.state, {
            onPasteImage: (file) => this.savePastedImage(file, getRefsStorageKey(this.state)),
            onFetchNotebooks: () => {
                if (this.state.isBusy) return;
                if (!this.getActiveCapabilities().supportsNotebooks) {
                    bridge.postMessage('showNotification', {
                        type: 'info',
                        text: 'Notebooks are only enabled when Google Gemini (Web Chat) is selected.'
                    });
                    return;
                }
                this.llmResultPane.hideErrorBanner();
                this.leftTabsNav.switchTo('terminal');
                this.headerToolbar.updateProgress({ step: 1, total: 3, label: 'Starting', detail: 'Fetching notebooks', state: 'running' });
                this.setBusy(true, 'Fetching notebooks from web chat...');
                bridge.postMessage('aiChatFetchNotebooksFromTarget', {
                    targetId: this.headerToolbar.getSelectedTargetId(),
                    headless: this.sessionBar.isHeadless()
                });
            },
            onOpenSkillModal: (skillId) => this.skillModal.open(skillId),
            onOpenReferencesTab: () => this.leftTabsNav.switchTo('references'),
            onStatus: (text) => this.sessionBar.setStatus(text),
            onRefsChanged: () => this.leftFooter.renderActiveRefsBar(),
            getActiveCapabilities: () => this.getActiveCapabilities(),
            getActiveMaxTokens: () => this.getActiveMaxTokens()
        });

        this.skillModal = new SkillModalComponent(this.state, {
            findExtraSkillById: (skillId) => this.referencesTab.findExtraSkillById(skillId),
            onSyncSkill: (skillId) => {
                this.setBusy(true, 'Syncing local YAML from Gemini Skill...');
                bridge.postMessage('aiChatSyncSkillFromTarget', {
                    targetId: this.headerToolbar.getSelectedTargetId(),
                    skillId,
                    headless: this.sessionBar.isHeadless()
                });
            }
        });

        this.contextPromptTab = new ContextPromptTab(this.state, {
            onOpenPresetModal: (kind, content) => this.presetModal.open(kind, content),
            onOpenSkillModal: (skillId) => this.skillModal.open(skillId),
            onBudgetChanged: () => this.referencesTab.renderContextBudgetBar(),
            onOutputContractChanged: () => this.referencesTab.renderExtraSkills(),
            onSubmitShortcut: () => this.runPrompt()
        });

        this.leftFooter = new LeftFooterComponent(this.state, {
            referencesTab: this.referencesTab,
            onFetchModels: () => {
                if (this.state.isBusy) return;
                const target = this.headerToolbar.getSelectedTarget();
                this.llmResultPane.hideErrorBanner();
                this.leftTabsNav.switchTo('terminal');
                this.headerToolbar.updateProgress({ step: 1, total: 3, label: 'Discovering models', detail: target?.name || 'AI Chat', state: 'running' });
                this.setBusy(true, `Discovering available models from ${target?.name || 'target'}...`);
                bridge.postMessage('aiChatFetchModelsFromTarget', {
                    targetId: this.headerToolbar.getSelectedTargetId(),
                    headless: this.sessionBar.isHeadless()
                });
            },
            onCopyPrompt: () => {
                bridge.postMessage('aiChatCopyPrompt', { request: this.collectPromptRequest() });
            },
            onRunPrompt: () => this.runPrompt(),
            onQuickOpenRefs: () => {
                this.leftTabsNav.switchTo('references');
                if (this.getActiveCapabilities().supportsNotebooks) {
                    el('ai-chat-ref-notebooks-search')?.focus();
                } else {
                    el('btn-ai-chat-add-files')?.focus();
                }
            },
            onModelChanged: () => this.referencesTab.renderContextBudgetBar(),
            onSetDefaultModel: (modelId) => {
                const targetId = this.headerToolbar.getSelectedTargetId();
                if (!targetId || !modelId) return;
                bridge.postMessage('aiChatSetDefaultModel', { targetId, modelId });
                },
                onToggleExchangeContext: () => {
                    this.state.includeExchangeContext = !this.state.includeExchangeContext;
                    this.leftFooter.refreshExchangeContextControls?.();
                },
                onExchangeContextModeChanged: (mode) => {
                    this.state.exchangeContextMode = mode === 'full' ? 'full' : 'compact';
                    this.leftFooter.refreshExchangeContextControls?.();
                }
        });

        this.llmResultPane = new LlmResultPane(this.state, {
            onCollectPromptRequest: () => this.collectPromptRequest(),
            onApplyPatch: (commitAfterValidation) => this.applyPatch(commitAfterValidation),
            onRunValidationScript: (entry, scriptPath) => {
                if (this.state.isBusy) return;
                this.setBusy(true, `Running ${scriptPath} from workspace root...`);
                bridge.postMessage('aiChatRunValidationScript', { historyId: entry.id, scriptPath });
            },
                onSendErrorBackToChat: () => this.sendErrorBackToChat(),
                onRateEntry: (entryId, rating) => {
                    if (!entryId) return;
                    bridge.postMessage('aiChatRateHistoryEntry', {
                        id: entryId,
                        rating,
                        filter: this.historyDrawer.isOpen() ? this.historyDrawer.collectFilter() : undefined
                    });
                },
                onForkEntry: (entryId) => {
                    if (this.state.isBusy || !entryId) return;
                    bridge.postMessage('aiChatForkSession', {
                        sessionKey: this.state.activeSession?.sessionKey || undefined,
                        upToEntryId: entryId
                    });
                },
                onSelectEntry: (entryId) => {
                    if (!entryId) return;
                    this.state.activeSelectedHistoryId = entryId;
                    this.state.activeHistoryId = entryId;
                },
                onFixThreadError: (entry, errInfo) => this.fixThreadErrorInChat(entry, errInfo),
                onQuickSend: (text) => this.runPrompt(undefined, [], text)
        });

        this.historyDrawer = new HistoryDrawerComponent(this.state, {
                onRestoreEntry: (entry) => this.restoreHistoryEntry(entry),
                onRateEntry: (entryId, rating) => {
                    if (!entryId) return;
                    bridge.postMessage('aiChatRateHistoryEntry', {
                        id: entryId,
                        rating,
                        filter: this.historyDrawer.collectFilter()
                    });
                },
                onForkEntry: (entry) => {
                    if (this.state.isBusy || !entry?.id) return;
                    this.historyDrawer.setOpen(false);
                    bridge.postMessage('aiChatForkSession', {
                        upToEntryId: entry.id
                    });
                }
        });
    }

    init() {
        if (this.state.initialized) {
            return;
        }
        this.state.initialized = true;
        this.headerToolbar.init();
        this.sessionBar.init();
        this.leftTabsNav.init();
        this.contextPromptTab.init();
        this.referencesTab.init();
        this.terminalTab.init();
        this.leftFooter.init();
        this.llmResultPane.init();
        this.historyDrawer.init();
        this.skillModal.init();
        this.presetModal.init();
        this.modelsSyncBar.init();
        initSplitPane();
        initResultVerticalSplit();
        initTextareaCopyButtons();
            this.initPromptBlockSmartPaste();
        this.llmResultPane.refreshActionButtons();
        bridge.postMessage('aiChatLoadConfig');
    }

        initPromptBlockSmartPaste() {
            const targets = [
                { id: 'ai-chat-context-text', block: 'context' },
                { id: 'ai-chat-expected-text', block: 'expected' },
                { id: 'ai-chat-output-text', block: 'output' },
                { id: 'ai-chat-quick-message' }
            ];
            targets.forEach(({ id, block }) => {
                const textarea = el(id);
                if (!textarea || textarea.dataset.smartPasteBound === '1') return;
                textarea.dataset.smartPasteBound = '1';
                textarea.addEventListener('paste', (e) => {
                    this.state.pendingClipboardFiles++;
                    bridge.postMessage('aiChatAddWorkspaceExternalFiles', {
                        mode: 'clipboard',
                        promptPaste: true,
                        repoKey: getRefsStorageKey(this.state),
                        sessionGeneration: this.state.sessionGeneration
                    });
                    const images = Array.from(e.clipboardData?.items || [])
                        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'));
                    if (images.length) {
                        e.preventDefault();
                        const repoKey = getRefsStorageKey(this.state);
                        images.forEach((item) => this.savePastedImage(item.getAsFile(), repoKey));
                        return;
                    }
                    const pasted = e.clipboardData?.getData('text/plain') || '';
                    // The quick message takes pasted text as-is; only prompt blocks split it.
                    if (!pasted || !block) return;
                    const extracted = extractPromptBlockFromText(pasted, block);
                    if (!extracted.hasAnyBlock) return;
                    e.preventDefault();
                    if (!extracted.found) {
                        this.sessionBar.setStatus(`Pasted prompt blocks contain no <${block}> block — nothing pasted.`);
                        return;
                    }
                    const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : textarea.value.length;
                    const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : textarea.value.length;
                    textarea.setRangeText(extracted.content, start, end, 'end');
                    textarea.dispatchEvent(new Event('input', { bubbles: true }));
                    this.sessionBar.setStatus(`Pasted <${block}> block content only.`);
                });
                textarea.addEventListener('keydown', (e) => {
                    const isMultiPaste = (e.metaKey || e.ctrlKey)
                        && e.shiftKey
                        && !e.altKey
                        && (e.code === 'KeyV' || String(e.key || '').toLowerCase() === 'v');
                    if (!isMultiPaste || !block) return;
                    e.preventDefault();
                    e.stopPropagation();
                    bridge.postMessage('aiChatReadClipboardMultiPaste', {
                        targetBlock: block,
                        targetId: id,
                        selectionStart: typeof textarea.selectionStart === 'number' ? textarea.selectionStart : textarea.value.length,
                        selectionEnd: typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : textarea.value.length
                    });
                });
            });
        }

        async savePastedImage(file, repoKey) {
            const sessionGeneration = this.state.sessionGeneration;
            this.state.pendingClipboardImages++;
            try {
                if (!file || file.size > 20 * 1024 * 1024) throw new Error('Image is missing or exceeds 20 MB.');
                const bitmap = await createImageBitmap(file);
                let blob;
                try {
                    if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) {
                        throw new Error('Image dimensions exceed the 40 megapixel limit.');
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = bitmap.width;
                    canvas.height = bitmap.height;
                    const context = canvas.getContext('2d');
                    if (!context) throw new Error('Image conversion is unavailable.');
                    context.drawImage(bitmap, 0, 0);
                    blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
                } finally {
                    bitmap.close();
                }
                if (!blob || blob.size > 20 * 1024 * 1024) throw new Error('Converted PNG exceeds 20 MB or could not be created.');
                const dataUrl = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(new Error('Could not read the converted PNG.'));
                    reader.onabort = () => reject(new Error('Image conversion was cancelled.'));
                    reader.readAsDataURL(blob);
                });
                bridge.postMessage('aiChatSaveClipboardImage', { dataUrl, repoKey, sessionGeneration });
                this.sessionBar.setStatus('Saving pasted image...');
            } catch (error) {
                this.state.pendingClipboardImages--;
                bridge.postMessage('showNotification', { type: 'error', text: `Failed to paste image: ${error.message || String(error)}` });
            }
        }

        applyMultiBlockPaste(message) {
            const text = String(message?.text || '');
            if (!text) {
                this.sessionBar.setStatus('Clipboard is empty.');
                return;
            }
            const extracted = extractAllPromptBlocksFromText(text);
            if (!extracted.hasAnyBlock) {
                const targetEl = el(String(message?.targetId || ''));
                if (!targetEl) return;
                const len = targetEl.value.length;
                const start = typeof message?.selectionStart === 'number'
                    ? Math.max(0, Math.min(len, message.selectionStart))
                    : len;
                const end = typeof message?.selectionEnd === 'number'
                    ? Math.max(start, Math.min(len, message.selectionEnd))
                    : len;
                targetEl.setRangeText(text, start, end, 'end');
                targetEl.dispatchEvent(new Event('input', { bubbles: true }));
                this.sessionBar.setStatus('Pasted plain text (no prompt blocks found in clipboard).');
                return;
            }
            const idByBlock = {
                context: 'ai-chat-context-text',
                expected: 'ai-chat-expected-text',
                output: 'ai-chat-output-text'
            };
            const pastedBlocks = [];
            for (const block of ['context', 'expected', 'output']) {
                if (!Object.prototype.hasOwnProperty.call(extracted.blocks, block)) continue;
                const fieldEl = el(idByBlock[block]);
                if (!fieldEl) continue;
                fieldEl.setRangeText(extracted.blocks[block], 0, fieldEl.value.length, 'end');
                fieldEl.dispatchEvent(new Event('input', { bubbles: true }));
                pastedBlocks.push(`<${block}>`);
            }
            if (pastedBlocks.length === 0) {
                this.sessionBar.setStatus('Clipboard contains no valid prompt blocks.');
                return;
            }
            this.sessionBar.setStatus(`Pasted ${pastedBlocks.length} prompt block(s): ${pastedBlocks.join(', ')}.`);
        }

    isGoogleGeminiWebTarget(target) {
        if (!target) return false;
        const transport = String(target.transport || 'playwright-web').trim();
        const category = String(target.category || (transport === 'playwright-web' ? 'web-chat' : '')).trim();
        if (category !== 'web-chat' || transport !== 'playwright-web') {
            return false;
        }
        const id = String(target.id || '').trim().toLowerCase();
        const name = String(target.name || '').trim().toLowerCase();
        const baseUrl = String(target.baseUrl || '').trim().toLowerCase();
        return id === 'google-gemini' || baseUrl.includes('gemini.google.com') || name === 'google gemini';
    }

    getActiveCapabilities(targetId) {
        const id = targetId || this.headerToolbar.getSelectedTargetId();
        const targets = this.state.bundle?.targetsDoc?.targets || [];
        const target = targets.find((t) => t.id === id) || this.headerToolbar.getSelectedTarget();
        const isGoogleGeminiWeb = this.isGoogleGeminiWebTarget(target);
        const fromBundle = this.state.providerCapabilitiesByTarget?.[id];
        if (fromBundle) {
            return { ...fromBundle, supportsNotebooks: Boolean(fromBundle.supportsNotebooks) && isGoogleGeminiWeb };
        }
        const transport = target?.transport || 'playwright-web';
        const isWeb = transport === 'playwright-web';
        return {
            category: target?.category || (isWeb ? 'web-chat' : (transport === 'ollama' || transport === 'openai-compatible' ? 'local' : 'sdk')),
            transport,
            referenceInjection: isWeb ? 'dom-upload' : 'inline-envelope',
            sessionMemory: isWeb ? 'remote-tab' : 'client-replay',
            supportsNotebooks: isGoogleGeminiWeb,
            supportsFileAttachments: true,
            supportsHeadlessToggle: isWeb,
            supportsSessionUrl: isWeb,
            supportsSkillSync: isWeb,
            supportsModelDiscovery: true,
            supportsRuntimeDisconnect: isWeb || transport === 'ollama',
            supportsContextWindowControl: transport === 'ollama' || transport === 'openai-compatible',
            supportsThinkingToggle: transport === 'ollama',
            sendButtonLabel: transport === 'ollama'
                ? 'Send (Ollama)'
                : (transport === 'vscode-lm' ? 'Send (Copilot)' : 'Send (Playwright)')
        };
    }

    getActiveMaxTokens() {
        const targetId = this.headerToolbar.getSelectedTargetId();
        const modelOpt = this.leftFooter.getSelectedModelOption(targetId);
        if (modelOpt?.maxInputTokens) {
            return Number(modelOpt.maxInputTokens);
        }
        const target = this.headerToolbar.getSelectedTarget();
        return Number(target?.defaultContextLength) || 32000;
    }

    applyActiveTargetCapabilities() {
        const caps = this.getActiveCapabilities();
        this.headerToolbar.applyCapabilities(caps);
        this.sessionBar.applyCapabilities(caps);
        this.leftFooter.applyCapabilities(caps);
        this.referencesTab.applyCapabilities(caps);
        this.skillModal.applyCapabilities(caps);
    }

    syncActiveRefsDisplay() {
        this.leftFooter.renderActiveRefsBar();
        this.referencesTab.renderContextBudgetBar();
        this.referencesTab.refreshReferenceKitButtons();
    }

    setAllBlocksCollapsed(collapsed) {
        if (this.state.activeLeftTab === 'references') {
            this.referencesTab.setAllCardsCollapsed(collapsed);
        }
    }

    setBusy(busy, statusText) {
        this.state.isBusy = busy;
        this.leftFooter.setBusy(busy);
        this.sessionBar.setBusy(busy);
        this.headerToolbar.refreshDefaultTargetStar();
        if (statusText) {
            this.sessionBar.setStatus(statusText);
        }
        this.llmResultPane.refreshActionButtons();
    }

    collectPromptRequest(overrideExpected, quickMessage) {
        // A quick message is the <expected> content alone: no context, output contract, or output skills.
        const promptFields = quickMessage === undefined
            ? this.contextPromptTab.collectPromptFields(overrideExpected)
            : {
                contextPresetId: '', contextText: '', expectedPresetId: '', expectedText: quickMessage,
                outputPresetId: '', outputText: '', injectSkills: []
            };
        const references = this.referencesTab.collectSelection();
        references.extraSkillIds = [...new Set([...references.extraSkillIds, ...promptFields.injectSkills])];
        return {
            targetId: this.headerToolbar.getSelectedTargetId(),
            modelId: this.leftFooter.getSelectedModelId(),
            responseTimeoutSeconds: this.leftFooter.getResponseTimeoutSeconds(),
            ...promptFields,
            newSession: this.sessionBar.isNewSession(),
            sessionName: this.sessionBar.getSessionName(),
            sessionUrl: this.state.activeSession?.sessionUrl || '',
            headless: this.sessionBar.isHeadless(),
                references,
                reattachedFilePaths: [...this.state.reattachedFilePaths],
                reattachedSkillIds: [...this.state.reattachedSkillIds],
                includeExchangeContext: quickMessage === undefined && Boolean(this.state.includeExchangeContext),
                exchangeContextMode: this.state.exchangeContextMode === 'full' ? 'full' : 'compact',
                isForkedSession: Boolean(this.state.activeSession?.isForked)
        };
    }

    runPrompt(overrideExpected, requiredFixFiles = [], quickMessage) {
        if (this.state.isBusy) return;
        if (this.state.pendingClipboardImages > 0) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Wait for pasted images to finish saving before sending.' });
            return;
        }
        if (this.state.pendingClipboardFiles > 0) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Wait for pasted files to finish attaching before sending.' });
            return;
        }
        const request = this.collectPromptRequest(overrideExpected, quickMessage);
        if (requiredFixFiles.length) request.requiredFixFiles = requiredFixFiles;
        if (this.getActiveCapabilities().referenceInjection === 'inline-envelope'
            && !['vscode-lm', 'ollama'].includes(this.getActiveCapabilities().transport)
            && request.references.externalFiles.some((file) => file.source === 'clipboard')) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'This target cannot receive pasted images. Choose a target that supports image attachments or remove the image references.' });
            return;
        }
        if (!request.contextText.trim() && !request.expectedText.trim() && !request.outputText.trim()) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Fill at least one prompt block before sending.' });
            return;
        }
        const totalBroken = this.referencesTab.countBrokenReferences();
        if (totalBroken > 0) {
            this.leftTabsNav.switchTo('references');
            bridge.postMessage('showNotification', {
                type: 'warn',
                text: `Pre-flight check blocked send: ${totalBroken} missing reference(s). Remove, replace, or refresh them in References first.`
            });
            return;
        }
        const target = this.headerToolbar.getSelectedTarget();
        this.llmResultPane.quickMessage.markSending(quickMessage);
        this.llmResultPane.startStreaming();
        this.leftTabsNav.switchTo('terminal');
            this.updateProgressScreenshotButton('');
        this.headerToolbar.updateProgress({ step: 1, total: 5, label: 'Starting', detail: target?.name || 'AI Chat', state: 'running' });
        this.setBusy(true, `Sending prompt to ${target?.name || 'AI Chat'}...`);
        this.state.inFlightReattachedFilePaths = request.reattachedFilePaths;
        request.reattachedFilePaths.forEach((filePath) => this.state.reattachedFilePaths.delete(filePath));
        this.state.inFlightSkillIds = request.reattachedSkillIds;
        this.state.inFlightOutputSkillIds = request.injectSkills;
        request.reattachedSkillIds.forEach((id) => this.state.reattachedSkillIds.delete(id));
        bridge.postMessage('aiChatRunPrompt', { request });
    }

    applyPatch(commitAfterValidation) {
        if (this.state.isBusy) return;
        if (this.llmResultPane.isPatchApplied()) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'This patch was already applied. Revert it before applying again.' });
            return;
        }
        const patchText = this.llmResultPane.getPatchText().trim();
        const commitMessage = this.llmResultPane.getCommitMessage().trim();

        if (!patchText) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Git patch block is empty.' });
            return;
        }
        if (commitAfterValidation && !commitMessage) {
            bridge.postMessage('showNotification', {
                type: 'warn',
                text: 'Commit message in the footer block must be filled before committing.'
            });
            this.llmResultPane.focusCommitMessage();
            return;
        }

        this.llmResultPane.hideErrorBanner();
        this.setBusy(true, commitAfterValidation ? 'Applying, validating & committing...' : 'Applying & validating...');
        this.pendingPatchHistoryId = this.state.activeHistoryId || '';
        this.pendingPatchText = patchText;
        bridge.postMessage('aiChatApplyPatch', {
            patchText,
            commitMessage,
            commitAfterValidation,
            historyId: this.state.activeHistoryId || undefined
        });
    }

    sendErrorBackToChat() {
        if (!this.state.lastErrorContextForChat || this.state.isBusy) return;
        this.prepareFixInChat(this.state.lastErrorContextForChat, this.lastErrorPatchText || '');
    }

        fixThreadErrorInChat(entry, errInfo) {
            if (this.state.isBusy || !entry) return;
            const err = errInfo || entry.error;
            const code = err?.id || 'ERR_UNKNOWN';
            const msg = String(err?.message || entry.errorMessage || 'Unknown error.').trim();
            const detail = err?.detail && err.detail.trim() && err.detail.trim() !== msg ? `\n${err.detail.trim()}` : '';
            const contextPrompt = `The previous turn failed with <error><id>${code}</id><message>${msg}</message></error>.${detail}\nPlease diagnose and provide a corrected response/patch.`;
            this.state.lastErrorContextForChat = contextPrompt;
            this.prepareFixInChat(contextPrompt, entry.patchText || '');
        }

        prepareFixInChat(contextPrompt, patchText) {
            this.pendingFixPrompt = contextPrompt;
            this.setBusy(true, 'Preparing patch files for Fix in Chat...');
            bridge.postMessage('aiChatPrepareFix', { patchText });
        }

        extractDebugScreenshotPath(text) {
            const raw = String(text || '');
            const parenMatch = raw.match(/\(Debug screenshot:\s*([^\r\n)]+?\.(?:png|jpe?g|webp|gif))\s*\)/i);
            if (parenMatch && parenMatch[1]) {
                return parenMatch[1].trim();
            }
            const plainMatch = raw.match(/Debug screenshot:\s*([^\r\n]+?\.(?:png|jpe?g|webp|gif))/i);
            return plainMatch && plainMatch[1] ? plainMatch[1].trim() : '';
        }

        updateProgressScreenshotButton(screenshotPath) {
            const wrap = el('ai-chat-progress-header');
            if (!wrap) return;
            const cleanPath = String(screenshotPath || '').trim();
            let btn = el('btn-ai-chat-progress-screenshot');
            if (!cleanPath) {
                if (btn) {
                    btn.hidden = true;
                    btn.dataset.screenshotPath = '';
                }
                return;
            }
            if (!btn) {
                btn = document.createElement('button');
                btn.id = 'btn-ai-chat-progress-screenshot';
                btn.type = 'button';
                btn.className = 'ai-chat-progress-shot-btn';
                btn.innerHTML = '<span class="codicon codicon-file-media" aria-hidden="true"></span><span>Screenshot</span>';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const pathToOpen = btn.dataset.screenshotPath || '';
                    if (pathToOpen) {
                        bridge.postMessage('aiChatOpenDebugScreenshot', { path: pathToOpen });
                    }
                });
                wrap.appendChild(btn);
            }
            btn.dataset.screenshotPath = cleanPath;
            btn.hidden = false;
            btn.setAttribute('aria-label', 'Open debug screenshot in VS Code editor');
            btn.setAttribute('data-tooltip', `Open debug screenshot: ${cleanPath}`);
        }

        attachErrorBannerScreenshotButton(screenshotPath) {
            const banner = el('ai-chat-error-banner');
            const cleanPath = String(screenshotPath || '').trim();
            if (!banner || !cleanPath) return;
            let btn = banner.querySelector('.ai-chat-banner-shot-btn');
            if (!btn) {
                btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ai-chat-banner-shot-btn';
                btn.innerHTML = '<span class="codicon codicon-file-media" aria-hidden="true"></span><span>Open Screenshot</span>';
                btn.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const pathToOpen = btn.dataset.screenshotPath || '';
                    if (pathToOpen) {
                        bridge.postMessage('aiChatOpenDebugScreenshot', { path: pathToOpen });
                    }
                });
                banner.appendChild(btn);
            }
            btn.dataset.screenshotPath = cleanPath;
            btn.setAttribute('data-tooltip', `Open debug screenshot: ${cleanPath}`);
        }

        upsertSessionEntry(entry) {
            if (!entry || !entry.id) return;
            const list = Array.isArray(this.state.sessionEntries) ? [...this.state.sessionEntries] : [];
            const idx = list.findIndex((item) => item && item.id === entry.id);
            if (idx >= 0) {
                list[idx] = { ...list[idx], ...entry };
            } else {
                list.push(entry);
            }
            this.state.sessionEntries = list;
        }

    resetAllFieldsToDefaults(preserveSessionName = '', notifyBackend = true) {
        this.state.sessionGeneration++;
        this.state.activeHistoryId = '';
            this.state.activeSelectedHistoryId = '';
        this.state.pendingContinueAfterApply = false;
        this.state.activeSession = null;
            this.state.sessionEntries = [];
            this.state.includeExchangeContext = false;
        this.state.exchangeContextMode = 'compact';
        this.state.sessionLedger = { sessionUrl: '', notebooks: {}, files: {} };
        if (notifyBackend) {
            bridge.postMessage('aiChatResetActiveSession');
        }
        this.contextPromptTab.resetToDefaults();
        this.referencesTab.resetToDefaults();
        this.terminalTab.clear();
        this.llmResultPane.clearOutput(true);
        const previousTarget = this.headerToolbar.getSelectedTargetId();
        this.headerToolbar.populateTargets(this.state.bundle?.targetsDoc?.targets || [], this.state.bundle?.targetsDoc?.defaultTargetId, false);
        if (previousTarget !== this.headerToolbar.getSelectedTargetId()) {
            this.applyActiveTargetCapabilities();
            bridge.postMessage('aiChatProbeTarget', { targetId: this.headerToolbar.getSelectedTargetId() });
        }
        this.leftFooter.selectDefaultModelForTarget(this.headerToolbar.getSelectedTargetId());
        this.leftFooter.setResponseTimeoutSeconds(this.state.bundle?.responseTimeoutSeconds || 60);
        this.sessionBar.setHeadless(Boolean(this.state.bundle?.headless));
        this.headerToolbar.updateProgress(null);
        this.updateProgressScreenshotButton('');
        this.sessionBar.setNewSession(true);
        this.sessionBar.updateActiveSession(null);
        this.sessionBar.setSessionName(preserveSessionName, { allowNewName: Boolean(preserveSessionName) });
        this.syncActiveRefsDisplay();
            this.leftFooter.refreshExchangeContextControls?.();
        this.llmResultPane.refreshActionButtons();
    }

    // Like resetAllFieldsToDefaults, but keeps prompt fields, references and model.
    duplicateSessionConfig(name) {
        const modelId = this.leftFooter.getSelectedModelId();
        this.state.sessionGeneration++;
        this.state.activeHistoryId = '';
        this.state.activeSelectedHistoryId = '';
        this.state.pendingContinueAfterApply = false;
        this.state.activeSession = null;
        this.state.sessionEntries = [];
        this.state.includeExchangeContext = false;
        this.state.sessionLedger = { sessionUrl: '', notebooks: {}, files: {} };
        bridge.postMessage('aiChatResetActiveSession');
        this.terminalTab.clear();
        this.llmResultPane.clearOutput(true);
        this.sessionBar.setNewSession(true);
        this.leftFooter.populateModelsForTarget(this.headerToolbar.getSelectedTargetId(), modelId);
        this.sessionBar.updateActiveSession(null);
        this.sessionBar.setSessionName(name, { allowNewName: true });
        this.referencesTab.renderNotebooks();
        this.referencesTab.renderExternalFiles();
        this.referencesTab.renderExtraSkills();
        this.syncActiveRefsDisplay();
        this.leftFooter.refreshExchangeContextControls?.();
        this.llmResultPane.refreshActionButtons();
    }

    restoreHistoryEntry(entry) {
        this.state.activeHistoryId = entry.id || '';
            this.state.activeSelectedHistoryId = entry.id || '';
        if (entry.targetId) {
            this.headerToolbar.setSelectedTargetId(entry.targetId);
            this.leftFooter.populateModelsForTarget(entry.targetId, entry.modelId);
            this.applyActiveTargetCapabilities();
            bridge.postMessage('aiChatProbeTarget', { targetId: entry.targetId });
        }
        this.contextPromptTab.restoreFromHistory(entry);
        this.llmResultPane.restoreFromHistory(entry);
        this.sessionBar.setSessionName(entry.sessionName || '');
        this.sessionBar.setNewSession(false);

        if (entry.sessionUrl || entry.sessionName) {
            const matched = this.sessionBar.findSessionForEntry(entry);
            this.sessionBar.updateActiveSession({
                targetId: entry.targetId,
                sessionUrl: entry.sessionUrl || matched?.sessionUrl || '',
                sessionName: entry.sessionName || matched?.sessionName || '',
                turnCount: matched?.turnCount || 0,
                ...(matched?.sessionKey ? { sessionKey: matched.sessionKey } : {})
            });
        }
        if (entry.references) {
            this.referencesTab.restoreFromHistory(entry.references);
        }
            if (!Array.isArray(this.state.sessionEntries) || !this.state.sessionEntries.some((item) => item && item.id === entry.id)) {
                this.state.sessionEntries = [entry];
            }
            this.llmResultPane.renderThread?.(this.state.sessionEntries, entry.id);
            this.leftFooter.refreshExchangeContextControls?.();
        this.historyDrawer.setOpen(false);
        this.sessionBar.setStatus(`Loaded history entry (${entry.dateKey} ${entry.timeKey})`);
        this.llmResultPane.refreshActionButtons();
    }

    handleMessage(message) {
        switch (message.command) {
            case 'aiChatSettingsChanged':
                bridge.postMessage('aiChatLoadConfig');
                break;
            case 'aiChatExportConfigUpdated':
                bridge.postMessage('aiChatResolveLatestExport', {});
                break;
            case 'aiChatConfigLoaded': {
                const firstLoad = !this.state.bundle;
                this.state.bundle = message.bundle;
                this.state.providerCapabilitiesByTarget = message.providerCapabilitiesByTarget || {};
                this.state.currentRepo = message.currentRepo || '';
                this.sessionBar.refreshRepoScope();
                this.state.repoGitInfo = message.repoGitInfo || { headTimestampMs: null, recentCommitTimestampsMs: [] };
                if (message.latestExport) {
                    this.state.latestExportInfo = message.latestExport;
                }
                if (message.sessionLedger) {
                    this.state.sessionLedger = message.sessionLedger;
                }
                const repoKey = getRefsStorageKey(this.state);
                const repoChanged = firstLoad || this.state.persistedRepoKey !== repoKey;
                if (repoChanged) {
                    loadPersistedReferencesForRepo(this.state);
                }
                this.headerToolbar.populateTargets(
                    this.state.bundle?.targetsDoc?.targets || [],
                    this.state.bundle?.targetsDoc?.defaultTargetId,
                    !firstLoad
                );
                this.leftFooter.populateModelsForTarget(
                    this.headerToolbar.getSelectedTargetId(),
                    firstLoad ? '' : this.leftFooter.getSelectedModelId()
                );
                this.contextPromptTab.onConfigLoaded(firstLoad);
                if (firstLoad) {
                    this.sessionBar.setHeadless(Boolean(this.state.bundle?.headless));
                    this.leftFooter.setResponseTimeoutSeconds(this.state.bundle?.responseTimeoutSeconds || 60);
                }
                this.state.revertHistoryId = message.revertHistoryId || '';
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                this.applyActiveTargetCapabilities();
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                this.state.sessions = Array.isArray(message.sessions) ? message.sessions : [];
                this.sessionBar.setSessions(this.state.sessions);
                if (message.activeSession) {
                    this.sessionBar.updateActiveSession(message.activeSession);
                }
                    if (Array.isArray(message.activeSessionEntries)) {
                        this.state.sessionEntries = message.activeSessionEntries;
                        if (firstLoad && message.activeSession && this.state.sessionEntries.length) {
                            const latest = this.state.sessionEntries[this.state.sessionEntries.length - 1];
                            this.contextPromptTab.outputSkillsBar.clearSkills(['git-patch-manifest-builder', 'missing-files-list-builder']);
                            if (latest.references) this.referencesTab.restoreFromHistory(latest.references);
                            this.sessionBar.setNewSession(false);
                        }
                        this.llmResultPane.applySessionCollapsePolicy?.(this.state.sessionEntries, message.activeSession?.sessionKey || message.activeSession?.sessionUrl || '');
                        this.llmResultPane.renderThread?.(this.state.sessionEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId);
                    }
                if (Array.isArray(message.history)) {
                    this.historyDrawer.renderList(message.history);
                }
                this.referencesTab.syncControls();
                this.referencesTab.renderAll();
                if (repoChanged && this.state.externalFiles.length > 0) {
                    this.referencesTab.inspectExternalFilesHealth();
                }
                    this.leftFooter.refreshExchangeContextControls?.();
                this.llmResultPane.refreshActionButtons();
                break;
            }
            case 'aiChatTargetProbed':
                if (message.targetId && message.capabilities) {
                    this.state.providerCapabilitiesByTarget[message.targetId] = message.capabilities;
                }
                if (!message.targetId || message.targetId === this.headerToolbar.getSelectedTargetId()) {
                    this.applyActiveTargetCapabilities();
                    if (message.runtimeStatus) {
                        this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                    }
                }
                break;
            case 'aiChatRuntimeStatus':
                if (!message.targetId || message.targetId === this.headerToolbar.getSelectedTargetId()) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                break;
            case 'aiChatTerminalLog':
                this.terminalTab.appendLog(message.text, message.level, message.timestamp);
                break;
                case 'aiChatProgress': {
                this.headerToolbar.updateProgress(message.progress);
                    const shotPath = message.progress?.screenshotPath || this.extractDebugScreenshotPath(message.progress?.detail);
                    this.updateProgressScreenshotButton(shotPath);
                break;
                }
            case 'aiChatPresetSelected':
                this.contextPromptTab.applyPresetSelected(message.kind, message.id);
                this.llmResultPane.refreshActionButtons();
                break;
            case 'aiChatPromptHistory':
                if (this.state.bundle) this.state.bundle.promptHistory = message.promptHistory;
                this.contextPromptTab.refreshHistories();
                break;
                case 'aiChatMultiBlockPasteContent':
                    this.applyMultiBlockPaste(message);
                    break;
            case 'aiChatRunStatus':
                this.sessionBar.setStatus(message.text);
                break;
            case 'aiChatPromptCopied': {
                this.state.activeHistoryId = message.historyEntry?.id || '';
                    this.state.activeSelectedHistoryId = this.state.activeHistoryId;
                    if (message.historyEntry) {
                        this.upsertSessionEntry(message.historyEntry);
                        this.llmResultPane.renderThread?.(this.state.sessionEntries, message.historyEntry.id);
                    }
                const nbCount = this.getActiveCapabilities().supportsNotebooks ? this.state.selectedNotebookIds.length : 0;
                const fileCount = this.state.externalFiles.length + (this.state.includeLatestExport ? 1 : 0);
                const refNote = (nbCount > 0 || fileCount > 0)
                    ? ` (${nbCount} notebook(s) & ${fileCount} file ref(s) require Playwright Send or manual upload.)`
                    : '';
                    const exNote = message.includedExchangeCount > 0
                        ? ` Included ${message.includedExchangeCount} exchange(s)`
                            + (message.excludedDislikedCount > 0 ? ` (${message.excludedDislikedCount} disliked excluded).` : '.')
                        : '';
                    this.sessionBar.setStatus(`Prompt copied to clipboard.${exNote}${refNote}`);
                    this.leftFooter.refreshExchangeContextControls?.();
                this.historyDrawer.searchIfOpen();
                break;
            }
                case 'aiChatRunStarted':
                    this.llmResultPane.quickMessage.confirmSent();
                    if (message.historyEntry) {
                        this.state.activeHistoryId = message.historyEntry.id || '';
                        this.state.activeSelectedHistoryId = this.state.activeHistoryId;
                        this.upsertSessionEntry(message.historyEntry);
                        this.llmResultPane.setStreamingEntry?.(message.historyEntry);
                        this.leftFooter.refreshExchangeContextControls?.();
                    }
                    break;
            case 'aiChatStreamChunk':
                this.llmResultPane.handleStreamChunk(message.rawText);
                break;
            case 'aiChatRunResult': {
                this.state.inFlightReattachedFilePaths = [];
                const attachedSkills = message.historyEntry?.skillAttachments || {};
                const attachedOutputSkills = this.state.inFlightOutputSkillIds.filter((id) => attachedSkills[id]);
                this.contextPromptTab.outputSkillsBar.clearSkills(attachedOutputSkills);
                this.state.selectedExtraSkillIds = [...new Set([...this.state.selectedExtraSkillIds, ...attachedOutputSkills])];
                savePersistedReferencesForRepo(this.state);
                this.state.inFlightSkillIds = [];
                this.state.inFlightOutputSkillIds = [];
                    this.updateProgressScreenshotButton('');
                this.setBusy(false, `Response captured in ${((message.result?.durationMs || 0) / 1000).toFixed(1)}s`);
                this.state.activeHistoryId = message.historyEntry?.id || '';
                    this.state.activeSelectedHistoryId = this.state.activeHistoryId;
                    if (message.reboundFromUrl && message.activeSession?.sessionUrl && Array.isArray(this.state.sessionEntries)) {
                        this.state.sessionEntries = this.state.sessionEntries.map((item) => (
                            item && item.sessionUrl === message.reboundFromUrl
                                ? { ...item, sessionUrl: message.activeSession.sessionUrl }
                                : item
                        ));
                    }
                    if (message.historyEntry) {
                        this.upsertSessionEntry(message.historyEntry);
                    }
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                this.sessionBar.updateActiveSession(message.activeSession);
                this.sessionBar.setNewSession(false);
                if (message.sessionLedger) {
                    this.state.sessionLedger = message.sessionLedger;
                }
                this.referencesTab.renderNotebooks();
                this.referencesTab.renderExternalFiles();
                this.referencesTab.renderExtraSkills();
                this.syncActiveRefsDisplay();
                    this.llmResultPane.renderParsedOutput(message.result?.parsed, message.historyEntry);
                this.llmResultPane.renderValidators([]);
                    this.leftFooter.refreshExchangeContextControls?.();
                this.leftTabsNav.switchTo('prompt');
                this.historyDrawer.searchIfOpen();
                break;
            }
                case 'aiChatRunError': {
                this.state.inFlightReattachedFilePaths.forEach((filePath) => this.state.reattachedFilePaths.add(filePath));
                this.state.inFlightReattachedFilePaths = [];
                this.state.inFlightSkillIds.forEach((id) => this.state.reattachedSkillIds.add(id));
                this.state.inFlightSkillIds = [];
                this.state.inFlightOutputSkillIds = [];
                this.state.pendingContinueAfterApply = false;
                this.llmResultPane.stopStreaming();
                    if (message.historyEntry) {
                        this.upsertSessionEntry(message.historyEntry);
                        this.llmResultPane.renderThread?.(this.state.sessionEntries, message.historyEntry.id);
                    }
                    this.setBusy(false, message.cancelled ? 'AI Chat run cancelled.' : 'AI Chat run failed.');
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                    const errShotPath = message.screenshotPath
                        || message.errorInfo?.screenshotPath
                        || message.historyEntry?.error?.screenshotPath
                        || this.extractDebugScreenshotPath(message.error || '');
                    if (errShotPath) {
                        this.updateProgressScreenshotButton(errShotPath);
                    }
                    if (!message.cancelled) {
                        this.leftTabsNav.switchTo('terminal');
                        this.llmResultPane.showErrorBanner(message.error || 'AI Chat execution failed.');
                        if (errShotPath) {
                            this.attachErrorBannerScreenshotButton(errShotPath);
                        }
                    }
                break;
                }
            case 'aiChatResponseParsed':
                if (message.historyEntry?.id) {
                    this.state.activeHistoryId = message.historyEntry.id;
                        this.state.activeSelectedHistoryId = message.historyEntry.id;
                        this.upsertSessionEntry(message.historyEntry);
                }
                    this.llmResultPane.renderParsedOutput(message.parsed, message.historyEntry);
                    this.leftFooter.refreshExchangeContextControls?.();
                this.sessionBar.setStatus(`Parsed response (${message.parsed?.responseKind || 'text'}).`);
                break;
            case 'aiChatPatchResult': {
                const res = message.result || {};
                this.lastErrorPatchText = res.error ? (this.pendingPatchText || '') : '';
                this.pendingPatchText = '';
                this.state.revertHistoryId = message.revertHistoryId || '';
                    if (message.historyEntry) {
                        this.upsertSessionEntry(message.historyEntry);
                        this.llmResultPane.renderThread?.(this.state.sessionEntries, this.llmResultPane.getSelectedEntryId());
                    }
                if (res.applied) this.llmResultPane.setPatchApplied(message.historyEntry?.id || this.pendingPatchHistoryId || '', true);
                this.pendingPatchHistoryId = '';
                this.setBusy(false, res.committed
                    ? `Committed (${res.commitSha || 'HEAD'}).`
                    : (res.applied && res.allValidatorsPassed ? 'Applied & validated (uncommitted).' : 'Apply / validation requires attention.'));
                this.llmResultPane.refreshActionButtons();
                this.llmResultPane.renderAffectedFiles(res.affectedFiles || []);
                this.llmResultPane.renderValidators(res.validators || []);

                if (res.error) {
                    this.state.pendingContinueAfterApply = false;
                    this.leftTabsNav.switchTo('terminal');
                    this.llmResultPane.showErrorBanner(res.error);
                    this.state.lastErrorContextForChat = res.errorContextForChat || '';
                    this.llmResultPane.setFixErrorVisible(Boolean(this.state.lastErrorContextForChat));
                } else {
                    this.llmResultPane.hideErrorBanner();
                    this.state.lastErrorContextForChat = '';
                    if (this.state.pendingContinueAfterApply && res.applied && res.allValidatorsPassed) {
                        this.state.pendingContinueAfterApply = false;
                        this.sessionBar.setNewSession(false);
                        this.runPrompt('Continue');
                    }
                }
                this.historyDrawer.searchIfOpen();
                break;
            }
            case 'aiChatValidationScriptResult': {
                if (message.historyEntry) this.upsertSessionEntry(message.historyEntry);
                this.llmResultPane.thread.clearValidationScriptRun(message.historyId || message.historyEntry?.id || '', message.scriptPath || '');
                this.setBusy(false, `Validation script ${message.result?.status || 'finished'}.`);
                this.llmResultPane.renderThread?.(this.state.sessionEntries, this.llmResultPane.getSelectedEntryId());
                this.historyDrawer.searchIfOpen();
                break;
            }
            case 'aiChatValidationScriptError':
                this.llmResultPane.thread.clearValidationScriptRun(message.historyId || '', message.scriptPath || '');
                this.setBusy(false, 'Validation script failed.');
                this.llmResultPane.renderThread?.(this.state.sessionEntries, this.llmResultPane.getSelectedEntryId());
                bridge.postMessage('showNotification', { type: 'error', text: message.error || 'Validation script failed.' });
                break;
            case 'aiChatFixPrepared': {
                const prompt = this.pendingFixPrompt;
                this.pendingFixPrompt = '';
                this.setBusy(false);
                if (!prompt || message.error) break;
                const files = Array.isArray(message.files) ? message.files : [];
                this.referencesTab.mergeExternalFiles(files);
                files.forEach((file) => this.state.reattachedFilePaths.add(file.path));
                if (message.missing?.length) {
                    bridge.postMessage('showNotification', {
                        type: 'warn',
                        text: `Patch files not found (possibly new or deleted): ${message.missing.join(', ')}`
                    });
                }
                this.sessionBar.setNewSession(false);
                this.contextPromptTab.contextBlock.setValue('Check in attachment if files exists, use them to apply needed updates');
                this.contextPromptTab.setExpectedText(prompt);
                this.leftTabsNav.switchTo('prompt');
                this.runPrompt(prompt, files.map((file) => file.path));
                break;
            }
            case 'aiChatPatchRevertStarted':
                this.llmResultPane.renderValidators([]);
                this.setBusy(true, 'Reverting patch and validating restored files...');
                break;
            case 'aiChatPatchReverted':
                this.state.revertHistoryId = '';
                this.llmResultPane.hideErrorBanner();
                this.state.lastErrorContextForChat = '';
                if (message.historyEntry) {
                    this.upsertSessionEntry(message.historyEntry);
                    this.llmResultPane.renderThread(this.state.sessionEntries, this.llmResultPane.getSelectedEntryId());
                }
                this.llmResultPane.setPatchApplied(message.historyId || '', false);
                this.llmResultPane.renderAffectedFiles(message.result?.restoredFiles || []);
                this.llmResultPane.renderValidators(message.validators || []);
                this.setBusy(false, message.validationError || `Patch reverted. ${message.validationSummary || 'Validation completed.'}`);
                if (message.validationError) this.llmResultPane.showErrorBanner(message.validationError);
                break;
            case 'aiChatPatchRevertFailed':
                this.setBusy(false, `Revert failed: ${message.error || 'Unknown error'}`);
                this.llmResultPane.showErrorBanner(`Revert failed: ${message.error || 'Unknown error'}`);
                break;
            case 'aiChatSkillSaved':
                if (message.skill) {
                    this.sessionBar.setStatus(`Saved local skill YAML: ${message.skill.name}`);
                }
                break;
            case 'aiChatSkillSynced':
                this.setBusy(false, `Synced local skill "${message.skill?.name || ''}" from Gemini Skills.`);
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                this.skillModal.updateSyncedSkill(message.skill);
                break;
            case 'aiChatYamlSyncPreview': {
                const isNotebooks = message.kind === 'notebooks';
                const statusText = isNotebooks
                    ? `Opened VS Code Diff for ${message.notebooksSummary?.total || 0} notebook(s) from ${message.targetName || 'web chat'}.`
                    : `Opened VS Code Diff for ${message.optionCount || 0} model option(s) from ${message.targetName || 'web chat'}.`;
                this.setBusy(false, statusText);
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                this.leftTabsNav.switchTo(isNotebooks ? 'references' : 'prompt');
                this.modelsSyncBar.show(message);
                break;
            }
            case 'aiChatYamlSyncSaved':
                this.modelsSyncBar.hide();
                this.sessionBar.setStatus(`Updated ${message.fileName || 'YAML configuration'}.`);
                break;
            case 'aiChatYamlSyncDiscarded':
                this.modelsSyncBar.hide();
                this.sessionBar.setStatus(`Discarded pending ${message.fileName || 'YAML'} update.`);
                break;
            case 'aiChatYamlSyncSaveError':
                this.modelsSyncBar.showSaveError(message.error);
                break;
            case 'aiChatHistoryResults':
                this.historyDrawer.renderList(message.entries || []);
                break;
            case 'aiChatSessionsUpdated':
                if (!message.query) {
                    this.state.sessions = Array.isArray(message.sessions) ? message.sessions : [];
                    this.sessionBar.setSessions(this.state.sessions);
                }
                break;
            case 'aiChatSessionLoaded': {
                const session = message.session || null;
                const entry = message.latestEntry || null;
                if (message.targetExists && session?.targetId) {
                    this.headerToolbar.setSelectedTargetId(session.targetId);
                    this.leftFooter.populateModelsForTarget(session.targetId, entry?.modelId || '');
                    this.applyActiveTargetCapabilities();
                    bridge.postMessage('aiChatProbeTarget', { targetId: session.targetId });
                } else if (session?.targetId && !message.targetExists) {
                    bridge.postMessage('showNotification', {
                        type: 'warn',
                        text: `Target "${session.targetId}" for session "${session.sessionName || ''}" is no longer configured in targets.yaml.`
                    });
                }
                if (message.runtimeStatus) {
                    this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                }
                if (message.sessionLedger) {
                    this.state.sessionLedger = message.sessionLedger;
                }
                this.state.activeHistoryId = entry?.id || '';
                    this.state.activeSelectedHistoryId = entry?.id || '';
                    this.state.sessionEntries = Array.isArray(message.entries) ? message.entries : (entry ? [entry] : []);
                    this.state.includeExchangeContext = Boolean(session?.isForked && /^fork:\/\//i.test(session?.sessionUrl || ''));
                if (entry) {
                    this.contextPromptTab.restoreFromHistory(entry);
                    this.llmResultPane.restoreFromHistory(entry);
                    if (entry.references) {
                        this.referencesTab.restoreFromHistory(entry.references);
                    }
                }
                    this.llmResultPane.applySessionCollapsePolicy?.(this.state.sessionEntries, session?.sessionKey || session?.sessionUrl || '');
                    this.llmResultPane.renderThread?.(this.state.sessionEntries, entry?.id);
                this.sessionBar.setNewSession(false);
                this.sessionBar.updateActiveSession(session);
                this.referencesTab.renderNotebooks();
                this.referencesTab.renderExternalFiles();
                this.referencesTab.renderExtraSkills();
                this.syncActiveRefsDisplay();
                    this.leftFooter.refreshExchangeContextControls?.();
                this.llmResultPane.refreshActionButtons();
                break;
            }
                case 'aiChatSessionForked': {
                    const session = message.session || null;
                    const entry = message.latestEntry || null;
                    if (message.targetExists && session?.targetId) {
                        this.headerToolbar.setSelectedTargetId(session.targetId);
                        this.leftFooter.populateModelsForTarget(session.targetId, entry?.modelId || '');
                        this.applyActiveTargetCapabilities();
                        bridge.postMessage('aiChatProbeTarget', { targetId: session.targetId });
                    }
                    if (message.runtimeStatus) {
                        this.headerToolbar.updateRuntimeStatus(message.runtimeStatus);
                    }
                    if (message.sessionLedger) {
                        this.state.sessionLedger = message.sessionLedger;
                    }
                    this.state.activeHistoryId = entry?.id || '';
                    this.state.activeSelectedHistoryId = entry?.id || '';
                    this.state.sessionEntries = Array.isArray(message.entries) ? message.entries : (entry ? [entry] : []);
                    this.state.includeExchangeContext = true;
                    if (entry) {
                        this.contextPromptTab.restoreFromHistory(entry);
                        this.contextPromptTab.setExpectedText('');
                        this.llmResultPane.restoreFromHistory(entry);
                        if (entry.references) {
                            this.referencesTab.restoreFromHistory(entry.references);
                        }
                    }
                    this.llmResultPane.applySessionCollapsePolicy?.(this.state.sessionEntries, session?.sessionKey || session?.sessionUrl || '');
                    this.llmResultPane.renderThread?.(this.state.sessionEntries, entry?.id);
                    this.sessionBar.setNewSession(false);
                    this.sessionBar.updateActiveSession(session);
                    this.referencesTab.renderNotebooks();
                    this.referencesTab.renderExternalFiles();
                    this.referencesTab.renderExtraSkills();
                    this.syncActiveRefsDisplay();
                    this.leftFooter.refreshExchangeContextControls?.();
                    this.llmResultPane.refreshActionButtons();
                    this.historyDrawer.searchIfOpen();
                    this.leftTabsNav.switchTo('prompt');
                    el('ai-chat-expected-text')?.focus();
                    this.sessionBar.setStatus(`Forked "${session?.sessionName || 'Session'}" from turn ${session?.forkPointTurn || 1}. Ready for next turn.`);
                    break;
                }
                case 'aiChatHistoryEntryRated':
                    if (message.entry?.id) {
                        this.upsertSessionEntry(message.entry);
                        this.llmResultPane.updateEntryRating?.(message.entry.id, message.entry.rating);
                        this.historyDrawer.updateEntryRating?.(message.entry.id, message.entry.rating);
                        this.leftFooter.refreshExchangeContextControls?.();
                    }
                    break;
            case 'aiChatSessionDeleted':
                this.resetAllFieldsToDefaults('', false);
                if (message.sessionLedger) {
                    this.state.sessionLedger = message.sessionLedger;
                }
                this.historyDrawer.searchIfOpen();
                this.sessionBar.setStatus(
                    message.deletedCount > 0
                        ? `Deleted session "${message.sessionName || ''}" (${message.deletedCount} entr${message.deletedCount === 1 ? 'y' : 'ies'}).`
                        : `Cleared session "${message.sessionName || ''}".`
                );
                break;
            case 'aiChatBrowserStatus':
                this.headerToolbar.updateDaemonStatus(message.daemonStatus);
                break;
            case 'aiChatLatestExportResolved':
                this.state.isRefreshingExport = false;
                this.state.latestExportInfo = message.latestExport || null;
                this.referencesTab.renderExternalFiles();
                this.syncActiveRefsDisplay();
                if (message.refreshed) {
                    const cnt = this.state.latestExportInfo?.files?.length || 0;
                    this.sessionBar.setStatus(`Latest Export refreshed (${cnt} file(s)).`);
                }
                break;
            case 'aiChatLatestExportRefreshError':
                this.state.isRefreshingExport = false;
                this.referencesTab.renderExternalFiles();
                this.sessionBar.setStatus(`Latest Export refresh failed: ${message.error || 'unknown error'}`);
                break;
            case 'aiChatExternalFilesAdded': {
                const previouslySelected = new Set(this.state.externalFiles.map((file) => file.path));
                const added = this.referencesTab.mergeExternalFiles(message.files || []);
                const reattached = (message.files || []).filter((file) => previouslySelected.has(file.path)).length;
                this.sessionBar.setStatus(reattached > 0
                    ? `Attached ${added} new file(s); ${reattached} existing file(s) will be re-provided on next send.`
                    : `Attached ${added} new external file(s) (${(message.files || []).length} selected).`);
                break;
            }
            case 'aiChatPromptClipboardFiles': {
                this.state.pendingClipboardFiles = Math.max(0, this.state.pendingClipboardFiles - 1);
                if (message.error) {
                    bridge.postMessage('showNotification', { type: 'error', text: `Could not read clipboard files: ${message.error}` });
                } else if (message.repoKey !== getRefsStorageKey(this.state) || message.sessionGeneration !== this.state.sessionGeneration) {
                    if (message.files?.length) {
                        bridge.postMessage('showNotification', { type: 'warn', text: 'Clipboard files were not attached because the repository or session changed.' });
                    }
                } else if (message.files?.length) {
                    const previouslySelected = new Set(this.state.externalFiles.map((file) => file.path));
                    const added = this.referencesTab.mergeExternalFiles(message.files);
                    const reattached = message.files.filter((file) => previouslySelected.has(file.path)).length;
                    this.sessionBar.setStatus(reattached
                        ? `Attached ${added} new file(s); ${reattached} existing file(s) will be re-provided on next send.`
                        : `Attached ${added} new external file(s).`);
                }
                break;
            }
            case 'aiChatClipboardImageSaved':
                this.state.pendingClipboardImages = Math.max(0, this.state.pendingClipboardImages - 1);
                if (message.error) {
                    this.sessionBar.setStatus(`Pasted image could not be saved: ${message.error}`);
                } else if (message.file && message.repoKey === getRefsStorageKey(this.state) && message.sessionGeneration === this.state.sessionGeneration) {
                    this.referencesTab.mergeExternalFiles([message.file]);
                    this.sessionBar.setStatus(`Attached pasted image ${message.file.label}.`);
                } else if (message.file) {
                    bridge.postMessage('showNotification', {
                        type: 'warn',
                        text: `Pasted image was saved to ${message.file.path}, but not attached because the repository or session changed.`
                    });
                } else {
                    bridge.postMessage('showNotification', { type: 'error', text: 'The pasted image was not returned by the extension.' });
                }
                break;
            case 'aiChatClipboardImagePreview':
                handleClipboardImagePreview(message);
                break;
            case 'aiChatExternalFileReplaced':
                if (message.oldPath && message.file) {
                    this.state.externalFiles = this.state.externalFiles.filter((f) => f.path !== message.oldPath);
                    this.referencesTab.mergeExternalFiles([message.file]);
                    this.sessionBar.setStatus(`Replaced external file with ${message.file.label}.`);
                }
                break;
            case 'aiChatExternalFilesInspected':
                if (Array.isArray(message.files)) {
                    const inspectedMap = new Map(message.files.map((f) => [f.path, f]));
                    this.state.externalFiles = this.state.externalFiles.map((f) => {
                        const fresh = inspectedMap.get(f.path);
                        return fresh ? { ...fresh, pendingInspection: false } : f;
                    });
                    this.referencesTab.renderExternalFiles();
                    this.syncActiveRefsDisplay();
                }
                break;
            case 'aiChatMissingFilesAttachedToRefs': {
                const incoming = Array.isArray(message.files) ? message.files : [];
                const existing = incoming.filter((f) => f.exists && f.isFile);
                this.referencesTab.mergeExternalFiles(message.autoResend ? existing : incoming);
                if (message.autoResend && existing.length > 0 && !this.state.isBusy) {
                    this.sessionBar.setNewSession(false);
                    if (existing.length < incoming.length) {
                        bridge.postMessage('showNotification', {
                            type: 'warn',
                            text: `Skipped ${incoming.length - existing.length} non-existent requested path(s); attaching ${existing.length} existing file(s).`
                        });
                    }
                    const pathsList = existing.map((f) => `- ${f.displayPath || f.label}`).join('\n');
                    const followUp = `I attached the requested missing file(s) to References:\n${pathsList}\nPlease continue from the previous turn.`;
                    this.contextPromptTab.setExpectedText(followUp);
                    this.runPrompt(followUp);
                } else {
                    this.leftTabsNav.switchTo('references');
                    this.sessionBar.setStatus(`Attached ${existing.length}/${incoming.length} missing file(s) to External Files.`);
                }
                break;
            }
            case 'aiChatReferenceKitSaved':
                if (message.kit?.id) {
                    this.state.selectedReferenceKitId = message.kit.id;
                    this.referencesTab.renderReferenceKitsSelect();
                }
                break;
            case 'aiChatReferenceKitDeleted':
                if (this.state.selectedReferenceKitId === message.id) {
                    this.state.selectedReferenceKitId = '';
                }
                this.referencesTab.renderReferenceKitsSelect();
                break;
            case 'aiChatSessionLedgerUpdated':
                this.state.sessionLedger = message.sessionLedger || { sessionUrl: '', notebooks: {}, files: {} };
                this.referencesTab.renderNotebooks();
                this.referencesTab.renderExternalFiles();
                this.syncActiveRefsDisplay();
                break;
            case 'aiChatExtraSkillCreated':
                if (message.skill?.id) {
                    if (!this.state.selectedExtraSkillIds.includes(message.skill.id)) {
                        this.state.selectedExtraSkillIds = [...this.state.selectedExtraSkillIds, message.skill.id];
                        savePersistedReferencesForRepo(this.state);
                    }
                    this.referencesTab.setExtraSkillsCardCollapsed(false);
                    this.referencesTab.renderExtraSkills();
                    this.syncActiveRefsDisplay();
                    this.skillModal.open(message.skill.id);
                }
                break;
            case 'aiChatExtraSkillDeleted':
                if (message.skillId) {
                    const id = String(message.skillId);
                    if (this.state.selectedExtraSkillIds.includes(id)) {
                        this.state.selectedExtraSkillIds = this.state.selectedExtraSkillIds.filter((item) => item !== id);
                        savePersistedReferencesForRepo(this.state);
                    }
                    this.skillModal.closeIfActive(id);
                    this.referencesTab.renderExtraSkills();
                    this.syncActiveRefsDisplay();
                    this.sessionBar.setStatus(`Deleted Extra Skill "${id}".`);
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
