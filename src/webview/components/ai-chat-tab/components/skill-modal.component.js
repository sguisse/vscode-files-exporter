import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';

export class SkillModalComponent {
    constructor(state, { findExtraSkillById, onSyncSkill } = {}) {
        this.state = state;
        this.findExtraSkillById = findExtraSkillById;
        this.onSyncSkill = onSyncSkill;
    }

    init() {
        const dialog = el('ai-chat-skill-modal');
        el('btn-ai-chat-skill-close')?.addEventListener('click', () => this.close());
        dialog?.addEventListener('click', (e) => {
            if (e.target === dialog) {
                this.close();
            }
        });
        el('btn-ai-chat-skill-save')?.addEventListener('click', () => {
            if (!this.state.activeSkillModalId) return;
            bridge.postMessage('aiChatSaveSkill', {
                skillId: this.state.activeSkillModalId,
                name: el('ai-chat-skill-name')?.value || '',
                description: el('ai-chat-skill-description')?.value || '',
                instructions: el('ai-chat-skill-instructions')?.value || ''
            });
        });
        el('btn-ai-chat-skill-copy')?.addEventListener('click', () => {
            if (!this.state.activeSkillModalId) return;
            bridge.postMessage('aiChatCopySkill', { skillId: this.state.activeSkillModalId });
        });
        el('btn-ai-chat-skill-open')?.addEventListener('click', () => {
            if (!this.state.activeSkillModalId) return;
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'skill', skillId: this.state.activeSkillModalId });
        });
        el('btn-ai-chat-skill-sync')?.addEventListener('click', () => {
            if (!this.state.activeSkillModalId || this.state.isBusy) return;
            this.onSyncSkill?.(this.state.activeSkillModalId);
        });
    }

    applyCapabilities(capabilities) {
        const syncBtn = el('btn-ai-chat-skill-sync');
        if (syncBtn && capabilities) {
            syncBtn.hidden = !capabilities.supportsSkillSync;
        }
    }

    open(skillId) {
        const skill = this.state.bundle?.skills?.[skillId] || this.findExtraSkillById?.(skillId);
        if (!skill) {
            bridge.postMessage('aiChatLoadConfig');
            return;
        }
        this.state.activeSkillModalId = skillId;
        el('ai-chat-skill-modal-title').textContent = `Skill Preset: ${skillId}`;
        el('ai-chat-skill-modal-path').textContent = `${skill.filePath}${skill.isOverridden ? ' (local override)' : ' (bundled default)'}`;
        el('ai-chat-skill-name').value = skill.name || '';
        el('ai-chat-skill-description').value = skill.description || '';
        el('ai-chat-skill-instructions').value = skill.instructions || '';
        const dialog = el('ai-chat-skill-modal');
        if (dialog && !dialog.open) {
            dialog.showModal();
        }
    }

    updateSyncedSkill(skill) {
        if (!skill || this.state.activeSkillModalId !== skill.id) return;
        el('ai-chat-skill-name').value = skill.name || '';
        el('ai-chat-skill-description').value = skill.description || '';
        el('ai-chat-skill-instructions').value = skill.instructions || '';
        el('ai-chat-skill-modal-path').textContent = `${skill.filePath} (synced from Gemini)`;
    }

    closeIfActive(skillId) {
        if (this.state.activeSkillModalId === skillId) {
            this.close();
        }
    }

    close() {
        const dialog = el('ai-chat-skill-modal');
        if (dialog?.open) {
            dialog.close();
        }
        this.state.activeSkillModalId = '';
    }
}
