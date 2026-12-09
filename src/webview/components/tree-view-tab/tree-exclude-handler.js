import { bridge } from '../../js/core/vscode.bridge.js';
import { PopupExtensionConflict } from '../../js/components/popup-extension-conflict.js';
import { escapeRegexSegment, buildExclusionRegex } from './tree-builders.js';

function handleStandardModeExclude(btn, rawPath, isFolder, { treeManifest, getMaxParentExclusionLevel }) {
    const excPathsEl = document.getElementById('excPaths');
    if (!excPathsEl) return;

    let regex = buildExclusionRegex(rawPath, isFolder, treeManifest, getMaxParentExclusionLevel());
    if (!regex && isFolder) {
        const folderHeader = btn.closest('.tree-folder-header');
        const folderName = folderHeader?.querySelector('.folder-name')?.innerText?.trim() || '';
        if (folderName) {
            regex = `.*/${escapeRegexSegment(folderName)}(?:/.*)?$`;
        }
    }
    if (!regex) return;

    const existingLines = excPathsEl.value.split('\n').map((l) => l.trim());
    if (!existingLines.includes(regex)) {
        excPathsEl.value = (excPathsEl.value ? `${excPathsEl.value}\n` : '') + regex;
        excPathsEl.dispatchEvent(new Event('input', { bubbles: true }));
        excPathsEl.dispatchEvent(new Event('change', { bubbles: true }));
        bridge.postMessage('showNotification', {
            type: 'info',
            text: `Added relative pattern "${regex}" to Exclude Paths.`
        });
    } else {
        bridge.postMessage('showNotification', {
            type: 'info',
            text: `Regex "${regex}" already exists in Exclude Paths. Action ignored.`
        });
    }
}

function handleExtensionModeExclude(btn, rawPath, isFolder, context) {
    if (!isFolder) {
        handleStandardModeExclude(btn, rawPath, false, context);
        return;
    }

    const excExtsEl = document.getElementById('excExts');
    const incExtsEl = document.getElementById('incExts');
    if (!excExtsEl || !incExtsEl) return;

    const extsToExclude = new Set();
    const header = btn.closest('.tree-folder-header');
    const folderName = header?.querySelector('.folder-name')?.innerText.trim();

    if (folderName === 'Workspace grouped by Extension') {
        const extFolders = btn.closest('.tree-folder').querySelectorAll(':scope > .tree-children > .tree-folder > .tree-folder-header .folder-name');
        extFolders.forEach(el => {
            const ext = el.innerText.trim();
            if (ext) extsToExclude.add(ext);
        });
    } else if (folderName) {
        extsToExclude.add(folderName);
    }

    const conflicts = [];
    const conflictPatterns = [];
    const readyPatterns = [];

    extsToExclude.forEach(ext => {
        const pattern = ext === 'no_ext' ? '^[^.]+$' : `.*\\.${escapeRegexSegment(ext)}$`;
        const isIncluded = incExtsEl.value.split('\n').includes(pattern);

        if (isIncluded) {
            conflicts.push(ext);
            conflictPatterns.push(pattern);
        } else if (!excExtsEl.value.includes(pattern)) {
            readyPatterns.push(pattern);
        }
    });

    const executeAdd = (patterns) => {
        let addedCount = 0;
        patterns.forEach(p => {
            if (!excExtsEl.value.includes(p)) {
                excExtsEl.value = (excExtsEl.value ? `${excExtsEl.value}\n` : '') + p;
                addedCount++;
            }
        });
        if (addedCount > 0) {
            excExtsEl.dispatchEvent(new Event('input', { bubbles: true }));
            excExtsEl.dispatchEvent(new Event('change', { bubbles: true }));
            bridge.postMessage('showNotification', { type: 'info', text: `Added ${addedCount} extension pattern(s) to Exclude Exts.` });
        }
    };

    const executeRemove = (element, patterns) => {
        const lines = element.value.split('\n').map(l => l.trim()).filter(l => !patterns.includes(l));
        element.value = lines.join('\n');
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    };

    if (conflicts.length > 0) {
        PopupExtensionConflict.show(
            conflicts,
            'Include Exts',
            'Exclude Exts',
            () => {
                executeRemove(incExtsEl, conflictPatterns);
                executeAdd([...conflictPatterns, ...readyPatterns]);
            },
            () => {
                executeAdd([...conflictPatterns, ...readyPatterns]);
            },
            () => {
                if (readyPatterns.length > 0) executeAdd(readyPatterns);
            }
        );
    } else {
        executeAdd(readyPatterns);
    }
}

export function bindExcludeHandlers({ viewMode, treeManifest, getMaxParentExclusionLevel }) {
    const toggleBtn = document.getElementById('btnTreeToggleMode');
    const isExtensionMode = toggleBtn
        ? toggleBtn.getAttribute('data-mode') === 'extension'
        : viewMode === 'extension';

    document.querySelectorAll('.btn-tree-exclude').forEach(btn => {
        btn.replaceWith(btn.cloneNode(true));
    });

    const context = { treeManifest, getMaxParentExclusionLevel };

    document.querySelectorAll('.btn-tree-exclude').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();

            const rawPath = btn.getAttribute('data-path');
            const isFolder = btn.closest('.tree-folder-header') !== null;
            const currentModeIsExtension = toggleBtn ? toggleBtn.getAttribute('data-mode') === 'extension' : isExtensionMode;

            if (currentModeIsExtension) {
                handleExtensionModeExclude(btn, rawPath, isFolder, context);
            } else if (viewMode === 'size' && isFolder && !rawPath) {
                const excPathsEl = document.getElementById('excPaths');
                if (!excPathsEl) return;
                const existing = new Set(excPathsEl.value.split('\n').map(line => line.trim()));
                const patterns = Array.from(btn.closest('.tree-folder').querySelectorAll('.file-cb'))
                    .map(cb => buildExclusionRegex(cb.getAttribute('data-path'), false, treeManifest, getMaxParentExclusionLevel()))
                    .filter(pattern => pattern && !existing.has(pattern));
                const added = [...new Set(patterns)];
                if (added.length) {
                    excPathsEl.value = [excPathsEl.value, ...added].filter(Boolean).join('\n');
                    excPathsEl.dispatchEvent(new Event('input', { bubbles: true }));
                    excPathsEl.dispatchEvent(new Event('change', { bubbles: true }));
                    bridge.postMessage('showNotification', { type: 'info', text: `Added ${added.length} file pattern(s) to Exclude Paths.` });
                }
            } else {
                handleStandardModeExclude(btn, rawPath, isFolder, context);
            }
        });
    });
}