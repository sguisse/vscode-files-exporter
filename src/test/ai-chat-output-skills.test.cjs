const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const filename = path.resolve(__dirname, '../webview/components/ai-chat-tab.js');
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
loaded.require = () => ({ bridge: { postMessage() {} } });
loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS }
}).outputText, filename);
const { AiChatTab } = loaded.exports;

test('Git Patch output defaults to both skills without resetting manual choices on reload', () => {
    const listeners = {};
    const elements = {
        'ai-chat-output-select': {
            value: '',
            addEventListener: (event, handler) => { listeners[event] = handler; }
        },
        'ai-chat-output-text': { value: '', addEventListener() {} },
        'ai-chat-context-text': { value: '', addEventListener() {} },
        'ai-chat-inject-skill-patch': { checked: false, addEventListener() {}, closest: () => null },
        'ai-chat-inject-skill-missing': { checked: false, addEventListener() {}, closest: () => null }
    };
    const tab = new AiChatTab();
    tab.el = id => elements[id];
    tab.populateSelect = (select, items, selected) => { if (select) select.value = selected; };
    for (const method of [
        'populateModelsForTarget', 'loadPersistedReferencesForRepo', 'updateDaemonStatus',
        'syncAttachPolicyControl', 'renderNotebooksReferenceList', 'renderExternalFilesList',
        'renderExtraSkillsList', 'renderReferenceKitsSelect', 'renderActiveRefsBar',
        'renderContextBudgetBar', 'refreshPresetDeleteButtons', 'refreshActionButtons'
    ]) tab[method] = () => {};
    tab.collectReferencesSelection = () => ({});
    tab.bindPromptEvents();
    const bundle = {
        outputsDoc: {
            defaultId: 'git-patch-manifest',
            items: [
                { id: 'git-patch-manifest', content: 'patch' },
                { id: 'other', content: 'other' }
            ]
        }
    };
    const load = () => tab.handleMessage({ command: 'aiChatConfigLoaded', bundle });
    const skills = () => tab.collectPromptRequest().injectSkills;

    load();
    assert.deepEqual(skills(), ['git-patch-manifest-builder', 'missing-files-list-builder']);
    elements['ai-chat-inject-skill-patch'].checked = false;
    load();
    assert.deepEqual(skills(), ['missing-files-list-builder']);
    listeners.change({ target: { value: 'other' } });
    assert.deepEqual(skills(), ['missing-files-list-builder']);
    listeners.change({ target: { value: 'git-patch-manifest' } });
    assert.deepEqual(skills(), ['git-patch-manifest-builder', 'missing-files-list-builder']);
});
