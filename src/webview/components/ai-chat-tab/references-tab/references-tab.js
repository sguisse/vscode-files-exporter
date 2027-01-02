import { el, savePersistedReferencesForRepo } from '../ai-chat-state.js';
import { AttachPolicyBarComponent } from './components/attach-policy-bar.component.js';
import { ReferenceKitsBarComponent } from './components/reference-kits-bar.component.js';
import { NotebooksCardComponent } from './components/notebooks-card.component.js';
import { ExternalFilesCardComponent } from './components/external-files-card.component.js';
import { ExtraSkillsCardComponent } from './components/extra-skills-card.component.js';
import { ContextBudgetBarComponent } from './components/context-budget-bar.component.js';

export class ReferencesTab {
    constructor(state, {
        onFetchNotebooks,
        onOpenSkillModal,
        onOpenReferencesTab,
        onStatus,
        onRefsChanged,
        getActiveCapabilities,
        getActiveMaxTokens,
        onPasteImage
    } = {}) {
        this.state = state;
        this.onStatus = onStatus;
        this.onRefsChanged = onRefsChanged;
        this.getActiveCapabilities = getActiveCapabilities;

        this.attachPolicyBar = new AttachPolicyBarComponent(state, {
            onPolicyChanged: () => {
                this.notebooksCard.render();
                this.externalFilesCard.render();
                this.notifyRefsChanged();
            }
        });
        this.notebooksCard = new NotebooksCardComponent(state, {
            getNotebookAttachStatus: (nbId) => this.attachPolicyBar.getNotebookAttachStatus(nbId),
            onFetchNotebooks,
            onSelectionChanged: () => this.notifyRefsChanged()
        });
        this.externalFilesCard = new ExternalFilesCardComponent(state, {
            getFileAttachStatus: (f) => this.attachPolicyBar.getFileAttachStatus(f),
            getLatestExportAttachStatus: () => this.attachPolicyBar.getLatestExportAttachStatus(),
            onSelectionChanged: () => this.notifyRefsChanged(),
            onPasteImage
        });
        this.extraSkillsCard = new ExtraSkillsCardComponent(state, {
            onOpenSkillModal,
            onSelectionChanged: () => {
                this.notifyRefsChanged();
                this.contextBudgetBar.render();
            }
        });
        this.contextBudgetBar = new ContextBudgetBarComponent(state, {
            getNotebooksForCurrentTarget: () => this.notebooksCard.getNotebooksForCurrentTarget(),
            getExtraSkills: () => this.extraSkillsCard.getExtraSkills(),
            getActiveCapabilities,
            getActiveMaxTokens,
            onOpenReferencesTab
        });
        this.referenceKitsBar = new ReferenceKitsBarComponent(state, {
            onKitApplied: (kit) => {
                this.syncControls();
                if (this.state.selectedExtraSkillIds.length > 0) {
                    this.extraSkillsCard.setCollapsed(false);
                }
                this.renderAll();
                this.refreshHealthOnFocus();
                this.onStatus?.(`Applied Reference Kit "${kit.label}".`);
            }
        });
    }

    init() {
        this.attachPolicyBar.init();
        this.referenceKitsBar.init();
        this.notebooksCard.init();
        this.externalFilesCard.init();
        this.extraSkillsCard.init();
        this.contextBudgetBar.init();
    }

    notifyRefsChanged() {
        this.onRefsChanged?.();
        this.contextBudgetBar.render();
        this.referenceKitsBar.refreshButtons();
    }

    applyCapabilities(capabilities) {
        this.notebooksCard.applyCapabilities(capabilities);
        this.contextBudgetBar.render();
        this.onRefsChanged?.();
    }

    syncControls() {
        this.attachPolicyBar.syncControl();
        this.notebooksCard.syncSortControl();
        this.extraSkillsCard.syncSortControl();
    }

    resetToDefaults() {
        Object.assign(this.state, {
            selectedNotebookIds: [],
            includeLatestExport: false,
            externalFiles: [],
            reattachedFilePaths: new Set(),
            inFlightReattachedFilePaths: [],
            reattachedSkillIds: new Set(),
            inFlightSkillIds: [],
            inFlightOutputSkillIds: [],
            selectedExtraSkillIds: [],
            selectedReferenceKitId: '',
            attachPolicy: 'new-session-or-changed',
            notebookSearchQuery: '',
            extraSkillSearchQuery: '',
            notebookSortMode: 'modified-desc',
        });
        for (const id of ['ai-chat-ref-notebooks-search', 'ai-chat-ref-skills-search']) {
            const input = el(id);
            if (input) input.value = '';
        }
        savePersistedReferencesForRepo(this.state);
        this.syncControls();
        this.renderAll();
    }

    renderAll() {
        this.notebooksCard.render();
        this.externalFilesCard.render();
        this.extraSkillsCard.render();
        this.referenceKitsBar.renderSelect();
        this.notifyRefsChanged();
    }

    renderNotebooks() {
        this.notebooksCard.render();
    }

    renderExternalFiles() {
        this.externalFilesCard.render();
    }

    renderExtraSkills() {
        this.extraSkillsCard.render();
    }

    renderReferenceKitsSelect() {
        this.referenceKitsBar.renderSelect();
    }

    refreshReferenceKitButtons() {
        this.referenceKitsBar.refreshButtons();
    }

    renderContextBudgetBar() {
        this.contextBudgetBar.render();
    }

    refreshHealthOnFocus() {
        this.externalFilesCard.resolveLatestExport();
        this.externalFilesCard.inspectHealth();
    }

    inspectExternalFilesHealth() {
        this.externalFilesCard.inspectHealth();
    }

    mergeExternalFiles(incomingFiles) {
        return this.externalFilesCard.mergeFiles(incomingFiles);
    }

    removeExternalFile(filePath) {
        this.externalFilesCard.removeFile(filePath);
    }

    disableLatestExport() {
        this.state.includeLatestExport = false;
        savePersistedReferencesForRepo(this.state);
        this.externalFilesCard.render();
        this.notifyRefsChanged();
    }

    toggleNotebookSelection(notebookId) {
        this.notebooksCard.toggleSelection(notebookId);
    }

    toggleExtraSkillSelection(skillId) {
        this.extraSkillsCard.toggleSelection(skillId);
    }

    reattachFiles(filePaths) {
        this.externalFilesCard.reattachFiles(filePaths);
    }

    setExtraSkillsCardCollapsed(collapsed) {
        this.extraSkillsCard.setCollapsed(collapsed);
    }

    setAllCardsCollapsed(collapsed) {
        this.notebooksCard.setCollapsed(collapsed || !this.notebooksCard.supportsNotebooks);
        this.externalFilesCard.setCollapsed(collapsed);
        this.extraSkillsCard.setCollapsed(collapsed);
    }

    collectSelection() {
        const selection = this.referenceKitsBar.collectSelection();
        if (this.getActiveCapabilities?.()?.supportsNotebooks === false) {
            return { ...selection, notebookIds: [] };
        }
        return selection;
    }

    getNotebooksForCurrentTarget() {
        return this.notebooksCard.getNotebooksForCurrentTarget();
    }

    getExtraSkills() {
        return this.extraSkillsCard.getExtraSkills();
    }

    findExtraSkillById(skillId) {
        return this.extraSkillsCard.findById(skillId);
    }

    getNotebookAttachStatus(nbId) {
        return this.attachPolicyBar.getNotebookAttachStatus(nbId);
    }

    getFileAttachStatus(file) {
        return this.attachPolicyBar.getFileAttachStatus(file);
    }

    getLatestExportAttachStatus() {
        return this.attachPolicyBar.getLatestExportAttachStatus();
    }

    countBrokenReferences() {
        const supportsNotebooks = this.getActiveCapabilities?.()?.supportsNotebooks !== false;
        const missingExt = this.state.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile));
        const exportMissing = this.state.includeLatestExport && !(this.state.latestExportInfo?.files?.length);
        const availableNbIds = new Set(this.getNotebooksForCurrentTarget().map((nb) => nb.id));
        const missingNotebooks = supportsNotebooks
            ? this.state.selectedNotebookIds.filter((id) => !availableNbIds.has(id))
            : [];
        return missingExt.length + (exportMissing ? 1 : 0) + missingNotebooks.length;
    }

    restoreFromHistory(refs) {
        if (!refs) return;
        this.state.reattachedSkillIds.clear();
        if (Array.isArray(refs.notebookIds)) {
            this.state.selectedNotebookIds = [...refs.notebookIds];
        }
        if (typeof refs.includeLatestExport === 'boolean') {
            this.state.includeLatestExport = refs.includeLatestExport;
        }
        if (Array.isArray(refs.externalFiles)) {
            this.state.externalFiles = refs.externalFiles
                .map((f) => {
                    const p = String(f?.path || '').trim();
                    if (!p) return null;
                    return {
                        path: p,
                        label: String(f?.label || p.split(/[\\/]/).pop() || p),
                        displayPath: p,
                        source: String(f?.source || 'disk'),
                        exists: true,
                        isFile: true,
                        sizeBytes: 0,
                        isEmpty: false,
                        pendingInspection: true
                    };
                })
                .filter(Boolean);
        }
        if (Array.isArray(refs.extraSkillIds)) {
            this.state.selectedExtraSkillIds = [...refs.extraSkillIds];
        }
        if (refs.attachPolicy === 'always' || refs.attachPolicy === 'new-session-or-changed') {
            this.state.attachPolicy = refs.attachPolicy;
            this.syncControls();
        }
        if (this.state.selectedExtraSkillIds.length > 0) {
            this.extraSkillsCard.setCollapsed(false);
        }
        savePersistedReferencesForRepo(this.state);
        this.notebooksCard.render();
        this.externalFilesCard.render();
        this.extraSkillsCard.render();
        this.notifyRefsChanged();
        this.refreshHealthOnFocus();
    }
}
