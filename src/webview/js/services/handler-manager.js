import { state } from '../core/state.manager.js';
import { bridge } from '../core/vscode.bridge.js';
import { escapeHtml, escapeAttr, sanitizeInlineMarkup } from '../core/dom-safe.js';
import { ValidatorService } from './validator.service.js';
import { UIController } from '../core/ui.controller.js';
import { HistoryManager } from './history-manager.js';
import { SourcePathsManager } from './source-paths-manager.js';
import { FiltersManager } from './filters-manager.js';
import { ExportManager } from './export-manager.js';

let configuredExchangeItems = [];

export const HandlerManager = {
    buildExchangeButtons(exchangeItems) {
        const container = document.getElementById('exchange-buttons-container');
        if (!container) return;
        container.innerHTML = '';

        if (exchangeItems !== undefined) {
            configuredExchangeItems = Array.isArray(exchangeItems) ? exchangeItems : [];
        }
        const notebookEnabled = !!document.getElementById('notebook')?.checked;
        let notebookAdded = false;
        const items = configuredExchangeItems.filter(item => {
            if (!notebookEnabled || typeof item.url !== 'string' || !item.url.startsWith('https://notebook.google.com/')) return true;
            if (notebookAdded) return false;
            notebookAdded = true;
            return true;
        });
        if (notebookEnabled && !notebookAdded) {
            items.push({
                icon: '../../assets/brands/gemini-notebook.svg',
                url: 'https://notebook.google.com/',
                tooltip: 'Open Gemini Notebook',
                width: '45px',
                height: '45px'
            });
        }

        items.forEach(item => {
            const isNotebook = notebookEnabled && typeof item.url === 'string' && item.url.startsWith('https://notebook.google.com/');
            const tooltip = isNotebook ? 'Open Notebook and copy the matching export folder path' : item.tooltip;
            const btn = document.createElement('vscode-button');
            btn.setAttribute('appearance', 'icon');
            btn.style.width = item.width || '64px';
            btn.style.height = item.height || '64px';

            if (tooltip) {
                btn.setAttribute('data-tooltip', tooltip);
                btn.setAttribute('title', tooltip);
                btn.classList.add('tooltip-bottom');
            }

            const img = document.createElement('img');
            img.src = item.icon;
            img.alt = tooltip || 'Exchange Link';
            img.style.width = item.width || '64px';
            img.style.height = item.height || '64px';

            btn.appendChild(img);
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                if (isNotebook) {
                    UIController.openNotebook();
                } else {
                    bridge.postMessage('openBrowserTab', {
                        url: item.url,
                        openInVSCode: item.openInVSCode !== false
                    });
                }
            });

            container.appendChild(btn);
        });
    },

    handleExcludeExplorerPathSelection(message, tabs) {
        try {
            const excPathsEl = document.getElementById('excPaths');
            if (excPathsEl && message.path) {
                const currentVal = excPathsEl.value.trim();
                const cleanRaw = message.path.replace(/\\/g, '/');
                const wsRootPath = state.defaultSettings?.src ? state.defaultSettings.src.replace(/\\/g, '/') : '';

                let relativePath = cleanRaw;
                if (wsRootPath && cleanRaw.startsWith(wsRootPath)) {
                    relativePath = cleanRaw.slice(wsRootPath.length);
                }
                relativePath = relativePath.replace(/^\/+/, '');
                const escapedPath = relativePath.replace(/[-\\^\$*+?.()|[\]{}]/g, '\\$&');

                let isFolder = true;
                if (cleanRaw.includes('.')) {
                    const lastSegment = cleanRaw.split('/').pop();
                    if (lastSegment && lastSegment.includes('.')) isFolder = false;
                }

                const regexEntry = isFolder ? `.*/${escapedPath}/.*` : `.*/${escapedPath}$`;

                if (currentVal === '') {
                    excPathsEl.value = regexEntry;
                } else {
                    const lines = currentVal.split('\n');
                    if (!lines.includes(regexEntry)) excPathsEl.value = currentVal + '\n' + regexEntry;
                }

                excPathsEl.dispatchEvent(new Event('input', { bubbles: true }));
                excPathsEl.dispatchEvent(new Event('change', { bubbles: true }));
                UIController.checkSyncStatus();

                bridge.postMessage('showNotification', { type: 'info', text: 'Added pattern to Exclude Paths: ' + regexEntry });
            }
        } catch(err) { console.error(err); }
    },

    handleCheckPathsResult(message, tabs) {
        state.invalidPathsPayload = message.invalidPaths || [];
        SourcePathsManager.updatePathCounts(message.pathCounts);
        ValidatorService.executeFieldValidation('pathList', false, true);
        SourcePathsManager.refreshExcludedWarning();
    },

    handleGitignorePatternsResult(message) {
        const gitignoreEl = document.getElementById('gitignoreExclusions');
        if (!gitignoreEl) return;

        const patterns = Array.isArray(message.patterns) ? message.patterns : [];
        const text = patterns.join('\n');
        const applyValue = () => {
            gitignoreEl.value = text;
            gitignoreEl.setAttribute('value', text);
            const innerTextarea = gitignoreEl.shadowRoot?.querySelector('textarea');
            if (innerTextarea && innerTextarea.value !== text) {
                innerTextarea.value = text;
            }
            SourcePathsManager.refreshExcludedWarning();
        };

        applyValue();
        requestAnimationFrame(applyValue);
    },

    handleUpdatePaths(message, tabs) {
        state.selectedPaths = message.paths || [];
        const pathListEl = document.getElementById('pathList');
        if (pathListEl) {
            pathListEl.value = state.selectedPaths.join('\n');
        }
        if (document.getElementById('useGitignore')?.checked) {
            bridge.postMessage('loadGitignorePatterns', { paths: state.selectedPaths });
        }
        UIController.checkSyncStatus();
        ValidatorService.executeFieldValidation('pathList');
        if (typeof window.forceGlobalSummariesUpdate === 'function') {
            window.forceGlobalSummariesUpdate();
        }
    },

    handleInitSettings(message, tabs, isModifierPressed) {
        state.defaultSettings = message.defaultSettings || {};
        state.osHome = message.osHome || '';
        if (message.tooltipDelay !== undefined) state.tooltipDelayValue = message.tooltipDelay;
        state.isInitializing = true;
        state.historyList = message.history || [];
        state.currentSelectedId = message.selectedId || 'default';
        state.historyViewMode = message.historyViewMode || 'scope-current-repo';
        state.currentRepo = message.currentRepo || '';
        state.fileExtsCategoryGroups = FiltersManager.processFileExtsCategoryGroups(message.fileExtsCategoryGroups);

        HistoryManager.updateHistoryViewToggleButton();
        HistoryManager.updateHistoryCombo(state.currentSelectedId);
        HistoryManager.applyFormFields(message.currentSettings);

        if (message.paths && message.paths.length > 0) {
            state.selectedPaths = message.paths;
            const pathListEl = document.getElementById('pathList');
            if (pathListEl) pathListEl.value = state.selectedPaths.join('\n');
            if (document.getElementById('useGitignore')?.checked) {
                bridge.postMessage('loadGitignorePatterns', { paths: state.selectedPaths });
            }
        }

        FiltersManager.renderPredefinedMenu('predefined-inclusions-menu', 'incExts', 'includeExtsMenuEnabled', isModifierPressed);
        FiltersManager.renderPredefinedMenu('predefined-exclusions-menu', 'excExts', 'excludeExtsMenuEnabled', isModifierPressed);

        const exchangeList = message.exchange || (message.defaultSettings && message.defaultSettings.exchange) || [];
        this.buildExchangeButtons(exchangeList);

        setTimeout(() => {
            state.isInitializing = false;
            UIController.checkSyncStatus();
            ValidatorService.executeFieldValidation('pathList');
            ValidatorService.executeFieldValidation('destDir');
        }, 50);
    },

    handleUpdateFileExtsCategoryGroups(message, tabs, isModifierPressed) {
        state.fileExtsCategoryGroups = FiltersManager.processFileExtsCategoryGroups(message.fileExtsCategoryGroups);
        FiltersManager.renderPredefinedMenu('predefined-inclusions-menu', 'incExts', 'includeExtsMenuEnabled', isModifierPressed);
        FiltersManager.renderPredefinedMenu('predefined-exclusions-menu', 'excExts', 'excludeExtsMenuEnabled', isModifierPressed);
    },

    handleUpdateHistory(message, tabs) {
        state.historyList = message.history || [];
        state.currentSelectedId = message.selectedId || state.currentSelectedId || 'default';

        HistoryManager.updateHistoryCombo(state.currentSelectedId);
        if (!message.skipFieldSync) HistoryManager.applyHistorySelection(state.currentSelectedId);

        UIController.checkSyncStatus();
        if (message.enterRenameMode || (state.currentSelectedId && state.currentSelectedId.endsWith('-new'))) {
            HistoryManager.enterInlineRenameMode();
        }
    },

    handleTerminalLog(message, tabs) {
        if (tabs.terminalTab) tabs.terminalTab.append(message.text);
        if (message.text.includes('Export process killed manually')) {
            ExportManager.resetRunButton();
            HistoryManager.resetCurrentConfigFields();
            if (tabs.reportTab) tabs.reportTab.clear();
            if (tabs.filesTab) tabs.filesTab.clear();
            if (tabs.treeViewTab) tabs.treeViewTab.clear();
        } else if (message.text.includes('Export complete!') || message.text.includes('Export aborted') || message.text.includes('ERROR:')) {
            ExportManager.resetRunButton();
        }
        if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate();
    },

    handleUpdateCommand(message, tabs) {
        if (tabs.terminalTab) tabs.terminalTab.updateCommand(message.text);
        if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate();
    },

    handleUpdateExportReport(message, tabs) {
        ExportManager.resetRunButton();
        try { if (tabs.reportTab) tabs.reportTab.render(message.data); } catch (e) {}
        try {
            if (message.data) {
                state.lastReportPayload = message.data;
                state.totalExportedSourceFiles = message.data.summary?.total_exported || 0;
                const reportIcon = message.data.reportIcon || document.getElementById('baseFilenameIcon')?.value || '';

                if (message.data.generated_files && tabs.filesTab) {
                    state.lastGeneratedFilesPayload = JSON.parse(JSON.stringify(message.data.generated_files));
                    tabs.filesTab.render(
                        state.lastGeneratedFilesPayload,
                        document.getElementById('destDir').value,
                        (p) => bridge.postMessage('openFile', {path:p}),
                        (p) => bridge.postMessage('openFinder', {path:p}),
                        document.getElementById('splitChunkByFileExtension').checked,
                        state.totalExportedSourceFiles,
                        reportIcon
                    );
                }
                if (tabs.treeViewTab) tabs.treeViewTab.render(message.data, (p) => bridge.postMessage('openFile',{path:p}), (p) => bridge.postMessage('openFinder',{path:p}));
            }
        } catch (e) {}
        if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate();
    },

    handleFilteredFilesResult(message, tabs) {
        try {
            const payload = { ...state.lastGeneratedFilesPayload, exports: message.files };
            const reportIcon = state.lastReportPayload?.reportIcon || document.getElementById('baseFilenameIcon')?.value || '';
            if (tabs.filesTab) {
                tabs.filesTab.render(
                    payload,
                    document.getElementById('destDir').value,
                    (p) => bridge.postMessage('openFile', {path:p}),
                    (p) => bridge.postMessage('openFinder', {path:p}),
                    document.getElementById('splitChunkByFileExtension').checked,
                    state.totalExportedSourceFiles,
                    reportIcon
                );
            }
        } catch (e) {}
        if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate();
    },

    handleShowRichNotification(message) {
        const { text, type, position, durationMs, header, actions } = message.payload;

        const safeType = ['info', 'success', 'warn', 'error'].includes(type) ? type : 'info';
        const safePos = ['top-left', 'top-center', 'top-right', 'center', 'bottom-left', 'bottom-center', 'bottom-right'].includes(position)
            ? position
            : 'bottom-right';

        const toast = document.createElement('div');
        toast.className = `rich-toast toast-${safeType} toast-${safePos}`;

        let icon = 'ℹ️';
        if (safeType === 'success') icon = '✅';
        if (safeType === 'warn') icon = '⚠️';
        if (safeType === 'error') icon = '❌';

        let html = '';
        if (header) {
            html += `<div class="toast-header"><span>${icon}</span> <span>${escapeHtml(header)}</span></div>`;
        }
        html += `<div class="toast-body">${sanitizeInlineMarkup(text)}</div>`;

        if (actions && actions.length > 0) {
            html += `<div class="toast-actions">`;
            actions.forEach((act, idx) => {
                const appearance = act.label === 'Dismiss' ? 'secondary' : 'primary';
                html += `<vscode-button appearance="${appearance}" data-cmd="${escapeAttr(act.command)}" data-idx="${idx}">${escapeHtml(act.label)}</vscode-button>`;
            });
            html += `</div>`;
        }

        toast.innerHTML = html;
        document.body.appendChild(toast);

        if (actions && actions.length > 0) {
            toast.querySelectorAll('vscode-button').forEach(btn => {
                btn.addEventListener('click', () => {
                    const cmd = btn.getAttribute('data-cmd');
                    const idx = btn.getAttribute('data-idx');

                    if (cmd !== 'close_notification') {
                        const act = actions[idx];
                        bridge.postMessage('richNotificationCallback', { actionCommand: cmd, data: act.data });
                    }

                    toast.style.opacity = '0';
                    setTimeout(() => toast.remove(), 300);
                });
            });
        }

        void toast.offsetWidth;
        toast.style.opacity = '1';

        if (!actions || actions.length === 0) {
            setTimeout(() => {
                if (toast.parentElement) {
                    toast.style.opacity = '0';
                    setTimeout(() => toast.remove(), 300);
                }
            }, durationMs || 4000);
        }
    }
};