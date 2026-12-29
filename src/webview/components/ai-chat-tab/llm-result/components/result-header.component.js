import { el } from '../../ai-chat-state.js';

export class ResultHeaderComponent {
    constructor({ onSwitchViewMode, onToggleCollapseOlder, onToggleRaw, onParse, onPreviewDiff, onRevert, onFixError } = {}) {
        this.onSwitchViewMode = onSwitchViewMode;
        this.onToggleCollapseOlder = onToggleCollapseOlder;
        this.onToggleRaw = onToggleRaw;
        this.onParse = onParse;
        this.onPreviewDiff = onPreviewDiff;
        this.onRevert = onRevert;
        this.onFixError = onFixError;
    }

    init() {
        el('btn-ai-chat-view-thread')?.addEventListener('click', () => this.onSwitchViewMode?.('thread'));
        el('btn-ai-chat-view-raw')?.addEventListener('click', () => this.onSwitchViewMode?.('raw'));
        el('btn-ai-chat-collapse-older')?.addEventListener('click', () => this.onToggleCollapseOlder?.());
        el('btn-ai-chat-toggle-raw')?.addEventListener('click', () => this.onToggleRaw?.());
        el('btn-ai-chat-parse-result')?.addEventListener('click', () => this.onParse?.());
        el('btn-ai-chat-preview-diff')?.addEventListener('click', () => this.onPreviewDiff?.());
        el('btn-ai-chat-revert-patch')?.addEventListener('click', () => this.onRevert?.());
        el('btn-ai-chat-fix-error')?.addEventListener('click', () => this.onFixError?.());
    }

    updateViewMode(viewMode, { collapseOlder = true, hasMultipleTurns = false } = {}) {
        const isThread = viewMode !== 'raw';
        const threadBtn = el('btn-ai-chat-view-thread');
        const rawBtn = el('btn-ai-chat-view-raw');
        const collapseBtn = el('btn-ai-chat-collapse-older');
        if (threadBtn) {
            threadBtn.classList.toggle('is-active', isThread);
            threadBtn.setAttribute('aria-pressed', isThread ? 'true' : 'false');
        }
        if (rawBtn) {
            rawBtn.classList.toggle('is-active', !isThread);
            rawBtn.setAttribute('aria-pressed', !isThread ? 'true' : 'false');
        }
        if (collapseBtn) {
            collapseBtn.hidden = !isThread || !hasMultipleTurns;
            const icon = collapseBtn.querySelector('.codicon');
            if (icon) {
                icon.className = collapseOlder ? 'codicon codicon-expand-all' : 'codicon codicon-collapse-all';
            }
            collapseBtn.setAttribute(
                'data-tooltip',
                collapseOlder ? 'Expand diffs in older turns' : 'Collapse diffs in older turns'
            );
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
