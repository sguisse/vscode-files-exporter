const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

const originalLoad = Module._load;
const errors = [];
const warnings = [];
let warningChoice;
Module._load = function (request, parent, isMain) {
    if (request === 'vscode') {
        return { window: {
            showErrorMessage: message => errors.push(message),
            showInformationMessage() {},
            createOutputChannel: () => ({ append() {}, dispose() {} }),
            showWarningMessage: async (...args) => {
                warnings.push(args);
                return typeof warningChoice === 'function' ? warningChoice() : warningChoice;
            }
        } };
    }
    return originalLoad.call(this, request, parent, isMain);
};
require.extensions['.ts'] = (module, filename) => {
    const source = fs.readFileSync(filename, 'utf8');
    module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, filename);
};

const { ExportOrchestratorService } = require('../services/export-orchestrator.service.ts');
const { HistoryService } = require('../services/history.service.ts');

test('matching exports reuse a safe folder and external overrides require confirmation', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-override-test-'));
    try {
        const workspace = path.join(root, 'workspace');
        fs.mkdirSync(path.join(workspace, '.git'), { recursive: true });
        const messages = [];
        const service = new ExportOrchestratorService(
            { extensionPath: root },
            { getWorkspaceRootPath: () => workspace, getPythonScriptPath: () => 'exporter.py' },
            { executePython: async () => ({ code: 1, signal: null, stdout: '', stderr: 'test' }) },
            { webview: { postMessage: message => messages.push(message) } }
        );
        const config = { paths: [workspace], destDir: path.join(workspace, 'exports'), format: 'txt', headerText: 'header' };
        await service.run({ ...config, overrideExistingExport: true });
        const [folder] = fs.readdirSync(config.destDir);
        assert.equal(folder, '001_workspace');
        fs.writeFileSync(path.join(config.destDir, folder, 'old.txt'), 'old');
        assert.equal((await service.checkOverrideTarget({ ...config, overrideExistingExport: true })).folderName, folder);
        assert.equal((await service.checkOverrideTarget(config)).folderName, null, 'without Override the config hash is used');
        await service.run({ ...config, overrideExistingExport: true });
        assert.deepEqual(fs.readdirSync(config.destDir), [folder]);
        assert.equal(fs.existsSync(path.join(config.destDir, folder, 'old.txt')), false);

        const external = { ...config, destDir: path.join(root, 'external') };
        await service.run({ ...external, overrideExistingExport: true });
        const [externalFolder] = fs.readdirSync(external.destDir);
        const externalFile = path.join(external.destDir, externalFolder, 'keep.txt');
        const siblingFile = path.join(external.destDir, 'sibling.txt');
        fs.writeFileSync(externalFile, 'keep');
        fs.writeFileSync(siblingFile, 'sibling');
        warningChoice = { title: 'Cancel' };
        await service.run({ ...external, overrideExistingExport: true });
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'keep');
        assert.match(warnings.at(-1)[0], /outside the current workspace/);
        assert.equal(warnings.at(-1)[1].modal, true);
        assert.ok(warnings.at(-1)[1].detail.includes(fs.realpathSync(path.dirname(externalFile))));
        assert.deepEqual(warnings.at(-1).slice(2).map(item => item.title), ['Validate', 'Cancel']);
        assert.equal(messages.at(-1).command, 'exportFinished');

        warningChoice = undefined;
        await service.run({ ...external, overrideExistingExport: true });
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'keep');
        warningChoice = { title: 'Validate' };
        await service.run({ ...external, overrideExistingExport: true });
        assert.equal(fs.existsSync(externalFile), false);
        assert.equal(fs.readFileSync(siblingFile, 'utf8'), 'sibling');
        assert.deepEqual(fs.readdirSync(external.destDir).sort(), [externalFolder, 'sibling.txt'].sort());

        fs.writeFileSync(externalFile, 'old');
        warningChoice = () => {
            fs.renameSync(path.dirname(externalFile), `${path.dirname(externalFile)}-moved`);
            fs.mkdirSync(path.dirname(externalFile));
            fs.writeFileSync(externalFile, 'replacement');
            return { title: 'Validate' };
        };
        await service.run({ ...external, overrideExistingExport: true });
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'replacement');
        assert.match(errors.at(-1), /confirmed export folder has changed/);

        const laterFolder = path.join(external.destDir, '1000_workspace');
        fs.mkdirSync(laterFolder);
        fs.writeFileSync(path.join(laterFolder, 'old.txt'), 'old');
        warningChoice = { title: 'Validate' };
        await service.run({ ...external, overrideExistingExport: true });
        assert.equal(fs.existsSync(path.join(laterFolder, 'old.txt')), false);
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'replacement');

        const saved = HistoryService.prototype.mapFormDataToConfig({ ...config, notebook: true, notebookId: 'notebook-123' });
        assert.equal(saved.headerText, 'header');
        assert.equal(saved.notebook, true);
        assert.equal(saved.notebookId, 'notebook-123');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('Override existing matches the Base Filename only and names the folder after it', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-override-basename-test-'));
    try {
        const workspace = path.join(root, 'workspace');
        fs.mkdirSync(path.join(workspace, '.git'), { recursive: true });
        const service = new ExportOrchestratorService(
            { extensionPath: root },
            { getWorkspaceRootPath: () => workspace, getPythonScriptPath: () => 'exporter.py' },
            { executePython: async () => ({ code: 1, signal: null, stdout: '', stderr: 'test' }) },
            { webview: { postMessage() {} } }
        );
        const config = { paths: [workspace], destDir: path.join(workspace, 'exports'), format: 'txt', baseFilename: 'proj', overrideExistingExport: true };
        await service.run(config);
        assert.deepEqual(fs.readdirSync(config.destDir), ['001_proj']);
        fs.writeFileSync(path.join(config.destDir, '001_proj', 'old.txt'), 'old');

        await service.run({ ...config, headerText: 'changed configuration' });
        assert.deepEqual(fs.readdirSync(config.destDir), ['001_proj']);
        assert.equal(fs.existsSync(path.join(config.destDir, '001_proj', 'old.txt')), false);

        await service.run({ ...config, baseFilename: 'other' });
        assert.deepEqual(fs.readdirSync(config.destDir).sort(), ['001_proj', '002_other']);
        assert.equal((await service.checkOverrideTarget({ ...config, baseFilename: 'other' })).folderName, '002_other');

        const sanitized = await service.checkOverrideTarget({ ...config, baseFilename: 'a/b' });
        assert.equal(sanitized.folderName, null);
        await service.run({ ...config, baseFilename: 'a/b' });
        assert.ok(fs.readdirSync(config.destDir).includes('003_a_b'));
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('non-Git override requires confirmation and keeps workspace boundaries', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-override-confirm-test-'));
    try {
        const workspace = path.join(root, 'workspace');
        const external = path.join(root, 'external');
        fs.mkdirSync(workspace);
        fs.mkdirSync(external);
        const messages = [];
        let runs = 0;
        const service = new ExportOrchestratorService(
            { extensionPath: root },
            { getWorkspaceRootPath: () => workspace, getPythonScriptPath: () => 'exporter.py' },
            { executePython: async () => { runs++; return { code: 1, signal: null, stdout: '', stderr: 'test' }; } },
            { webview: { postMessage: message => messages.push(message) } }
        );
        const config = { paths: [workspace], destDir: path.join(workspace, 'exports'), format: 'txt' };
        await service.run({ ...config, overrideExistingExport: true });
        const [folder] = fs.readdirSync(config.destDir);
        const existing = path.join(config.destDir, folder, 'keep.txt');
        fs.writeFileSync(existing, 'original');

        warningChoice = { title: 'Cancel' };
        await service.run({ ...config, overrideExistingExport: true });
        assert.equal(fs.readFileSync(existing, 'utf8'), 'original');
        assert.equal(runs, 1);
        assert.deepEqual(fs.readdirSync(config.destDir), [folder]);
        assert.match(warnings.at(-1)[0], /no "\.git" directory/);
        assert.equal(warnings.at(-1)[1].modal, true);
        assert.ok(warnings.at(-1)[1].detail.includes(path.dirname(existing)));
        assert.deepEqual(warnings.at(-1).slice(2).map(item => item.title), ['Validate', 'Cancel']);
        assert.ok(messages.some(message => message.text?.includes('override cancelled')));

        warningChoice = undefined;
        await service.run({ ...config, overrideExistingExport: true });
        assert.equal(fs.readFileSync(existing, 'utf8'), 'original');
        assert.equal(runs, 1);

        warningChoice = { title: 'Validate' };
        await service.run({ ...config, overrideExistingExport: true });
        assert.equal(fs.existsSync(existing), false);
        assert.equal(runs, 2);
        assert.deepEqual(fs.readdirSync(config.destDir), [folder]);

        const symlink = path.join(workspace, 'linked');
        fs.symlinkSync(external, symlink, 'dir');
        const linkedConfig = { ...config, destDir: symlink };
        await service.run({ ...linkedConfig, overrideExistingExport: true });
        const [externalFolder] = fs.readdirSync(external);
        const externalFile = path.join(external, externalFolder, 'keep.txt');
        fs.writeFileSync(externalFile, 'external');
        const warningCount = warnings.length;
        await service.run({ ...linkedConfig, overrideExistingExport: true });
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'external');
        assert.equal(warnings.length, warningCount);
        assert.match(errors.at(-1), /outside the current workspace/);

        const externalConfig = { ...config, destDir: external, baseFilename: 'approved', overrideExistingExport: true };
        await service.run(externalConfig);
        const match = await service.checkOverrideTarget(externalConfig);
        const approvedFile = path.join(external, match.folderName, 'approved.txt');
        fs.writeFileSync(approvedFile, 'approved');
        warningChoice = { title: 'Validate' };
        await service.run({ ...externalConfig, overrideExistingExport: true });
        assert.equal(fs.existsSync(approvedFile), false);
        assert.equal(fs.readFileSync(externalFile, 'utf8'), 'external');
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('matching folder lookup and override both select the latest indexed export', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-override-latest-test-'));
    try {
        fs.mkdirSync(path.join(root, '.git'));
        const service = new ExportOrchestratorService(
            { extensionPath: root },
            { getWorkspaceRootPath: () => root, getPythonScriptPath: () => 'exporter.py' },
            { executePython: async () => ({ code: 1, signal: null, stdout: '', stderr: 'test' }) },
            { webview: { postMessage() {} } }
        );
        const config = { paths: [root], destDir: path.join(root, 'exports'), format: 'txt', overrideExistingExport: true };
        const id = path.basename(root);
        fs.mkdirSync(config.destDir);
        const older = path.join(config.destDir, `001_${id}`);
        const latest = path.join(config.destDir, `1000_${id}`);
        fs.mkdirSync(older);
        fs.mkdirSync(latest);
        fs.mkdirSync(path.join(config.destDir, '999_unrelated'));
        fs.writeFileSync(path.join(older, 'keep'), 'old');
        fs.writeFileSync(path.join(latest, 'clear'), 'new');
        assert.equal((await service.checkOverrideTarget(config)).folderName, `1000_${id}`);
        await service.run(config);
        assert.equal(fs.readFileSync(path.join(older, 'keep'), 'utf8'), 'old');
        assert.equal(fs.existsSync(path.join(latest, 'clear')), false);
        await service.run(config);
        assert.deepEqual(fs.readdirSync(config.destDir).sort(), [`001_${id}`, `1000_${id}`, '999_unrelated']);
        const hash = (await service.checkOverrideTarget(config)).configMd5;
        await service.run({ ...config, overrideExistingExport: false });
        assert.equal(fs.existsSync(path.join(config.destDir, `1001_${hash}`)), true);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('Notebook reports TXT count changes only after successful exports', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-notebook-count-test-'));
    try {
        fs.mkdirSync(path.join(root, '.git'));
        let txtCount = 2;
        let code = 0;
        const service = new ExportOrchestratorService(
            { extensionPath: root },
            { getWorkspaceRootPath: () => root, getPythonScriptPath: () => 'exporter.py' },
            { executePython: async (_script, args) => {
                const dest = args[args.indexOf('--dest') + 1];
                for (let i = 0; i < txtCount; i++) fs.writeFileSync(path.join(dest, `${i}.TXT`), 'export');
                fs.writeFileSync(path.join(dest, 'report.json'), '{}');
                fs.mkdirSync(path.join(dest, 'directory.txt'));
                return { code, signal: null, stdout: '', stderr: 'test' };
            } },
            { webview: { postMessage() {} } }
        );
        const config = { paths: [root], destDir: path.join(root, 'exports'), format: 'txt', notebook: true, overrideExistingExport: true };
        assert.deepEqual(await service.run(config), { previousTxtCount: 0, currentTxtCount: 2 });
        assert.equal(await service.run(config), undefined);
        txtCount = 3;
        assert.deepEqual(await service.run(config), { previousTxtCount: 2, currentTxtCount: 3 });
        txtCount = 1;
        assert.deepEqual(await service.run(config), { previousTxtCount: 3, currentTxtCount: 1 });
        txtCount = 2;
        code = 1;
        assert.equal(await service.run(config), undefined);
        code = 0;
        assert.equal(await service.run({ ...config, notebook: false }), undefined);
        assert.equal(await service.run({ ...config, stdoutMode: true }), undefined);
    } finally {
        fs.rmSync(root, { recursive: true, force: true });
    }
});

test('collapsed destination summary shows the icon and selected settings', () => {
    const filename = path.resolve(__dirname, '../webview/js/services/block-summary-builder.js');
    const domFilename = path.resolve(__dirname, '../webview/js/core/dom-safe.js');
    const domModule = new Module(domFilename, module);
    domModule._compile(ts.transpileModule(fs.readFileSync(domFilename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText, domFilename);
    const summaryModule = new Module(filename, module);
    const previousLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent === summaryModule && request === '../core/dom-safe.js') return domModule.exports;
        if (parent === summaryModule && request === './anonymization-manager.js') return {};
        return previousLoad.call(this, request, parent, isMain);
    };
    const fields = {
        baseFilenameIcon: { value: '🌟' }, destDir: { value: '/destination' },
        baseFilename: { value: 'example' }, notebookId: { value: 'id<&' },
        enableToggledConfigInWorkspace: { checked: true },
        overrideExistingExport: { checked: true },
        includeTimestampInFilename: { checked: false },
        notebook: { checked: true }
    };
    let preview = null;
    global.document = {
        getElementById: id => fields[id],
        querySelector: () => preview
    };
    try {
        summaryModule._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, filename);
        const summary = () => summaryModule.exports.BlockSummaryBuilder.computeBlockSummary('block-destination');
        let result = summary();
        assert.match(result, /🌟/);
        assert.match(result, /Toggable config/);
        assert.match(result, /Override existing/);
        assert.match(result, /Notebook ID: <\/strong>id&lt;&amp;/);
        assert.doesNotMatch(result, /Timestamp in filename/);
        fields.baseFilenameIcon.value = '/private/icon.png';
        preview = { src: 'data:image/png;base64,abc' };
        result = summary();
        assert.match(result, /<img src="data:image\/png;base64,abc"/);
        assert.doesNotMatch(result, /\/private\/icon\.png/);
        fields.enableToggledConfigInWorkspace.checked = false;
        fields.overrideExistingExport.checked = false;
        fields.notebook.checked = false;
        fields.notebookId.value = '';
        preview = null;
        result = summary();
        assert.doesNotMatch(result, /Toggable config|Override existing|Notebook|<img/);
    } finally {
        delete global.document;
        Module._load = previousLoad;
    }
});

test('Notebook locks the required values and unlocks them when deselected', () => {
    const filename = path.resolve(__dirname, '../webview/js/core/ui.controller.js');
    const uiModule = new Module(filename, module);
    uiModule.filename = filename;
    uiModule.paths = module.paths;
    const previousLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (parent === uiModule && request.startsWith('.')) return {};
        return previousLoad.call(this, request, parent, isMain);
    };
    try {
        const source = fs.readFileSync(filename, 'utf8');
        uiModule._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, filename);
        const fields = {
            notebook: { checked: true },
            notebookAutoSync: { checked: true },
            'btn-notebook-interactive': { style: {} },
            overrideExistingExport: { checked: false },
            format: { value: 'yaml' },
            includeTimestampInFilename: { checked: true },
            compressContent: { checked: true }
        };
        global.document = { getElementById: id => fields[id] };
        uiModule.exports.UIController.syncNotebookFields();
        assert.equal(fields['btn-notebook-interactive'].style.display, '');
        assert.deepEqual(
            [fields.overrideExistingExport.checked, fields.format.value, fields.includeTimestampInFilename.checked, fields.compressContent.checked],
            [true, 'txt', false, false]
        );
        for (const id of ['overrideExistingExport', 'format', 'includeTimestampInFilename', 'compressContent']) {
            assert.equal(fields[id].disabled, true);
        }
        fields.notebook.checked = false;
        uiModule.exports.UIController.syncNotebookFields();
        assert.equal(fields['btn-notebook-interactive'].style.display, 'none');
        for (const id of ['overrideExistingExport', 'format', 'includeTimestampInFilename', 'compressContent']) {
            assert.equal(fields[id].disabled, false);
        }
        assert.equal(fields.format.value, 'txt');
    } finally {
        delete global.document;
        Module._load = previousLoad;
    }
});
