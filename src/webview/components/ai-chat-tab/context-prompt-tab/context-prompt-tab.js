import { ContextBlockComponent } from './components/context-block.component.js';
import { ExpectedBlockComponent } from './components/expected-block.component.js';
import { OutputBlockComponent } from './components/output-block.component.js';
import { OutputSkillsBarComponent } from './components/output-skills-bar.component.js';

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
                onBudgetChanged?.();
            }
        });
        this.contextBlock = new ContextBlockComponent(state, {
            onOpenPresetModal,
            onContentChanged: () => onBudgetChanged?.()
        });
        this.expectedBlock = new ExpectedBlockComponent({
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
    }

    init() {
        this.contextBlock.init();
        this.expectedBlock.init();
        this.outputBlock.init();
        this.outputSkillsBar.init();
    }

    onConfigLoaded(firstLoad) {
        const bundle = this.state.bundle;
        const prevCtxId = this.contextBlock.getSelectedId() || (firstLoad ? bundle?.contextsDoc?.defaultId : '');
        const prevOutId = this.outputBlock.getSelectedId() || (firstLoad ? bundle?.outputsDoc?.defaultId : '');
        this.contextBlock.populate(bundle?.contextsDoc?.items || [], prevCtxId);
        this.outputBlock.populate(bundle?.outputsDoc?.items || [], prevOutId);
        if (!firstLoad && !prevCtxId) this.contextBlock.setSelectedId('');
        if (!firstLoad && !prevOutId) this.outputBlock.setSelectedId('');

        if (firstLoad || (prevCtxId && !this.contextBlock.getValue().trim())) {
            this.contextBlock.applyPreset(this.contextBlock.getSelectedId());
        }
        if (firstLoad || (prevOutId && !this.outputBlock.getValue().trim())) {
            this.outputBlock.applyPreset(this.outputBlock.getSelectedId(), firstLoad);
        }
        this.refreshPresetDeleteButtons();
    }

    applyPresetSelected(kind, id) {
        if (!id) return;
        if (kind === 'outputs') {
            this.outputBlock.setSelectedId(id);
            this.outputBlock.applyPreset(id, true);
        } else {
            this.contextBlock.setSelectedId(id);
            this.contextBlock.applyPreset(id);
        }
        this.refreshPresetDeleteButtons();
    }

    refreshPresetDeleteButtons() {
        this.contextBlock.refreshDeleteButton();
        this.outputBlock.refreshDeleteButton();
    }

    setExpectedText(text) {
        this.expectedBlock.setValue(text);
    }

    resetToDefaults() {
        this.contextBlock.setSelectedId('');
        this.contextBlock.setValue('');
        this.expectedBlock.setValue('');
        this.outputBlock.setSelectedId('');
        this.outputBlock.setValue('');
        this.outputSkillsBar.selectDefaultSkills();
        this.contextBlock.onContentChanged?.();
        this.outputBlock.onOutputChanged?.();
        this.refreshPresetDeleteButtons();
    }

    restoreFromHistory(entry) {
        if (entry.contextPresetId) {
            this.contextBlock.setSelectedId(entry.contextPresetId);
        }
        if (entry.outputPresetId) {
            this.outputBlock.setSelectedId(entry.outputPresetId);
        }
        this.contextBlock.setValue(entry.contextText || '');
        this.expectedBlock.setValue(entry.expectedText || '');
        this.outputBlock.setValue(entry.outputText || '');
    }

    collectPromptFields(overrideExpected) {
        return {
            contextPresetId: this.contextBlock.getSelectedId(),
            contextText: this.contextBlock.getValue(),
            expectedText: overrideExpected !== undefined ? overrideExpected : this.expectedBlock.getValue(),
            outputPresetId: this.outputBlock.getSelectedId(),
            outputText: this.outputBlock.getValue(),
            injectSkills: this.outputSkillsBar.getSelectedSkillIds()
        };
    }
}
