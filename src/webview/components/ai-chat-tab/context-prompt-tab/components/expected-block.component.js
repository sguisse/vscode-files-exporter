import { el } from '../../ai-chat-state.js';

export class ExpectedBlockComponent {
    constructor({ onContentChanged, onSubmitShortcut } = {}) {
        this.onContentChanged = onContentChanged;
        this.onSubmitShortcut = onSubmitShortcut;
    }

    init() {
        el('ai-chat-expected-text')?.addEventListener('input', () => {
            this.onContentChanged?.();
        });
        el('ai-chat-expected-text')?.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                this.onSubmitShortcut?.();
            }
        });
    }

    getValue() {
        return el('ai-chat-expected-text')?.value || '';
    }

    setValue(text) {
        const textarea = el('ai-chat-expected-text');
        if (textarea) {
            textarea.value = text || '';
        }
    }

    focus() {
        el('ai-chat-expected-text')?.focus();
    }
}
