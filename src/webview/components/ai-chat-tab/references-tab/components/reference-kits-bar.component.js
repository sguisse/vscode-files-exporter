import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, savePersistedReferencesForRepo } from '../../ai-chat-state.js';

export class ReferenceKitsBarComponent {
    constructor(state, { onKitApplied } = {}) {
        this.state = state;
        this.onKitApplied = onKitApplied;
    }

    init() {
        el('ai-chat-ref-kit-select')?.addEventListener('change', (e) => {
            this.state.selectedReferenceKitId = String(e.target?.value || '');
            this.refreshButtons();
            if (this.state.selectedReferenceKitId) {
                this.applyKit(this.state.selectedReferenceKitId);
            }
        });
        el('btn-ai-chat-ref-kit-save')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPromptSaveReferenceKit', {
                selectedKitId: this.state.selectedReferenceKitId || undefined,
                selection: this.collectSelection()
            });
        });
        el('btn-ai-chat-ref-kit-delete')?.addEventListener('click', () => {
            if (!this.state.selectedReferenceKitId) return;
            bridge.postMessage('aiChatDeleteReferenceKit', { id: this.state.selectedReferenceKitId });
        });
        el('btn-ai-chat-ref-kit-open-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenReferenceKitsConfig');
        });
    }

    collectSelection() {
        return {
            notebookIds: [...this.state.selectedNotebookIds],
            includeLatestExport: Boolean(this.state.includeLatestExport),
            externalFiles: this.state.externalFiles.map((f) => ({
                path: f.path,
                ...(f.label ? { label: f.label } : {}),
                source: f.source || 'disk'
            })),
            extraSkillIds: [...this.state.selectedExtraSkillIds],
            attachPolicy: this.state.attachPolicy
        };
    }

    renderSelect() {
        const selectEl = el('ai-chat-ref-kit-select');
        if (!selectEl) return;
        const kits = this.state.bundle?.referenceKitsDoc?.items || [];
        const current = this.state.selectedReferenceKitId;
        selectEl.innerHTML = '<option value="">— Select Reference Kit —</option>';
        kits.forEach((kit) => {
            const opt = document.createElement('option');
            opt.value = kit.id;
            opt.textContent = kit.label;
            if (kit.id === current) opt.selected = true;
            selectEl.appendChild(opt);
        });
        if (!kits.some((k) => k.id === current)) {
            this.state.selectedReferenceKitId = '';
        }
        this.refreshButtons();
    }

    getKitDiffParts(kit) {
        if (!kit) return [];
        const normalizeIds = (arr) => Array.from(new Set(
            (Array.isArray(arr) ? arr : []).map((v) => String(v || '').trim()).filter(Boolean)
        )).sort();
        const normalizeFiles = (arr) => Array.from(new Set(
            (Array.isArray(arr) ? arr : [])
                .map((f) => {
                    const p = String(f?.path || '').trim();
                    if (!p) return '';
                    const src = String(f?.source || 'disk').trim().toLowerCase() || 'disk';
                    return `${p}|${src}`;
                })
                .filter(Boolean)
        )).sort();
        const normalizePolicy = (val) => (val === 'always' ? 'always' : 'new-session-or-changed');

        const changed = [];
        if (JSON.stringify(normalizeIds(this.state.selectedNotebookIds)) !== JSON.stringify(normalizeIds(kit.notebookIds))) {
            changed.push('Notebooks');
        }
        if (Boolean(this.state.includeLatestExport) !== Boolean(kit.includeLatestExport)) {
            changed.push('Latest Export');
        }
        if (JSON.stringify(normalizeFiles(this.state.externalFiles)) !== JSON.stringify(normalizeFiles(kit.externalFiles))) {
            changed.push('External Files');
        }
        if (JSON.stringify(normalizeIds(this.state.selectedExtraSkillIds)) !== JSON.stringify(normalizeIds(kit.extraSkillIds))) {
            changed.push('Extra Skills');
        }
        if (normalizePolicy(this.state.attachPolicy) !== normalizePolicy(kit.attachPolicy)) {
            changed.push('Attach Policy');
        }
        return changed;
    }

    refreshButtons() {
        const selectEl = el('ai-chat-ref-kit-select');
        const saveBtn = el('btn-ai-chat-ref-kit-save');
        const hasSelection = Boolean(this.state.selectedReferenceKitId);
        const delBtn = el('btn-ai-chat-ref-kit-delete');
        if (delBtn) delBtn.disabled = !hasSelection;

        const kit = hasSelection
            ? (this.state.bundle?.referenceKitsDoc?.items || []).find((k) => k.id === this.state.selectedReferenceKitId)
            : null;
        const diffParts = kit ? this.getKitDiffParts(kit) : [];
        const isDirty = diffParts.length > 0;
        if (selectEl) {
            selectEl.classList.toggle('is-dirty', isDirty);
            selectEl.setAttribute(
                'data-tooltip',
                isDirty
                    ? `Configuration changed (${diffParts.join(', ')}) — save Reference Kit "${kit.label}" or unsaved changes will be lost on refresh`
                    : 'Select a Reference Kit to immediately apply its Notebooks, External Files, Extra Skills, and Attach Policy'
            );
        }
        if (saveBtn) {
            saveBtn.setAttribute(
                'data-tooltip',
                isDirty
                    ? `Save unsaved changes (${diffParts.join(', ')}) to Reference Kit "${kit.label}" in reference-kits.yaml`
                    : 'Save current References selection as a Reference Kit in reference-kits.yaml'
            );
        }
    }

    applyKit(kitId) {
        const kit = (this.state.bundle?.referenceKitsDoc?.items || []).find((k) => k.id === kitId);
        if (!kit) return;
        this.state.selectedNotebookIds = Array.isArray(kit.notebookIds) ? [...kit.notebookIds] : [];
        this.state.includeLatestExport = Boolean(kit.includeLatestExport);
        this.state.externalFiles = Array.isArray(kit.externalFiles)
            ? kit.externalFiles.map((f) => ({
                path: f.path,
                label: f.label || String(f.path || '').split(/[\\/]/).pop() || f.path,
                displayPath: f.path,
                source: f.source || 'disk',
                exists: true,
                isFile: true,
                sizeBytes: 0,
                isEmpty: false,
                pendingInspection: true
            }))
            : [];
        this.state.selectedExtraSkillIds = Array.isArray(kit.extraSkillIds) ? [...kit.extraSkillIds] : [];
        this.state.attachPolicy = kit.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
        savePersistedReferencesForRepo(this.state);
        this.onKitApplied?.(kit);
    }
}
