import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el, buildClientFileFingerprint, savePersistedReferencesForRepo } from '../../ai-chat-state.js';

export class AttachPolicyBarComponent {
    constructor(state, { onPolicyChanged } = {}) {
        this.state = state;
        this.onPolicyChanged = onPolicyChanged;
    }

    init() {
        el('ai-chat-ref-attach-policy')?.addEventListener('change', (e) => {
            this.state.attachPolicy = e.target?.value === 'always' ? 'always' : 'new-session-or-changed';
            savePersistedReferencesForRepo(this.state);
            this.onPolicyChanged?.();
        });
        el('btn-ai-chat-ref-force-reattach')?.addEventListener('click', () => {
            bridge.postMessage('aiChatResetSessionLedger');
        });
    }

    syncControl() {
        const selectEl = el('ai-chat-ref-attach-policy');
        if (selectEl) {
            selectEl.value = this.state.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
        }
    }

    getNotebookAttachStatus(nbId) {
        if (!this.state.selectedNotebookIds.includes(nbId)) return null;
        const isNew = Boolean(el('ai-chat-new-session')?.checked);
        const hasActiveSession = Boolean(this.state.activeSession?.sessionUrl);
        if (isNew) {
            return { cls: 'is-will-attach', label: 'Will attach (New)', shortDot: 'will-attach', title: 'New chat session enabled — will attach on next send' };
        }
        if (this.state.attachPolicy === 'always') {
            return { cls: 'is-will-attach', label: 'Will attach (Always)', shortDot: 'will-attach', title: 'Attach policy set to Always' };
        }
        const ledgerMatches = hasActiveSession && this.state.sessionLedger?.sessionUrl === this.state.activeSession?.sessionUrl;
        const attachedTurn = ledgerMatches ? this.state.sessionLedger?.notebooks?.[nbId] : undefined;
        if (attachedTurn) {
            return { cls: 'is-attached', label: `Attached (T${attachedTurn})`, shortDot: 'attached', title: `Already attached in this session on Turn ${attachedTurn} (skipped on next send)` };
        }
        return { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Will attach as delta on next send' };
    }

    getFileAttachStatus(file) {
        if (!file?.path) return null;
        if (this.state.reattachedFilePaths?.has(file.path)) {
            return { cls: 'is-will-attach', label: 'Will re-attach', shortDot: 'will-attach', title: file.source === 'rag-mcp' ? 'The redacted index reference will be provided again on the next send' : 'The latest file content will be provided again on the next send' };
        }
        const isNew = Boolean(el('ai-chat-new-session')?.checked);
        const hasActiveSession = Boolean(this.state.activeSession?.sessionUrl);
        if (isNew) {
            return { cls: 'is-will-attach', label: 'Will attach (New)', shortDot: 'will-attach', title: 'New chat session enabled — will upload on next send' };
        }
        if (this.state.attachPolicy === 'always') {
            return { cls: 'is-will-attach', label: 'Will attach (Always)', shortDot: 'will-attach', title: 'Attach policy set to Always' };
        }
        const ledgerMatches = hasActiveSession && this.state.sessionLedger?.sessionUrl === this.state.activeSession?.sessionUrl;
        const prev = ledgerMatches ? this.state.sessionLedger?.files?.[file.path] : undefined;
        const fp = buildClientFileFingerprint(file);
        if (prev && prev.fingerprint === fp) {
            return { cls: 'is-attached', label: `Attached (T${prev.turn})`, shortDot: 'attached', title: `Uploaded unchanged on Turn ${prev.turn} (skipped on next send)` };
        }
        if (prev && prev.fingerprint !== fp) {
            return { cls: 'is-pending', label: 'Pending (Changed)', shortDot: 'pending', title: 'File content changed since previous upload — will re-upload on next send' };
        }
        return { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Will upload as delta on next send' };
    }

    getLatestExportAttachStatus() {
        const files = Array.isArray(this.state.latestExportInfo?.files) ? this.state.latestExportInfo.files : [];
        if (!this.state.includeLatestExport || files.length === 0) return null;
        const statuses = files.map((f) => this.getFileAttachStatus(f)).filter(Boolean);
        if (statuses.length === 0) return null;
        if (statuses.some((s) => s.cls === 'is-will-attach')) {
            return statuses.find((s) => s.cls === 'is-will-attach');
        }
        if (statuses.every((s) => s.cls === 'is-attached')) {
            return statuses[0];
        }
        return statuses.find((s) => s.label.includes('Changed'))
            || { cls: 'is-pending', label: 'Pending', shortDot: 'pending', title: 'Latest Export will upload on next send' };
    }
}
