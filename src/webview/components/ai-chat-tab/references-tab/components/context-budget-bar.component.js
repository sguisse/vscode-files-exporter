import { el, estimateTokens, formatFileSize } from '../../ai-chat-state.js';

export class ContextBudgetBarComponent {
    constructor(state, { getNotebooksForCurrentTarget, getExtraSkills, onOpenReferencesTab } = {}) {
        this.state = state;
        this.getNotebooksForCurrentTarget = getNotebooksForCurrentTarget;
        this.getExtraSkills = getExtraSkills;
        this.onOpenReferencesTab = onOpenReferencesTab;
    }

    init() {
        el('ai-chat-send-health-pill')?.addEventListener('click', () => {
            this.onOpenReferencesTab?.();
        });
    }

    render() {
        const statusEl = el('ai-chat-ref-budget-status');
        const fillEl = el('ai-chat-ref-budget-fill');
        const textEl = el('ai-chat-ref-budget-text');
        if (!statusEl || !fillEl || !textEl) return;

        const embeddedOutputSkills = [];
        if (el('ai-chat-inject-skill-patch')?.checked && this.state.bundle?.skills?.['git-patch-manifest-builder']) {
            const sk = this.state.bundle.skills['git-patch-manifest-builder'];
            embeddedOutputSkills.push(`${sk.name}\n${sk.description}\n${sk.instructions}`);
        }
        if (el('ai-chat-inject-skill-missing')?.checked && this.state.bundle?.skills?.['missing-files-list-builder']) {
            const sk = this.state.bundle.skills['missing-files-list-builder'];
            embeddedOutputSkills.push(`${sk.name}\n${sk.description}\n${sk.instructions}`);
        }
        const promptText = [
            el('ai-chat-context-text')?.value || '',
            el('ai-chat-expected-text')?.value || '',
            el('ai-chat-output-text')?.value || '',
            ...embeddedOutputSkills
        ].join('\n');
        const promptTokens = estimateTokens(promptText);
        const skillMap = new Map((this.getExtraSkills?.() || []).map((s) => [s.id, s]));
        const extraSkillTokens = this.state.selectedExtraSkillIds.reduce((sum, id) => {
            const sk = skillMap.get(id);
            return sum + (sk ? estimateTokens(`${sk.name}\n${sk.description}\n${sk.instructions}`) : 0);
        }, 0);
        const totalTokens = promptTokens + extraSkillTokens;
        const fileBytes = this.state.externalFiles.reduce((sum, f) => sum + ((f.exists && f.isFile) ? (Number(f.sizeBytes) || 0) : 0), 0)
            + (this.state.includeLatestExport ? (Number(this.state.latestExportInfo?.totalSizeBytes) || 0) : 0);
        const availableNbIds = new Set((this.getNotebooksForCurrentTarget?.() || []).map((nb) => nb.id));
        const missingNotebookCount = this.state.selectedNotebookIds.filter((id) => !availableNbIds.has(id)).length;
        const missingCount = this.state.externalFiles.filter((f) => !f.pendingInspection && (!f.exists || !f.isFile)).length
            + (this.state.includeLatestExport && !(this.state.latestExportInfo?.files?.length) ? 1 : 0)
            + missingNotebookCount;
        const pct = Math.min(100, Math.round((totalTokens / 32000) * 100));

        fillEl.style.width = `${pct}%`;
        fillEl.className = `ai-chat-ref-budget-fill${missingCount > 0 || totalTokens >= 24000 ? ' is-error' : (totalTokens >= 12000 ? ' is-warn' : '')}`;
        if (missingCount > 0) {
            statusEl.textContent = `${missingCount} Missing`;
            statusEl.className = 'ai-chat-pill ai-chat-pill-error';
        } else if (totalTokens >= 24000) {
            statusEl.textContent = 'High Budget';
            statusEl.className = 'ai-chat-pill ai-chat-pill-error';
        } else if (totalTokens >= 12000) {
            statusEl.textContent = 'Moderate';
            statusEl.className = 'ai-chat-pill ai-chat-pill-warn';
        } else {
            statusEl.textContent = 'Healthy';
            statusEl.className = 'ai-chat-pill ai-chat-pill-warm';
        }
        textEl.textContent = `Prompt: ~${promptTokens} tok • Extra Skills: ~${extraSkillTokens} tok • Files: ${formatFileSize(fileBytes)}`;

        const sendHealthPill = el('ai-chat-send-health-pill');
        if (sendHealthPill) {
            if (missingCount > 0) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-error ai-chat-send-health-pill';
                sendHealthPill.textContent = `${missingCount} missing ref`;
                sendHealthPill.setAttribute('data-tooltip', 'Missing reference(s) detected — click to review in References');
            } else if (totalTokens >= 24000) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-error ai-chat-send-health-pill';
                sendHealthPill.textContent = `~${Math.round(totalTokens / 1000)}k tok`;
                sendHealthPill.setAttribute('data-tooltip', 'High prompt token budget — click to review References');
            } else if (totalTokens >= 12000) {
                sendHealthPill.hidden = false;
                sendHealthPill.className = 'ai-chat-pill ai-chat-pill-warn ai-chat-send-health-pill';
                sendHealthPill.textContent = `~${Math.round(totalTokens / 1000)}k tok`;
                sendHealthPill.setAttribute('data-tooltip', 'Moderate prompt token budget — click to review References');
            } else {
                sendHealthPill.hidden = true;
            }
        }
    }
}
