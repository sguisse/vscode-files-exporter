const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

function loadModule(filename, dependencies) {
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = module.paths;
    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent === loaded && Object.hasOwn(dependencies, request)) return dependencies[request];
        if (parent === loaded && request.startsWith('.')) return {};
        return originalLoad.call(this, request, parent, isMain);
    };
    try {
        loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, filename);
    } finally {
        Module._load = originalLoad;
    }
    return loaded.exports;
}

test('simulation reports export failures so its progress dialog can close', async () => {
    const messages = [];
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
        vscode: {},
        '../services/output-log.service': { postTerminalLog() {} }
    });
    const router = Object.create(MessageRouter.prototype);
    router.panel = { webview: { postMessage: message => messages.push(message) } };
    router.notebookService = {
        getConfiguredBaseUrl: () => 'https://example.test',
        getNotebookUrl: () => 'https://example.test/notebook'
    };
    router.exportHandler = { handleRunExport: async () => { throw new Error('export failed'); } };
    await router.handleMessage({ command: 'simulateNotebookSync', data: { notebookId: 'test' } });
    assert.match(messages.find(message => message.error).error, /export failed/);
    assert.ok(messages.some(message => message.command === 'exportFinished'));
    assert.equal(messages.at(-1).type, 'finished');
});

test('stopping either Notebook export prevents starting the Notebook phase', async () => {
    for (const command of ['simulateNotebookSync', 'runExportWithNotebookSync']) {
        const messages = [];
        const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
            vscode: {},
            '../services/output-log.service': { postTerminalLog() {} }
        });
        const router = Object.create(MessageRouter.prototype);
        router.panel = { webview: { postMessage: message => messages.push(message) } };
        let killed = 0;
        let aborted = 0;
        let startedSync = false;
        let finishExport;
        router.notebookService = {
            getConfiguredBaseUrl: () => 'https://example.test',
            getNotebookUrl: () => 'https://example.test/notebook',
            abort: () => { aborted++; },
            listFilesToPush: () => { startedSync = true; return []; },
            replaceSources: async () => { startedSync = true; }
        };
        router.orchestrator = { lastExport: { directory: '/old-export', baseFilename: 'test' } };
        router.exportHandler = {
            handleRunExport: () => new Promise(resolve => { finishExport = resolve; }),
            handleKillExport: () => { killed++; }
        };
        const operation = router.handleMessage({ command, data: { notebookId: 'test', notebook: true, notebookAutoSync: true } });
        await router.handleMessage({ command: 'stopNotebookSync' });
        finishExport();
        await operation;
        assert.equal(killed, 1);
        assert.equal(aborted, 1);
        assert.equal(startedSync, false);
        assert.ok(messages.some(message => message.stage === 'stopped' || message.type === 'stopped'));
        assert.equal(messages.at(-1).type, 'finished');
    }
});

test('unexpected Notebook operation failures report an error before completion', async () => {
    const messages = [];
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), { vscode: {} });
    const router = Object.create(MessageRouter.prototype);
    router.panel = { webview: { postMessage: message => messages.push(message) } };
    router.handleSimulateNotebookSync = async () => { throw new Error('unexpected'); };
    await router.handleMessage({ command: 'simulateNotebookSync' });
    assert.match(messages.find(message => message.error).error, /unexpected/);
    assert.equal(messages.at(-1).type, 'finished');
    assert.equal(router.notebookOperation, undefined);
});

test('stopping during history save prevents the Python export from starting', async () => {
    const { ExportHandler } = loadModule(path.resolve(__dirname, '../handlers/export.handler.ts'), {
        vscode: {},
        '../services/output-log.service': { postTerminalLog() {} }
    });
    let finishSave;
    let started = false;
    const handler = new ExportHandler(
        { webview: { postMessage() {} } },
        { run: () => { started = true; } },
        { saveHistory: () => new Promise(resolve => { finishSave = resolve; }) },
        { getRepoName: () => 'test' }
    );
    const controller = new AbortController();
    const operation = handler.handleRunExport({ data: {} }, controller.signal);
    controller.abort();
    finishSave({ history: [], selectedId: 'test' });
    await assert.rejects(operation, /Stopped by user/);
    assert.equal(started, false);
});

test('the export task kill terminates its active child process', { timeout: 5000 }, async () => {
    const { ProcessRunnerService } = loadModule(path.resolve(__dirname, '../services/process-runner.service.ts'), {
        './clipboard/clipboard.service': { ClipboardService: class {} }
    });
    const runner = new ProcessRunnerService();
    runner.resolvePythonCommand = () => ({
        cmd: process.execPath,
        prefixArgs: ['-e', "process.stdout.write('ready'); setInterval(() => {}, 1000)", '--']
    });
    let killed = false;
    try {
        const result = await runner.executePython(process.execPath, [], () => {
            killed = runner.killActiveTask('export-run');
        }, () => {}, 'export-run');
        assert.equal(killed, true);
        assert.ok(result.signal || result.code !== 0);
    } finally {
        runner.killActiveTask('export-run');
    }
});

test('Notebook Close remains disabled until the entire operation finishes', () => {
    const messages = [];
    const elements = new Map();
    const element = () => ({
        style: {}, dataset: {}, listeners: {},
        addEventListener(type, handler) { this.listeners[type] = handler; },
        querySelectorAll: () => []
    });
    for (const id of ['btn-nb-sync-run', 'btn-nb-sync-stop', 'nb-sync-stop-label', 'btn-nb-sync-close',
        'btn-nb-sync-open', 'btn-nb-sync-clear-chrome', 'nb-sync-progress-remove', 'nb-sync-progress-add', 'nb-sync-progress-text', 'nb-sync-status',
        'nb-sync-delete-body', 'nb-sync-delete-count', 'nb-sync-add-body', 'nb-sync-add-count']) {
        elements.set(`#${id}`, element());
    }
    elements.set('.nb-sync-header', element());
    const dialog = {
        ...element(),
        setAttribute() {},
        querySelector: selector => elements.get(selector),
        showModal() { this.open = true; },
        close() { this.open = false; },
        remove() {}
    };
    const originalDocument = global.document;
    global.document = {
        activeElement: null,
        createElement: () => dialog,
        getElementById: id => id === 'notebook-sync-modal-dialog' ? dialog : null,
        body: { appendChild() {}, contains: () => true }
    };
    try {
        const { NotebookSyncModalComponent } = loadModule(path.resolve(__dirname, '../webview/js/components/notebook-sync-modal.component.js'), {
            '../core/vscode.bridge.js': { bridge: { postMessage: command => messages.push(command) } },
            '../core/state.manager.js': { state: {} },
            '../core/ui.controller.js': { UIController: {} },
            '../core/dom-safe.js': { escapeHtml: String },
            './popup-modal-utils.js': { PopupModalUtils: { makeResizable() {} } }
        });
        NotebookSyncModalComponent.open('test');
        const close = elements.get('#btn-nb-sync-close');
        assert.equal(close.disabled, true);
        assert.equal(NotebookSyncModalComponent.open('test'), false);
        NotebookSyncModalComponent.close();
        assert.equal(dialog.open, true);
        close.listeners.click();
        let cancelled = false;
        dialog.listeners.cancel({ preventDefault: () => { cancelled = true; } });
        assert.equal(cancelled, true);
        assert.equal(dialog.open, true);
        const stop = elements.get('#btn-nb-sync-stop');
        stop.listeners.click();
        stop.listeners.click();
        assert.deepEqual(messages, ['stopNotebookSync']);
        const clearChrome = elements.get('#btn-nb-sync-clear-chrome');
        clearChrome.listeners.click();
        clearChrome.listeners.click();
        assert.equal(clearChrome.disabled, true);
        assert.deepEqual(messages, ['stopNotebookSync', 'clearNotebookChromeSession']);
        NotebookSyncModalComponent.handleChromeSessionCheckFinished();
        assert.equal(clearChrome.disabled, false);
        assert.equal(stop.disabled, true);
        assert.equal(elements.get('#nb-sync-stop-label').textContent, 'STOPPING...');
        NotebookSyncModalComponent.handleResult({ stage: 'stopped' });
        assert.equal(close.disabled, true);
        NotebookSyncModalComponent.handleSyncEvent({ type: 'finished' });
        assert.equal(close.disabled, false);
        assert.equal(stop.style.display, 'none');
        assert.equal(elements.get('#btn-nb-sync-run').disabled, true);
        NotebookSyncModalComponent.close();
        assert.equal(dialog.open, false);

        NotebookSyncModalComponent.open('test');
        NotebookSyncModalComponent.handleResult({ stage: 'done' });
        assert.equal(close.disabled, true);
        NotebookSyncModalComponent.handleSyncEvent({ type: 'finished' });
        assert.equal(close.disabled, false);

        const realNow = Date.now;
        let now = 1000;
        Date.now = () => now;
        try {
            NotebookSyncModalComponent.open('test', { live: true, data: {} });
            NotebookSyncModalComponent.handleSyncEvent({ type: 'plan', remove: ['a', 'b'], upload: ['c', 'd'] });
            NotebookSyncModalComponent.handleSyncEvent({ type: 'removed', name: 'a' });
            now += 65000;
            NotebookSyncModalComponent.handleSyncEvent({ type: 'uploaded', name: 'c' });
            const text = elements.get('#nb-sync-progress-text');
            assert.equal(text.innerHTML.replace(/<[^>]+>/g, ''), '1 / 2 files removal processed | 1 / 2 files to Add/Replace to process | time elapsed 01:05');
            assert.deepEqual([elements.get('#nb-sync-progress-remove').style.width, elements.get('#nb-sync-progress-add').style.width], ['25%', '25%']);
            NotebookSyncModalComponent.handleSyncEvent({ type: 'done', removed: 1, added: 1, reportPath: 'report' });
            assert.equal(close.disabled, true);
            NotebookSyncModalComponent.handleSyncEvent({ type: 'finished' });
            assert.equal(close.disabled, false);
            now += 5000;
            NotebookSyncModalComponent.handleResult({ filesToPush: ['c'], sourcesToDelete: [] });
            assert.match(text.innerHTML, /time elapsed 01:05$/, 'the timer stops with the operation');
        } finally {
            Date.now = realNow;
        }
    } finally {
        global.document = originalDocument;
    }
});

test('the Notebook sync notification counts removals and adds, and Cancel stops the sync', async () => {
    const reports = [];
    const warnings = [];
    let cancel;
    let aborted = 0;
    const token = { isCancellationRequested: false, onCancellationRequested: handler => { cancel = handler; } };
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
        vscode: {
            ProgressLocation: {},
            window: {
                withProgress: (options, task) => {
                    assert.equal(options.cancellable, true);
                    return task({ report: report => reports.push(report) }, token);
                },
                showWarningMessage: message => { warnings.push(message); }
            }
        },
        '../services/output-log.service': { postTerminalLog() {} }
    });
    const router = Object.create(MessageRouter.prototype);
    router.panel = {};
    router.orchestrator = { lastExport: { directory: '/export', baseFilename: 'test' } };
    router.notebookService = {
        abort: () => { aborted++; },
        replaceSources: async (id, directory, ext, baseFilename, onEvent) => {
            onEvent({ type: 'plan', remove: ['a', 'b'], upload: ['c'] });
            onEvent({ type: 'removed', name: 'a' });
            token.isCancellationRequested = true;
            cancel();
            throw new Error('Stopped by user.');
        }
    };
    assert.equal(await router.autoSyncNotebook({ notebook: true, notebookAutoSync: true, notebookId: 'test' }), false);
    assert.match(reports.at(-1).message, /^Removal 1\/2 · Add 0\/1 · \d\d:\d\d$/);
    assert.equal(Math.round(reports.reduce((sum, report) => sum + report.increment, 0)), 33);
    assert.equal(aborted, 1);
    assert.match(warnings[0], /sync stopped/);
});

test('Interactive button opens the sync popup and starts the preview', () => {
    const messages = [];
    let clicked;
    let opened;
    const button = { addEventListener: (event, handler) => { if (event === 'click') clicked = handler; } };
    const originalDocument = global.document;
    const originalWindow = global.window;
    global.document = { getElementById: id => id === 'btn-notebook-interactive' ? button : null };
    global.window = {};
    try {
        const { bindDestinationAndNotebookEvents } = loadModule(path.resolve(__dirname, '../webview/js/core/initialization/event-bindings.js'), {
            '../../components/notebook-sync-modal.component.js': { NotebookSyncModalComponent: { open: id => { opened = id; return true; } } },
            '../vscode.bridge.js': { bridge: { postMessage: (command, data) => messages.push({ command, ...data }) } },
            '../state.manager.js': { state: { currentSelectedId: 'history' } },
            '../ui.controller.js': { UIController: { getExportFormData: () => ({ notebookId: 'notebook' }) } },
            '../../services/destination-manager.js': { DestinationManager: {} },
            '../../services/export-manager.js': { ExportManager: { setRunButtonLoading() {} } },
            './collapsible-layout.js': { expandExportSections() {} }
        });
        bindDestinationAndNotebookEvents();
        clicked();
        assert.equal(opened, 'notebook');
        assert.deepEqual(messages, [{ command: 'simulateNotebookSync', currentHistoryId: 'history', data: { notebookId: 'notebook' } }]);
    } finally {
        global.document = originalDocument;
        global.window = originalWindow;
    }
});

test('Chrome session recovery confirms the identified session and reports absence and errors', async () => {
    const infos = [];
    const errors = [];
    const confirmations = [];
    const messages = [];
    let response;
    let session;
    let stopped = 0;
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
        vscode: { window: {
            showInformationMessage: message => infos.push(message),
            showErrorMessage: message => errors.push(message),
            showWarningMessage: async (message, options) => { confirmations.push({ message, options }); return response; }
        } }
    });
    const router = Object.create(MessageRouter.prototype);
    router.panel = { webview: { postMessage: message => messages.push(message) } };
    router.notebookService = {
        findChromeSession: async () => session,
        terminateChromeSession: async () => { stopped++; return true; }
    };
    await router.handleMessage({ command: 'clearNotebookChromeSession' });
    assert.match(infos.at(-1), /No automated Chrome session/);
    assert.equal(confirmations.length, 0);

    session = { pid: 123, started: 'yesterday', profile: '/profile', headless: true };
    await router.handleMessage({ command: 'clearNotebookChromeSession' });
    assert.equal(stopped, 0);
    assert.match(confirmations.at(-1).options.detail, /PID: 123[\s\S]*Headless[\s\S]*\/profile/);
    assert.match(confirmations.at(-1).options.detail, /another application[\s\S]*partially applied/);
    response = 'Stop Chrome session';
    await router.handleMessage({ command: 'clearNotebookChromeSession' });
    assert.equal(stopped, 1);
    assert.match(infos.at(-1), /123 stopped/);

    router.notebookService.findChromeSession = async () => { throw new Error('unverifiable lock'); };
    await router.handleMessage({ command: 'clearNotebookChromeSession' });
    assert.match(errors.at(-1), /unverifiable lock/);
    assert.equal(stopped, 1);
    assert.ok(messages.every(message => message.command === 'notebookChromeSessionCheckFinished'));
});

test('notebook link uses the configured base URL and validates inputs', async () => {
    const opened = [];
    const errors = [];
    const warnings = [];
    const copied = [];
    const infos = [];
    let base;
    let canOpen = true;
    let match = { folderName: '002_0123456789abcdef0123456789abcdef' };
    let clipboardError = false;
    const vscode = {
        Uri: { parse: value => value },
        env: {
            openExternal: async url => { opened.push(url); return canOpen; },
            clipboard: { writeText: async value => { if (clipboardError) throw new Error('clipboard unavailable'); copied.push(value); } }
        },
        window: {
            showWarningMessage: text => warnings.push(text),
            showErrorMessage: text => errors.push(text),
            showInformationMessage: text => infos.push(text)
        }
    };
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
        vscode,
        '../services/path-resolver.service': { PathResolverService: { resolvePath: (value, root) => ({ resolvedPath: path.resolve(root, value) }) } }
    });
    const router = Object.create(MessageRouter.prototype);
    router.configService = {
        getConfiguration: () => ({ get: (_key, fallback) => base ?? fallback }),
        getWorkspaceRootPath: () => '/workspace'
    };
    router.orchestrator = { checkOverrideTarget: async () => match };
    const send = (notebookId, extra = {}) => router.handleMessage({
        command: 'openNotebook', data: { notebookId, destDir: './exports', ...extra }
    });

    await send('40debda3-ba36-4944-b20a-3adbf01cd2b7');
    assert.equal(opened.at(-1), 'https://notebook.google.com/notebook/40debda3-ba36-4944-b20a-3adbf01cd2b7');
    assert.equal(copied.at(-1), '/workspace/exports/002_0123456789abcdef0123456789abcdef');
    assert.match(infos.at(-1), /copied to clipboard/);
    base = 'https://example.test/books';
    await send('a/b?c');
    assert.equal(opened.at(-1), 'https://example.test/books/a%2Fb%3Fc');
    const count = opened.length;
    await send('');
    await send('..');
    assert.equal(warnings.length, 2);
    base = 'https://example.test/books?unexpected=yes';
    await send('valid');
    assert.equal(opened.length, count);
    assert.match(errors.at(-1), /Notebook Base URL/);
    base = 'https://example.test/books/';
    match = { folderName: null };
    const copiedCount = copied.length;
    await send('valid');
    assert.match(warnings.at(-1), /No matching indexed export folder/);
    assert.equal(copied.length, copiedCount);
    assert.equal(opened.length, count + 1);
    match = { folderName: '001_0123456789abcdef0123456789abcdef' };
    await send('valid', { stdoutMode: true });
    assert.match(warnings.at(-1), /No matching indexed export folder/);
    assert.equal(copied.length, copiedCount);
    assert.equal(opened.length, count + 2);
    clipboardError = true;
    await send('valid');
    assert.match(errors.at(-1), /Failed to copy export folder: clipboard unavailable/);
    assert.equal(opened.length, count + 3);
    clipboardError = false;
    canOpen = false;
    await send('valid');
    assert.match(errors.at(-1), /default browser could not be opened/);
});

test('a changed Notebook TXT count offers the same open action or cancellation', async () => {
    const prompts = [];
    let choice = { title: 'Open Notebook' };
    const vscode = { window: { showWarningMessage: async (...args) => { prompts.push(args); return choice; } } };
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), { vscode, '../services/output-log.service': { postTerminalLog() {} } });
    const router = Object.create(MessageRouter.prototype);
    const data = { notebookId: 'saved-id' };
    let opened;
    router.handleOpenNotebook = async value => { opened = value; };
    router.exportHandler = { handleRunExport: async () => ({ previousTxtCount: 1, currentTxtCount: 2 }) };

    await router.handleMessage({ command: 'runExport', data });
    assert.equal(opened, data);
    assert.match(prompts[0][0], /1 to 2.*review.*Notebook/i);
    assert.equal(prompts[0][1].modal, true);
    assert.deepEqual(prompts[0].slice(2).map(item => item.title), ['Open Notebook', 'Cancel']);
    opened = undefined;
    choice = { title: 'Cancel' };
    await router.handleMessage({ command: 'runExport', data });
    assert.equal(opened, undefined);
    router.exportHandler.handleRunExport = async () => undefined;
    await router.handleMessage({ command: 'runExport', data });
    assert.equal(prompts.length, 2);
});

test('Notebook exchange button replaces a matching link only while Notebook is enabled', () => {
    const messages = [];
    let notebookOpens = 0;
    const { HandlerManager } = loadModule(path.resolve(__dirname, '../webview/js/services/handler-manager.js'), {
        '../core/vscode.bridge.js': { bridge: { postMessage: (command, data) => messages.push({ command, data }) } },
        '../core/ui.controller.js': { UIController: { openNotebook: () => { notebookOpens++; } } }
    });
    const container = {
        children: [],
        set innerHTML(_value) { this.children = []; },
        appendChild(child) { this.children.push(child); }
    };
    const notebook = { checked: false };
    global.document = {
        getElementById: id => id === 'exchange-buttons-container' ? container : id === 'notebook' ? notebook : null,
        createElement: tag => ({
            tag, style: {}, classList: { add() {} }, children: [],
            setAttribute() {}, appendChild(child) { this.children.push(child); },
            addEventListener(_type, listener) { this.click = () => listener({ preventDefault() {} }); }
        })
    };
    const ordinary = { icon: 'other.svg', url: 'https://example.test/', tooltip: 'Other', openInVSCode: true };
    const existing = { icon: 'custom.svg', url: 'https://notebook.google.com/old-id', tooltip: 'Custom', openInVSCode: false };
    try {
        HandlerManager.buildExchangeButtons([ordinary, existing]);
        container.children[1].click();
        assert.deepEqual(messages.pop(), { command: 'openBrowserTab', data: { url: existing.url, openInVSCode: false } });
        notebook.checked = true;
        HandlerManager.buildExchangeButtons();
        assert.equal(container.children.length, 2);
        assert.equal(container.children[1].children[0].src, 'custom.svg');
        container.children[1].click();
        assert.equal(notebookOpens, 1);
        container.children[0].click();
        assert.deepEqual(messages.pop(), { command: 'openBrowserTab', data: { url: ordinary.url, openInVSCode: true } });
        HandlerManager.buildExchangeButtons([ordinary]);
        assert.equal(container.children.length, 2);
        assert.equal(container.children[1].children[0].src, '../../assets/brands/gemini-notebook.svg');
        container.children[1].click();
        assert.equal(notebookOpens, 2);
        notebook.checked = false;
        HandlerManager.buildExchangeButtons();
        assert.equal(container.children.length, 1);
        HandlerManager.buildExchangeButtons([existing]);
        container.children[0].click();
        assert.deepEqual(messages.pop(), { command: 'openBrowserTab', data: { url: existing.url, openInVSCode: false } });
    } finally {
        delete global.document;
    }
});

test('tab-wide controls toggle sections only when their state needs changing', () => {
    const { InitializationManager } = loadModule(path.resolve(__dirname, '../webview/js/core/initialization.manager.js'), {});
    const makeBlock = initialDisplay => {
        const content = { style: { display: initialDisplay } };
        let clicks = 0;
        const header = { click() { clicks++; content.style.display = content.style.display === 'none' ? 'block' : 'none'; } };
        return {
            content,
            get clicks() { return clicks; },
            querySelector: selector => selector.includes('content') ? content : header
        };
    };
    const blocks = [makeBlock('block'), makeBlock('none')];
    let active = { querySelectorAll: () => blocks };
    global.document = {
        querySelector: selector => {
            assert.equal(selector, '#main-mode-panels > vscode-panel-view:not([hidden])');
            return active;
        }
    };
    try {
        InitializationManager.setActiveTabBlocksCollapsed(true);
        assert.deepEqual(blocks.map(block => block.content.style.display), ['none', 'none']);
        assert.deepEqual(blocks.map(block => block.clicks), [1, 0]);
        InitializationManager.setActiveTabBlocksCollapsed(false);
        assert.deepEqual(blocks.map(block => block.content.style.display), ['block', 'block']);
        assert.deepEqual(blocks.map(block => block.clicks), [2, 1]);
        active = null;
        InitializationManager.setActiveTabBlocksCollapsed(true);
    } finally {
        delete global.document;
    }
});

test('collapsing Export keeps history open and running expands report and command', () => {
    const { InitializationManager } = loadModule(path.resolve(__dirname, '../webview/js/core/initialization.manager.js'), {});
    const makeBlock = () => {
        const content = { style: { display: 'block' } };
        const header = { click() { content.style.display = content.style.display === 'none' ? 'block' : 'none'; } };
        return { content, querySelector: selector => selector.includes('content') ? content : header };
    };
    const blocks = {
        'block-history': makeBlock(),
        'reportTableSection': makeBlock(),
        'section-terminal-cmd': makeBlock(),
        'block-options': makeBlock()
    };
    let view = { id: 'view-main-export', querySelectorAll: () => Object.values(blocks) };
    global.document = {
        querySelector: () => view,
        getElementById: id => blocks[id]
    };
    try {
        InitializationManager.setActiveTabBlocksCollapsed(true);
        assert.deepEqual(Object.values(blocks).map(block => block.content.style.display), ['block', 'none', 'none', 'none']);
        InitializationManager.expandExportSections();
        assert.deepEqual(Object.values(blocks).map(block => block.content.style.display), ['block', 'block', 'block', 'none']);
        InitializationManager.expandExportSections();
        assert.equal(blocks.reportTableSection.content.style.display, 'block');
        view = { id: 'view-main-import', querySelectorAll: () => [blocks['block-history']] };
        InitializationManager.setActiveTabBlocksCollapsed(true);
        assert.equal(blocks['block-history'].content.style.display, 'none');
    } finally {
        delete global.document;
    }
});

test('loading a profile restores its Notebook ID and clears it for old profiles', () => {
    const input = { value: '' };
    let updates = 0;
    const { HistoryManager } = loadModule(path.resolve(__dirname, '../webview/js/services/history-manager.js'), {
        '../core/state.manager.js': { state: {} },
        '../core/vscode.bridge.js': { bridge: { postMessage() {} } },
        '../core/ui.controller.js': { UIController: { syncNotebookFields() {} } },
        './anonymization-manager.js': { AnonymizationManager: { setRules() {} } }
    });
    global.window = { updateExchangeButtons: () => { updates++; } };
    global.document = { getElementById: id => id === 'notebookId' ? input : null };
    try {
        HistoryManager.applyFormFields({ notebookId: 'saved-id' });
        assert.equal(input.value, 'saved-id');
        HistoryManager.applyFormFields({});
        assert.equal(input.value, '');
        assert.equal(updates, 2);
    } finally {
        delete global.window;
        delete global.document;
    }
});

test('NotebookService lists only <filenameRoot>_*.<ext> files to push', async () => {
    const os = require('node:os');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-notebook-service-'));
    try {
        for (const name of ['repo_02.txt', 'repo_01.TXT', 'repo-report.json', 'other_01.txt', 'repo_01.md']) {
            fs.writeFileSync(path.join(root, name), 'x');
        }
        fs.mkdirSync(path.join(root, 'repo_dir.txt'));
        const core = await import(path.resolve(__dirname, '../services/notebook-core.mjs'));
        const { NotebookService } = loadModule(path.resolve(__dirname, '../services/notebook.service.ts'), { './notebook-core.mjs': core });
        const service = new NotebookService(() => root, () => 'https://notebook.google.com/notebook/');
        assert.deepEqual(service.listFilesToPush(root, '.txt', 'repo').map(f => path.basename(f)), ['repo_01.TXT', 'repo_02.txt']);
        assert.deepEqual(service.listFilesToPush(root, 'txt').map(f => path.basename(f)), ['other_01.txt', 'repo_01.TXT', 'repo_02.txt']);
        assert.equal(service.getNotebookUrl(' a/b '), 'https://notebook.google.com/notebook/a%2Fb');
        assert.throws(() => service.getNotebookUrl('..'), /valid Notebook ID/);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('Run Export auto-syncs the notebook only when Notebook and Auto Sync are enabled', async () => {
    const prompts = [];
    const calls = [];
    const vscode = {
        ProgressLocation: { Notification: 15 },
        window: {
            withProgress: async (_options, task) => task({ report() {} }, { isCancellationRequested: false, onCancellationRequested() {} }),
            showWarningMessage: async (...args) => { prompts.push(args); return undefined; },
            showInformationMessage: async () => undefined,
            showErrorMessage: () => undefined
        }
    };
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), { vscode, '../services/output-log.service': { postTerminalLog() {} } });
    const router = Object.create(MessageRouter.prototype);
    router.panel = { webview: { postMessage() {} } };
    router.exportHandler = { handleRunExport: async () => ({ previousTxtCount: 1, currentTxtCount: 2 }) };
    router.orchestrator = { lastExport: { directory: '/exports/001_x', baseFilename: 'repo' } };
    router.notebookService = {
        replaceSources: async (...args) => { calls.push(args); return { removedFiles: ['repo_01.txt'], addedFiles: ['repo_01.txt'], reportPath: '/r.yaml' }; }
    };

    await router.handleMessage({ command: 'runExport', data: { notebook: true, notebookAutoSync: true, notebookId: ' id ' } });
    assert.deepEqual(calls.map(args => args.slice(0, 4)), [['id', '/exports/001_x', 'txt', 'repo']]);
    assert.equal(prompts.length, 0);

    await router.handleMessage({ command: 'runExport', data: { notebook: false, notebookAutoSync: true, notebookId: 'id' } });
    await router.handleMessage({ command: 'runExport', data: { notebook: true, notebookAutoSync: false, notebookId: 'id' } });
    assert.equal(calls.length, 1);
    assert.equal(prompts.length, 2);
});
