import { el } from '../../ai-chat-state.js';

export class CommitFooterComponent {
    constructor({ onInputChanged, onInputCommitted, onApplyOnly, onApplyCommit } = {}) {
        this.onInputChanged = onInputChanged;
        this.onInputCommitted = onInputCommitted;
        this.onApplyOnly = onApplyOnly;
        this.onApplyCommit = onApplyCommit;
    }

    init() {
        el('ai-chat-commit-message')?.addEventListener('input', () => this.onInputChanged?.());
        el('ai-chat-commit-message')?.addEventListener('change', () => this.onInputCommitted?.());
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

    refreshButtons({ isBusy, isPatchMode, hasDiffPatch, hasCommit, patchApplied }) {
        const applyOnlyBtn = el('btn-ai-chat-apply-only');
        const applyCommitBtn = el('btn-ai-chat-apply-commit');
        const commitEl = el('ai-chat-commit-message');

        if (applyOnlyBtn) applyOnlyBtn.disabled = isBusy || !hasDiffPatch || patchApplied;
        if (applyCommitBtn) applyCommitBtn.disabled = isBusy || !hasDiffPatch || !hasCommit || patchApplied;
        const alreadyApplied = 'This patch was already applied. Revert it before applying again.';
        for (const [id, fallback] of [
            ['ai-chat-apply-only-tooltip', 'Apply patch to disk and run polyglot validators without committing'],
            ['ai-chat-apply-commit-tooltip', 'Apply patch, run polyglot validators, and commit only if all checks pass and commit message is filled']
        ]) {
            const wrapper = el(id);
            if (wrapper) {
                const tooltip = patchApplied ? alreadyApplied : fallback;
                wrapper.setAttribute('data-tooltip', tooltip);
                wrapper.setAttribute('title', tooltip);
                if (patchApplied) wrapper.setAttribute('tabindex', '0');
                else wrapper.removeAttribute('tabindex');
            }
        }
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
