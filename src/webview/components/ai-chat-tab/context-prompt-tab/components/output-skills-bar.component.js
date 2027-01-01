import { el } from '../../ai-chat-state.js';

export class OutputSkillsBarComponent {
    constructor({ onOpenSkillModal, onPatchSkillToggled, onMissingSkillToggled } = {}) {
        this.onOpenSkillModal = onOpenSkillModal;
        this.onPatchSkillToggled = onPatchSkillToggled;
        this.onMissingSkillToggled = onMissingSkillToggled;
        this.toggleLabelEl = null;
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
        this.toggleLabelEl = this.getToggleLabelElement();
        if (this.toggleLabelEl) {
            this.toggleLabelEl.classList.add('ai-chat-output-skills-toggle');
            this.toggleLabelEl.setAttribute('role', 'button');
            this.toggleLabelEl.setAttribute('tabindex', '0');
            this.toggleLabelEl.addEventListener('click', (e) => {
                e.preventDefault();
                this.toggleAllSkills();
            });
            this.toggleLabelEl.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.toggleAllSkills();
                }
            });
        }
        this.syncPills();
    }

    getToggleLabelElement() {
        const container = el('ai-chat-inject-skill-patch')?.closest('.ai-chat-inject-skills')
            || el('ai-chat-inject-skill-missing')?.closest('.ai-chat-inject-skills')
            || document.querySelector('.ai-chat-inject-skills');
        if (!container) return null;
        const children = Array.from(container.children);
        return children.find((child) => child.classList.contains('ai-chat-inline-label'))
            || children.find(
                (child) => !child.classList.contains('ai-chat-output-skill-pill')
                    && !child.matches('input, button')
                    && /output\s+skills/i.test(child.textContent || '')
            )
            || null;
    }

    toggleAllSkills() {
        const patchInput = el('ai-chat-inject-skill-patch');
        const missingInput = el('ai-chat-inject-skill-missing');
        const activePatch = patchInput && !patchInput.disabled ? patchInput : null;
        const activeMissing = missingInput && !missingInput.disabled ? missingInput : null;
        const inputs = [activePatch, activeMissing].filter(Boolean);
        if (inputs.length === 0) return;

        const nextChecked = !inputs.every((input) => input.checked);
        const patchChanged = Boolean(activePatch && activePatch.checked !== nextChecked);
        const missingChanged = Boolean(activeMissing && activeMissing.checked !== nextChecked);

        inputs.forEach((input) => {
            input.checked = nextChecked;
        });

        this.syncPills();
        if (patchChanged) {
            this.onPatchSkillToggled?.();
        }
        if (missingChanged) {
            this.onMissingSkillToggled?.();
        }
    }

    syncToggleLabel() {
        const toggleLabel = this.toggleLabelEl || this.getToggleLabelElement();
        if (!toggleLabel) return;
        const patchChecked = this.isPatchSkillChecked();
        const missingChecked = this.isMissingSkillChecked();
        const pressed = patchChecked && missingChecked
            ? 'true'
            : (patchChecked || missingChecked ? 'mixed' : 'false');
        toggleLabel.setAttribute('aria-pressed', pressed);
        toggleLabel.setAttribute(
            'data-tooltip',
            pressed === 'true'
                ? 'Deselect both output skills'
                : 'Select both output skills'
        );
    }

    syncPills() {
        ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
            const input = el(id);
            input?.closest('.ai-chat-output-skill-pill')?.classList.toggle('is-selected', Boolean(input?.checked));
        });
        this.syncToggleLabel();
    }

    selectDefaultSkills() {
        ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing'].forEach((id) => {
            const input = el(id);
            if (input) input.checked = true;
        });
        this.syncPills();
    }

    clearSkills(ids) {
        if (ids.includes('git-patch-manifest-builder')) {
            const input = el('ai-chat-inject-skill-patch');
            if (input) input.checked = false;
        }
        if (ids.includes('missing-files-list-builder')) {
            const input = el('ai-chat-inject-skill-missing');
            if (input) input.checked = false;
        }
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
