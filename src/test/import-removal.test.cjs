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
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText, filename);
    } finally {
        Module._load = originalLoad;
    }
    return loaded.exports;
}

function createRouter() {
    const workspace = path.resolve('/workspace/project');
    const listDir = path.join(workspace, 'exports');
    const folder = path.join(listDir, `001_${'a'.repeat(32)}`);
    const report = path.join(folder, 'example-report.json');
    const messages = [];
    const errors = [];
    const deleted = [];
    const state = { hasGit: true, directory: true, file: true, realFolder: folder, failDelete: false };
    const fakeFs = {
        existsSync: file => file !== path.join(workspace, '.git') || state.hasGit,
        realpathSync: file => file === folder ? state.realFolder : file,
        lstatSync: file => ({
            isDirectory: () => file === folder && state.directory,
            isFile: () => file === report && state.file
        })
    };
    const { PathResolverService } = loadModule(path.resolve(__dirname, '../services/path-resolver.service.ts'), {
        fs: fakeFs, os: { homedir: () => path.resolve('/home/user') }
    });
    const { MessageRouter } = loadModule(path.resolve(__dirname, '../handlers/message.router.ts'), {
        fs: fakeFs,
        vscode: {
            Uri: { file: file => file },
            workspace: { fs: { delete: async (file, options) => {
                if (state.failDelete) throw new Error('Trash unavailable');
                deleted.push({ file, options });
            } } },
            window: { showErrorMessage: message => errors.push(message) }
        },
        '../services/path-resolver.service': { PathResolverService }
    });
    const router = Object.create(MessageRouter.prototype);
    router.listedExportReports = new Map([[report, listDir]]);
    router.configService = { getWorkspaceRootPath: () => workspace };
    router.panel = { webview: { postMessage: message => messages.push(message) } };
    return { router, report, folder, workspace, listDir, state, deleted, messages, errors };
}

test('removal moves only the selected indexed export folder to Trash', async () => {
    const ctx = createRouter();
    const second = path.join(ctx.folder, 'other-report.json');
    const other = path.join(ctx.listDir, `002_${'b'.repeat(32)}`, 'other-report.json');
    ctx.router.listedExportReports.set(second, ctx.listDir);
    ctx.router.listedExportReports.set(other, ctx.listDir);
    await ctx.router.handleMessage({ command: 'removeExportReport', reportPath: ctx.report });
    assert.deepEqual(ctx.deleted, [{ file: ctx.folder, options: { recursive: true, useTrash: true } }]);
    assert.deepEqual(ctx.messages[0].removedPaths, [ctx.report, second]);
    assert.equal(ctx.router.listedExportReports.has(other), true);
    assert.deepEqual(ctx.errors, []);
});

test('removal rejects unlisted, external, unsafe, changed and unindexed paths', async () => {
    for (const scenario of ['unlisted', 'external', 'no-workspace', 'non-git', 'changed', 'unindexed', 'root-report', 'trash-failure']) {
        const ctx = createRouter();
        let report = ctx.report;
        if (scenario === 'unlisted') ctx.router.listedExportReports.clear();
        if (scenario === 'external') ctx.state.realFolder = path.resolve('/outside/export');
        if (scenario === 'no-workspace') ctx.router.configService.getWorkspaceRootPath = () => '';
        if (scenario === 'non-git') ctx.state.hasGit = false;
        if (scenario === 'changed') ctx.state.directory = false;
        if (scenario === 'unindexed') {
            report = path.join(ctx.listDir, 'important', 'example-report.json');
            ctx.router.listedExportReports.set(report, ctx.listDir);
        }
        if (scenario === 'root-report') {
            report = path.join(ctx.listDir, 'example-report.json');
            ctx.router.listedExportReports.set(report, ctx.listDir);
        }
        if (scenario === 'trash-failure') ctx.state.failDelete = true;
        await ctx.router.handleMessage({ command: 'removeExportReport', reportPath: report });
        assert.deepEqual(ctx.deleted, [], scenario);
        assert.equal(ctx.errors.length, 1, scenario);
        assert.equal(ctx.messages[0].removedPaths, undefined, scenario);
    }
});

test('trash button does not select the row and clears a removed selection', () => {
    const messages = [];
    const selected = [];
    let deleteClick;
    let rowClick;
    const button = { addEventListener: (_event, handler) => { deleteClick = handler; } };
    const row = {
        querySelector: () => button,
        getAttribute: () => '/export/example-report.json',
        addEventListener: (_event, handler) => { rowClick = handler; },
        classList: { add() {}, remove() {} }
    };
    const list = { innerHTML: '', querySelectorAll: () => [row] };
    const count = {};
    const previousDocument = global.document;
    global.document = { getElementById: id => id === 'import-reports-list' ? list : id === 'import-reports-count' ? count : null };
    try {
        const { ImportReportsSidebar } = loadModule(path.resolve(__dirname, '../webview/components/import-tab/import-reports-sidebar.js'), {
            '../../js/core/vscode.bridge.js': { bridge: { postMessage: (command, data) => messages.push({ command, ...data }) } },
            '../../js/core/state.manager.js': { state: {} },
            '../../js/core/dom-safe.js': { escapeHtml: String, escapeAttr: String }
        });
        const sidebar = new ImportReportsSidebar(file => selected.push(file));
        sidebar.reports = [{ fileName: 'example-report.json', filePath: '/export/example-report.json', sizeBytes: 1024, modifiedAt: '' }];
        sidebar.renderSortedReportsItems();
        assert.match(list.innerHTML, /class="import-report-delete"[\s\S]*codicon-trash/);
        let stopped = false;
        deleteClick({ stopPropagation: () => { stopped = true; }, currentTarget: button });
        assert.equal(stopped, true);
        assert.deepEqual(selected, []);
        assert.equal(button.disabled, true);
        assert.deepEqual(messages, [{ command: 'removeExportReport', reportPath: '/export/example-report.json' }]);
        sidebar.handleRemovalResult({ reportPath: '/export/example-report.json' });
        assert.equal(sidebar.reports.length, 1);
        assert.equal(sidebar.pendingRemovals.size, 0);
        rowClick();
        sidebar.handleRemovalResult({ reportPath: '/export/example-report.json', removedPaths: ['/export/example-report.json'] });
        assert.deepEqual(selected, ['/export/example-report.json', '']);
        assert.equal(count.textContent, '(0)');
    } finally {
        global.document = previousDocument;
    }
});
