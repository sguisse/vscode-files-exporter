import { bridge } from '../js/core/vscode.bridge.js';
import { FiltersManager } from '../js/services/filters-manager.js';

export class ConfigTab {
    constructor() {
        this.hasLoadedOnce = false;
        this.currentSettings = {};
    }

    init() {
        document.getElementById('btn-config-refresh')?.addEventListener('click', () => {
            this.requestSettings();
        });
        document.getElementById('btn-config-save')?.addEventListener('click', () => {
            this.saveSettings();
        });
        document.getElementById('btn-config-open-vscode')?.addEventListener('click', () => {
            bridge.postMessage('openExtensionSettings');
        });

        const regexFieldIds = [
            'cfg-includePathsRegex',
            'cfg-excludePathsRegex',
            'cfg-includeExtensionsRegex',
            'cfg-excludeExtensionsRegex'
        ];
        regexFieldIds.forEach((fieldId) => {
            document.getElementById(`btn-explode-${fieldId}`)?.addEventListener('click', () => {
                FiltersManager.explodeTextAreaRegex(fieldId);
            });
        });
    }

    onTabActivated() {
        if (!this.hasLoadedOnce) {
            this.requestSettings();
        }
    }

    requestSettings() {
        const statusEl = document.getElementById('config-status-msg');
        if (statusEl) statusEl.textContent = '⏳ Loading plugin settings...';
        bridge.postMessage('loadPluginSettings');
    }

    renderSettings(payload) {
        this.hasLoadedOnce = true;
        this.currentSettings = payload.settings || {};
        const s = this.currentSettings;

        const setVal = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.value = val !== undefined && val !== null ? String(val) : '';
        };

        const maxParentLevel = s.maxParentExclusionLevel !== undefined && s.maxParentExclusionLevel !== null
            ? Number(s.maxParentExclusionLevel)
            : 0;

        setVal('cfg-defaultFormat', s.defaultFormat || 'yaml');
        setVal('cfg-maxFileSizeKb', s.maxFileSizeKb ?? 50);
        setVal('cfg-tooltipDelay', s.tooltipDelay ?? 400);
        setVal('cfg-defaultImportPath', s.defaultImportPath || '${workspaceFolder}/import');
        setVal('cfg-maxParentExclusionLevel', Number.isNaN(maxParentLevel) ? 0 : maxParentLevel);
        setVal('cfg-historyYamlPath', s.historyYamlPath || '');
        setVal('cfg-notebookBaseUrl', s.notebookBaseUrl);
        setVal('cfg-copyFilesToClipboardTimeout', s.copyFilesToClipboardTimeout ?? 10000);
        setVal('cfg-includePathsRegex', s.includePathsRegex || '.*');
        setVal('cfg-excludePathsRegex', s.excludePathsRegex || '');
        setVal('cfg-includeExtensionsRegex', s.includeExtensionsRegex || '');
        setVal('cfg-excludeExtensionsRegex', s.excludeExtensionsRegex || '');

        const defaultSearchPaths = [
            '${workspaceFolder}/${targetWorkspaceFolderName}',
            '~/.exported-files/save'
        ];
        const searchPaths = Array.isArray(s.toggledConfigSearchPaths) && s.toggledConfigSearchPaths.length > 0
            ? s.toggledConfigSearchPaths
            : defaultSearchPaths;
        setVal('cfg-toggledConfigSearchPaths', searchPaths.join('\n'));

        if (window.treeViewTab) {
            window.treeViewTab.setMaxParentExclusionLevel(Number.isNaN(maxParentLevel) ? 0 : maxParentLevel);
        }

        const statusEl = document.getElementById('config-status-msg');
        if (statusEl) {
            statusEl.textContent = payload.saved ? '✅ Settings saved to VS Code configuration.' : '';
        }
    }

    saveSettings() {
        const getVal = (id) => (document.getElementById(id)?.value ?? '').trim();
        const scopeEl = document.getElementById('cfg-saveScope');
        const scope = scopeEl ? scopeEl.value : 'workspace';
        const parsedMaxParent = parseInt(getVal('cfg-maxParentExclusionLevel'), 10);
        const maxParent = Number.isNaN(parsedMaxParent) ? 0 : Math.max(0, Math.min(10, parsedMaxParent));

        const toggledConfigSearchPaths = getVal('cfg-toggledConfigSearchPaths')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0);

        const updates = {
            defaultFormat: getVal('cfg-defaultFormat') || 'yaml',
            maxFileSizeKb: Number(getVal('cfg-maxFileSizeKb')) || 50,
            tooltipDelay: Number(getVal('cfg-tooltipDelay')) || 400,
            defaultImportPath: getVal('cfg-defaultImportPath') || '${workspaceFolder}/import',
            maxParentExclusionLevel: maxParent,
            historyYamlPath: getVal('cfg-historyYamlPath'),
            notebookBaseUrl: getVal('cfg-notebookBaseUrl'),
            copyFilesToClipboardTimeout: Number(getVal('cfg-copyFilesToClipboardTimeout')) || 10000,
            includePathsRegex: getVal('cfg-includePathsRegex'),
            excludePathsRegex: getVal('cfg-excludePathsRegex'),
            includeExtensionsRegex: getVal('cfg-includeExtensionsRegex'),
            excludeExtensionsRegex: getVal('cfg-excludeExtensionsRegex'),
            toggledConfigSearchPaths
        };

        if (window.treeViewTab) {
            window.treeViewTab.setMaxParentExclusionLevel(maxParent);
        }

        const statusEl = document.getElementById('config-status-msg');
        if (statusEl) statusEl.textContent = '⏳ Saving settings...';

        bridge.postMessage('savePluginSettings', { scope, updates });
    }
}