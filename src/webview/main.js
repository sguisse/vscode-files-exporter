import { InitializationManager } from './js/core/initialization.manager.js';
import { ReportTab } from './components/report-tab.js';
import { FilesTab } from './components/files-tab.js';
import { TreeViewTab } from './components/tree-view-tab.js';
import { TerminalTab } from './components/terminal-tab.js';
import { HelpTab } from './components/help-tab.js';
import { ImportTab } from './components/import-tab.js';
import { ConfigTab } from './components/config-tab.js';
import { AiChatTab } from './components/ai-chat-tab.js';
import { RagTab } from './components/rag-tab.js';
import { SplitPane } from './js/components/split-pane.js';
import { EmojiPicker } from './js/components/emoji-picker.js';
import { bridge } from './js/core/vscode.bridge.js';

let gitIdentityRequestId = 0;

const tabs = {
    reportTab: new ReportTab(),
    filesTab: new FilesTab(),
    treeViewTab: new TreeViewTab(),
    terminalTab: new TerminalTab(),
    helpTab: new HelpTab(),
    importTab: new ImportTab(),
    configTab: new ConfigTab(),
    aiChatTab: new AiChatTab(),
    ragTab: new RagTab()
};

window.addEventListener('message', (event) => {
    if (event.data?.command === 'workspaceGitIdentity') {
        if (event.data.requestId !== gitIdentityRequestId) return;
        const name = document.getElementById('toolbar-git-name');
        const email = document.getElementById('toolbar-git-email');
        const version = document.getElementById('toolbar-extension-version');
        const error = document.getElementById('toolbar-git-error');
        if (name) name.textContent = event.data.error ? '—' : (event.data.name || 'Not configured');
        if (email) email.textContent = event.data.error ? '—' : (event.data.email || 'Not configured');
        if (version) version.textContent = event.data.version || 'Unavailable';
        if (error) error.textContent = event.data.error || '';
        for (const key of ['name', 'email', 'version']) {
            const button = document.querySelector(`[data-copy-identity="${key}"]`);
            if (button) button.disabled = !event.data[key] || (key !== 'version' && Boolean(event.data.error));
        }
        return;
    }
    if (String(event.data?.command || '').startsWith('rag')) {
        tabs.ragTab.handle(event.data);
        return;
    }
    InitializationManager.handleMessage(event.data, tabs);
});

const UI_THEME_STORAGE_KEY = 'vfe.uiTheme';
const ALLOWED_UI_THEMES = ['calm', 'pastel', 'classic'];

const applyUiTheme = (theme) => {
    const normalized = ALLOWED_UI_THEMES.includes(theme) ? theme : 'calm';
    document.documentElement.setAttribute('data-ui-theme', normalized);
    const selectEl = document.getElementById('ui-theme-select');
    if (selectEl && selectEl.value !== normalized) {
        selectEl.value = normalized;
    }
};

const initUiThemeSelector = () => {
    let savedTheme = 'calm';
    try {
        const stored = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
        if (stored && ALLOWED_UI_THEMES.includes(stored)) {
            savedTheme = stored;
        }
    } catch {
        // ignore storage errors in restricted webviews
    }
    applyUiTheme(savedTheme);

    const selectEl = document.getElementById('ui-theme-select');
    selectEl?.addEventListener('change', (e) => {
        const next = String(e.target?.value || 'calm');
        const normalized = ALLOWED_UI_THEMES.includes(next) ? next : 'calm';
        applyUiTheme(normalized);
        try {
            window.localStorage.setItem(UI_THEME_STORAGE_KEY, normalized);
        } catch {
            // ignore storage errors in restricted webviews
        }
    });
};

const initApp = () => {
    initUiThemeSelector();
    const userProfile = document.getElementById('toolbar-user-profile');
    const loadGitIdentity = () => {
        document.getElementById('toolbar-git-name').textContent = 'Loading...';
        document.getElementById('toolbar-git-email').textContent = 'Loading...';
        document.getElementById('toolbar-git-error').textContent = '';
        document.getElementById('toolbar-copy-status').textContent = '';
        document.querySelectorAll('.toolbar-user-copy').forEach((button) => { button.disabled = true; });
        bridge.postMessage('getWorkspaceGitIdentity', { requestId: ++gitIdentityRequestId });
    };
    userProfile?.addEventListener('mouseenter', loadGitIdentity);
    userProfile?.addEventListener('focus', loadGitIdentity);
    const identityFields = { name: 'toolbar-git-name', email: 'toolbar-git-email', version: 'toolbar-extension-version' };
    document.querySelectorAll('.toolbar-user-copy').forEach((button) => {
        button.addEventListener('click', async () => {
            const value = document.getElementById(identityFields[button.dataset.copyIdentity]).textContent;
            const status = document.getElementById('toolbar-copy-status');
            try {
                await navigator.clipboard.writeText(value);
                status.textContent = 'Copied.';
            } catch (error) {
                console.error('Failed to copy identity value:', error);
                status.textContent = 'Copy failed.';
            }
        });
    });
    EmojiPicker.init();
    tabs.ragTab.init();
    InitializationManager.init(tabs);
    SplitPane.init('split-resizer', 'split-left-table', 'split-right-tree');
    SplitPane.init('import-split-resizer', 'import-split-left', 'import-report-detail');
    SplitPane.init('rag-split-resizer', 'rag-split-left', 'rag-split-right');
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}