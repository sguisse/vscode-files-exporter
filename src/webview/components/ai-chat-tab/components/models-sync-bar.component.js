import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml } from '../../../js/core/dom-safe.js';
import { el } from '../ai-chat-state.js';

export class ModelsSyncBarComponent {
    constructor(state) {
        this.state = state;
    }

    getKind() {
        return this.state.pendingYamlSync?.kind || 'models';
    }

    init() {
        el('btn-ai-chat-models-open-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenYamlDiff', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-copy-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCopyYamlDiff', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-download-diff')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDownloadYamlDiff', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-copy-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCopyYamlProposed', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-download-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDownloadYamlProposed', { kind: this.getKind() });
        });
        el('ai-chat-yaml-ignore-counts')?.addEventListener('change', (e) => {
            if (this.getKind() !== 'notebooks') return;
            bridge.postMessage('aiChatToggleNotebooksIgnoreCounts', {
                ignoreCountsOnly: Boolean(e.target?.checked)
            });
        });
        el('btn-ai-chat-models-reset')?.addEventListener('click', () => {
            this.clearError();
            bridge.postMessage('aiChatResetYamlProposal', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-cancel')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDiscardYamlSync', { kind: this.getKind() });
        });
        el('btn-ai-chat-models-save')?.addEventListener('click', () => {
            this.clearError();
            const saveBtn = el('btn-ai-chat-models-save');
            if (saveBtn) saveBtn.disabled = true;
            bridge.postMessage('aiChatSaveYamlDiff', { kind: this.getKind() });
        });
    }

    clearError() {
        const errEl = el('ai-chat-models-sync-error');
        if (errEl) {
            errEl.textContent = '';
            errEl.hidden = true;
        }
    }

    showSaveError(message) {
        const saveBtn = el('btn-ai-chat-models-save');
        if (saveBtn) saveBtn.disabled = false;
        const errEl = el('ai-chat-models-sync-error');
        if (errEl) {
            errEl.textContent = message || 'Failed to save YAML configuration.';
            errEl.hidden = false;
        }
    }

    show(payload) {
        const kind = payload?.kind === 'notebooks' ? 'notebooks' : 'models';
        const fileName = payload?.fileName || (kind === 'notebooks' ? 'notebooks.yaml' : 'models.yaml');
        this.state.pendingYamlSync = { ...(payload || {}), kind, fileName };
        const bar = el('ai-chat-models-sync-bar');
        const titleEl = el('ai-chat-models-sync-title');
        const summaryEl = el('ai-chat-models-sync-summary');
        const saveBtn = el('btn-ai-chat-models-save');
        const saveLabel = el('ai-chat-models-save-label');
        const ignoreWrap = el('ai-chat-yaml-ignore-counts-wrap');
        const ignoreChk = el('ai-chat-yaml-ignore-counts');

        if (titleEl) {
            titleEl.textContent = `VS Code Diff Open: ${payload?.targetName || 'Web Chat'} ${fileName}`;
        }
        if (saveLabel) {
            saveLabel.textContent = `Validate & Update ${fileName}`;
        }
        if (saveBtn) {
            saveBtn.setAttribute('data-tooltip', `Validate edited Proposed ${fileName} from VS Code Diff and update ${fileName}`);
            saveBtn.disabled = false;
        }
        el('btn-ai-chat-models-copy-diff')?.setAttribute('data-tooltip', `Copy unified diff vs current ${fileName} to clipboard`);
        el('btn-ai-chat-models-download-diff')?.setAttribute('data-tooltip', `Download unified diff vs current ${fileName} to Downloads folder`);
        el('btn-ai-chat-models-copy-yaml')?.setAttribute('data-tooltip', `Copy live Proposed ${fileName} to clipboard`);
        el('btn-ai-chat-models-download-yaml')?.setAttribute('data-tooltip', `Download live Proposed ${fileName} to Downloads folder`);
        el('btn-ai-chat-models-reset')?.setAttribute('data-tooltip', `Reset Proposed ${fileName} in VS Code Diff back to fetched values`);
        el('btn-ai-chat-models-cancel')?.setAttribute('data-tooltip', `Discard pending ${fileName} update and close diff`);
        if (ignoreWrap) ignoreWrap.hidden = kind !== 'notebooks';
        if (ignoreChk) ignoreChk.checked = Boolean(payload?.notebooksSummary?.ignoreCountsOnly);

        if (summaryEl) {
            if (kind === 'notebooks') {
                const s = payload?.notebooksSummary || { added: 0, removed: 0, countsChanged: 0, total: 0 };
                summaryEl.innerHTML = [
                    `<span class="ai-chat-pill ${s.added > 0 ? 'ai-chat-pill-warm' : 'ai-chat-pill-idle'}">+${Number(s.added) || 0} added</span>`,
                    `<span class="ai-chat-pill ${s.removed > 0 ? 'ai-chat-pill-error' : 'ai-chat-pill-idle'}">-${Number(s.removed) || 0} removed</span>`,
                    `<span class="ai-chat-pill ${s.countsChanged > 0 ? 'ai-chat-pill-warn' : 'ai-chat-pill-idle'}">~${Number(s.countsChanged) || 0} counts</span>`,
                    `<span class="ai-chat-pill ai-chat-pill-muted">${Number(s.total) || 0} total${payload?.hasChanges ? '' : ' (no diff)'}</span>`
                ].join('');
            } else {
                const models = Array.isArray(payload?.detectedModels) ? payload.detectedModels : [];
                const levels = Array.isArray(payload?.detectedLevels) ? payload.detectedLevels : [];
                summaryEl.innerHTML = [
                    `<span class="ai-chat-pill ai-chat-pill-muted">Models: ${escapeHtml(models.join(', ') || 'none')}</span>`,
                    `<span class="ai-chat-pill ai-chat-pill-idle">Levels: ${escapeHtml(levels.join(', ') || 'none')}</span>`,
                    `<span class="ai-chat-pill ${payload?.hasChanges ? 'ai-chat-pill-warm' : 'ai-chat-pill-idle'}">${Number(payload?.optionCount) || 0} option(s)${payload?.hasChanges ? '' : ' (no diff)'}</span>`
                ].join('');
            }
        }
        this.clearError();
        if (bar) bar.hidden = false;
    }

    hide() {
        this.state.pendingYamlSync = null;
        const bar = el('ai-chat-models-sync-bar');
        if (bar) bar.hidden = true;
        const ignoreWrap = el('ai-chat-yaml-ignore-counts-wrap');
        if (ignoreWrap) ignoreWrap.hidden = true;
        this.clearError();
        const saveBtn = el('btn-ai-chat-models-save');
        if (saveBtn) saveBtn.disabled = false;
    }
}
