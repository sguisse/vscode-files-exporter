import { bridge } from '../../../js/core/vscode.bridge.js';
import { BACKTICKS_3, el, isDiffContent } from '../ai-chat-state.js';
import { ResultHeaderComponent } from './components/result-header.component.js';
import { ContextualBannersComponent } from './components/contextual-banners.component.js';
import { MetaStripComponent } from './components/meta-strip.component.js';
import { ResponseViewerComponent } from './components/response-viewer.component.js';
import { CommitFooterComponent } from './components/commit-footer.component.js';

export class LlmResultPane {
    constructor(state, { onCollectPromptRequest, onApplyPatch, onSendErrorBackToChat } = {}) {
        this.state = state;
        this.onCollectPromptRequest = onCollectPromptRequest;
        this.onApplyPatch = onApplyPatch;
        this.onSendErrorBackToChat = onSendErrorBackToChat;

        this.header = new ResultHeaderComponent({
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
            onRevert: () => {
                bridge.postMessage('aiChatRevertLastPatch');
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
        this.commitFooter = new CommitFooterComponent({
            onInputChanged: () => this.refreshActionButtons(),
            onApplyOnly: () => this.onApplyPatch?.(false),
            onApplyCommit: () => this.onApplyPatch?.(true)
        });
    }

    init() {
        this.header.init();
        this.banners.init();
        this.viewer.init();
        this.commitFooter.init();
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

        this.header.updateMode({ isStdResponse, showRaw });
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
            hasRevertSnapshot: this.state.hasRevertSnapshot
        });
        this.commitFooter.refreshButtons({
            isBusy: this.state.isBusy,
            isPatchMode,
            hasDiffPatch,
            hasCommit
        });
    }

    clearOutput(includeCommit = true) {
        this.state.rawViewOverride = false;
        this.state.isStreamingResponse = false;
        this.state.lastParsed = null;
        this.state.lastMissingFiles = [];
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
        this.refreshActionButtons();
    }

    startStreaming() {
        this.clearOutput(true);
        this.state.isStreamingResponse = true;
        this.viewer.renderHtml('', true);
        this.setResultMode('text');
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
        this.refreshActionButtons();
    }

    stopStreaming() {
        this.state.isStreamingResponse = false;
        this.viewer.stopStreamingIndicator();
    }

    renderParsedOutput(parsed) {
        if (!parsed) return;
        this.state.lastParsed = parsed;
        this.state.isStreamingResponse = false;

        const isPatch = parsed.responseKind === 'patch' && Boolean((parsed.patchText || '').trim());
        this.viewer.setValue(isPatch ? parsed.patchText : (parsed.rawResponse || ''));
        this.commitFooter.setValue(isPatch ? (parsed.commitMessage || '') : '');
        this.state.rawViewOverride = false;
        this.setResultMode(isPatch ? 'patch' : 'text');
        this.viewer.renderHtml(isPatch ? '' : (parsed.rawResponse || ''), false);

        this.banners.renderMissingFiles(parsed.missingFiles);
        this.banners.renderPhaseMarker(isPatch, parsed.phaseMarker);
        this.metaStrip.renderAffectedFiles(isPatch ? (parsed.affectedFiles || []) : []);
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
