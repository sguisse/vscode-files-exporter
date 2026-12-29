import { el } from '../../ai-chat-state.js';

export class CommitFooterComponent {
    constructor({ onInputChanged, onApplyOnly, onApplyCommit } = {}) {
        this.onInputChanged = onInputChanged;
        this.onApplyOnly = onApplyOnly;
        this.onApplyCommit = onApplyCommit;
    }

    init() {
        el('ai-chat-commit-message')?.addEventListener('input', () => this.onInputChanged?.());
        el('btn-ai-chat-apply-only')?.addEventListener('click', () => this.onApplyOnly?.());
        el('btn-ai-chat-apply-commit')?.addEventListener('click', () => this.onApplyCommit?.());
    }

    updateMode({ isStdResponse }) {
        const resizer = el('ai-chat-result-resizer');
        const commitFooter = el('ai-chat-commit-footer');
        const commitEl = el('ai-chat-commit-message');

        if (resizer) resizer.hidden = isStdResponse;
        if (commitFooter) commitFooter.hidden = isStdResponse;
        if (commitEl) commitEl.disabled = isStdResponse;
    }

    refreshButtons({ isBusy, isPatchMode, hasDiffPatch, hasCommit }) {
        const applyOnlyBtn = el('btn-ai-chat-apply-only');
        const applyCommitBtn = el('btn-ai-chat-apply-commit');
        const commitEl = el('ai-chat-commit-message');

        if (applyOnlyBtn) applyOnlyBtn.disabled = isBusy || !hasDiffPatch;
        if (applyCommitBtn) applyCommitBtn.disabled = isBusy || !hasDiffPatch || !hasCommit;
        if (commitEl) commitEl.disabled = isBusy || !isPatchMode;
    }

    getValue() {
        return el('ai-chat-commit-message')?.value || '';
    }

    setValue(text) {
        const commitEl = el('ai-chat-commit-message');
        if (commitEl) {
            commitEl.value = text || '';
        }
    }

    focus() {
        el('ai-chat-commit-message')?.focus();
    }
}
