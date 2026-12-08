import { bridge } from '../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../js/core/dom-safe.js';
import { PopupExtensionConflict } from '../js/components/popup-extension-conflict.js';

const ONE_MB_BYTES = 1024 * 1024;
const SIZE_GROUPS = [
    [5 * ONE_MB_BYTES, '>= 5 MB'],
    [ONE_MB_BYTES, '>= 1 MB'],
    ...[500, 400, 300, 200, 100, 80, 50, 25, 10].map(kb => [kb * 1024, `>= ${kb} KB`]),
    [0, '< 10 KB']
];

export class TreeViewTab {
    constructor() {
        this.containerId = 'view-tree-content';
        this.excludedContainerId = 'view-excluded-tree-content';
        this.searchId = 'treeSearchInput';
        this.cbRegexpId = 'cbTreeRegexp';
        this.clearSearchId = 'btnTreeClearSearch';
        this.expandId = 'btnTreeExpandAll';
        this.collapseId = 'btnTreeCollapseAll';
        this.toggleId = 'btnTreeToggleMode';
        this.exportBtnId = 'btnTreeExport';
        this.maxParentLevelId = 'treeMaxParentExclusionLevel';
        this.sortNameBtnId = 'btnTreeSortName';
        this.sortSizeBtnId = 'btnTreeSortSize';
        this.onFileClick = null;
        this.onFinderClick = null;
        this.actionsBound = false;
        this.treeManifest = null;
        this.excludedTreeManifest = null;
        this.viewMode = 'standard';
        this.activeSubTab = 'exported';
        this.sortBy = 'name';
        this.sortDir = 'asc';
    }

    getMaxParentExclusionLevel() {
        const el = document.getElementById(this.maxParentLevelId);
        if (!el) return 0;
        const parsed = parseInt(el.value, 10);
        if (Number.isNaN(parsed)) return 0;
        return Math.max(0, Math.min(10, parsed));
    }

    setMaxParentExclusionLevel(level) {
        const el = document.getElementById(this.maxParentLevelId);
        if (!el) return;
        const parsed = parseInt(level, 10);
        const clamped = Number.isNaN(parsed) ? 0 : Math.max(0, Math.min(10, parsed));
        el.value = String(clamped);
    }

    formatSize(bytes) {
        const safeBytes = Number(bytes) || 0;
        if (safeBytes >= ONE_MB_BYTES) {
            return `${(safeBytes / ONE_MB_BYTES).toFixed(2)} MB`;
        }
        const kb = safeBytes / 1024;
        return `${kb > 0 && kb < 0.1 ? '0.1' : kb.toFixed(1)} KB`;
    }

    getFolderStatsRecursively(node) {
        if (!node) return { count: 0, sizeBytes: 0 };
        if (node.type === 'file') {
            return { count: 1, sizeBytes: Number(node.size_bytes) || 0 };
        }
        if (!node.children) return { count: 0, sizeBytes: 0 };
        return Object.values(node.children).reduce(
            (acc, child) => {
                const childStats = this.getFolderStatsRecursively(child);
                acc.count += childStats.count;
                acc.sizeBytes += childStats.sizeBytes;
                return acc;
            },
            { count: 0, sizeBytes: 0 }
        );
    }

    updateSortButtonsUI() {
        const nameBtn = document.getElementById(this.sortNameBtnId);
        const sizeBtn = document.getElementById(this.sortSizeBtnId);
        if (nameBtn) {
            const isActive = this.sortBy === 'name';
            nameBtn.classList.toggle('active', isActive);
            const dirLabel = isActive ? this.sortDir.toUpperCase() : 'ASC';
            nameBtn.setAttribute('data-dir', isActive ? this.sortDir : 'asc');
            nameBtn.setAttribute('data-tooltip', `Sort folders and files by Name (${dirLabel})`);
        }
        if (sizeBtn) {
            const isActive = this.sortBy === 'size';
            sizeBtn.classList.toggle('active', isActive);
            const dirLabel = isActive ? this.sortDir.toUpperCase() : 'DESC';
            sizeBtn.setAttribute('data-dir', isActive ? this.sortDir : 'desc');
            sizeBtn.setAttribute('data-tooltip', `Sort folders and files by Size (${dirLabel})`);
        }
    }

    escapeRegexSegment(segment) {
        return String(segment || '').replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
    }

    buildExclusionRegex(rawPath, isFolder) {
        const cleanPath = String(rawPath || '').replace(/\\/g, '/').replace(/\/+$/, '');
        const root = (this.treeManifest?.absolute_path || '').replace(/\\/g, '/').replace(/\/+$/, '');
        const rel = (root && cleanPath.startsWith(root))
            ? cleanPath.slice(root.length).replace(/^\/+/, '')
            : cleanPath.replace(/^\/+/, '');

        const segments = rel.split('/').filter(Boolean);
        if (segments.length === 0) return '';

        // Folders always use the full relative path; MaxParent only shortens file patterns.
        const maxParents = this.getMaxParentExclusionLevel();
        const keepCount = isFolder ? segments.length : Math.min(segments.length, maxParents + 1);
        const selectedSegments = segments.slice(segments.length - keepCount);
        const escapedPath = selectedSegments.map((s) => this.escapeRegexSegment(s)).join('/');

        return isFolder
            ? `.*/${escapedPath}(?:/.*)?$`
            : `.*/${escapedPath}$`;
    }

    render(reportResults, onFileClick, onFinderClick) {
        this.onFileClick = onFileClick;
        this.onFinderClick = onFinderClick;
        this.treeManifest = reportResults?.tree_manifest?.root || null;
        this.excludedTreeManifest = reportResults?.excluded_tree_manifest?.root || null;

        const container = document.getElementById(this.containerId);
        if (container) {
            if (!this.treeManifest) {
                container.innerHTML = '<div style="padding: 10px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No exported tree manifest processed. Ensure Tree View setting is enabled.</div>';
            } else {
                const activeNode = this.getViewTree(this.treeManifest);
                container.innerHTML = this.renderTreeHTML(activeNode, true, false);
            }
        }

        const excludedContainer = document.getElementById(this.excludedContainerId);
        if (excludedContainer) {
            if (!this.excludedTreeManifest) {
                excludedContainer.innerHTML = '<div style="padding: 10px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No excluded paths recorded for this export.</div>';
            } else {
                const activeExcluded = this.getViewTree(this.excludedTreeManifest);
                excludedContainer.innerHTML = this.renderTreeHTML(activeExcluded, true, true);
            }
        }

        this.attachEvents();
        this.bindExcludeHandlers();
        this.updateSortButtonsUI();

        const searchInput = document.getElementById(this.searchId);
        if (searchInput && searchInput.value.trim() !== '') {
            this.filterTree();
        }
    }

    getViewTree(rootNode) {
        if (this.viewMode === 'extension') return this.buildExtensionTree(rootNode);
        if (this.viewMode === 'size') return this.buildSizeTree(rootNode);
        return rootNode;
    }

    buildSizeTree(rootNode) {
        const root = { name: 'Workspace grouped by Size', type: 'directory', children: {}, synthetic: true };
        const addToGroup = (node, label, order) => {
            if (!root.children[label]) {
                root.children[label] = { name: label, type: 'directory', children: {}, synthetic: true, groupOrder: order };
            }
            const name = node.type === 'file' && node.extension && node.extension !== 'no_ext'
                ? `${node.name}.${node.extension}` : node.name;
            const children = root.children[label].children;
            const key = children[name] ? `${name} (${node.absolute_path || ''})` : name;
            children[key] = node;
        };
        const traverse = (node, isRoot = false) => {
            if (node.type === 'file') {
                const index = SIZE_GROUPS.findIndex(([minimum]) => Math.max(0, Number(node.size_bytes) || 0) >= minimum);
                addToGroup(node, SIZE_GROUPS[index][1], index);
            } else if (node.children && Object.keys(node.children).length > 0) {
                Object.values(node.children).forEach(child => traverse(child));
            } else if (!isRoot) {
                addToGroup(node, 'Folders (size unavailable)', SIZE_GROUPS.length);
            }
        };
        traverse(rootNode, true);
        return root;
    }

    buildExtensionTree(rootNode) {
        const extRoot = { name: 'Workspace grouped by Extension', type: 'directory', children: {}, absolute_path: rootNode.absolute_path };

        const traverse = (node) => {
            if (node.type === 'file') {
                const ext = node.extension || 'no_ext';
                if (!extRoot.children[ext]) {
                    extRoot.children[ext] = { name: ext, type: 'directory', children: {}, absolute_path: '' };
                }
                const fullName = ext === 'no_ext' ? node.name : `${node.name}.${ext}`;
                const uniqueKey = extRoot.children[ext].children[fullName]
                    ? `${fullName} (${node.absolute_path || ''})`
                    : fullName;
                extRoot.children[ext].children[uniqueKey] = node;
            } else if (node.children) {
                Object.values(node.children).forEach(traverse);
            }
        };
        traverse(rootNode);
        return extRoot;
    }

    renderTreeHTML(node, isRoot = false, isReadOnlyExcluded = false) {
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

            const fileSizeLabel = this.formatSize(sizeBytes);
            const excludeFileTooltip = this.viewMode === 'extension'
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
            const dirMult = this.sortDir === 'asc' ? 1 : -1;
            const sortedKeys = Object.keys(node.children).sort((a, b) => {
                const childA = node.children[a];
                const childB = node.children[b];
                if (childA.groupOrder !== undefined && childB.groupOrder !== undefined) {
                    return childA.groupOrder - childB.groupOrder;
                }
                if (childA.type === 'directory' && childB.type !== 'directory') return -1;
                if (childA.type !== 'directory' && childB.type === 'directory') return 1;

                if (this.sortBy === 'size') {
                    const sizeA = childA.type === 'directory'
                        ? this.getFolderStatsRecursively(childA).sizeBytes
                        : (Number(childA.size_bytes) || 0);
                    const sizeB = childB.type === 'directory'
                        ? this.getFolderStatsRecursively(childB).sizeBytes
                        : (Number(childB.size_bytes) || 0);
                    if (sizeA !== sizeB) {
                        return dirMult * (sizeA - sizeB);
                    }
                }
                return dirMult * a.localeCompare(b);
            });
            for (const key of sortedKeys) {
                childrenHTML += this.renderTreeHTML(node.children[key], false, isReadOnlyExcluded);
            }
        }

        const expandedClass = isRoot ? 'expanded' : '';
        const isExtensionModeFolder = this.viewMode === 'extension';
        const isSyntheticFolder = isExtensionModeFolder || !!node.synthetic;
        const safeFolderName = escapeHtml(node.name || '');
        const safeFolderDataName = escapeAttr((node.name || '').toLowerCase());
        const safeFolderPathAttr = escapeAttr(node.absolute_path || '');
        const folderStats = this.getFolderStatsRecursively(node);
        const folderStatsHtml = `(<strong>${folderStats.count}</strong> / ${this.formatSize(folderStats.sizeBytes)})`;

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

    rerenderCurrentTrees() {
        this.render(
            {
                tree_manifest: this.treeManifest ? { root: this.treeManifest } : null,
                excluded_tree_manifest: this.excludedTreeManifest ? { root: this.excludedTreeManifest } : null
            },
            this.onFileClick,
            this.onFinderClick
        );
    }

    attachEvents() {
        const containers = [
            document.getElementById(this.containerId),
            document.getElementById(this.excludedContainerId)
        ].filter(Boolean);

        containers.forEach((container) => {
            container.querySelectorAll('.tree-toggle, .folder-name').forEach(el => {
                el.addEventListener('click', () => {
                    const folder = el.closest('.tree-folder');
                    folder.classList.toggle('expanded');
                    if (el.classList.contains('folder-name')) {
                        const fp = el.getAttribute('data-path');
                        if (fp) bridge.postMessage('revealInExplorer', { path: fp });
                    }
                });
            });

            container.querySelectorAll('.tree-name.file-name').forEach(item => {
                item.addEventListener('click', () => {
                    if (this.onFileClick) this.onFileClick(item.getAttribute('data-path'));
                });
            });

            container.querySelectorAll('.btn-tree-finder').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (this.onFinderClick) {
                        this.onFinderClick(btn.getAttribute('data-path'));
                    }
                });
            });

            container.querySelectorAll('.tree-cb').forEach(cb => {
                cb.addEventListener('change', (e) => {
                    const isChecked = e.target.checked;
                    const folder = e.target.closest('.tree-folder');
                    if (folder && e.target.classList.contains('folder-cb')) {
                        folder.querySelectorAll('.tree-children .tree-cb').forEach(childCb => {
                            childCb.checked = isChecked;
                            childCb.indeterminate = false;
                            childCb.classList.remove('is-indeterminate');
                        });
                    }
                    e.target.classList.remove('is-indeterminate');
                    this.updateParentCheckboxes(e.target);
                });
            });
        });

        if (!this.actionsBound) {
            const searchInput = document.getElementById(this.searchId);
            if (searchInput) {
                searchInput.replaceWith(searchInput.cloneNode(true));
                const newSearchInput = document.getElementById(this.searchId);
                newSearchInput.addEventListener('blur', () => this.filterTree());
                newSearchInput.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') this.filterTree();
                });
            }

            const cbRegexp = document.getElementById(this.cbRegexpId);
            if (cbRegexp) {
                cbRegexp.replaceWith(cbRegexp.cloneNode(true));
                document.getElementById(this.cbRegexpId).addEventListener('change', () => this.filterTree());
            }

            const clearSearchBtn = document.getElementById(this.clearSearchId);
            if (clearSearchBtn) {
                clearSearchBtn.replaceWith(clearSearchBtn.cloneNode(true));
                document.getElementById(this.clearSearchId).addEventListener('click', () => {
                    const input = document.getElementById(this.searchId);
                    if (input) input.value = '';
                    this.filterTree();
                });
            }

            const expandBtn = document.getElementById(this.expandId);
            if (expandBtn) {
                expandBtn.replaceWith(expandBtn.cloneNode(true));
                document.getElementById(this.expandId).addEventListener('click', () => this.setExpandAll(true));
            }

            const collapseBtn = document.getElementById(this.collapseId);
            if (collapseBtn) {
                collapseBtn.replaceWith(collapseBtn.cloneNode(true));
                document.getElementById(this.collapseId).addEventListener('click', () => this.setExpandAll(false));
            }

            const toggleBtn = document.getElementById(this.toggleId);
            if (toggleBtn) {
                toggleBtn.replaceWith(toggleBtn.cloneNode(true));
                const freshToggleBtn = document.getElementById(this.toggleId);
                freshToggleBtn.setAttribute('data-mode', this.viewMode);

                freshToggleBtn.addEventListener('click', () => {
                    this.viewMode = this.viewMode === 'standard' ? 'extension' : this.viewMode === 'extension' ? 'size' : 'standard';
                    freshToggleBtn.setAttribute('data-mode', this.viewMode);
                    const icon = this.viewMode === 'standard' ? 'list-flat' : this.viewMode === 'extension' ? 'file' : 'database';
                    freshToggleBtn.innerHTML = `<span class="codicon codicon-${icon}"></span>`;
                    freshToggleBtn.setAttribute('data-tooltip', `Tree view: ${this.viewMode} (click to change)`);
                    freshToggleBtn.setAttribute('aria-label', `Tree view: ${this.viewMode} (click to change)`);

                    this.rerenderCurrentTrees();
                });
            }

            const exportBtn = document.getElementById(this.exportBtnId);
            if (exportBtn) {
                exportBtn.replaceWith(exportBtn.cloneNode(true));
                document.getElementById(this.exportBtnId).addEventListener('click', () => this.executeExportSelection());
            }

            const maxLevelEl = document.getElementById(this.maxParentLevelId);
            if (maxLevelEl) {
                maxLevelEl.addEventListener('change', () => {
                    const clamped = this.getMaxParentExclusionLevel();
                    maxLevelEl.value = String(clamped);
                    bridge.postMessage('savePluginSettings', {
                        scope: 'workspace',
                        updates: { maxParentExclusionLevel: clamped },
                        silent: true
                    });
                });
            }

            const sortNameBtn = document.getElementById(this.sortNameBtnId);
            if (sortNameBtn) {
                sortNameBtn.replaceWith(sortNameBtn.cloneNode(true));
                document.getElementById(this.sortNameBtnId).addEventListener('click', () => {
                    if (this.sortBy === 'name') {
                        this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
                    } else {
                        this.sortBy = 'name';
                        this.sortDir = 'asc';
                    }
                    this.rerenderCurrentTrees();
                });
            }

            const sortSizeBtn = document.getElementById(this.sortSizeBtnId);
            if (sortSizeBtn) {
                sortSizeBtn.replaceWith(sortSizeBtn.cloneNode(true));
                document.getElementById(this.sortSizeBtnId).addEventListener('click', () => {
                    if (this.sortBy === 'size') {
                        this.sortDir = this.sortDir === 'desc' ? 'asc' : 'desc';
                    } else {
                        this.sortBy = 'size';
                        this.sortDir = 'desc';
                    }
                    this.rerenderCurrentTrees();
                });
            }

            document.getElementById('tab-tree-exported')?.addEventListener('click', () => {
                this.activeSubTab = 'exported';
                this.filterTree();
            });
            document.getElementById('tab-tree-excluded')?.addEventListener('click', () => {
                this.activeSubTab = 'excluded';
                this.filterTree();
            });

            this.actionsBound = true;
        }
    }

    updateParentCheckboxes(childCb) {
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

    executeExportSelection() {
        const container = document.getElementById(this.containerId);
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

    filterTree() {
        const searchInput = document.getElementById(this.searchId);
        const cbRegexp = document.getElementById(this.cbRegexpId);
        const targetId = this.activeSubTab === 'excluded' ? this.excludedContainerId : this.containerId;
        const container = document.getElementById(targetId);
        if (!container || !searchInput) return;

        const query = searchInput.value.trim();
        const useRegexp = cbRegexp && cbRegexp.checked;

        if (!query) {
            container.querySelectorAll('.tree-folder, .file-item').forEach(el => el.style.display = '');
            return;
        }

        let regex;
        if (useRegexp) {
            try {
                regex = new RegExp(query, 'i');
            } catch (e) { return; }
        } else {
            regex = new RegExp(query.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
        }

        container.querySelectorAll('.tree-folder, .file-item').forEach(el => el.style.display = 'none');

        const items = container.querySelectorAll('.file-item');
        items.forEach(item => {
            const name = item.getAttribute('data-name');
            if (name && regex.test(name)) {
                item.style.display = '';
                let parent = item.parentElement.closest('.tree-folder');
                while (parent) {
                    parent.style.display = 'block';
                    parent.classList.add('expanded');
                    parent = parent.parentElement.closest('.tree-folder');
                }
            }
        });
    }

    setExpandAll(expand) {
        const targetId = this.activeSubTab === 'excluded' ? this.excludedContainerId : this.containerId;
        const container = document.getElementById(targetId);
        if (!container) return;

        container.querySelectorAll('.tree-folder').forEach(folder => {
            if (expand) {
                folder.classList.add('expanded');
            } else {
                folder.classList.remove('expanded');
            }
        });

        if (!expand) {
            const rootFolder = container.querySelector('.tree-folder');
            if (rootFolder) {
                rootFolder.classList.add('expanded');
            }
        }
    }

    clear() {
        const container = document.getElementById(this.containerId);
        if (container) container.innerHTML = '';
        const excludedContainer = document.getElementById(this.excludedContainerId);
        if (excludedContainer) excludedContainer.innerHTML = '';
        const searchInput = document.getElementById(this.searchId);
        if (searchInput) searchInput.value = '';
    }

    bindExcludeHandlers() {
        const toggleBtn = document.getElementById('btnTreeToggleMode');
        const isExtensionMode = toggleBtn
            ? toggleBtn.getAttribute('data-mode') === 'extension'
            : this.viewMode === 'extension';

        document.querySelectorAll('.btn-tree-exclude').forEach(btn => {
            btn.replaceWith(btn.cloneNode(true));
        });

        document.querySelectorAll('.btn-tree-exclude').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();

                const rawPath = btn.getAttribute('data-path');
                const isFolder = btn.closest('.tree-folder-header') !== null;
                const currentModeIsExtension = toggleBtn ? toggleBtn.getAttribute('data-mode') === 'extension' : isExtensionMode;

                if (currentModeIsExtension) {
                    this._handleExtensionModeExclude(btn, rawPath, isFolder);
                } else if (this.viewMode === 'size' && isFolder && !rawPath) {
                    const excPathsEl = document.getElementById('excPaths');
                    if (!excPathsEl) return;
                    const existing = new Set(excPathsEl.value.split('\n').map(line => line.trim()));
                    const patterns = Array.from(btn.closest('.tree-folder').querySelectorAll('.file-cb'))
                        .map(cb => this.buildExclusionRegex(cb.getAttribute('data-path'), false))
                        .filter(pattern => pattern && !existing.has(pattern));
                    const added = [...new Set(patterns)];
                    if (added.length) {
                        excPathsEl.value = [excPathsEl.value, ...added].filter(Boolean).join('\n');
                        excPathsEl.dispatchEvent(new Event('input', { bubbles: true }));
                        excPathsEl.dispatchEvent(new Event('change', { bubbles: true }));
                        bridge.postMessage('showNotification', { type: 'info', text: `Added ${added.length} file pattern(s) to Exclude Paths.` });
                    }
                } else {
                    this._handleStandardModeExclude(btn, rawPath, isFolder);
                }
            });
        });
    }

    _handleExtensionModeExclude(btn, rawPath, isFolder) {
        if (!isFolder) {
            this._handleStandardModeExclude(btn, rawPath, false);
            return;
        }

        const excExtsEl = document.getElementById('excExts');
        const incExtsEl = document.getElementById('incExts');
        if (!excExtsEl || !incExtsEl) return;

        let extsToExclude = new Set();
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
            const pattern = ext === 'no_ext' ? '^[^.]+$' : '.*\\.' + this.escapeRegexSegment(ext) + '$';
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
                    excExtsEl.value = (excExtsEl.value ? excExtsEl.value + '\n' : '') + p;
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
            const currentVal = element.value;
            const lines = currentVal.split('\n').map(l => l.trim()).filter(l => !patterns.includes(l));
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

    _handleStandardModeExclude(btn, rawPath, isFolder) {
        const excPathsEl = document.getElementById('excPaths');
        if (!excPathsEl) return;

        let regex = this.buildExclusionRegex(rawPath, isFolder);
        if (!regex && isFolder) {
            const folderHeader = btn.closest('.tree-folder-header');
            const folderName = folderHeader?.querySelector('.folder-name')?.innerText?.trim() || '';
            if (folderName) {
                regex = `.*/${this.escapeRegexSegment(folderName)}(?:/.*)?$`;
            }
        }
        if (!regex) return;

        const existingLines = excPathsEl.value.split('\n').map((l) => l.trim());
        if (!existingLines.includes(regex)) {
            excPathsEl.value = (excPathsEl.value ? excPathsEl.value + '\n' : '') + regex;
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
}