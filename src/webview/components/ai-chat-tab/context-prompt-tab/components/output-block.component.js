import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, populateSelect } from '../../ai-chat-state.js';

export class OutputBlockComponent {
    constructor(state, { onOpenPresetModal, onSelectDefaultSkills, onOutputChanged } = {}) {
        this.state = state;
        this.onOpenPresetModal = onOpenPresetModal;
        this.onSelectDefaultSkills = onSelectDefaultSkills;
        this.onOutputChanged = onOutputChanged;
    }

    init() {
        el('ai-chat-output-select')?.addEventListener('change', (e) => {
            this.applyPreset(e.target.value, true);
        });
        el('ai-chat-output-text')?.addEventListener('input', () => {
            this.onOutputChanged?.();
        });
        el('btn-ai-chat-add-output-preset')?.addEventListener('click', () => {
            this.onOpenPresetModal?.('outputs');
        });
        el('btn-ai-chat-save-output-preset')?.addEventListener('click', () => {
            this.saveCurrentPreset();
        });
        el('btn-ai-chat-delete-output-preset')?.addEventListener('click', () => {
            this.deleteCurrentPreset();
        });
        el('btn-ai-chat-open-outputs-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'outputs' });
        });
    }

    populate(items, selectedId) {
        populateSelect(el('ai-chat-output-select'), items, selectedId, 'label');
    }

    applyPreset(presetId, selectDefaultSkills = false) {
        const doc = this.state.bundle?.outputsDoc;
        const textarea = el('ai-chat-output-text');
        if (!doc || !textarea) return;
        const found = (doc.items || []).find((item) => item.id === presetId);
        if (found) {
            textarea.value = found.content || '';
            if (selectDefaultSkills && presetId === 'git-patch-manifest') {
                this.onSelectDefaultSkills?.();
            }
        }
        this.onOutputChanged?.();
    }

    saveCurrentPreset() {
        const doc = this.state.bundle?.outputsDoc;
        const selectEl = el('ai-chat-output-select');
        const textarea = el('ai-chat-output-text');
        if (!doc || !selectEl || !textarea) return;

        const selectedId = selectEl.value;
        const items = (doc.items || []).map((item) =>
            item.id === selectedId ? { ...item, content: textarea.value } : item
        );
        bridge.postMessage('aiChatSavePresets', {
            kind: 'outputs',
            doc: {
                defaultId: doc.defaultId || selectedId,
                items
            }
        });
    }

    deleteCurrentPreset() {
        const id = el('ai-chat-output-select')?.value || '';
        if (!id) return;
        bridge.postMessage('aiChatDeletePreset', { kind: 'outputs', id });
    }

    refreshDeleteButton() {
        const count = this.state.bundle?.outputsDoc?.items?.length || 0;
        const btn = el('btn-ai-chat-delete-output-preset');
        if (btn) btn.disabled = count <= 1;
    }

    getSelectedId() {
        return el('ai-chat-output-select')?.value || '';
    }

    setSelectedId(id) {
        const selectEl = el('ai-chat-output-select');
        if (selectEl && id) {
            selectEl.value = id;
        }
    }

    getValue() {
        return el('ai-chat-output-text')?.value || '';
    }

    setValue(text) {
        const textarea = el('ai-chat-output-text');
        if (textarea) {
            textarea.value = text || '';
        }
    }
}
