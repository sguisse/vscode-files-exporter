import { bridge } from '../core/vscode.bridge.js';
import { PopupModalUtils } from './popup-modal-utils.js';

export const ErrorFilesModalComponent = {
    render() {
        if (document.getElementById('error-files-modal-dialog')) return;

        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.id = 'error-files-modal-dialog';
        dialog.className = 'vfe-modal';
        dialog.setAttribute('aria-labelledby', 'error-files-modal-title');
        dialog.style.cssText = 'width: 600px; min-height: 480px; display: flex; flex-direction: column; gap: 12px; box-sizing: border-box;';

        dialog.innerHTML = `
            <div id="error-files-modal-title" style="font-weight: 600; color: var(--vscode-textLink-foreground, #00bcd4); font-size: 14px; border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px;">⚠️ Error files identification</div>

            <div>
                <label for="error-stack-type" style="display: block; margin-bottom: 4px; font-size: 12px; font-weight: 500;">Stack Type / Engine Runtime Selection:</label>
                <div style="display: flex; gap: 15px; align-items: center; width: 100%;">
                    <vscode-dropdown id="error-stack-type" style="flex-grow: 1;">
                        <vscode-option value="Java">Java</vscode-option>
                        <vscode-option value="Browser console">Browser console</vscode-option>
                        <vscode-option value="python">Python</vscode-option>
                    </vscode-dropdown>
                    <vscode-checkbox id="error-include-out-workspace" style="flex-shrink: 0;">Include out workspace files</vscode-checkbox>
                </div>
            </div>

            <div>
                <label for="error-stack-content" style="display: block; margin-bottom: 4px; font-size: 12px; font-weight: 500;">Stack Trace Context Input logs:</label>
                <vscode-text-area id="error-stack-content" rows="6" style="width: 100%;" resize="vertical" placeholder="Logs matching standard engine dumps..."></vscode-text-area>
            </div>

            <div style="display: flex; justify-content: flex-start;">
                <button id="btn-error-analyze" class="btn-run-custom" style="padding: 6px 16px; font-size: 12px; height: auto;">🔍 Analyze Stack Trace</button>
            </div>

            <div>
                <label for="error-analysis-result" style="display: block; margin-bottom: 4px; font-size: 12px; font-weight: 500;">Identified Target Sources Paths Result Matrix:</label>
                <div style="display: flex; flex-direction: row; align-items: flex-start; gap: 8px; width: 100%; box-sizing: border-box;">
                    <vscode-text-area id="error-analysis-result" rows="4" style="flex: 1; min-width: 0;" resize="vertical" placeholder="Discovered matching workspace paths files lists..."></vscode-text-area>
                    <div style="flex-shrink: 0; display: flex; align-items: flex-start; justify-content: center; padding-top: 2px;">
                        <vscode-button id="btn-copy-error-result" appearance="icon" class="tooltip-right icon-btn" aria-label="Copy result paths to clipboard" data-tooltip="Copy result paths to clipboard">
                            <span class="codicon codicon-copy"></span>
                        </vscode-button>
                    </div>
                </div>
            </div>

            <div style="display: flex; gap: 10px; justify-content: flex-end; border-top: 1px solid var(--vscode-panel-border); padding-top: 10px; margin-top: auto;">
                <vscode-button id="btn-error-add" appearance="primary">Add Paths</vscode-button>
                <vscode-button id="btn-error-cancel" appearance="secondary">Cancel</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);
        dialog.showModal();

        this.initListeners(dialog, previouslyFocused);
    },

    async initListeners(dialog, previouslyFocused) {
        const contentTextArea = dialog.querySelector('#error-stack-content');
        const resultTextArea = dialog.querySelector('#error-analysis-result');
        const stackTypeCombo = dialog.querySelector('#error-stack-type');
        const includeOutCb = dialog.querySelector('#error-include-out-workspace');
        const analyzeBtn = dialog.querySelector('#btn-error-analyze');
        const copyResultBtn = dialog.querySelector('#btn-copy-error-result');
        const addBtn = dialog.querySelector('#btn-error-add');
        const cancelBtn = dialog.querySelector('#btn-error-cancel');

        try {
            const clipboardText = await navigator.clipboard.readText();
            if (clipboardText && contentTextArea) {
                contentTextArea.value = clipboardText;
            }
        } catch (err) {
            console.warn("Clipboard read operations bypassed via layout definitions:", err);
        }

        const closePopup = () => {
            if (dialog.open) dialog.close();
            if (dialog.parentElement) dialog.parentElement.removeChild(dialog);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                previouslyFocused.focus();
            }
        };

        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            closePopup();
        });

        cancelBtn?.addEventListener('click', closePopup);

        analyzeBtn?.addEventListener('click', () => {
            if (analyzeBtn.innerHTML.includes('spin-anim')) return;

            const stackType = stackTypeCombo?.value || 'Java';
            const content = contentTextArea?.value || '';
            const includeOutWorkspace = !!includeOutCb?.checked;
            if (!content.trim()) return;

            analyzeBtn.innerHTML = '<span class="codicon codicon-sync spin-anim"></span> ANALYZING... <span id="btn-kill-analysis" title="Kill active analysis process immediately" style="margin-left: 12px; background: #b71c1c; color: #ffffff; padding: 2px 6px; border-radius: 3px; font-size: 11px; display: inline-flex; align-items: center; font-weight: bold; box-shadow: 0 1px 3px rgba(0,0,0,0.4); cursor: pointer !important;">🛑 KILL</span>';

            setTimeout(() => {
                dialog.querySelector('#btn-kill-analysis')?.addEventListener('click', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    bridge.postMessage('killErrorAnalysis');
                });
            }, 20);

            bridge.postMessage('analyzeErrorStack', { stackType, content, includeOutWorkspace });
        });

        copyResultBtn?.addEventListener('click', () => {
            const pathsContent = resultTextArea?.value || '';
            if (pathsContent.trim()) {
                navigator.clipboard.writeText(pathsContent.trim()).then(() => {
                    bridge.postMessage('showNotification', { type: 'info', text: 'Identified paths successfully copied to clipboard.' });
                });
            }
        });

        addBtn?.addEventListener('click', () => {
            const targetPaths = resultTextArea?.value || '';
            const pathListEl = document.getElementById('pathList');
            if (targetPaths.trim() && pathListEl) {
                const existingText = pathListEl.value.trim();
                pathListEl.value = existingText ? `${existingText}\n${targetPaths.trim()}` : targetPaths.trim();
                pathListEl.dispatchEvent(new Event('input', { bubbles: true }));
                pathListEl.dispatchEvent(new Event('change', { bubbles: true }));
            }
            closePopup();
        });

        window.handleErrorAnalysisResponse = (paths) => {
            if (analyzeBtn) {
                analyzeBtn.innerHTML = '🔍 Analyze Stack Trace';
            }
            if (resultTextArea) {
                resultTextArea.value = (paths || []).join('\n');
                resultTextArea.dispatchEvent(new Event('input', { bubbles: true }));
            }
        };
    }
};