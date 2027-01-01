import { bridge } from '../../../js/core/vscode.bridge.js';
import { BACKTICKS_3, el, isDiffContent } from '../ai-chat-state.js';
import { ResultHeaderComponent } from './components/result-header.component.js';
import { ContextualBannersComponent } from './components/contextual-banners.component.js';
import { MetaStripComponent } from './components/meta-strip.component.js';
import { ResponseViewerComponent } from './components/response-viewer.component.js';
import { ConversationThreadComponent } from './components/conversation-thread.component.js';
import { CommitFooterComponent } from './components/commit-footer.component.js';

export class LlmResultPane {
    constructor(state, {
        onCollectPromptRequest,
        onApplyPatch,
        onSendErrorBackToChat,
        onFixThreadError,
        onRunValidationScript,
        onRateEntry,
        onForkEntry,
        onSelectEntry
    } = {}) {
        this.state = state;
        this.onCollectPromptRequest = onCollectPromptRequest;
        this.onApplyPatch = onApplyPatch;
        this.onSendErrorBackToChat = onSendErrorBackToChat;
        this.onFixThreadError = onFixThreadError;
        this.onRunValidationScript = onRunValidationScript;
        this.onRateEntry = onRateEntry;
        this.onForkEntry = onForkEntry;
        this.onSelectEntry = onSelectEntry;
        this.streamingEntryId = '';
        this.collapseOlderTurns = true;
        this.manualPatchApplied = false;

        this.header = new ResultHeaderComponent({
            onSwitchViewMode: (mode) => this.setViewMode(mode),
            onCollapseAll: () => {
                this.collapseOlderTurns = true;
                this.thread.setCollapseOlder(true);
                this.thread.collapseAllExceptLast(this.state.sessionEntries);
                this.syncHeaderThreadControls();
            },
            onExpandAll: () => {
                this.collapseOlderTurns = false;
                this.thread.setCollapseOlder(false);
                this.thread.expandAll();
                this.syncHeaderThreadControls();
            },
            onJumpToError: () => {
                const stats = this.thread.getCollapseStats(this.state.sessionEntries);
                if (stats.latestKoId) {
                    this.setViewMode('thread');
                    this.thread.jumpToEntry(stats.latestKoId);
                    this.syncHeaderThreadControls();
                }
            },
            onToggleRaw: () => {
                if (this.state.resultMode !== 'text') return;
                this.state.rawViewOverride = !this.state.rawViewOverride;
                this.setResultMode('text');
                if (!this.state.rawViewOverride) {
                    this.viewer.renderHtml(this.viewer.getValue(), this.state.isStreamingResponse);
                } else {
                    this.viewer.focusRaw();
                }
            },
            onParse: () => this.parseCurrentResponse(true),
            onPreviewDiff: () => {
                const patchText = this.viewer.getValue().trim();
                if (!patchText) {
                    bridge.postMessage('showNotification', { type: 'warn', text: 'Patch block is empty.' });
                    return;
                }
                bridge.postMessage('aiChatPreviewDiff', { patchText });
            },
            onFixError: () => this.onSendErrorBackToChat?.()
        });
        this.banners = new ContextualBannersComponent(state, {
            onApplyContinue: () => {
                const commitMsg = this.commitFooter.getValue().trim();
                this.state.pendingContinueAfterApply = true;
                this.onApplyPatch?.(Boolean(commitMsg));
            }
        });
        this.metaStrip = new MetaStripComponent();
        this.viewer = new ResponseViewerComponent(state, {
            onInputChanged: () => {
                const raw = this.viewer.getValue().trim();
                if (!raw) {
                    this.clearOutput(false);
                } else {
                    this.state.lastParsed = null;
                    const nextMode = isDiffContent(raw) ? 'patch' : 'text';
                    this.setResultMode(nextMode);
                    if (nextMode === 'text' && !this.state.rawViewOverride) {
                        this.viewer.renderHtml(raw, false);
                    }
                }
                this.refreshActionButtons();
            },
            onPasteParse: () => this.parseCurrentResponse(true),
            onClearRequested: () => this.clearOutput(false)
        });
        this.thread = new ConversationThreadComponent(state, {
            renderMarkdown: (md) => this.viewer.renderMarkdownToSafeHtml(md),
            onMissingAction: (action, paths, attachAsManifest) => this.banners.handleMissingAction(action, paths, attachAsManifest),
            onRunValidationScript: (entry, scriptPath) => this.onRunValidationScript?.(entry, scriptPath),
            onSelectEntry: (entry) => this.selectThreadEntry(entry),
            onParse: (entry) => {
                this.selectThreadEntry(entry);
                bridge.postMessage('aiChatParseResponse', {
                    rawResponse: entry.rawResponse || entry.patchText,
                    saveToHistory: true,
                    historyId: entry.id,
                    request: this.onCollectPromptRequest?.()
                });
            },
            onPreviewDiff: (entry) => {
                this.selectThreadEntry(entry);
                bridge.postMessage('aiChatPreviewDiff', { patchText: this.viewer.getValue().trim() });
            },
            onRevert: (entry) => bridge.postMessage('aiChatRevertLastPatch', { historyId: entry.id }),
            onRateEntry: (entryId, rating) => this.onRateEntry?.(entryId, rating),
            onForkEntry: (entryId) => this.onForkEntry?.(entryId),
            onOpenInDock: (entry) => {
                this.selectThreadEntry(entry);
                this.setViewMode('raw');
                this.viewer.focusRaw();
            },
            onOpenPasteDock: () => {
                this.setViewMode('raw');
                this.viewer.focusRaw();
            },
            onFixError: (entry, errInfo) => {
                if (this.onFixThreadError) {
                    this.onFixThreadError(entry, errInfo);
                } else {
                    this.onSendErrorBackToChat?.();
                }
            },
            onCollapseStateChanged: () => this.syncHeaderThreadControls()
        });
        this.commitFooter = new CommitFooterComponent({
            onInputChanged: () => {
                const entry = this.getSelectedEntry();
                if (entry) {
                    entry.commitMessage = this.commitFooter.getValue();
                    // Updated in place: re-rendering would move the textarea being typed in.
                    this.thread.updateCommitLine(entry.id, entry.commitMessage);
                }
                this.refreshActionButtons();
            },
            onInputCommitted: () => {
                const entry = this.getSelectedEntry();
                if (entry) bridge.postMessage('aiChatUpdateCommitMessage', {
                    historyId: entry.id,
                    commitMessage: this.commitFooter.getValue()
                });
            },
            onApplyOnly: () => this.onApplyPatch?.(false),
            onApplyCommit: () => this.onApplyPatch?.(true)
        });
    }

    init() {
        this.header.init();
        this.banners.init();
        this.viewer.init();
        this.thread.init();
        this.commitFooter.init();
        this.setViewMode(this.state.resultViewMode || 'thread');
    }

    parseCurrentResponse(saveToHistory) {
        const rawResponse = this.viewer.getValue();
        bridge.postMessage('aiChatParseResponse', {
            rawResponse,
            saveToHistory: Boolean(saveToHistory),
            historyId: this.state.activeHistoryId || undefined,
            request: this.onCollectPromptRequest?.()
        });
    }

    getSelectedEntryId() {
        return this.state.activeSelectedHistoryId || this.state.activeHistoryId || '';
    }

    getSelectedEntry() {
        return this.state.sessionEntries?.find((entry) => entry?.id === this.getSelectedEntryId());
    }

    isPatchApplied() {
        const entry = this.getSelectedEntry();
        return entry ? (entry.patchApplied ?? ['validated', 'committed'].includes(entry.status)) : this.manualPatchApplied;
    }

    setPatchApplied(historyId, applied) {
        const entry = this.state.sessionEntries?.find((item) => item?.id === historyId);
        if (entry) entry.patchApplied = applied;
        else if (!historyId) this.manualPatchApplied = applied;
        this.refreshActionButtons();
    }

    setViewMode(mode) {
        const viewMode = mode === 'raw' ? 'raw' : 'thread';
        this.state.resultViewMode = viewMode;
        const threadWrap = el('ai-chat-thread-wrap');
        const patchWrap = el('ai-chat-patch-wrapper');
        const rightPane = el('ai-chat-split-right');
        if (threadWrap) {
            threadWrap.hidden = viewMode !== 'thread';
        }
        this.thread.dockCommitFooter();
        if (patchWrap) {
            patchWrap.hidden = viewMode === 'thread';
        }
        if (rightPane) {
            rightPane.classList.toggle('is-thread-view', viewMode === 'thread');
            rightPane.classList.toggle('is-raw-dock', viewMode === 'raw');
        }
        this.header.updateViewMode(viewMode, this.thread.getCollapseStats(this.state.sessionEntries));
        this.header.updateMode({
            isStdResponse: this.state.resultMode === 'text',
            showRaw: this.state.resultMode === 'text' && this.state.rawViewOverride,
            inThreadView: viewMode === 'thread'
        });
    }

    selectThreadEntry(entry) {
        if (!entry || !entry.id) return;
        this.state.activeSelectedHistoryId = entry.id;
        this.state.activeHistoryId = entry.id;
        this.onSelectEntry?.(entry.id);
        this.restoreFromHistory(entry);
        this.thread.setSelectedId(entry.id);
        this.refreshActionButtons();
    }

    syncHeaderThreadControls() {
        this.header.updateViewMode(
            this.state.resultViewMode || 'thread',
            this.thread.getCollapseStats(this.state.sessionEntries)
        );
    }

    applySessionCollapsePolicy(entries, sessionKey) {
        this.thread.applyAutoCollapseIfLong(entries, sessionKey);
    }

    renderThread(entries, selectedId, options = {}) {
        const list = Array.isArray(entries) ? entries : [];
        this.thread.render(list, selectedId ?? this.getSelectedEntryId(), {
            streamingEntryId: this.streamingEntryId,
            streamingText: this.streamingEntryId ? this.viewer.getValue() : '',
            collapseOlder: this.collapseOlderTurns,
            ...options
        });
        this.header.updateViewMode(this.state.resultViewMode || 'thread', this.thread.getCollapseStats(list));
    }

    setStreamingEntry(entry) {
        if (!entry || !entry.id) return;
        this.streamingEntryId = entry.id;
        this.thread.collapsedExchangeIds.delete(entry.id);
        this.state.activeSelectedHistoryId = entry.id;
        this.state.isStreamingResponse = true;
        this.setViewMode('thread');
        this.renderThread(this.state.sessionEntries, entry.id);
    }

    updateEntryRating(entryId, rating) {
        this.thread.updateEntryRating(entryId, rating);
    }

    setResultMode(mode) {
        const isStdResponse = mode === 'text';
        this.state.resultMode = isStdResponse ? 'text' : 'patch';
        if (!isStdResponse) {
            this.state.rawViewOverride = false;
        }

        const showRaw = isStdResponse && this.state.rawViewOverride;
        const showHtml = isStdResponse && !showRaw;
        const rightPane = el('ai-chat-split-right');
        if (rightPane) {
            rightPane.classList.toggle('is-std-response', isStdResponse);
            rightPane.classList.toggle('is-raw-view', showRaw);
        }

        const inThreadView = (this.state.resultViewMode || 'thread') === 'thread';
        this.header.updateMode({ isStdResponse, showRaw, inThreadView });
        this.viewer.updateMode({ isStdResponse, showHtml });
        this.commitFooter.updateMode({ isStdResponse });
        if (isStdResponse) {
            this.banners.hidePhaseBanner();
        }
    }

    refreshActionButtons() {
        const rawText = this.viewer.getValue().trim();
        const isPatchMode = this.state.resultMode === 'patch';
        const hasDiffPatch = isPatchMode && Boolean(rawText) && isDiffContent(rawText);
        const hasCommit = isPatchMode && Boolean(this.commitFooter.getValue().trim());
        const alreadyParsedAsStd = !isPatchMode && Boolean(this.state.lastParsed) && rawText === (this.state.lastParsed.rawResponse || '').trim();

        this.header.refreshButtons({
            isBusy: this.state.isBusy,
            isPatchMode,
            rawText,
            hasDiffPatch,
            alreadyParsedAsStd,
            patchApplied: this.isPatchApplied()
        });
        this.commitFooter.refreshButtons({
            isBusy: this.state.isBusy,
            isPatchMode,
            hasDiffPatch,
            hasCommit,
            patchApplied: this.isPatchApplied()
        });
        const continueBtn = el('btn-ai-chat-apply-continue');
        if (continueBtn) continueBtn.disabled = this.state.isBusy || this.isPatchApplied();
        this.thread.refreshActionButtons(this.getSelectedEntryId());
    }

    clearOutput(includeCommit = true) {
        this.state.rawViewOverride = false;
        this.state.isStreamingResponse = false;
        this.state.lastParsed = null;
        this.state.lastMissingFiles = [];
        this.manualPatchApplied = false;
        this.state.lastErrorContextForChat = '';
        this.viewer.setValue('');
        if (includeCommit) {
            this.commitFooter.setValue('');
        }
        this.viewer.renderHtml('', false);
        this.hideErrorBanner();
        this.banners.clearAll();
        this.metaStrip.clear();
        this.setResultMode('patch');
        this.renderThread(this.state.sessionEntries, this.getSelectedEntryId());
        this.refreshActionButtons();
    }

    startStreaming() {
        this.thread.dismissMissingFiles();
        this.clearOutput(true);
        this.state.isStreamingResponse = true;
        this.viewer.renderHtml('', true);
        this.setResultMode('text');
        this.setViewMode('thread');
    }

    handleStreamChunk(rawText) {
        const text = String(rawText || '');
        this.viewer.setValue(text);
        const looksLikeDiff = isDiffContent(text)
            || text.includes(`${BACKTICKS_3}diff`)
            || text.includes(`${BACKTICKS_3}patch`);
        this.state.isStreamingResponse = true;
        this.setResultMode(looksLikeDiff ? 'patch' : 'text');
        if (!looksLikeDiff && !this.state.rawViewOverride) {
            this.viewer.renderHtml(text, true);
        }
        if (this.streamingEntryId) {
            this.thread.updateStreamingContent(text, looksLikeDiff);
        }
        this.refreshActionButtons();
    }

    stopStreaming() {
        this.state.isStreamingResponse = false;
        this.streamingEntryId = '';
        this.viewer.stopStreamingIndicator();
        this.thread.stopStreamingIndicator();
    }

    renderParsedOutput(parsed, historyEntry) {
        if (!parsed) return;
        if (!historyEntry?.id) this.manualPatchApplied = false;
        this.state.lastParsed = parsed;
        this.state.isStreamingResponse = false;
        this.streamingEntryId = '';
        this.thread.stopStreamingIndicator();

        const isPatch = parsed.responseKind === 'patch' && Boolean((parsed.patchText || '').trim());
        this.viewer.setValue(isPatch ? parsed.patchText : (parsed.rawResponse || ''));
        this.commitFooter.setValue(isPatch ? (historyEntry?.commitMessage ?? parsed.commitMessage ?? '') : '');
        this.state.rawViewOverride = false;
        this.setResultMode(isPatch ? 'patch' : 'text');
        this.viewer.renderHtml(isPatch ? '' : (parsed.rawResponse || ''), false);

        const entryId = historyEntry?.id;
        this.banners.renderMissingFiles(entryId ? [] : parsed.missingFiles);
        if (entryId) {
            this.thread.setMissingFiles(entryId, parsed.missingFiles);
            if (parsed.missingFiles?.length) this.setViewMode('thread');
        }
        this.banners.renderPhaseMarker(isPatch, parsed.phaseMarker);
        this.metaStrip.renderAffectedFiles(isPatch ? (parsed.affectedFiles || []) : []);
        if (Array.isArray(this.state.sessionEntries) && this.state.sessionEntries.length > 0) {
            this.renderThread(this.state.sessionEntries, historyEntry?.id || this.getSelectedEntryId());
        }
        this.refreshActionButtons();
    }

    restoreFromHistory(entry) {
        const hasDiff = Boolean((entry.patchText || '').trim()) || isDiffContent(entry.rawResponse || '');
        this.viewer.setValue(hasDiff ? (entry.patchText || entry.rawResponse || '') : (entry.rawResponse || ''));
        this.commitFooter.setValue(hasDiff ? (entry.commitMessage || '') : '');

        this.state.isStreamingResponse = false;
        this.state.rawViewOverride = false;
        this.state.lastParsed = hasDiff ? null : { rawResponse: entry.rawResponse || '', responseKind: 'text' };
        this.setResultMode(hasDiff ? 'patch' : 'text');
        if (!hasDiff) {
            this.viewer.renderHtml(entry.rawResponse || '', false);
            this.metaStrip.clear();
        } else {
            this.viewer.renderHtml('', false);
        }
    }

    renderAffectedFiles(files) {
        this.metaStrip.renderAffectedFiles(files);
    }

    renderValidators(validators) {
        this.metaStrip.renderValidators(validators);
    }

    showErrorBanner(message) {
        this.banners.showError(message);
    }

    hideErrorBanner() {
        this.banners.hideError();
        this.header.setFixErrorVisible(false);
    }

    setFixErrorVisible(visible) {
        this.header.setFixErrorVisible(visible);
    }

    getPatchText() {
        return this.viewer.getValue();
    }

    getCommitMessage() {
        return this.commitFooter.getValue();
    }

    focusCommitMessage() {
        this.commitFooter.focus();
    }
}
