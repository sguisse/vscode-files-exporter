import { el } from '../../ai-chat-state.js';

export class ResultHeaderComponent {
    constructor({ onSwitchViewMode, onCollapseAll, onExpandAll, onJumpToError, onToggleRaw, onParse, onPreviewDiff, onRevert, onFixError } = {}) {
        this.onSwitchViewMode = onSwitchViewMode;
        this.onCollapseAll = onCollapseAll;
        this.onExpandAll = onExpandAll;
        this.onJumpToError = onJumpToError;
        this.onToggleRaw = onToggleRaw;
        this.onParse = onParse;
        this.onPreviewDiff = onPreviewDiff;
        this.onRevert = onRevert;
        this.onFixError = onFixError;
    }

    init() {
        el('btn-ai-chat-view-thread')?.addEventListener('click', () => this.onSwitchViewMode?.('thread'));
        el('btn-ai-chat-view-raw')?.addEventListener('click', () => this.onSwitchViewMode?.('raw'));
        el('btn-ai-chat-collapse-all')?.addEventListener('click', () => this.onCollapseAll?.());
        el('btn-ai-chat-expand-all')?.addEventListener('click', () => this.onExpandAll?.());
        el('btn-ai-chat-jump-ko')?.addEventListener('click', () => this.onJumpToError?.());
        el('btn-ai-chat-toggle-raw')?.addEventListener('click', () => this.onToggleRaw?.());
        el('btn-ai-chat-parse-result')?.addEventListener('click', () => this.onParse?.());
        el('btn-ai-chat-preview-diff')?.addEventListener('click', () => this.onPreviewDiff?.());
        el('btn-ai-chat-revert-patch')?.addEventListener('click', () => this.onRevert?.());
        el('btn-ai-chat-fix-error')?.addEventListener('click', () => this.onFixError?.());
    }

    updateViewMode(viewMode, { totalTurns = 0, collapsedCount = 0, canCollapseMore = false, canExpandMore = false, koCount = 0 } = {}) {
        const isThread = viewMode !== 'raw';
        const threadBtn = el('btn-ai-chat-view-thread');
        const rawBtn = el('btn-ai-chat-view-raw');
        const controlsEl = el('ai-chat-thread-controls');
        const collapseAllBtn = el('btn-ai-chat-collapse-all');
        const expandAllBtn = el('btn-ai-chat-expand-all');
        const jumpKoBtn = el('btn-ai-chat-jump-ko');
        const jumpKoLabel = el('ai-chat-jump-ko-label');
        if (threadBtn) {
            threadBtn.classList.toggle('is-active', isThread);
            threadBtn.setAttribute('aria-pressed', isThread ? 'true' : 'false');
        }
        if (rawBtn) {
            rawBtn.classList.toggle('is-active', !isThread);
            rawBtn.setAttribute('aria-pressed', !isThread ? 'true' : 'false');
        }
        if (controlsEl) {
            controlsEl.hidden = !isThread || (totalTurns <= 1 && collapsedCount === 0 && koCount === 0);
        }
        if (collapseAllBtn) {
            collapseAllBtn.disabled = totalTurns <= 1 || !canCollapseMore;
        }
        if (expandAllBtn) {
            expandAllBtn.disabled = totalTurns === 0 || !canExpandMore;
        }
        if (jumpKoBtn) {
            jumpKoBtn.hidden = !isThread || koCount <= 0;
        }
        if (jumpKoLabel) {
            jumpKoLabel.textContent = `${koCount} KO`;
        }
    }

    updateMode({ isStdResponse, showRaw, inThreadView = false }) {
        const titleText = el('ai-chat-result-title-text');
        const titleIcon = el('ai-chat-result-title-icon');
        const toggleRawBtn = el('btn-ai-chat-toggle-raw');
        const toggleRawLabel = el('ai-chat-toggle-raw-label');
        const toggleRawIcon = el('ai-chat-toggle-raw-icon');

        if (toggleRawBtn) {
            toggleRawBtn.hidden = inThreadView || !isStdResponse;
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
        if (isStdResponse) {
            this.setFixErrorVisible(false);
        }
    }

    setFixErrorVisible(visible) {
        const fixBtn = el('btn-ai-chat-fix-error');
        if (fixBtn) {
            fixBtn.hidden = !visible;
        }
    }

    refreshButtons({ isBusy, isPatchMode, rawText, hasDiffPatch, alreadyParsedAsStd, hasRevertSnapshot }) {
        const parseBtn = el('btn-ai-chat-parse-result');
        const previewBtn = el('btn-ai-chat-preview-diff');
        const revertBtn = el('btn-ai-chat-revert-patch');

        if (parseBtn) parseBtn.disabled = isBusy || !rawText || alreadyParsedAsStd;
        if (previewBtn) previewBtn.disabled = isBusy || !hasDiffPatch;
        if (revertBtn) revertBtn.disabled = isBusy || !isPatchMode || !hasRevertSnapshot;
    }
}
