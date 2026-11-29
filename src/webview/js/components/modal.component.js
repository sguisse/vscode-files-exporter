import { state } from '../core/state.manager.js';
import { PopupModalUtils } from './popup-modal-utils.js';

export const ModalComponent = {
    triggerGuardrailValidationFlow(pathsArray, onSuccess, onCancel) {
        let outUserHome = false;
        let homeRootBare = false;
        const rawHome = String(state.osHome || '').replace(/^['"]|['"]$/g, '').trim().toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
        const normalizedHome = rawHome || '/users/mac-sguiss21';

        pathsArray.forEach(p => {
            const clean = p.replace(/^['"]|['"]$/g, '').trim().toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
            if (!clean) return;
            if (!clean.startsWith(normalizedHome)) outUserHome = true;
            if (clean === normalizedHome) homeRootBare = true;
        });

        if (!outUserHome && !homeRootBare) {
            onSuccess();
            return;
        }

        const backdrop = document.createElement('div');
        backdrop.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 999999; display: flex; align-items: center; justify-content: center;';
        backdrop.innerHTML = `<div style="background: var(--panel-view-background); padding: 20px; border-radius: 6px; border: 1px solid var(--vscode-panel-border); min-width: 450px; min-height: 160px; box-sizing: border-box;">
            <div style="font-weight:600; color:#ffc107; margin-bottom:12px;">⚠️ Performance & Scope Warning</div>
            <div style="margin-bottom:20px; font-size:12px;">Paths outside the user home directory or at the home root were detected. Proceed with export?</div>
            <div style="display:flex; gap:10px; justify-content:flex-end; margin-top: auto;">
                <vscode-button id="btn-guardrail-proceed" appearance="primary">Proceed Anyway</vscode-button>
                <vscode-button id="btn-guardrail-cancel" appearance="secondary">Cancel Run</vscode-button>
            </div>
        </div>`;
        document.body.appendChild(backdrop);

        if (backdrop.firstElementChild) {
            PopupModalUtils.makeResizable(backdrop.firstElementChild);
        }

        const closeGuardrail = () => {
            if (backdrop.parentElement) document.body.removeChild(backdrop);
            window.removeEventListener('keydown', handleEsc);
        };

        const handleEsc = (e) => {
            if (e.key === 'Escape') {
                closeGuardrail();
                onCancel();
            }
        };
        window.addEventListener('keydown', handleEsc);

        document.getElementById('btn-guardrail-cancel')?.addEventListener('click', () => {
            closeGuardrail();
            onCancel();
        });
        document.getElementById('btn-guardrail-proceed')?.addEventListener('click', () => {
            closeGuardrail();
            onSuccess();
        });
    },

    triggerValidationErrorModal(errorText) {
        const backdrop = document.createElement('div');
        backdrop.style.cssText = 'position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.5); z-index: 999999; display: flex; align-items: center; justify-content: center;';
        backdrop.innerHTML = `<div style="background: var(--vscode-editor-background, #1e1e1e); padding: 20px; border-radius: 6px; border: 1px solid var(--vscode-panel-border); min-width: 400px; min-height: 140px; box-sizing: border-box;">
            <div style="font-weight:600; color:#f44336; margin-bottom:12px;">🛑 Validation Failure</div>
            <div style="margin-bottom:20px; font-size:12px;">${errorText}</div>
            <div style="display:flex; justify-content:flex-end; margin-top: auto;"><vscode-button id="btn-validation-error-close" appearance="primary">Close</vscode-button></div>
        </div>`;
        document.body.appendChild(backdrop);

        if (backdrop.firstElementChild) {
            PopupModalUtils.makeResizable(backdrop.firstElementChild);
        }

        const closeError = () => {
            if (backdrop.parentElement) document.body.removeChild(backdrop);
            window.removeEventListener('keydown', handleEsc);
        };

        const handleEsc = (e) => {
            if (e.key === 'Escape') {
                closeError();
            }
        };
        window.addEventListener('keydown', handleEsc);

        document.getElementById('btn-validation-error-close')?.addEventListener('click', closeError);
    }
};