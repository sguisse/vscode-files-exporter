import { ContextBlockComponent } from './components/context-block.component.js';
import { ExpectedBlockComponent } from './components/expected-block.component.js';
import { OutputBlockComponent } from './components/output-block.component.js';
import { OutputSkillsBarComponent } from './components/output-skills-bar.component.js';
import { PromptHistoryComponent } from './components/prompt-history.component.js';

export class ContextPromptTab {
    constructor(state, { onOpenPresetModal, onOpenSkillModal, onBudgetChanged, onOutputContractChanged, onSubmitShortcut } = {}) {
        this.state = state;
        this.outputSkillsBar = new OutputSkillsBarComponent({
            onOpenSkillModal,
            onPatchSkillToggled: () => {
                onOutputContractChanged?.();
                onBudgetChanged?.();
            },
            onMissingSkillToggled: () => {
                onOutputContractChanged?.();
                onBudgetChanged?.();
            }
        });
        this.contextBlock = new ContextBlockComponent(state, {
            onOpenPresetModal,
            onContentChanged: () => onBudgetChanged?.()
        });
        this.expectedBlock = new ExpectedBlockComponent(state, {
            onOpenPresetModal,
            onContentChanged: () => onBudgetChanged?.(),
            onSubmitShortcut
        });
        this.outputBlock = new OutputBlockComponent(state, {
            onOpenPresetModal,
            onSelectDefaultSkills: () => this.outputSkillsBar.selectDefaultSkills(),
            onOutputChanged: () => {
                onOutputContractChanged?.();
                onBudgetChanged?.();
            }
        });
        this.quickBlock = new ExpectedBlockComponent(state, {
            name: 'quick',
            textareaId: 'ai-chat-quick-message',
            onOpenPresetModal
        });
        this.histories = [
            ['context', 'contexts', 'ai-chat-context-text', (content) => onOpenPresetModal?.('contexts', content)],
            ['expected', 'expecteds', 'ai-chat-expected-text', (content) => this.expectedBlock.addPreset(content)],
            ['output', 'outputs', 'ai-chat-output-text', (content) => onOpenPresetModal?.('outputs', content)],
            ['quick', 'expecteds', 'ai-chat-quick-message', (content) => this.quickBlock.addPreset(content)]
        ].map(([name, kind, textareaId, onToPreset]) => new PromptHistoryComponent(state, { name, kind, textareaId, onToPreset }));
    }

    init() {
        this.contextBlock.init();
        this.expectedBlock.init();
        this.outputBlock.init();
        this.quickBlock.init();
        this.histories.forEach((history) => history.init());
        this.outputSkillsBar.init();
    }

    refreshHistories() {
        this.histories.forEach((history) => history.refresh());
    }

    onConfigLoaded(firstLoad) {
        const bundle = this.state.bundle;
        const prevCtxId = this.contextBlock.getSelectedId() || (firstLoad ? bundle?.contextsDoc?.defaultId : '');
        const prevExpectedId = this.expectedBlock.getSelectedId() || (firstLoad ? bundle?.expectedsDoc?.defaultId : '');
        const prevOutId = this.outputBlock.getSelectedId() || (firstLoad ? bundle?.outputsDoc?.defaultId : '');
        this.contextBlock.populate(bundle?.contextsDoc?.items || [], prevCtxId);
        this.expectedBlock.populate(bundle?.expectedsDoc?.items || [], prevExpectedId);
        this.outputBlock.populate(bundle?.outputsDoc?.items || [], prevOutId);
        if (!firstLoad && !prevCtxId) this.contextBlock.setSelectedId('');
        if (!firstLoad && !prevExpectedId) this.expectedBlock.setSelectedId('');
        if (!firstLoad && !prevOutId) this.outputBlock.setSelectedId('');

        if (firstLoad || (prevCtxId && !this.contextBlock.getValue().trim())) {
            this.contextBlock.applyPreset(this.contextBlock.getSelectedId());
        }
        if (firstLoad || (prevExpectedId && !this.expectedBlock.getValue().trim())) {
            this.expectedBlock.applyPreset(this.expectedBlock.getSelectedId());
        }
        if (firstLoad || (prevOutId && !this.outputBlock.getValue().trim())) {
            this.outputBlock.applyPreset(this.outputBlock.getSelectedId(), firstLoad);
        }
        this.refreshPresetDeleteButtons();

        // The quick block starts with no preset, so loading never overwrites what is being typed.
        this.quickBlock.populate([{ id: '', label: 'Preset…' }, ...(bundle?.expectedsDoc?.items || [])], this.quickBlock.getSelectedId());
        this.quickBlock.refreshDeleteButton();
        this.refreshHistories();
    }

    applyPresetSelected(kind, id) {
        if (!id) return;
        if (kind === 'outputs') {
            this.outputBlock.setSelectedId(id);
            this.outputBlock.applyPreset(id, true);
        } else if (kind === 'expecteds') {
            const block = this.state.expectedsPresetOrigin === 'quick' ? this.quickBlock : this.expectedBlock;
            block.setSelectedId(id);
            block.applyPreset(id);
        } else {
            this.contextBlock.setSelectedId(id);
            this.contextBlock.applyPreset(id);
        }
        this.refreshPresetDeleteButtons();
        this.refreshHistories();
    }

    refreshPresetDeleteButtons() {
        this.contextBlock.refreshDeleteButton();
        this.expectedBlock.refreshDeleteButton();
        this.outputBlock.refreshDeleteButton();
        this.quickBlock.refreshDeleteButton();
    }

    setExpectedText(text) {
        this.expectedBlock.setValue(text);
    }

    resetToDefaults() {
        this.contextBlock.setSelectedId('');
        this.contextBlock.setValue('');
        this.expectedBlock.setValue('');
        this.expectedBlock.setSelectedId('');
        this.outputBlock.setSelectedId('');
        this.outputBlock.setValue('');
        this.quickBlock.setSelectedId('');
        this.refreshHistories();
        this.outputSkillsBar.selectDefaultSkills();
        this.contextBlock.onContentChanged?.();
        this.outputBlock.onOutputChanged?.();
        this.refreshPresetDeleteButtons();
    }

    restoreFromHistory(entry) {
        this.outputSkillsBar.clearSkills(['git-patch-manifest-builder', 'missing-files-list-builder']);
        if (entry.contextPresetId) {
            this.contextBlock.setSelectedId(entry.contextPresetId);
        }
        if (entry.outputPresetId) {
            this.outputBlock.setSelectedId(entry.outputPresetId);
        }
        this.expectedBlock.setSelectedId(entry.expectedPresetId || '');
        this.contextBlock.setValue(entry.contextText || '');
        this.expectedBlock.setValue(entry.expectedText || '');
        this.outputBlock.setValue(entry.outputText || '');
    }

    collectPromptFields(overrideExpected) {
        return {
            contextPresetId: this.contextBlock.getSelectedId(),
            contextText: this.contextBlock.getValue(),
            expectedPresetId: this.expectedBlock.getSelectedId(),
            expectedText: overrideExpected !== undefined ? overrideExpected : this.expectedBlock.getValue(),
            outputPresetId: this.outputBlock.getSelectedId(),
            outputText: this.outputBlock.getValue(),
            injectSkills: this.outputSkillsBar.getSelectedSkillIds()
        };
    }
}
