import { state } from '../core/state.manager.js';
import { escapeHtml } from '../core/dom-safe.js';
import { PopupModalUtils } from './popup-modal-utils.js';

export const ModalComponent = {
    triggerGuardrailValidationFlow(pathsArray, onSuccess, onCancel) {
        let outUserHome = false;
        let homeRootBare = false;
        const rawHome = String(state.osHome || '').replace(/^['"]|['"]$/g, '').trim().toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
        const normalizedHome = rawHome || '';

        if (normalizedHome) {
            pathsArray.forEach(p => {
                const clean = p.replace(/^['"]|['"]$/g, '').trim().toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
                if (!clean) return;
                if (!clean.startsWith(normalizedHome)) outUserHome = true;
                if (clean === normalizedHome) homeRootBare = true;
            });
        }

        if (!outUserHome && !homeRootBare) {
            onSuccess();
            return;
        }

        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.className = 'vfe-modal';
        dialog.setAttribute('aria-labelledby', 'guardrail-modal-title');
        dialog.style.cssText = 'min-width: 450px; min-height: 160px; box-sizing: border-box;';

        dialog.innerHTML = `
            <div id="guardrail-modal-title" style="font-weight: 600; color: var(--vscode-editorWarning-foreground, #cca700); margin-bottom: 12px;">⚠️ Performance &amp; Scope Warning</div>
            <div style="margin-bottom: 20px; font-size: 12px; line-height: 1.5;">Paths outside the user home directory or at the home root were detected. Proceed with export?</div>
            <div style="display: flex; gap: 10px; justify-content: flex-end; margin-top: auto;">
                <vscode-button id="btn-guardrail-proceed" appearance="primary">Proceed Anyway</vscode-button>
                <vscode-button id="btn-guardrail-cancel" appearance="secondary">Cancel Run</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);

        const cleanup = () => {
            if (dialog.open) dialog.close();
            if (dialog.parentElement) dialog.parentElement.removeChild(dialog);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                previouslyFocused.focus();
            }
        };

        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            cleanup();
            onCancel();
        });

        dialog.querySelector('#btn-guardrail-cancel')?.addEventListener('click', () => {
            cleanup();
            onCancel();
        });

        dialog.querySelector('#btn-guardrail-proceed')?.addEventListener('click', () => {
            cleanup();
            onSuccess();
        });

        dialog.showModal();
    },

    triggerValidationErrorModal(errorText) {
        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.className = 'vfe-modal';
        dialog.setAttribute('aria-labelledby', 'validation-error-modal-title');
        dialog.style.cssText = 'min-width: 400px; min-height: 140px; box-sizing: border-box;';

        dialog.innerHTML = `
            <div id="validation-error-modal-title" style="font-weight: 600; color: var(--vscode-errorForeground, #f44336); margin-bottom: 12px;">🛑 Validation Failure</div>
            <div style="margin-bottom: 20px; font-size: 12px; line-height: 1.5;">${escapeHtml(errorText)}</div>
            <div style="display: flex; justify-content: flex-end; margin-top: auto;">
                <vscode-button id="btn-validation-error-close" appearance="primary">Close</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);

        const cleanup = () => {
            if (dialog.open) dialog.close();
            if (dialog.parentElement) dialog.parentElement.removeChild(dialog);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                previouslyFocused.focus();
            }
        };

        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            cleanup();
        });

        dialog.querySelector('#btn-validation-error-close')?.addEventListener('click', cleanup);
        dialog.showModal();
    }
};