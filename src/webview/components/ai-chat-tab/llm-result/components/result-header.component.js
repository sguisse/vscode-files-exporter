import { el } from '../../ai-chat-state.js';

export class ResultHeaderComponent {
    constructor({ onCollapseAll, onExpandAll, onJumpToError, onFixError } = {}) {
        this.onCollapseAll = onCollapseAll;
        this.onExpandAll = onExpandAll;
        this.onJumpToError = onJumpToError;
        this.onFixError = onFixError;
    }

    init() {
        el('btn-ai-chat-collapse-all')?.addEventListener('click', () => this.onCollapseAll?.());
        el('btn-ai-chat-expand-all')?.addEventListener('click', () => this.onExpandAll?.());
        el('btn-ai-chat-jump-ko')?.addEventListener('click', () => this.onJumpToError?.());
        el('btn-ai-chat-fix-error')?.addEventListener('click', () => this.onFixError?.());
    }

    updateThreadControls({ totalTurns = 0, collapsedCount = 0, canCollapseMore = false, canExpandMore = false, koCount = 0 } = {}) {
        const controlsEl = el('ai-chat-thread-controls');
        const collapseAllBtn = el('btn-ai-chat-collapse-all');
        const expandAllBtn = el('btn-ai-chat-expand-all');
        const jumpKoBtn = el('btn-ai-chat-jump-ko');
        const jumpKoLabel = el('ai-chat-jump-ko-label');
        if (controlsEl) {
            controlsEl.hidden = totalTurns <= 1 && collapsedCount === 0 && koCount === 0;
        }
        if (collapseAllBtn) {
            collapseAllBtn.disabled = totalTurns <= 1 || !canCollapseMore;
        }
        if (expandAllBtn) {
            expandAllBtn.disabled = totalTurns === 0 || !canExpandMore;
        }
        if (jumpKoBtn) {
            jumpKoBtn.hidden = koCount <= 0;
        }
        if (jumpKoLabel) {
            jumpKoLabel.textContent = `${koCount} KO`;
        }
    }

    updateMode({ isStdResponse }) {
        const titleText = el('ai-chat-result-title-text');
        const titleIcon = el('ai-chat-result-title-icon');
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
}
