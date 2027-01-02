const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const test = require('node:test');
const ts = require('typescript');

test('workspace storage preserves ignore files, defaults and recovery discovery', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-storage-test-'));
    const oldLoad = Module._load;
    const oldTs = require.extensions['.ts'];
    let folders = [{ uri: { fsPath: temp } }];
    let target;
    let rootFolder;
    const errors = [];
    try {
        Module._load = function (request, ...args) {
            if (request === 'vscode') return {
                workspace: {
                    get workspaceFolders() { return folders; },
                    getConfiguration: () => ({ get: (key) => key === 'targetExportedFilesFolder' ? target
                        : key === 'targetWorkspaceFileExporterFolder' ? rootFolder : undefined })
                },
                window: { showErrorMessage: (message) => errors.push(message) },
                EventEmitter: class { event = () => {}; dispose() {} }
            };
            return oldLoad.call(this, request, ...args);
        };
        require.extensions['.ts'] = (loaded, filename) => loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, filename);
        const { ConfigService } = require('../services/config.service.ts');
        const config = new ConfigService();
        config.ensureWorkspaceStorage();
        const ignore = path.join(temp, '.file-exporter', '.gitignore');
        assert.equal(fs.readFileSync(ignore, 'utf8'), '*\n');
        config.ensureWorkspaceStorage();
        fs.writeFileSync(ignore, 'custom\n');
        config.ensureWorkspaceStorage();
        assert.equal(fs.readFileSync(ignore, 'utf8'), 'custom\n');
        fs.unlinkSync(ignore);
        config.ensureWorkspaceStorage();
        assert.equal(fs.readFileSync(ignore, 'utf8'), '*\n');

        const extension = path.join(temp, 'extension');
        const assets = path.join(extension, 'assets', 'ai-chat', 'git-patch');
        fs.mkdirSync(assets, { recursive: true });
        fs.writeFileSync(path.join(assets, 'update-from-git-patch.sh'), 'echo v1\n');
        fs.writeFileSync(path.join(assets, 'git-generated.patch'), '');
        const copiedScript = path.join(temp, '.file-exporter', 'git-patch', 'update-from-git-patch.sh');
        config.ensureWorkspaceStorage(extension);
        assert.equal(fs.readFileSync(copiedScript, 'utf8'), 'echo v1\n');
        assert.equal(fs.existsSync(path.join(temp, '.file-exporter', 'git-patch', 'git-generated.patch')), true);
        fs.writeFileSync(copiedScript, 'edited in the workspace');
        fs.writeFileSync(path.join(assets, 'update-from-git-patch.sh'), 'echo v2\n');
        config.ensureWorkspaceStorage(extension);
        assert.equal(fs.readFileSync(copiedScript, 'utf8'), 'edited in the workspace', 'existing git-patch tools are never overwritten');

        assert.equal(config.getDefaultExportDirPath(), path.join(temp, '.file-exporter', 'exported-files'));
        rootFolder = 'kit';
        assert.equal(config.getDefaultExportDirPath(), path.join(temp, 'kit', 'exported-files'));
        target = '$targetWorkspaceFileExporterFolder/archive';
        assert.equal(config.getDefaultExportDirPath(), path.join(temp, 'kit', 'archive'));
        assert.equal(config.resolveConfiguredPath('${workspaceFolder}/${targetExportedFilesFolder}', ''), path.join(temp, 'kit', 'archive'));
        rootFolder = undefined;
        target = 'custom-exports';
        assert.equal(config.getDefaultExportDirPath(), path.join(temp, 'custom-exports'));
        folders = [];
        config.ensureWorkspaceStorage();
        assert.equal(config.getDefaultExportDirPath(), path.join(os.homedir(), '.exported-files', 'save'));
        assert.deepEqual(errors, []);
        const blocked = path.join(temp, 'blocked');
        fs.mkdirSync(blocked);
        fs.writeFileSync(path.join(blocked, '.file-exporter'), 'not a directory');
        folders = [{ uri: { fsPath: blocked } }];
        const oldConsoleError = console.error;
        try {
            console.error = () => {};
            config.ensureWorkspaceStorage();
        } finally {
            console.error = oldConsoleError;
        }
        assert.equal(errors.length, 1);
        assert.match(errors[0], /Failed to initialize Files Exporter storage/);

        const { AiChatPatchService } = require('../services/ai-chat/ai-chat-patch.service.ts');
        const file = path.join(temp, 'a.txt');
        fs.writeFileSync(file, 'original');
        const snapshot = await new AiChatPatchService().createRecoverySnapshot(temp, ['a.txt']);
        assert.equal(path.dirname(snapshot), path.join(temp, '.file-exporter', 'recovery-snapshots'));
        assert.equal(fs.readFileSync(path.join(snapshot, 'files', 'a.txt'), 'utf8'), 'original');

        const storage = path.join(temp, '.file-exporter');
        const zip = path.join(storage, 'recovery-snapshots', 'new.zip');
        fs.writeFileSync(zip, '');
        const legacy = path.join(temp, 'exports', '.recovery-snapshots', 'old.zip');
        fs.mkdirSync(path.dirname(legacy), { recursive: true });
        fs.writeFileSync(legacy, '');
        const { DiffPreviewProvider } = require('../services/diff-preview.provider.ts');
        const snapshots = await new DiffPreviewProvider().discoverRecoverySnapshots([storage, temp, storage]);
        assert.deepEqual(snapshots.map((item) => item.zipPath).sort(), [zip, legacy].sort());
    } finally {
        Module._load = oldLoad;
        if (oldTs) require.extensions['.ts'] = oldTs;
        else delete require.extensions['.ts'];
        fs.rmSync(temp, { recursive: true, force: true });
    }
});
