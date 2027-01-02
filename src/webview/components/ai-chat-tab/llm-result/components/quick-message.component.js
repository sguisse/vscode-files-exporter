import { el } from '../../ai-chat-state.js';

export class QuickMessageComponent {
    constructor(state, { onSend } = {}) {
        this.state = state;
        this.onSend = onSend;
        this.pending = '';
    }

    init() {
        const textarea = el('ai-chat-quick-message');
        textarea?.addEventListener('input', () => this.refreshButton());
        el('ai-chat-quick-select')?.addEventListener('change', () => this.refreshButton());
        textarea?.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                this.send();
            }
        });
        el('btn-ai-chat-quick-send')?.addEventListener('click', () => this.send());
    }

    send() {
        const text = el('ai-chat-quick-message')?.value.trim();
        if (text) this.onSend?.(text);
    }

    // The draft is only cleared once the host has recorded the turn, so an early failure loses nothing.
    markSending(text) {
        this.pending = text || '';
    }

    confirmSent() {
        const textarea = el('ai-chat-quick-message');
        if (textarea && this.pending && textarea.value.trim() === this.pending) textarea.value = '';
        this.pending = '';
        this.refreshButton();
    }

    refreshButton() {
        const button = el('btn-ai-chat-quick-send');
        if (button) button.disabled = this.state.isBusy || !el('ai-chat-quick-message')?.value.trim();
    }
}
