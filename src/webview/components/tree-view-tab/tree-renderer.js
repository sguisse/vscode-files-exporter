import { escapeHtml, escapeAttr } from '../../js/core/dom-safe.js';
import { ONE_MB_BYTES, formatSize, getFolderStatsRecursively } from './tree-builders.js';

export function renderTreeHTML(node, { isRoot = false, isReadOnlyExcluded = false, viewMode = 'standard', sortBy = 'name', sortDir = 'asc' } = {}) {
    if (node.type === 'file') {
        const fullName = node.extension && node.extension !== 'no_ext' ? `${node.name}.${node.extension}` : node.name;
        const safeFullName = escapeHtml(fullName);
        const safeDataName = escapeAttr(fullName.toLowerCase());
        const safePathAttr = escapeAttr(node.absolute_path || '');
        const sizeBytes = Number(node.size_bytes) || 0;
        const isSizeRejected = isReadOnlyExcluded && node.reason === 'size';
        const isLargeFile = sizeBytes >= ONE_MB_BYTES;

        let fileColor = 'var(--vscode-textLink-foreground)';
        let sizeColor = 'var(--vscode-descriptionForeground)';
        if (isSizeRejected) {
            fileColor = 'var(--vscode-editorWarning-foreground, #ffc107)';
            sizeColor = 'var(--vscode-editorWarning-foreground, #ffc107)';
        } else if (isLargeFile) {
            fileColor = 'var(--vscode-errorForeground, #f44336)';
            sizeColor = 'var(--vscode-errorForeground, #f44336)';
        }

        const fileSizeLabel = formatSize(sizeBytes);
        const excludeFileTooltip = viewMode === 'extension'
            ? escapeAttr(`Exclude this file : ${fullName}`)
            : 'Exclude file path';

        const controlsHtml = isReadOnlyExcluded
            ? ''
            : `<input type="checkbox" class="tree-cb file-cb" data-path="${safePathAttr}" aria-label="Select ${safeFullName}">
               <vscode-button appearance="icon" class="btn-tree-exclude tooltip-right" aria-label="${excludeFileTooltip}" data-tooltip="${excludeFileTooltip}" data-path="${safePathAttr}" style="height: 18px; width: 18px; margin-right: 4px;">🚫</vscode-button>`;

        return `<div class="tree-item file-item" data-name="${safeDataName}">
                    ${controlsHtml}
                    <span class="tree-icon">📄</span>
                    <span class="tree-name file-name" style="color: ${fileColor}; cursor: pointer; text-decoration: underline; font-family: inherit; font-size: inherit;" data-path="${safePathAttr}"
                        data-tooltip="${isSizeRejected ? 'Excluded due to max file size limit — click to open in VS Code' : 'Open file here, in VS Code'}">${safeFullName}</span>
                    <span class="tree-file-size" style="margin-left: 6px; color: ${sizeColor}; font-size: 11px;">(${fileSizeLabel})</span>
                    <vscode-button appearance="icon" class="btn-tree-finder tooltip-right" aria-label="Reveal ${safeFullName} in OS Explorer" data-tooltip="Reveal file in OS Explorer" data-path="${safePathAttr}" style="height: 18px; width: 18px; margin-left: 8px;"><span class="codicon codicon-folder-opened"></span></vscode-button>
                </div>`;
    }

    let childrenHTML = '';
    if (node.children) {
        const dirMult = sortDir === 'asc' ? 1 : -1;
        const sortedKeys = Object.keys(node.children).sort((a, b) => {
            const childA = node.children[a];
            const childB = node.children[b];
            if (childA.groupOrder !== undefined && childB.groupOrder !== undefined) {
                return childA.groupOrder - childB.groupOrder;
            }
            if (childA.type === 'directory' && childB.type !== 'directory') return -1;
            if (childA.type !== 'directory' && childB.type === 'directory') return 1;

            if (sortBy === 'size') {
                const sizeA = childA.type === 'directory'
                    ? getFolderStatsRecursively(childA).sizeBytes
                    : (Number(childA.size_bytes) || 0);
                const sizeB = childB.type === 'directory'
                    ? getFolderStatsRecursively(childB).sizeBytes
                    : (Number(childB.size_bytes) || 0);
                if (sizeA !== sizeB) {
                    return dirMult * (sizeA - sizeB);
                }
            }
            return dirMult * a.localeCompare(b);
        });
        for (const key of sortedKeys) {
            childrenHTML += renderTreeHTML(node.children[key], {
                isRoot: false,
                isReadOnlyExcluded,
                viewMode,
                sortBy,
                sortDir
            });
        }
    }

    const expandedClass = isRoot ? 'expanded' : '';
    const isExtensionModeFolder = viewMode === 'extension';
    const isSyntheticFolder = isExtensionModeFolder || !!node.synthetic;
    const safeFolderName = escapeHtml(node.name || '');
    const safeFolderDataName = escapeAttr((node.name || '').toLowerCase());
    const safeFolderPathAttr = escapeAttr(node.absolute_path || '');
    const folderStats = getFolderStatsRecursively(node);
    const folderStatsHtml = `(<strong>${folderStats.count}</strong> / ${formatSize(folderStats.sizeBytes)})`;

    const finderBtnHTML = isSyntheticFolder
        ? ''
        : `<vscode-button appearance="icon" class="btn-tree-finder tooltip-right" aria-label="Reveal folder ${safeFolderName} in OS Explorer" data-tooltip="Reveal folder in OS Explorer" data-path="${safeFolderPathAttr}" style="height: 18px; width: 18px; margin-left: 8px;"><span class="codicon codicon-folder-opened"></span></vscode-button>`;

    let excludeFolderTooltip = 'Exclude folder path';
    if (isExtensionModeFolder) {
        excludeFolderTooltip = isRoot ? 'Exclude All sub extensions' : escapeAttr(`Exclude this extension : ${node.name}`);
    } else if (node.synthetic) {
        excludeFolderTooltip = isRoot ? 'Exclude all files' : 'Exclude files in this size group';
    }

    const folderControlsHtml = isReadOnlyExcluded
        ? ''
        : `<input type="checkbox" class="tree-cb folder-cb" aria-label="Select folder ${safeFolderName}">
           <vscode-button appearance="icon" class="btn-tree-exclude tooltip-right" aria-label="${excludeFolderTooltip}" data-tooltip="${excludeFolderTooltip}" data-path="${safeFolderPathAttr}" style="height: 18px; width: 18px; margin-right: 4px;">🚫</vscode-button>`;

    return `
        <div class="tree-folder ${expandedClass}" data-name="${safeFolderDataName}">
            <div class="tree-folder-header">
                <span class="tree-toggle">▶</span>
                ${folderControlsHtml}
                <span class="tree-icon">📁</span>
                <span class="tree-name folder-name" data-path="${safeFolderPathAttr}" style="cursor: pointer; font-family: inherit; font-size: inherit;" data-tooltip="${isSyntheticFolder ? 'Expand or collapse group' : 'Reveal folder in VS Code Explorer'}">${safeFolderName}</span>
                <span class="tree-folder-stats" style="margin-left: 6px; color: var(--vscode-descriptionForeground); font-size: 11px;">${folderStatsHtml}</span>
                ${finderBtnHTML}
            </div>
            <div class="tree-children">
                ${childrenHTML}
            </div>
        </div>
    `;
}