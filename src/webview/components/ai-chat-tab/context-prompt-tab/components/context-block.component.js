import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, populateSelect } from '../../ai-chat-state.js';

export class ContextBlockComponent {
    constructor(state, { onOpenPresetModal, onContentChanged } = {}) {
        this.state = state;
        this.onOpenPresetModal = onOpenPresetModal;
        this.onContentChanged = onContentChanged;
    }

    init() {
        el('ai-chat-context-select')?.addEventListener('change', (e) => {
            this.applyPreset(e.target.value);
        });
        el('ai-chat-context-text')?.addEventListener('input', () => {
            this.onContentChanged?.();
        });
        el('btn-ai-chat-add-context-preset')?.addEventListener('click', () => {
            this.onOpenPresetModal?.('contexts');
        });
        el('btn-ai-chat-save-context-preset')?.addEventListener('click', () => {
            this.saveCurrentPreset();
        });
        el('btn-ai-chat-delete-context-preset')?.addEventListener('click', () => {
            this.deleteCurrentPreset();
        });
        el('btn-ai-chat-open-contexts-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'contexts' });
        });
    }

    populate(items, selectedId) {
        populateSelect(el('ai-chat-context-select'), items, selectedId, 'label');
    }

    applyPreset(presetId) {
        const doc = this.state.bundle?.contextsDoc;
        const textarea = el('ai-chat-context-text');
        if (!doc || !textarea) return;
        const found = (doc.items || []).find((item) => item.id === presetId);
        if (found) {
            textarea.value = found.content || '';
        }
        this.onContentChanged?.();
    }

    saveCurrentPreset() {
        const doc = this.state.bundle?.contextsDoc;
        const selectEl = el('ai-chat-context-select');
        const textarea = el('ai-chat-context-text');
        if (!doc || !selectEl || !textarea) return;

        const selectedId = selectEl.value;
        const items = (doc.items || []).map((item) =>
            item.id === selectedId ? { ...item, content: textarea.value } : item
        );
        bridge.postMessage('aiChatSavePresets', {
            kind: 'contexts',
            doc: {
                defaultId: doc.defaultId || selectedId,
                items
            }
        });
    }

    deleteCurrentPreset() {
        const id = el('ai-chat-context-select')?.value || '';
        if (!id) return;
        bridge.postMessage('aiChatDeletePreset', { kind: 'contexts', id });
    }

    refreshDeleteButton() {
        const count = this.state.bundle?.contextsDoc?.items?.length || 0;
        const btn = el('btn-ai-chat-delete-context-preset');
        if (btn) btn.disabled = count <= 1;
    }

    getSelectedId() {
        return el('ai-chat-context-select')?.value || '';
    }

    setSelectedId(id) {
        const selectEl = el('ai-chat-context-select');
        if (selectEl && id) {
            selectEl.value = id;
        }
    }

    getValue() {
        return el('ai-chat-context-text')?.value || '';
    }

    setValue(text) {
        const textarea = el('ai-chat-context-text');
        if (textarea) {
            textarea.value = text || '';
        }
    }
}
