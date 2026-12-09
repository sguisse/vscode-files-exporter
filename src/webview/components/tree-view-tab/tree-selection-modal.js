import { bridge } from '../../js/core/vscode.bridge.js';

export function updateParentCheckboxes(childCb) {
    let parentFolder = childCb.closest('.tree-children')?.closest('.tree-folder');
    while (parentFolder) {
        const parentCb = parentFolder.querySelector(':scope > .tree-folder-header .tree-cb');
        if (!parentCb) break;

        const immediateChildrenCbs = Array.from(parentFolder.querySelectorAll(
            ':scope > .tree-children > .tree-folder > .tree-folder-header .tree-cb, :scope > .tree-children > .tree-item .tree-cb'
        ));

        const total = immediateChildrenCbs.length;
        const checked = immediateChildrenCbs.filter(c => c.checked && !c.classList.contains('is-indeterminate')).length;
        const indeterminate = immediateChildrenCbs.filter(c => c.indeterminate || c.classList.contains('is-indeterminate')).length;
        const unchecked = total - checked - indeterminate;

        if (checked === total && indeterminate === 0) {
            parentCb.checked = true;
            parentCb.indeterminate = false;
            parentCb.classList.remove('is-indeterminate');
        } else if (unchecked === total && indeterminate === 0) {
            parentCb.checked = false;
            parentCb.indeterminate = false;
            parentCb.classList.remove('is-indeterminate');
        } else {
            parentCb.checked = false;
            parentCb.indeterminate = true;
            parentCb.classList.add('is-indeterminate');
        }

        parentFolder = parentFolder.parentElement?.closest('.tree-folder');
    }
}

export function executeExportSelection(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const selectedFiles = [];
    container.querySelectorAll('.file-cb').forEach(cb => {
        if (cb.checked) {
            const fp = cb.getAttribute('data-path');
            if (fp && !selectedFiles.includes(fp)) {
                selectedFiles.push(fp);
            }
        }
    });

    if (selectedFiles.length === 0) {
        bridge.postMessage('showNotification', { type: 'warn', text: 'No files selected in Tree View.' });
        return;
    }

    const previouslyFocused = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'vfe-modal';
    dialog.setAttribute('aria-labelledby', 'tree-capture-modal-title');
    dialog.style.cssText = 'min-width: 380px; box-sizing: border-box;';

    dialog.innerHTML = `
        <div id="tree-capture-modal-title" style="font-weight: 600; margin-bottom: 8px; font-size: 13px; color: var(--vscode-textLink-foreground, #00bcd4);">📤 Capture Tree Selection</div>
        <div style="font-size: 12px; margin-bottom: 16px; line-height: 1.5;">Apply <strong>${selectedFiles.length}</strong> selected file(s) from the manifest to <strong>Source Paths</strong>:</div>
        <div style="display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap;">
            <vscode-button id="btn-export-replace" appearance="primary">Replace Source Paths</vscode-button>
            <vscode-button id="btn-export-append" appearance="secondary">Append to Source Paths</vscode-button>
            <vscode-button id="btn-export-cancel" appearance="secondary">Cancel</vscode-button>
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

    const applySelection = (replaceExisting) => {
        const pathListEl = document.getElementById('pathList');
        if (pathListEl) {
            const existing = replaceExisting
                ? []
                : pathListEl.value.split('\n').map(p => p.trim()).filter(Boolean);
            const merged = Array.from(new Set([...existing, ...selectedFiles]));
            pathListEl.value = merged.join('\n');
            pathListEl.dispatchEvent(new Event('input', { bubbles: true }));
            pathListEl.dispatchEvent(new Event('change', { bubbles: true }));
            bridge.postMessage('syncPaths', { paths: merged });
        }
        bridge.postMessage('showNotification', {
            type: 'info',
            text: replaceExisting
                ? `Replaced Source Paths with ${selectedFiles.length} selected file(s).`
                : `Appended ${selectedFiles.length} selected file(s) to Source Paths.`
        });
        closeModal();
    };

    dialog.addEventListener('cancel', (e) => {
        e.preventDefault();
        closeModal();
    });
    dialog.querySelector('#btn-export-cancel')?.addEventListener('click', closeModal);
    dialog.querySelector('#btn-export-replace')?.addEventListener('click', () => applySelection(true));
    dialog.querySelector('#btn-export-append')?.addEventListener('click', () => applySelection(false));

    dialog.showModal();
}