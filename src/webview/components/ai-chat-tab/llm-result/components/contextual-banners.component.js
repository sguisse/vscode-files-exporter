import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el } from '../../ai-chat-state.js';

export class ContextualBannersComponent {
    constructor(state, { onApplyContinue } = {}) {
        this.state = state;
        this.onApplyContinue = onApplyContinue;
    }

    init() {
        el('btn-ai-chat-attach-missing-to-refs')?.addEventListener('click', () => {
            if (this.state.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAttachMissingFilesToRefs', {
                    paths: this.state.lastMissingFiles,
                    autoResend: false
                });
            }
        });
        el('btn-ai-chat-attach-missing-and-resend')?.addEventListener('click', () => {
            if (this.state.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAttachMissingFilesToRefs', {
                    paths: this.state.lastMissingFiles,
                    autoResend: true
                });
            }
        });
        el('btn-ai-chat-add-missing-files')?.addEventListener('click', () => {
            if (this.state.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAddMissingFilesToExport', {
                    paths: this.state.lastMissingFiles,
                    autoRunExport: false
                });
            }
        });
        el('btn-ai-chat-add-missing-and-switch')?.addEventListener('click', () => {
            if (this.state.lastMissingFiles.length > 0) {
                bridge.postMessage('aiChatAddMissingFilesToExport', {
                    paths: this.state.lastMissingFiles,
                    autoRunExport: true
                });
            }
        });
        el('btn-ai-chat-apply-continue')?.addEventListener('click', () => {
            this.onApplyContinue?.();
        });
    }

    showError(message) {
        const banner = el('ai-chat-error-banner');
        if (!banner) return;
        banner.textContent = message;
        banner.hidden = false;
    }

    hideError() {
        const banner = el('ai-chat-error-banner');
        if (banner) {
            banner.textContent = '';
            banner.hidden = true;
        }
    }

    renderMissingFiles(missingFiles) {
        this.state.lastMissingFiles = Array.isArray(missingFiles) ? missingFiles : [];
        const missingBanner = el('ai-chat-missing-files-banner');
        const missingText = el('ai-chat-missing-files-text');
        if (!missingBanner || !missingText) return;
        if (this.state.lastMissingFiles.length > 0) {
            missingText.textContent = `Detected ${this.state.lastMissingFiles.length} missing file path(s) requested by the LLM.`;
            missingBanner.hidden = false;
        } else {
            missingBanner.hidden = true;
        }
    }

    renderPhaseMarker(isPatch, phaseMarker) {
        const phaseBanner = el('ai-chat-phase-banner');
        const phaseText = el('ai-chat-phase-text');
        if (!phaseBanner || !phaseText) return;
        if (isPatch && phaseMarker?.hasNext) {
            phaseText.textContent = `Multi-phase patch detected: Phase ${phaseMarker.current} / ${phaseMarker.total}.`;
            phaseBanner.hidden = false;
        } else {
            phaseBanner.hidden = true;
        }
    }

    hidePhaseBanner() {
        const phaseBanner = el('ai-chat-phase-banner');
        if (phaseBanner) phaseBanner.hidden = true;
    }

    clearAll() {
        this.hideError();
        this.renderMissingFiles([]);
        this.hidePhaseBanner();
    }
}
