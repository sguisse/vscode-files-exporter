import { bridge } from '../../js/core/vscode.bridge.js';
import { getViewTree } from './tree-builders.js';
import { renderTreeHTML } from './tree-renderer.js';
import { updateParentCheckboxes, executeExportSelection } from './tree-selection-modal.js';
import { bindExcludeHandlers } from './tree-exclude-handler.js';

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

    render(reportResults, onFileClick, onFinderClick) {
        this.onFileClick = onFileClick;
        this.onFinderClick = onFinderClick;
        this.treeManifest = reportResults?.tree_manifest?.root || null;
        this.excludedTreeManifest = reportResults?.excluded_tree_manifest?.root || null;

        const renderOptions = {
            isRoot: true,
            viewMode: this.viewMode,
            sortBy: this.sortBy,
            sortDir: this.sortDir
        };

        const container = document.getElementById(this.containerId);
        if (container) {
            if (!this.treeManifest) {
                container.innerHTML = '<div style="padding: 10px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No exported tree manifest processed. Ensure Tree View setting is enabled.</div>';
            } else {
                const activeNode = getViewTree(this.treeManifest, this.viewMode);
                container.innerHTML = renderTreeHTML(activeNode, { ...renderOptions, isReadOnlyExcluded: false });
            }
        }

        const excludedContainer = document.getElementById(this.excludedContainerId);
        if (excludedContainer) {
            if (!this.excludedTreeManifest) {
                excludedContainer.innerHTML = '<div style="padding: 10px; color: var(--vscode-descriptionForeground); font-style: italic; font-size: 11px;">No excluded paths recorded for this export.</div>';
            } else {
                const activeExcluded = getViewTree(this.excludedTreeManifest, this.viewMode);
                excludedContainer.innerHTML = renderTreeHTML(activeExcluded, { ...renderOptions, isReadOnlyExcluded: true });
            }
        }

        this.attachEvents();
        bindExcludeHandlers({
            viewMode: this.viewMode,
            treeManifest: this.treeManifest,
            getMaxParentExclusionLevel: () => this.getMaxParentExclusionLevel()
        });
        this.updateSortButtonsUI();

        const searchInput = document.getElementById(this.searchId);
        if (searchInput && searchInput.value.trim() !== '') {
            this.filterTree();
        }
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
                    updateParentCheckboxes(e.target);
                });
            });
        });

        if (!this.actionsBound) {
            this.bindToolbarActions();
            this.actionsBound = true;
        }
    }

    bindToolbarActions() {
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
            document.getElementById(this.exportBtnId).addEventListener('click', () => executeExportSelection(this.containerId));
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
            container.querySelectorAll('.tree-folder, .file-item').forEach(el => { el.style.display = ''; });
            return;
        }

        let regex;
        if (useRegexp) {
            try {
                regex = new RegExp(query, 'i');
            } catch {
                return;
            }
        } else {
            regex = new RegExp(query.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'), 'i');
        }

        container.querySelectorAll('.tree-folder, .file-item').forEach(el => { el.style.display = 'none'; });

        container.querySelectorAll('.file-item').forEach(item => {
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
}