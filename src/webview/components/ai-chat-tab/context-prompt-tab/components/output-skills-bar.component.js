import { el } from '../../ai-chat-state.js';

export class OutputSkillsBarComponent {
    constructor({ onOpenSkillModal, onPatchSkillToggled, onMissingSkillToggled } = {}) {
        this.onOpenSkillModal = onOpenSkillModal;
        this.onPatchSkillToggled = onPatchSkillToggled;
        this.onMissingSkillToggled = onMissingSkillToggled;
    }

    init() {
        el('ai-chat-inject-skill-patch')?.addEventListener('change', () => {
            this.syncPills();
            this.onPatchSkillToggled?.();
        });
        el('ai-chat-inject-skill-missing')?.addEventListener('change', () => {
            this.syncPills();
            this.onMissingSkillToggled?.();
        });
        el('btn-ai-chat-skill-patch')?.addEventListener('click', () => {
            this.onOpenSkillModal?.('git-patch-manifest-builder');
        });
        el('btn-ai-chat-skill-missing')?.addEventListener('click', () => {
            this.onOpenSkillModal?.('missing-files-list-builder');
        });
    }

    syncPills() {
        ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
            const input = el(id);
            input?.closest('.ai-chat-output-skill-pill')?.classList.toggle('is-selected', Boolean(input?.checked));
        });
    }

    selectDefaultSkills() {
        ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
            const input = el(id);
            if (input) input.checked = true;
        });
        this.syncPills();
    }

    isPatchSkillChecked() {
        return Boolean(el('ai-chat-inject-skill-patch')?.checked);
    }

    isMissingSkillChecked() {
        return Boolean(el('ai-chat-inject-skill-missing')?.checked);
    }

    getSelectedSkillIds() {
        const injectSkills = [];
        if (this.isPatchSkillChecked()) {
            injectSkills.push('git-patch-manifest-builder');
        }
        if (this.isMissingSkillChecked()) {
            injectSkills.push('missing-files-list-builder');
        }
        return injectSkills;
    }
}
