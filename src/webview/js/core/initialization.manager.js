import { ErrorFilesModalComponent } from '../components/error-files-modal.component.js';
import { NotebookSimulationModalComponent } from '../components/notebook-simulation-modal.component.js';
import { bridge } from './vscode.bridge.js';
import { state } from './state.manager.js';
import { ValidatorService } from '../services/validator.service.js';
import { UIController } from './ui.controller.js';
import { HistoryManager } from '../services/history-manager.js';
import { SourcePathsManager } from '../services/source-paths-manager.js';
import { FiltersManager } from '../services/filters-manager.js';
import { DestinationManager } from '../services/destination-manager.js';
import { ExportManager } from '../services/export-manager.js';
import { HandlerManager } from '../services/handler-manager.js';
import { BlockSummaryBuilder } from '../services/block-summary-builder.js';
import { FiltersSimulator } from '../services/filters-simulator.js';
import { AnonymizationManager } from '../services/anonymization-manager.js';

let isModifierPressed = false;

export const InitializationManager = {
    getHomeSaveDir() {
        const home = (state.osHome || '').replace(/[\\/]+$/, '');
        const sep = home.includes('\\') ? '\\' : '/';
        return home ? `${home}${sep}.exported-files${sep}save` : '~/.exported-files/save';
    },

    getWorkspaceDefaultDestDir() {
        return state.defaultSettings?.dest || '';
    },

    getWorkspaceName() {
        const wsRoot = String(state.defaultSettings?.src || '').trim().replace(/[\\/]+$/, '');
        if (wsRoot) {
            const parts = wsRoot.split(/[\\/]/).filter(Boolean);
            if (parts.length > 0) {
                return parts[parts.length - 1];
            }
        }
        return String(state.currentRepo || '').trim();
    },

    renderIconPreviewImage(previewEl, srcUrl) {
        previewEl.style.display = 'inline-flex';
        previewEl.innerHTML = '';

        if (!srcUrl) {
            previewEl.textContent = '❌';
            return;
        }

        const img = document.createElement('img');
        img.src = srcUrl;
        img.alt = 'icon preview';
        img.style.cssText = 'max-width: 32px; max-height: 32px; object-fit: contain; display: block;';
        img.onerror = () => {
            if (previewEl.contains(img)) {
                previewEl.textContent = '❌';
                window.forceGlobalSummariesUpdate?.();
            }
        };
        previewEl.appendChild(img);
    },

    updateBaseFilenameIconPreview(rawValue) {
        const previewEl = document.getElementById('baseFilenameIconPreview');
        if (!previewEl) return;

        const val = String(rawValue ?? '').trim();
        const isEmojiOnly = val !== '' && /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*$/u.test(val);

        if (!val || isEmojiOnly) {
            previewEl.style.display = 'none';
            previewEl.innerHTML = '';
            return;
        }

        if (/^(https?:\/\/|data:image\/)/i.test(val)) {
            this.renderIconPreviewImage(previewEl, val);
        } else if (/^file:\/\//i.test(val) || val.startsWith('/') || val.startsWith('~/') || /^[a-zA-Z]:[\\/]/.test(val)) {
            previewEl.style.display = 'none';
            previewEl.innerHTML = '';
            bridge.postMessage('resolveIconPreview', { rawIcon: val });
        } else {
            previewEl.style.display = 'inline-flex';
            previewEl.textContent = '❌';
        }
    },

    handleIconPreviewResolved(message) {
        const currentVal = (document.getElementById('baseFilenameIcon')?.value || '').trim();
        if (currentVal !== String(message.rawIcon || '').trim()) return;

        const previewEl = document.getElementById('baseFilenameIconPreview');
        if (!previewEl) return;

        this.renderIconPreviewImage(previewEl, message.resolvedSrc || '');
        window.forceGlobalSummariesUpdate?.();
    },

    updateScopeToggleButton(btn, scope) {
        if (!btn) return;
        btn.setAttribute('data-scope', scope);
        if (scope === 'home') {
            btn.innerHTML = '<span class="codicon codicon-folder-library"></span>';
            btn.setAttribute('data-tooltip', 'Currently pointing to USER_HOME/.exported-files/save — click to switch to Workspace export folder');
        } else {
            btn.innerHTML = '<span class="codicon codicon-home"></span>';
            btn.setAttribute('data-tooltip', 'Currently pointing to Workspace export folder — click to switch to USER_HOME/.exported-files/save');
        }
    },

    renderWorkspaceToggles(toggles) {
        const refreshIcon = document.querySelector('#btn-refresh-workspace-toggles .codicon');
        if (refreshIcon) {
            refreshIcon.classList.remove('spin-anim');
        }

        const container = document.getElementById('workspace-toggles-container');
        if (!container) return;
        container.innerHTML = '';

        const list = Array.isArray(toggles) ? toggles : [];
        list.forEach((item) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `workspace-toggle-btn ${item.isActive ? 'active' : ''}`;
            const pct = typeof item.correspondencePercent === 'number' ? item.correspondencePercent : 0;
            const existing = typeof item.existingFiles === 'number' ? item.existingFiles : 0;
            const total = typeof item.totalFiles === 'number' ? item.totalFiles : 0;
            const statusText = item.isActive
                ? 'Active in workspace (>= 80%) — click to remove files'
                : 'Not active in workspace (< 80%) — click to unarchive files';
            btn.setAttribute(
                'data-tooltip',
                `<strong>${item.name}</strong><br/>${statusText}<br/>Workspace match: <strong>${pct}%</strong> (${existing}/${total} files)`
            );

            const rawIcon = (item.icon || '').trim();
            if (/^(https?:\/\/|data:image\/)/i.test(rawIcon)) {
                const img = document.createElement('img');
                img.src = rawIcon;
                img.alt = item.name;
                img.style.maxWidth = '32px';
                img.style.maxHeight = '32px';
                img.style.objectFit = 'contain';
                btn.appendChild(img);
            } else {
                btn.textContent = rawIcon || '📦';
            }

            btn.addEventListener('click', () => {
                btn.disabled = true;
                bridge.postMessage('toggleWorkspaceConfig', {
                    reportPath: item.reportPath,
                    enable: !item.isActive
                });
            });

            container.appendChild(btn);
        });
    },

    refreshBlockSummaryUI(blockId, isCollapsed) {
        const summaryElement = document.getElementById(`summary-${blockId}`);
        if (!summaryElement) return;

        if (isCollapsed) {
            summaryElement.innerHTML = BlockSummaryBuilder.computeBlockSummary(blockId);
            summaryElement.style.display = 'inline-block';
        } else {
            summaryElement.innerHTML = '';
            summaryElement.style.display = 'none';
        }
    },

    setBlockCollapsed(block, collapsed) {
        const content = block?.querySelector(':scope > .collapsible-block-content');
        const header = block?.querySelector(':scope > .collapsible-block-header');
        if (content && header && (content.style.display === 'none') !== collapsed) {
            header.click();
        }
    },

    setActiveTabBlocksCollapsed(collapsed) {
        const view = document.querySelector('#main-mode-panels > vscode-panel-view:not([hidden])');
        view?.querySelectorAll('.collapsible-block').forEach(block => this.setBlockCollapsed(block, collapsed));
        if (collapsed && view?.id === 'view-main-export') {
            this.setBlockCollapsed(document.getElementById('block-history'), false);
        }
    },

    expandExportSections() {
        this.setBlockCollapsed(document.getElementById('reportTableSection'), false);
        this.setBlockCollapsed(document.getElementById('section-terminal-cmd'), false);
    },

    setupFilterSimulator() {
        const filterSimulatorInput = document.getElementById('filters-simulator-input');
        filterSimulatorInput.addEventListener('input', (e) => {
            FiltersSimulator.updateEmoji(e.target.value);
        });
        filterSimulatorInput.addEventListener('blur', (e) => {
            FiltersSimulator.updateEmoji(e.target.value);
        });
    },

    syncGitignoreBoxVisibility() {
        const useGitignoreCb = document.getElementById('useGitignore');
        const container = document.getElementById('gitignore-exclusions-container');
        if (!useGitignoreCb || !container) return;

        const isEnabled = !!useGitignoreCb.checked;
        container.style.display = isEnabled ? 'block' : 'none';

        if (isEnabled) {
            const currentPaths = (document.getElementById('pathList')?.value || '')
                .split(/[\n,;]/)
                .map(p => p.trim())
                .filter(Boolean);
            bridge.postMessage('loadGitignorePatterns', { paths: currentPaths });
        } else {
            const giArea = document.getElementById('gitignoreExclusions');
            if (giArea) giArea.value = '';
        }
    },

    setupTextAreaSync() {
        const textAreas = [
            document.getElementById('incPaths'),
            document.getElementById('incExts'),
            document.getElementById('excPaths'),
            document.getElementById('excExts'),
            document.getElementById('gitignoreExclusions')
        ].filter(Boolean);

        let isSynchronizing = false;

        const synchronizeHeights = (targetHeight) => {
            if (isSynchronizing) return;
            isSynchronizing = true;

            let maxHeight = targetHeight;

            if (!maxHeight) {
                const heights = textAreas.map(ta => {
                    const inner = ta.shadowRoot?.querySelector('textarea');
                    return inner ? inner.offsetHeight : ta.offsetHeight;
                });
                maxHeight = Math.max(...heights);
            }

            textAreas.forEach(ta => {
                ta.style.height = `${maxHeight}px`;
                const inner = ta.shadowRoot?.querySelector('textarea');
                if (inner) {
                    inner.style.height = '100%';
                }
            });

            isSynchronizing = false;
        };

        if (typeof ResizeObserver !== 'undefined' && textAreas.length > 0) {
            const observer = new ResizeObserver((entries) => {
                if (isSynchronizing) return;

                let highest = 0;
                for (const entry of entries) {
                    const height = entry.borderBoxSize?.[0]?.blockSize || entry.target.offsetHeight;
                    if (height > highest) {
                        highest = height;
                    }
                }

                if (highest > 0) {
                    synchronizeHeights(highest);
                }
            });

            textAreas.forEach(ta => {
                observer.observe(ta);
                const inner = ta.shadowRoot?.querySelector('textarea');
                if (inner) {
                    observer.observe(inner);
                } else {
                    setTimeout(() => {
                        const dynamicInner = ta.shadowRoot?.querySelector('textarea');
                        if (dynamicInner) observer.observe(dynamicInner);
                    }, 100);
                }
            });
        }

        setTimeout(() => synchronizeHeights(), 100);
    },

    init(tabs) {
        window.reportTab = tabs.reportTab;
        window.filesTab = tabs.filesTab;
        window.treeViewTab = tabs.treeViewTab;
        window.terminalTab = tabs.terminalTab;
        window.importTab = tabs.importTab;
        window.configTab = tabs.configTab;
        window.updateBaseFilenameIconPreview = (val) => this.updateBaseFilenameIconPreview(val);
        window.updateExchangeButtons = () => HandlerManager.buildExchangeButtons();

        UIController.injectShadowDomStyles();
        UIController.initCursorTooltipTracker();

        if (tabs.helpTab) tabs.helpTab.render();
        if (tabs.importTab) tabs.importTab.init();
        if (tabs.configTab) tabs.configTab.init();
        AnonymizationManager.init();

        const iconInputEl = document.getElementById('baseFilenameIcon');
        if (iconInputEl) {
            iconInputEl.addEventListener('input', (e) => {
                this.updateBaseFilenameIconPreview(e.target.value);
            });
            iconInputEl.addEventListener('change', (e) => {
                this.updateBaseFilenameIconPreview(e.target.value);
            });
            this.updateBaseFilenameIconPreview(iconInputEl.value || '');
        }

        document.getElementById('btn-refresh-workspace-toggles')?.addEventListener('click', () => {
            const refreshIcon = document.querySelector('#btn-refresh-workspace-toggles .codicon');
            if (refreshIcon) {
                refreshIcon.classList.add('spin-anim');
            }
            bridge.postMessage('listWorkspaceToggles');
        });
        document.getElementById('btn-collapse-tab-blocks')?.addEventListener('click', () => this.setActiveTabBlocksCollapsed(true));
        document.getElementById('btn-expand-tab-blocks')?.addEventListener('click', () => this.setActiveTabBlocksCollapsed(false));

        document.getElementById('btn-set-base-filename-workspace')?.addEventListener('click', () => {
            const baseFilenameEl = document.getElementById('baseFilename');
            const workspaceName = this.getWorkspaceName();
            if (!baseFilenameEl || !workspaceName) return;

            baseFilenameEl.value = workspaceName;
            baseFilenameEl.dispatchEvent(new Event('input', { bubbles: true }));
            baseFilenameEl.dispatchEvent(new Event('change', { bubbles: true }));
            ValidatorService.executeFieldValidation('baseFilename');
            UIController.checkSyncStatus();
            if (typeof window.forceGlobalSummariesUpdate === 'function') {
                window.forceGlobalSummariesUpdate();
            }
        });

        document.getElementById('tab-main-import')?.addEventListener('click', () => {
            tabs.importTab?.onTabActivated();
        });

        document.getElementById('tab-main-config')?.addEventListener('click', () => {
            tabs.configTab?.onTabActivated();
        });

        const destToggleBtn = document.getElementById('btn-toggle-dest-scope');
        destToggleBtn?.addEventListener('click', () => {
            const destEl = document.getElementById('destDir');
            if (!destEl) return;
            const homeDir = this.getHomeSaveDir();
            const wsDir = this.getWorkspaceDefaultDestDir();
            const isCurrentlyHome = destEl.value.trim() === homeDir;
            const nextScope = isCurrentlyHome ? 'workspace' : 'home';
            destEl.value = nextScope === 'home' ? homeDir : wsDir;
            this.updateScopeToggleButton(destToggleBtn, nextScope);
            destEl.dispatchEvent(new Event('input', { bubbles: true }));
            destEl.dispatchEvent(new Event('change', { bubbles: true }));
            ValidatorService.executeFieldValidation('destDir');
            UIController.checkSyncStatus();
            window.forceGlobalSummariesUpdate();
        });

        const importToggleBtn = document.getElementById('btn-import-toggle-dir');
        importToggleBtn?.addEventListener('click', () => {
            const importDirEl = document.getElementById('importDestDir');
            if (!importDirEl) return;
            const homeDir = this.getHomeSaveDir();
            const wsDir = this.getWorkspaceDefaultDestDir();
            const isCurrentlyHome = importDirEl.value.trim() === homeDir;
            const nextScope = isCurrentlyHome ? 'workspace' : 'home';
            const nextDir = nextScope === 'home' ? homeDir : wsDir;
            importDirEl.value = nextDir;
            this.updateScopeToggleButton(importToggleBtn, nextScope);
            tabs.importTab?.requestReportsList(nextDir);
        });

        const allBlocks = [
            'block-history', 'block-sourcepaths', 'block-filters', 'block-destination', 'block-options',
            'costEstimationSection', 'reportTableSection', 'reportGraphSection',
            'section-exported-files', 'section-manifests-block', 'section-logs-block', 'section-reports-block',
            'section-terminal-cmd', 'section-terminal-logs'
        ];

        const collapsedByDefault = ['costEstimationSection', 'reportGraphSection'];

        allBlocks.forEach(blockId => {
            const blockEl = document.getElementById(blockId);
            if (!blockEl) return;

            const header = blockEl.querySelector('.collapsible-block-header');
            const content = blockEl.querySelector('.collapsible-block-content');
            const icon = document.getElementById(`icon-${blockId}`) || blockEl.querySelector('.collapsible-title-group .codicon');

            if (header && content && icon) {
                const shouldCollapse = collapsedByDefault.includes(blockId);
                content.style.display = shouldCollapse ? 'none' : 'block';
                icon.className = shouldCollapse ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
                this.refreshBlockSummaryUI(blockId, shouldCollapse);

                header.onclick = (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const isClosed = content.style.display === 'none';
                    content.style.display = isClosed ? 'block' : 'none';
                    icon.className = isClosed ? 'codicon codicon-chevron-down' : 'codicon codicon-chevron-right';
                    this.refreshBlockSummaryUI(blockId, !isClosed);
                };
            }
        });

        window.forceGlobalSummariesUpdate = () => {
            allBlocks.forEach(id => {
                const content = document.getElementById(`content-${id}`);
                if (content && content.style.display === 'none') {
                    this.refreshBlockSummaryUI(id, true);
                }
            });
        };

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Control' || e.key === 'Meta') {
                if (!isModifierPressed) {
                    isModifierPressed = true;
                    FiltersManager.updateMenuHotkeysLayout(isModifierPressed);
                }
            }
        });

        window.addEventListener('keyup', (e) => {
            if (e.key === 'Control' || e.key === 'Meta') {
                if (isModifierPressed) {
                    isModifierPressed = false;
                    FiltersManager.updateMenuHotkeysLayout(isModifierPressed);
                }
            }
        });

        document.getElementById('btn-sort-incPaths')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('incPaths'));
        document.getElementById('btn-sort-excPaths')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('excPaths'));
        document.getElementById('btn-sort-incExts')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('incExts'));
        document.getElementById('btn-sort-excExts')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('excExts'));

        document.getElementById('btn-explode-incExts')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('incExts'));
        document.getElementById('btn-explode-incPaths')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('incPaths'));
        document.getElementById('btn-explode-excPaths')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('excPaths'));
        document.getElementById('btn-explode-excExts')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('excExts'));

        document.getElementById('btn-clear-incPaths')?.addEventListener('click', () => FiltersManager.clearTextArea('incPaths'));
        document.getElementById('btn-clear-excPaths')?.addEventListener('click', () => FiltersManager.clearTextArea('excPaths'));
        document.getElementById('btn-clear-incExts')?.addEventListener('click', () => FiltersManager.clearTextArea('incExts'));
        document.getElementById('btn-clear-excExts')?.addEventListener('click', () => FiltersManager.clearTextArea('excExts'));

        document.getElementById('btn-close-gitignore')?.addEventListener('click', () => {
            const useGitignoreCb = document.getElementById('useGitignore');
            if (useGitignoreCb) {
                useGitignoreCb.checked = false;
            }
            this.syncGitignoreBoxVisibility();
            UIController.checkSyncStatus();
            window.forceGlobalSummariesUpdate();
        });

        document.getElementById('btn-group-incExts')?.addEventListener('click', () => FiltersManager.groupTextAreaExtensions('incExts'));
        document.getElementById('btn-group-excExts')?.addEventListener('click', () => FiltersManager.groupTextAreaExtensions('excExts'));

        document.getElementById('btn-predefined-inclusions')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const menu = document.getElementById('predefined-inclusions-menu');
            if (menu) {
                const isOpening = menu.style.display !== 'block';
                if (isOpening) {
                    FiltersManager.renderPredefinedMenu('predefined-inclusions-menu', 'incExts', 'includeExtsMenuEnabled', isModifierPressed);
                    menu.style.display = 'block';
                } else {
                    menu.style.display = 'none';
                }
            }
        });

        document.getElementById('btn-predefined-exclusions')?.addEventListener('click', (e) => {
            e.stopPropagation();
            const menu = document.getElementById('predefined-exclusions-menu');
            if (menu) {
                const isOpening = menu.style.display !== 'block';
                if (isOpening) {
                    FiltersManager.renderPredefinedMenu('predefined-exclusions-menu', 'excExts', 'excludeExtsMenuEnabled', isModifierPressed);
                    menu.style.display = 'block';
                } else {
                    menu.style.display = 'none';
                }
            }
        });

        document.addEventListener('click', () => {
            const incMenu = document.getElementById('predefined-inclusions-menu');
            const excMenu = document.getElementById('predefined-exclusions-menu');
            if (incMenu) incMenu.style.display = 'none';
            if (excMenu) excMenu.style.display = 'none';
        });

        document.getElementById('btn-toggle-history-view')?.addEventListener('click', () => {
            state.historyViewMode = state.historyViewMode === 'scope-current-repo' ? 'scope-all-repo' : 'scope-current-repo';
            HistoryManager.updateHistoryViewToggleButton();
            HistoryManager.updateHistoryCombo(state.currentSelectedId);
            bridge.postMessage('updateHistoryViewMode', { mode: state.historyViewMode });
        });

        document.getElementById('historyCombo')?.addEventListener('change', (e) => {
            const val = e.target.value;
            if (!val || state.isInitializing) return;
            state.currentSelectedId = val;
            HistoryManager.applyHistorySelection(val);
            UIController.syncButtonsState(val);
            ValidatorService.clearAllValidationStyles();
            UIController.checkSyncStatus();
            setTimeout(window.forceGlobalSummariesUpdate, 60);
        });

        document.getElementById('btn-freeze-history')?.addEventListener('click', () => {
            if (state.currentSelectedId && state.currentSelectedId !== 'default') {
                const entry = state.historyList.find(h => h.id === state.currentSelectedId);
                if (entry) bridge.postMessage('toggleFreezeHistory', { id: state.currentSelectedId, frozen: !entry.frozen });
            }
        });

        document.getElementById('btn-reset-config')?.addEventListener('click', () => {
            HistoryManager.resetCurrentConfigFields();
            setTimeout(window.forceGlobalSummariesUpdate, 20);
        });

        document.getElementById('btn-edit-history')?.addEventListener('click', HistoryManager.enterInlineRenameMode);

        document.getElementById('historyRenameInput')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                const val = e.target.value.trim();
                if (val && state.currentSelectedId && state.currentSelectedId !== 'default') {
                    bridge.postMessage('editHistoryName', { id: state.currentSelectedId, newName: val });
                }
                HistoryManager.cancelInlineHistoryRename();
            } else if (e.key === 'Escape') {
                HistoryManager.cancelInlineHistoryRename();
            }
        });

        document.getElementById('historyRenameInput')?.addEventListener('blur', () => {
            setTimeout(() => { HistoryManager.cancelInlineHistoryRename(); }, 180);
        });

        document.getElementById('btn-duplicate-history')?.addEventListener('click', () => {
            const getVal = (id) => document.getElementById(id)?.value || '';
            const getCheck = (id) => !!document.getElementById(id)?.checked;
            const pathsStr = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p).join(', ');

            const screenConfig = {
                src: pathsStr, dest: getVal('destDir'), base_filename: getVal('baseFilename'),
                base_filename_icon: getVal('baseFilenameIcon'),
                enableToggledConfigInWorkspace: getCheck('enableToggledConfigInWorkspace'),
                format: getVal('format'),
                max_file: getVal('maxFile'), max_chunk: getVal('maxChunk'),
                groupByExt: getCheck('splitChunkByFileExtension'),
                copyGeneratedFilesToClipboard: getCheck('copyGeneratedFilesToClipboard'),
                generateTreeView: getCheck('generateTreeView'),
                logConsole: getCheck('generateLogConsole'), logFile: getCheck('generateLogFile'),
                inc_paths: getVal('incPaths'), exc_paths: getVal('excPaths'),
                inc_ext: getVal('incExts'), exc_ext: getVal('excExts'),
                useGitignore: getCheck('useGitignore'),
                minify: getCheck('minify'),
                lineNumbers: getCheck('lineNumbers'),
                asciiTree: getCheck('asciiTree'),
                compressContent: getCheck('compressContent'),
                headerText: getVal('headerText'),
                instructionFile: getVal('instructionFile'),
                stdoutMode: getCheck('stdoutMode'),
                overrideExistingExport: getCheck('overrideExistingExport'),
                notebook: getCheck('notebook'),
                notebookId: getVal('notebookId'),
                notebookAutoSync: getCheck('notebookAutoSync'),
                includeTimestampInFilename: getCheck('includeTimestampInFilename'),
                anonymizeRules: AnonymizationManager.getRules(),
                splitFileMaxLines: getVal('splitFileMaxLines'),
                splitFileMaxKb: getVal('splitFileMaxKb'),
                splitFilePattern: getVal('splitFilePattern')
            };

            let customDisplayName = null;
            if (state.currentSelectedId && state.currentSelectedId !== 'default') {
                const selectedEntry = state.historyList.find(h => h.id === state.currentSelectedId);
                if (selectedEntry) customDisplayName = `${selectedEntry.display} - copy`;
            }

            bridge.postMessage('addNewConfigProfile', { duplicateConfig: screenConfig, customName: customDisplayName });
        });

        document.getElementById('btn-add-history')?.addEventListener('click', () => bridge.postMessage('addNewConfigProfile'));
        document.getElementById('btn-open-history-file')?.addEventListener('click', () => bridge.postMessage('openHistoryInVSCode'));
        document.getElementById('btn-reveal-history-folder')?.addEventListener('click', () => bridge.postMessage('revealHistoryInOS'));
        document.getElementById('btn-clear-history')?.addEventListener('click', () => bridge.postMessage('clearHistory', { selectedId: state.currentSelectedId }));

        document.getElementById('btn-clear-paths')?.addEventListener('click', () => {
            SourcePathsManager.clearPaths();
            setTimeout(window.forceGlobalSummariesUpdate, 20);
        });
        document.getElementById('btn-add-open-files')?.addEventListener('click', SourcePathsManager.addOpenFiles);
        document.getElementById('btn-add-git-diff')?.addEventListener('click', SourcePathsManager.addGitDiffFiles);
        document.getElementById('btn-add-error-files')?.addEventListener('click', () => ErrorFilesModalComponent.render());

        const pathListTextArea = document.getElementById('pathList');
        if (pathListTextArea) {
            const targetTextarea = pathListTextArea.shadowRoot?.querySelector('textarea') || pathListTextArea;
            targetTextarea.addEventListener('blur', SourcePathsManager.saveActiveTextareaCursorIndex);
            targetTextarea.addEventListener('keyup', SourcePathsManager.saveActiveTextareaCursorIndex);
            targetTextarea.addEventListener('click', SourcePathsManager.saveActiveTextareaCursorIndex);
        }

        document.getElementById('btn-open-cursor-line')?.addEventListener('click', SourcePathsManager.openPathAtCursor);
        document.getElementById('btn-run')?.addEventListener('click', () => {
            this.expandExportSections();
            ExportManager.runExport();
        });

        document.getElementById('btn-copy-cmd')?.addEventListener('click', () => tabs.terminalTab?.copyCommand());
        document.getElementById('btn-download-cmd-zip')?.addEventListener('click', () => {
            const rawCommand = document.getElementById('terminal-cmd')?.innerText || '';
            bridge.postMessage('exportStandaloneBundle', { mode: 'zip', rawCommand });
        });
        document.getElementById('btn-export-cmd-folder')?.addEventListener('click', () => {
            const rawCommand = document.getElementById('terminal-cmd')?.innerText || '';
            bridge.postMessage('exportStandaloneBundle', { mode: 'folder', rawCommand });
        });
        document.getElementById('btn-copy-terminal-logs')?.addEventListener('click', () => { const term = document.getElementById('terminal'); if (term && term.innerText) { navigator.clipboard.writeText(term.innerText).then(() => { bridge.postMessage('showNotification', { type: 'info', text: 'Terminal content successfully copied to clipboard.' }); }); } });
        document.getElementById('btn-clear-terminal-logs')?.addEventListener('click', () => { const term = document.getElementById('terminal'); if (term) term.innerText = ''; });
        document.getElementById('btn-copy-latest-files')?.addEventListener('click', DestinationManager.copyLatestExportedFiles);
        document.getElementById('openNotebook')?.addEventListener('click', (event) => {
            event.preventDefault();
            if (document.getElementById('openNotebook')?.classList.contains('is-disabled')) return;
            UIController.openNotebook();
        });
        document.getElementById('notebookId')?.addEventListener('input', () => UIController.syncOpenNotebookLink());
        document.getElementById('btn-reveal-dest')?.addEventListener('click', DestinationManager.revealInExplorer);
        document.getElementById('btn-open-finder-dest')?.addEventListener('click', DestinationManager.openFinder);
        document.getElementById('btn-clear-dest')?.addEventListener('click', DestinationManager.clearDestDirectory);

        document.getElementById('btn-filter-files')?.addEventListener('click', () => {
            if (!state.lastGeneratedFilesPayload) return;
            bridge.postMessage('applyFileFilter', {
                data: {
                    fileNameRegex: document.getElementById('filterFileName').value,
                    fileContentRegex: document.getElementById('filterFileContent').value,
                    destDir: document.getElementById('destDir').value,
                    files: state.lastGeneratedFilesPayload.exports || []
                }
            });
        });

        document.getElementById('btn-reset-filter')?.addEventListener('click', () => {
            if (document.getElementById('filterFileName')) document.getElementById('filterFileName').value = '';
            if (document.getElementById('filterFileContent')) document.getElementById('filterFileContent').value = '';
            if (state.lastGeneratedFilesPayload && tabs.filesTab) {
                tabs.filesTab.render(
                    state.lastGeneratedFilesPayload,
                    document.getElementById('destDir').value,
                    (p) => bridge.postMessage('openFile', {path:p}),
                    (p) => bridge.postMessage('openFinder', {path:p}),
                    document.getElementById('splitChunkByFileExtension').checked,
                    state.totalExportedSourceFiles,
                    document.getElementById('baseFilenameIcon')?.value || ''
                );
            }
            if (state.lastReportPayload && tabs.treeViewTab) {
                tabs.treeViewTab.render(state.lastReportPayload, (p) => bridge.postMessage('openFile',{path:p}), (p) => bridge.postMessage('openFinder',{path:p}));
            }
        });

        document.getElementById('useGitignore')?.addEventListener('change', () => {
            this.syncGitignoreBoxVisibility();
            UIController.checkSyncStatus();
            SourcePathsManager.refreshExcludedWarning();
            window.forceGlobalSummariesUpdate();
        });
        document.getElementById('notebookAutoSync')?.addEventListener('change', () => UIController.syncNotebookFields());
        document.getElementById('btn-notebook-export-script')?.addEventListener('click', () => {
            bridge.postMessage('exportNotebookAutonomousScript', { data: UIController.getExportFormData() });
        });
        document.getElementById('btn-notebook-simulate')?.addEventListener('click', () => {
            const runBtn = document.getElementById('btn-run');
            if (runBtn?.classList.contains('loading')) return;
            this.expandExportSections();
            const data = UIController.getExportFormData();
            NotebookSimulationModalComponent.open(data.notebookId);
            if (window.terminalTab) window.terminalTab.clear();
            ExportManager.setRunButtonLoading();
            bridge.postMessage('simulateNotebookSync', { currentHistoryId: state.currentSelectedId, data });
        });
        document.getElementById('notebook')?.addEventListener('change', () => {
            UIController.syncNotebookFields();
            HandlerManager.buildExchangeButtons();
            UIController.checkSyncStatus();
            window.forceGlobalSummariesUpdate();
        });

        const observedFields = [
            'pathList', 'destDir', 'baseFilename', 'baseFilenameIcon', 'enableToggledConfigInWorkspace',
            'maxFile', 'maxChunk', 'incPaths', 'excPaths', 'incExts', 'excExts', 'format',
            'splitChunkByFileExtension', 'copyGeneratedFilesToClipboard',
            'generateTreeView', 'generateLogConsole', 'generateLogFile',
            'useGitignore', 'minify', 'lineNumbers', 'asciiTree', 'compressContent',
            'headerText', 'instructionFile', 'stdoutMode',
            'overrideExistingExport', 'includeTimestampInFilename', 'notebook', 'notebookId', 'notebookAutoSync',
            'splitFileMaxLines', 'splitFileMaxKb', 'splitFilePattern'
        ];
        observedFields.forEach(id => {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener('blur', () => {
                    ValidatorService.executeFieldValidation(id);
                    UIController.checkSyncStatus();
                    SourcePathsManager.refreshExcludedWarning();
                    window.forceGlobalSummariesUpdate();
                });
                el.addEventListener('input', () => {
                    ValidatorService.executeFieldValidation(id);
                    UIController.checkSyncStatus();
                    SourcePathsManager.refreshExcludedWarning();
                    window.forceGlobalSummariesUpdate();
                });
                el.addEventListener('change', () => {
                    UIController.checkSyncStatus();
                    SourcePathsManager.refreshExcludedWarning();
                    window.forceGlobalSummariesUpdate();
                });
            }
        });

        document.getElementById('pathList')?.addEventListener('input', (e) => {
            const currentLines = e.target.value.split(/[\n,;]/).map(p => p.trim()).filter(p => p);
            bridge.postMessage('syncPaths', { paths: currentLines });
            if (document.getElementById('useGitignore')?.checked) {
                bridge.postMessage('loadGitignorePatterns', { paths: currentLines });
            }
        });

        this.setupTextAreaSync();
        this.setupFilterSimulator();
        bridge.postMessage('webviewReady');
    },

    handleMessage(message, tabs) {
        switch (message.command) {
            case 'excludeExplorerPathSelection': HandlerManager.handleExcludeExplorerPathSelection(message, tabs); break;
            case 'checkPathsResult': HandlerManager.handleCheckPathsResult(message, tabs); break;
            case 'overrideStatusResult': UIController.applyOverrideStatus(message); break;
            case 'iconPreviewResolved': this.handleIconPreviewResolved(message); break;
            case 'workspaceTogglesResult': this.renderWorkspaceToggles(message.toggles); break;
            case 'pluginSettingsResult': tabs.configTab?.renderSettings(message); break;
            case 'gitignorePatternsResult': HandlerManager.handleGitignorePatternsResult(message); break;
            case 'exportReportsListResult': tabs.importTab?.renderReportsList(message); break;
            case 'exportReportDetailResult': tabs.importTab?.renderReportDetail(message); break;
            case 'importTreeChildrenResult': tabs.importTab?.appendTreeChildren(message); break;
            case 'updateImportCommand': tabs.importTab?.updateImportCommand(message.text); break;
            case 'importTerminalLog': tabs.importTab?.showAndAppendImportLog(message.text, false); break;
            case 'updatePaths': HandlerManager.handleUpdatePaths(message, tabs); break;
            case 'initSettings':
                HandlerManager.handleInitSettings(message, tabs, isModifierPressed);
                this.updateBaseFilenameIconPreview(document.getElementById('baseFilenameIcon')?.value || '');
                bridge.postMessage('listWorkspaceToggles');
                bridge.postMessage('loadPluginSettings');
                setTimeout(() => { if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate(); }, 120);
                break;
            case 'updateFileExtsCategoryGroups': HandlerManager.handleUpdateFileExtsCategoryGroups(message, tabs, isModifierPressed); break;
            case 'updateHistory': HandlerManager.handleUpdateHistory(message, tabs); break;
            case 'exportFinished': ExportManager.resetRunButton(); break;
            case 'notebookSimulationResult': NotebookSimulationModalComponent.handleResult(message); break;
            case 'notebookSyncEvent': NotebookSimulationModalComponent.handleSyncEvent(message); break;
            case 'terminalLog': HandlerManager.handleTerminalLog(message, tabs); break;
            case 'updateCommand': HandlerManager.handleUpdateCommand(message, tabs); break;
            case 'updateExportReport':
                HandlerManager.handleUpdateExportReport(message, tabs);
                bridge.postMessage('listWorkspaceToggles');
                break;
            case 'filteredFilesResult': HandlerManager.handleFilteredFilesResult(message, tabs); break;
            case 'showRichNotification': HandlerManager.handleShowRichNotification(message); break;
            case 'analyzeErrorStackResult': if (typeof window.handleErrorAnalysisResponse === 'function') window.handleErrorAnalysisResponse(message.paths); break;
            case 'simulateFiltersResult':
                import('../services/filters-simulator.js').then(module => {
                    module.FiltersSimulator.updateEmojiResult(message.code);
                });
                break;
        }
    }
};