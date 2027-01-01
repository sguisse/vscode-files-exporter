import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, populateSelect } from '../../ai-chat-state.js';

export class ExpectedBlockComponent {
    constructor(state, { onOpenPresetModal, onContentChanged, onSubmitShortcut } = {}) {
        this.state = state;
        this.onOpenPresetModal = onOpenPresetModal;
        this.onContentChanged = onContentChanged;
        this.onSubmitShortcut = onSubmitShortcut;
    }

    init() {
        el('ai-chat-expected-select')?.addEventListener('change', (e) => this.applyPreset(e.target.value));
        el('btn-ai-chat-add-expected-preset')?.addEventListener('click', () => this.onOpenPresetModal?.('expecteds'));
        el('btn-ai-chat-save-expected-preset')?.addEventListener('click', () => this.saveCurrentPreset());
        el('btn-ai-chat-delete-expected-preset')?.addEventListener('click', () => {
            const id = this.getSelectedId();
            if (id) bridge.postMessage('aiChatDeletePreset', { kind: 'expecteds', id });
        });
        el('btn-ai-chat-open-expecteds-yaml')?.addEventListener('click', () => bridge.postMessage('aiChatOpenConfigFile', { kind: 'expecteds' }));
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

    populate(items, selectedId) {
        populateSelect(el('ai-chat-expected-select'), items, selectedId, 'label');
    }

    applyPreset(id) {
        const found = this.state.bundle?.expectedsDoc?.items?.find((item) => item.id === id);
        if (found) this.setValue(found.content);
        this.onContentChanged?.();
    }

    saveCurrentPreset() {
        const doc = this.state.bundle?.expectedsDoc;
        if (!doc) return;
        const id = this.getSelectedId();
        bridge.postMessage('aiChatSavePresets', {
            kind: 'expecteds',
            doc: { defaultId: doc.defaultId || id, items: doc.items.map((item) => item.id === id ? { ...item, content: this.getValue() } : item) }
        });
    }

    refreshDeleteButton() {
        const btn = el('btn-ai-chat-delete-expected-preset');
        if (btn) btn.disabled = (this.state.bundle?.expectedsDoc?.items?.length || 0) <= 1;
    }

    getSelectedId() {
        return el('ai-chat-expected-select')?.value || '';
    }

    setSelectedId(id) {
        const select = el('ai-chat-expected-select');
        if (select) select.value = id;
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
