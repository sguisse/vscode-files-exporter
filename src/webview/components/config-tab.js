import { bridge } from '../js/core/vscode.bridge.js';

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

        setVal('cfg-defaultFormat', s.defaultFormat || 'yaml');
        setVal('cfg-maxFileSizeKb', s.maxFileSizeKb ?? 50);
        setVal('cfg-tooltipDelay', s.tooltipDelay ?? 400);
        setVal('cfg-defaultImportPath', s.defaultImportPath || '${workspaceFolder}/import');
        setVal('cfg-maxParentExclusionLevel', s.maxParentExclusionLevel ?? 1);
        setVal('cfg-historyYamlPath', s.historyYamlPath || '');
        setVal('cfg-copyFilesToClipboardTimeout', s.copyFilesToClipboardTimeout ?? 10000);
        setVal('cfg-includePathsRegex', s.includePathsRegex || '.*');
        setVal('cfg-excludePathsRegex', s.excludePathsRegex || '');
        setVal('cfg-includeExtensionsRegex', s.includeExtensionsRegex || '');
        setVal('cfg-excludeExtensionsRegex', s.excludeExtensionsRegex || '');

        if (window.treeViewTab && s.maxParentExclusionLevel !== undefined) {
            window.treeViewTab.setMaxParentExclusionLevel(s.maxParentExclusionLevel);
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
        const maxParent = Math.max(0, Math.min(10, parseInt(getVal('cfg-maxParentExclusionLevel'), 10) || 1));

        const updates = {
            defaultFormat: getVal('cfg-defaultFormat') || 'yaml',
            maxFileSizeKb: Number(getVal('cfg-maxFileSizeKb')) || 50,
            tooltipDelay: Number(getVal('cfg-tooltipDelay')) || 400,
            defaultImportPath: getVal('cfg-defaultImportPath') || '${workspaceFolder}/import',
            maxParentExclusionLevel: maxParent,
            historyYamlPath: getVal('cfg-historyYamlPath'),
            copyFilesToClipboardTimeout: Number(getVal('cfg-copyFilesToClipboardTimeout')) || 10000,
            includePathsRegex: getVal('cfg-includePathsRegex'),
            excludePathsRegex: getVal('cfg-excludePathsRegex'),
            includeExtensionsRegex: getVal('cfg-includeExtensionsRegex'),
            excludeExtensionsRegex: getVal('cfg-excludeExtensionsRegex')
        };

        if (window.treeViewTab) {
            window.treeViewTab.setMaxParentExclusionLevel(maxParent);
        }

        const statusEl = document.getElementById('config-status-msg');
        if (statusEl) statusEl.textContent = '⏳ Saving settings...';

        bridge.postMessage('savePluginSettings', { scope, updates });
    }
}