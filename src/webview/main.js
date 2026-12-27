import { InitializationManager } from './js/core/initialization.manager.js';
import { ReportTab } from './components/report-tab.js';
import { FilesTab } from './components/files-tab.js';
import { TreeViewTab } from './components/tree-view-tab.js';
import { TerminalTab } from './components/terminal-tab.js';
import { HelpTab } from './components/help-tab.js';
import { ImportTab } from './components/import-tab.js';
import { ConfigTab } from './components/config-tab.js';
import { AiChatTab } from './components/ai-chat-tab.js';
import { SplitPane } from './js/components/split-pane.js';
import { EmojiPicker } from './js/components/emoji-picker.js';

const tabs = {
    reportTab: new ReportTab(),
    filesTab: new FilesTab(),
    treeViewTab: new TreeViewTab(),
    terminalTab: new TerminalTab(),
    helpTab: new HelpTab(),
    importTab: new ImportTab(),
    configTab: new ConfigTab(),
    aiChatTab: new AiChatTab()
};

window.addEventListener('message', (event) => {
    InitializationManager.handleMessage(event.data, tabs);
});

const initApp = () => {
    EmojiPicker.init();
    InitializationManager.init(tabs);
    SplitPane.init('split-resizer', 'split-left-table', 'split-right-tree');
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
} else {
    initApp();
}