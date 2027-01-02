import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';

export class PresetModalComponent {
    constructor(state) {
        this.state = state;
    }

    init() {
        const dialog = el('ai-chat-preset-modal');
        el('btn-ai-chat-preset-close')?.addEventListener('click', () => this.close());
        el('btn-ai-chat-preset-cancel')?.addEventListener('click', () => this.close());
        dialog?.addEventListener('click', (e) => {
            if (e.target === dialog) {
                this.close();
            }
        });
        el('btn-ai-chat-preset-save')?.addEventListener('click', () => {
            if (!this.state.activePresetModalKind) return;
            const label = (el('ai-chat-preset-label')?.value || '').trim();
            const id = (el('ai-chat-preset-id')?.value || '').trim();
            const content = el('ai-chat-preset-content')?.value || '';
            const setDefault = !!el('ai-chat-preset-default')?.checked;
            if (!label) {
                bridge.postMessage('showNotification', { type: 'warn', text: 'Preset label is required.' });
                el('ai-chat-preset-label')?.focus();
                return;
            }
            bridge.postMessage('aiChatAddPreset', {
                kind: this.state.activePresetModalKind,
                id,
                label,
                content,
                setDefault
            });
            this.close();
        });
    }

    open(kind, content = '') {
        this.state.activePresetModalKind = ['contexts', 'expecteds', 'outputs'].includes(kind) ? kind : 'contexts';
        const label = { contexts: 'Context', expecteds: 'Expected', outputs: 'Output' }[this.state.activePresetModalKind];
        el('ai-chat-preset-modal-title').textContent = `Add ${label} Preset`;
        el('ai-chat-preset-modal-subtitle').textContent = `Saved directly to ${this.state.activePresetModalKind}.yaml`;
        el('ai-chat-preset-label').value = '';
        el('ai-chat-preset-id').value = '';
        el('ai-chat-preset-content').value = content;
        el('ai-chat-preset-default').checked = false;
        const dialog = el('ai-chat-preset-modal');
        if (dialog && !dialog.open) {
            dialog.showModal();
            el('ai-chat-preset-label')?.focus();
        }
    }

    close() {
        const dialog = el('ai-chat-preset-modal');
        if (dialog?.open) {
            dialog.close();
        }
        this.state.activePresetModalKind = '';
    }
}
