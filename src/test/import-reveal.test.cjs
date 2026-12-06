const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

test('import reveal uses the entered path or the loaded directory', () => {
    const filename = path.resolve(__dirname, '../webview/components/import-tab.js');
    const importModule = new Module(filename, module);
    importModule.filename = filename;
    importModule.paths = module.paths;
    const messages = [];
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent === importModule && request.endsWith('vscode.bridge.js')) return { bridge: { postMessage: (command, data) => messages.push({ command, ...data }) } };
        if (parent === importModule && request.endsWith('state.manager.js')) return { state: {} };
        if (parent === importModule && request.endsWith('terminal-tab.js')) return { TerminalTab: class {} };
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        importModule._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, filename);
    } finally {
        Module._load = originalLoad;
    }

    const events = {};
    const input = { value: ' ./reports ', addEventListener() {} };
    global.document = {
        getElementById(id) {
            if (id === 'importDestDir') return input;
            if (id === 'btn-import-reveal-dir') return { addEventListener: (event, handler) => { events[event] = handler; } };
            return null;
        }
    };
    try {
        const tab = new importModule.exports.ImportTab();
        tab.init();
        events.click();
        input.value = '';
        tab.currentDir = '/workspace/reports';
        events.click();
        assert.deepEqual(messages, [
            { command: 'revealDestinationInExplorer', path: './reports' },
            { command: 'revealDestinationInExplorer', path: '/workspace/reports' }
        ]);
    } finally {
        delete global.document;
    }
});
