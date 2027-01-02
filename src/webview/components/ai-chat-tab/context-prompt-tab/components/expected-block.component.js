import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, populateSelect } from '../../ai-chat-state.js';

// The <expected> preset controls. The Quick Message block reuses them with its own text area: same presets file.
export class ExpectedBlockComponent {
    constructor(state, { name = 'expected', textareaId = 'ai-chat-expected-text', onOpenPresetModal, onContentChanged, onSubmitShortcut } = {}) {
        this.state = state;
        this.name = name;
        this.textareaId = textareaId;
        this.onOpenPresetModal = onOpenPresetModal;
        this.onContentChanged = onContentChanged;
        this.onSubmitShortcut = onSubmitShortcut;
    }

    init() {
        const name = this.name;
        el(`ai-chat-${name}-select`)?.addEventListener('change', (e) => {
            this.applyPreset(e.target.value);
            this.refreshDeleteButton();
        });
        el(`btn-ai-chat-add-${name}-preset`)?.addEventListener('click', () => this.addPreset(''));
        el(`btn-ai-chat-save-${name}-preset`)?.addEventListener('click', () => this.saveCurrentPreset());
        el(`btn-ai-chat-delete-${name}-preset`)?.addEventListener('click', () => {
            const id = this.getSelectedId();
            if (!id) return;
            this.state.expectedsPresetOrigin = name;
            bridge.postMessage('aiChatDeletePreset', { kind: 'expecteds', id });
        });
        el(`btn-ai-chat-open-${name}s-yaml`)?.addEventListener('click', () => bridge.postMessage('aiChatOpenConfigFile', { kind: 'expecteds' }));
        el(this.textareaId)?.addEventListener('input', () => {
            this.onContentChanged?.();
        });
        el(this.textareaId)?.addEventListener('keydown', (e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                this.onSubmitShortcut?.();
            }
        });
    }

    // Remembers which text area asked, so the resulting preset is applied there.
    addPreset(content) {
        this.state.expectedsPresetOrigin = this.name;
        this.onOpenPresetModal?.('expecteds', content);
    }

    populate(items, selectedId) {
        populateSelect(el(`ai-chat-${this.name}-select`), items, selectedId, 'label');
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
        if (!id) {
            bridge.postMessage('showNotification', { type: 'warn', text: 'Select a preset to save into, or use Add.' });
            return;
        }
        bridge.postMessage('aiChatSavePresets', {
            kind: 'expecteds',
            doc: { defaultId: doc.defaultId || id, items: doc.items.map((item) => item.id === id ? { ...item, content: this.getValue() } : item) }
        });
    }

    refreshDeleteButton() {
        const btn = el(`btn-ai-chat-delete-${this.name}-preset`);
        if (btn) btn.disabled = (this.state.bundle?.expectedsDoc?.items?.length || 0) <= 1;
    }

    getSelectedId() {
        return el(`ai-chat-${this.name}-select`)?.value || '';
    }

    setSelectedId(id) {
        const select = el(`ai-chat-${this.name}-select`);
        if (select) select.value = id;
    }

    getValue() {
        return el(this.textareaId)?.value || '';
    }

    setValue(text) {
        const textarea = el(this.textareaId);
        if (textarea) {
            textarea.value = text || '';
        }
    }

    focus() {
        el(this.textareaId)?.focus();
    }
}
