import { escapeHtml } from '../core/dom-safe.js';

export const PopupExtensionConflict = {
    show(extensions, conflictSource, targetFieldName, onMove, onAdd, onCancel) {
        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.className = 'vfe-modal';
        dialog.setAttribute('aria-labelledby', 'ext-conflict-modal-title');
        dialog.style.cssText = 'min-width: 400px; max-width: 500px; box-sizing: border-box;';

        const extList = extensions
            .map(e => `<code>${e === 'no_ext' ? 'No Extension' : '.' + escapeHtml(e)}</code>`)
            .join(', ');

        dialog.innerHTML = `
            <div id="ext-conflict-modal-title" style="font-weight: 600; margin-bottom: 8px; font-size: 13px; color: var(--vscode-editorWarning-foreground, #cca700);">⚠️ Extension List Conflict</div>
            <div style="font-size: 12px; margin-bottom: 16px; line-height: 1.5;">
                The extension(s) ${extList} already exist in "<strong>${escapeHtml(conflictSource)}</strong>".<br/><br/>
                Do you want to <strong>Move</strong> them to "<strong>${escapeHtml(targetFieldName)}</strong>", <strong>Add</strong> them to both lists, or <strong>Cancel</strong>?
            </div>
            <div style="display: flex; gap: 8px; justify-content: flex-end;">
                <vscode-button id="btn-conflict-move" appearance="primary">Move</vscode-button>
                <vscode-button id="btn-conflict-add" appearance="secondary">Add Anyway</vscode-button>
                <vscode-button id="btn-conflict-cancel" appearance="secondary">Cancel</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);

        const closeModal = () => {
            if (dialog.open) dialog.close();
            if (dialog.parentElement) dialog.parentElement.removeChild(dialog);
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
                previouslyFocused.focus();
            }
        };

        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            closeModal();
            if (onCancel) onCancel();
        });

        dialog.querySelector('#btn-conflict-move')?.addEventListener('click', () => { closeModal(); onMove(); });
        dialog.querySelector('#btn-conflict-add')?.addEventListener('click', () => { closeModal(); onAdd(); });
        dialog.querySelector('#btn-conflict-cancel')?.addEventListener('click', () => { closeModal(); if (onCancel) onCancel(); });

        dialog.showModal();
    }
};