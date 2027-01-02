const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Module = require('node:module');
const os = require('node:os');
const ts = require('typescript');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

test('Fix in Chat prepares every patch file, using one manifest at ten and rejecting escaped paths', async () => {
    const oldLoad = Module._load;
    const oldTs = require.extensions['.ts'];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vfe-fix-test-'));
    try {
        Module._load = function (request, ...args) {
            if (request === 'vscode') return {
                window: { showErrorMessage: () => {}, showInformationMessage: () => {}, createOutputChannel: () => ({ append() {} }) },
                env: { clipboard: { writeText: async () => {} } }
            };
            if (request === './rag.handler') return { describeError: (error) => error instanceof Error ? error.message : String(error) };
            return oldLoad.call(this, request, ...args);
        };
        require.extensions['.ts'] = (loaded, filename) => loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
        }).outputText, filename);
        const { AiChatHandler } = require('../handlers/ai-chat.handler.ts');
        const { AiChatConfigService } = require('../services/ai-chat/ai-chat-config.service.ts');
        const config = new AiChatConfigService({ getAiChatRawConfigSetting: () => '' }, path.resolve(__dirname, '../..'), path.join(dir, 'storage'));
        assert.equal(config.loadPresets('expecteds').doc.items[0].id, 'blank');
        await config.savePresets('expecteds', { defaultId: 'fix', items: [{ id: 'fix', label: 'Fix', content: 'Fix the tests' }] });
        assert.equal(config.loadPresets('expecteds').doc.items[0].content, 'Fix the tests');
        const { ReferenceInjectionService } = require('../services/ai-chat/providers/reference-injection.service.ts');
        const large = path.join(dir, 'large.txt');
        fs.writeFileSync(large, 'x'.repeat(80000));
        const injection = new ReferenceInjectionService();
        const params = { mode: 'inline-envelope', contextText: '', expectedText: 'Fix', outputText: '', injectedSkills: [], filesToAttach: [large], notebooksToAttach: [], workspaceRoot: dir, maxContextTokens: 4096 };
        assert.match(injection.prepare(params).userTurnContent, /truncated/);
        const required = injection.prepare({ ...params, requiredFiles: [large] });
        assert.match(required.injectedReferences.skippedFiles[0].reason, /context window budget/);
        assert.doesNotMatch(required.userTurnContent, /truncated/);
        const preflight = Object.create(AiChatHandler.prototype);
        const preflightMessages = [];
        preflight.panel = { webview: { postMessage: (message) => preflightMessages.push(message) } };
        preflight.configService = {
            getAiChatHeadless: () => true,
            getAiChatResponseTimeoutSeconds: () => 30,
            getRepoName: () => 'repo',
            getActiveWorkspaceRootPath: () => dir,
            getWorkspaceRootPath: () => dir
        };
        preflight.aiConfigService = {
            getTargetById: () => ({ id: 'target', name: 'Target', transport: 'openai-compatible' }),
            getTargetModelsConfig: () => ({ options: [{ id: 'small', maxInputTokens: 4096 }], defaultOptionId: 'small' }),
            getTargetNotebooksConfig: () => undefined
        };
        preflight.providerRegistry = { getForTarget: () => ({ getCapabilities: () => ({
            category: 'local', sessionMemory: 'client-replay', referenceInjection: 'inline-envelope', supportsNotebooks: false
        }) }) };
        preflight.sessionAttachmentLedger = new Map();
        preflight.inspectExternalFile = (filePath) => ({ path: filePath, exists: true, isFile: true, sizeBytes: 80000, mtimeMs: 1 });
        preflight.loadRequestedSkills = () => [];
        preflight.buildRagEnvelope = async () => '';
        preflight.postTerminal = () => {};
        let capturedParams;
        preflight.referenceInjectionService = { prepare: (input) => { capturedParams = input; return injection.prepare(input); } };
        await preflight.handleRunPrompt({ request: {
            targetId: 'target', newSession: true, expectedText: 'Fix',
            references: { externalFiles: [{ path: large, source: 'disk' }] },
            reattachedFilePaths: [large]
        } });
        assert.match(capturedParams.contextText, /use the latest content instead of earlier copies/);
        assert.deepEqual(capturedParams.requiredFiles, [large]);
        assert.match(preflightMessages.at(-1).error, /Cannot reattach all requested files/);
        const skill = { id: 'custom', name: 'Custom', description: '', instructions: 'version one' };
        const records = [];
        const sent = [];
        const transcript = [];
        const provider = {
            getCapabilities: () => ({ category: 'local', sessionMemory: 'client-replay', referenceInjection: 'inline-envelope', supportsNotebooks: false }),
            sendPrompt: async (target, request, prepared) => {
                sent.push(prepared);
                return { targetId: 'target', targetName: 'Target', sessionUrl: 'session', sessionName: 'Session', rawResponse: 'done', turnCount: sent.length, durationMs: 1, parsed: { patchText: '', commitMessage: '', responseKind: 'text', affectedFiles: [] } };
            }
        };
        preflight.aiConfigService.getTargetById = () => ({ id: 'target', name: 'Target', transport: 'openai-compatible' });
        preflight.providerRegistry = {
            getForTarget: () => provider,
            getCapabilitiesForTarget: () => provider.getCapabilities(),
            getRuntimeStatusSafe: async () => ({})
        };
        preflight.loadRequestedSkills = () => [{ ...skill }];
        preflight.referenceInjectionService = injection;
        preflight.aiHistoryService = {
            append: async (entry) => { const saved = { ...entry, id: String(records.length + 1), timestamp: new Date().toISOString() }; records.push(saved); return saved; },
            update: async (id, fields) => Object.assign(records.find((entry) => entry.id === id), fields),
            getEntriesForSession: async () => records
        };
        preflight.sessionTranscriptService = {
            withSessionLock: async (key, fn) => fn(),
            getMessages: () => transcript,
            appendTurn: (key, user, assistant) => { transcript.push({ role: 'user', content: user }, { role: 'assistant', content: assistant }); return transcript.length / 2; },
            replaceSession: (key, messages) => { transcript.splice(0, transcript.length, ...messages); return messages.length / 2; },
            clearSession: () => transcript.splice(0)
        };
        preflight.browserDaemon = { getStatus: () => ({}) };
        preflight.buildProviderContext = () => ({});
        preflight.postProgress = () => {};
        preflight.postStatus = () => {};
        preflight.listEnrichedSessions = async () => [];
        const skillRequest = {
            targetId: 'target', newSession: true, expectedText: 'Go', contextText: '', outputText: '',
            references: { externalFiles: [], extraSkillIds: ['custom'], attachPolicy: 'new-session-or-changed' }
        };
        preflight.loadRequestedSkills = () => [];
        await preflight.handleRunPrompt({ request: { ...skillRequest, reattachedSkillIds: ['custom'] } });
        assert.match(preflightMessages.at(-1).error, /Cannot re-attach missing skill YAML/);
        preflight.loadRequestedSkills = () => [{ ...skill }];
        await preflight.handleRunPrompt({ request: skillRequest });
        assert.match(sent[0].systemInstructions, /version one/);
        assert.match(transcript[0].content, /version one/);
        assert.ok(records[0].skillAttachments.custom);
        skillRequest.newSession = false;
        await preflight.handleRunPrompt({ request: skillRequest });
        assert.equal(sent[1].systemInstructions, '');
        skill.instructions = 'version two';
        await preflight.handleRunPrompt({ request: skillRequest });
        assert.match(sent[2].systemInstructions, /version two/);
        assert.match(sent[2].userTurnContent, /latest instructions/);
        await preflight.handleRunPrompt({ request: { ...skillRequest, reattachedSkillIds: ['custom'] } });
        assert.match(sent[3].systemInstructions, /version two/);
        preflight.sessionAttachmentLedger.clear();
        await preflight.handleLoadSession({ sessionKey: 'saved' });
        assert.match(transcript[0].content, /version one/);
        await preflight.handleRunPrompt({ request: skillRequest });
        assert.equal(sent[4].systemInstructions, '');
        const live = path.join(dir, 'live.txt');
        fs.writeFileSync(live, 'alpha content');
        preflight.inspectExternalFile = AiChatHandler.prototype.inspectExternalFile;
        const liveRequest = {
            targetId: 'target', expectedText: 'Read the file', contextText: '', outputText: '',
            references: { externalFiles: [{ path: live, source: 'disk', label: 'live.txt' }], extraSkillIds: [], attachPolicy: 'new-session-or-changed' }
        };
        await preflight.handleRunPrompt({ request: { ...liveRequest, newSession: true } });
        assert.match(sent.at(-1).userTurnContent, /alpha content/);
        await preflight.handleRunPrompt({ request: { ...liveRequest, newSession: false } });
        assert.doesNotMatch(sent.at(-1).userTurnContent, /alpha content/, 'an unchanged attachment is not sent again');
        await preflight.handleRunPrompt({ request: { ...liveRequest, newSession: false, reattachedFilePaths: [live] } });
        assert.match(sent.at(-1).userTurnContent, /alpha content/, 're-attach sends the file again');
        fs.writeFileSync(live, 'gamma content, edited on disk');
        await preflight.handleRunPrompt({ request: { ...liveRequest, newSession: false } });
        assert.match(sent.at(-1).userTurnContent, /gamma content, edited on disk/, 'a changed file is read from disk');
        await preflight.handleRunPrompt({ request: { ...liveRequest, newSession: false, reattachedFilePaths: [live] } });
        assert.match(sent.at(-1).userTurnContent, /gamma content, edited on disk/, 're-attach reloads the latest content');
        const { AiChatPatchService } = require('../services/ai-chat/ai-chat-patch.service.ts');
        fs.mkdirSync(path.join(dir, 'scripts'));
        const scriptPath = path.join(dir, 'scripts', 'check.sh');
        fs.writeFileSync(scriptPath, '#!/usr/bin/env bash\npwd\n');
        const scriptResult = await new AiChatPatchService().runValidationScript(dir, 'scripts/check.sh');
        assert.equal(scriptResult.status, 'passed');
        assert.equal(scriptResult.output, fs.realpathSync(dir));
        const repo = path.join(dir, 'repo');
        fs.mkdirSync(repo);
        require('node:child_process').execFileSync('git', ['init', '-q'], { cwd: repo });
        fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ scripts: { compile: 'node -e 0' } }));
        const tools = path.join(repo, '.file-exporter', 'git-patch');
        fs.mkdirSync(tools, { recursive: true });
        fs.copyFileSync(path.resolve(__dirname, '../../assets/ai-chat/git-patch/update-from-git-patch.sh'), path.join(tools, 'update-from-git-patch.sh'));
        const notes = path.join(repo, 'notes.txt');
        fs.writeFileSync(notes, 'one\ntwo\nthree\nfour\n');
        const apply = (patchText, gitPatchToolsDir = tools) => new AiChatPatchService().applyAndCommit({
            patchText, commitMessage: '', commitAfterValidation: false, workspaceRoot: repo, gitPatchToolsDir,
            tempPatchPath: path.join(dir, 'apply.patch'), validators: []
        });
        const header = 'diff --git a/notes.txt b/notes.txt\n--- a/notes.txt\n+++ b/notes.txt\n';
        const addLine = `${header}@@ -1,4 +1,5 @@\n one\n two\n three\n+added\n four`;
        const applied = await apply(addLine);
        assert.equal(applied.applied, true, applied.error);
        assert.equal(fs.readFileSync(notes, 'utf8'), 'one\ntwo\nthree\nadded\nfour\n');
        assert.equal(fs.readFileSync(path.join(tools, 'git-generated.patch'), 'utf8'), `${addLine}\n`, 'the script reads the overridden patch');
        const reapplied = await apply(addLine);
        assert.equal(reapplied.applied, false);
        assert.match(reapplied.error, /update-from-git-patch\.sh failed/);
        assert.equal(fs.readFileSync(notes, 'utf8'), 'one\ntwo\nthree\nadded\nfour\n');
        assert.match((await apply(addLine, path.join(repo, 'missing'))).error, /not found/);
        const { extractAffectedFilesFromPatch, parseAiChatResponse } = require('../services/ai-chat/ai-chat-response-parser.util.ts');
        assert.deepEqual(extractAffectedFilesFromPatch('diff --git "a/old name " "b/new name "\n'), ['old name ', 'new name ']);
        const fence = '```';
        for (const content of ['', '  \n ', 'one', 'one\n', '  indented\nflush\n\nlast: line # kept', '  indented\nflush\n\nlast: line # kept', 'one']) {
            config.addPromptHistory('expecteds', content);
        }
        const stored = config.loadPromptHistory('expecteds');
        assert.deepEqual(stored.map((entry) => entry.content), ['one', '  indented\nflush\n\nlast: line # kept', 'one']);
        config.addPromptHistory('outputs', 'first line\nsecond line');
        assert.match(fs.readFileSync(path.join(dir, 'storage', 'ai-chat', 'outputs-history.yaml'), 'utf8'), /- at: ".+Z"\n    content: \|-\n {6}first line\n {6}second line\n/);
        config.removePromptHistory('expecteds', stored[1].at);
        assert.equal(config.loadPromptHistory('expecteds').some((entry) => entry.content.includes('indented')), false);
        assert.deepEqual(config.loadPromptHistory('contexts'), []);
        assert.deepEqual(parseAiChatResponse(`Need these:\n${fence}plaintext\nsrc/a.ts\nsrc/b.css\n${fence}`).missingFiles, ['src/a.ts', 'src/b.css']);
        assert.deepEqual(parseAiChatResponse(`${fence}plaintext\nsrc/a.ts\n- src/b.ts\n${fence}`).missingFiles, []);
        const handler = Object.create(AiChatHandler.prototype);
        const messages = [];
        handler.panel = { webview: { postMessage: (message) => messages.push(message) } };
        handler.context = { globalStorageUri: { fsPath: path.join(dir, 'storage') } };
        handler.configService = { getWorkspaceRootPath: () => dir, getActiveWorkspaceRootPath: () => dir };
        handler.inspectExternalFile = (filePath) => ({ path: filePath, exists: fs.existsSync(filePath), isFile: true });
        const exportDir = path.join(dir, 'exports');
        fs.mkdirSync(exportDir);
        for (const name of ['run-tree.json', 'run-exported-tree.json', 'run-report.json', 'run.log', 'data.yaml']) {
            fs.writeFileSync(path.join(exportDir, name), '{}');
        }
        handler.configService.getDefaultExportDirPath = () => exportDir;
        assert.deepEqual(handler.resolveLatestExportInfo(undefined, null).files.map((f) => path.basename(f.path)), ['data.yaml']);
        const names = Array.from({ length: 10 }, (_, index) => `file ${index}.txt`);
        names.forEach((name) => fs.writeFileSync(path.join(dir, name), `content ${name}\n`));
        const { ClipboardService } = require('../services/clipboard/clipboard.service.ts');
        const originalClipboardRead = ClipboardService.prototype.readFilesFromClipboard;
        try {
            ClipboardService.prototype.readFilesFromClipboard = async () => [path.join(dir, names[0]), path.join(dir, names[0])];
            await handler.handleMessage({ command: 'aiChatAddWorkspaceExternalFiles', mode: 'clipboard', promptPaste: true, repoKey: 'repo', sessionGeneration: 2 });
            assert.equal(messages.at(-1).command, 'aiChatPromptClipboardFiles');
            assert.equal(messages.at(-1).files.length, 1);
            assert.equal(messages.at(-1).repoKey, 'repo');
            assert.equal(messages.at(-1).sessionGeneration, 2);
            ClipboardService.prototype.readFilesFromClipboard = async () => [];
            await handler.handleMessage({ command: 'aiChatAddWorkspaceExternalFiles', mode: 'clipboard', promptPaste: true });
            assert.deepEqual(messages.at(-1).files, []);
            ClipboardService.prototype.readFilesFromClipboard = async () => { throw new Error('clipboard unavailable'); };
            await handler.handleMessage({ command: 'aiChatAddWorkspaceExternalFiles', mode: 'clipboard', promptPaste: true });
            assert.match(messages.at(-1).error, /clipboard unavailable/);
            const originalDragRead = ClipboardService.prototype.readFilesFromDrag;
            try {
                ClipboardService.prototype.readFilesFromDrag = async () => [path.join(dir, names[0]), path.join(dir, names[1])];
                await handler.handleMessage({ command: 'aiChatAddWorkspaceExternalFiles', mode: 'drop', rawItems: [], fileNames: [names[1]] });
                assert.deepEqual(messages.at(-1).files.map((file) => file.path), [path.join(dir, names[1])]);
            } finally {
                ClipboardService.prototype.readFilesFromDrag = originalDragRead;
            }
        } finally {
            ClipboardService.prototype.readFilesFromClipboard = originalClipboardRead;
        }
        const patch = (files) => files.map((name) => `diff --git "a/${name}" "b/${name}"`).join('\n');
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: patch(names.slice(0, 9)) });
        assert.deepEqual(messages.at(-1).files.map((f) => path.basename(f.path)), names.slice(0, 9));
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: patch(names) });
        assert.equal(messages.at(-1).files.length, 1);
        const manifest = JSON.parse(fs.readFileSync(messages.at(-1).files[0].path, 'utf8'));
        assert.deepEqual(manifest.files.map((file) => file.filename), names);
        assert.equal(manifest.files[9].content, 'content file 9.txt\n');
        const unicode = 'é.txt';
        fs.writeFileSync(path.join(dir, unicode), 'unicode');
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: `${patch(names)}\ndiff --git "a/\\303\\251.txt" "b/\\303\\251.txt"` });
        assert.equal(JSON.parse(fs.readFileSync(messages.at(-1).files[0].path, 'utf8')).files.length, 11);
        fs.writeFileSync(path.join(dir, names[9]), Buffer.from([255]));
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: patch(names) });
        assert.match(messages.at(-1).error, /non-UTF-8.*file 9/);
        fs.writeFileSync(path.join(dir, names[9]), 'restored');
        fs.unlinkSync(path.join(dir, names[0]));
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: patch(names.slice(0, 2)) });
        assert.deepEqual(messages.at(-1).missing, [names[0]]);
        assert.equal(messages.at(-1).files.length, 1);
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: 'diff --git a/../secret b/../secret' });
        assert.match(messages.at(-1).error, /outside the workspace/);
        fs.symlinkSync('/etc/hosts', path.join(dir, 'linked.txt'));
        await handler.handleMessage({ command: 'aiChatPrepareFix', patchText: 'diff --git a/linked.txt b/linked.txt' });
        assert.match(messages.at(-1).error, /resolves outside/);
        const scriptEntry = {
            id: 'script-entry',
            patchApplied: true,
            patchText: 'diff --git a/scripts/check.sh b/scripts/check.sh',
            validationScripts: []
        };
        handler.aiHistoryService = {
            findById: async (id) => id === scriptEntry.id ? scriptEntry : undefined,
            update: async (id, patch) => Object.assign(scriptEntry, patch)
        };
        handler.patchService = new AiChatPatchService();
        handler.postTerminal = () => {};
        await handler.handleMessage({
            command: 'aiChatRunValidationScript',
            historyId: scriptEntry.id,
            scriptPath: 'scripts/check.sh'
        });
        assert.equal(messages.at(-1).command, 'aiChatValidationScriptResult');
        assert.equal(messages.at(-1).result.status, 'passed');
        assert.deepEqual(scriptEntry.validationScripts.map((item) => item.scriptPath), ['scripts/check.sh']);
        await handler.handleMessage({
            command: 'aiChatRunValidationScript',
            historyId: scriptEntry.id,
            scriptPath: '../outside.sh'
        });
        assert.equal(messages.at(-1).command, 'aiChatValidationScriptError');
    } finally {
        delete require.cache[require.resolve('../handlers/ai-chat.handler.ts')];
        Module._load = oldLoad;
        if (oldTs) require.extensions['.ts'] = oldTs;
        else delete require.extensions['.ts'];
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('host saves commit edits and applied state even when validation fails', async () => {
    const oldLoad = Module._load;
    const oldTs = require.extensions['.ts'];
    const notifications = [];
    try {
        Module._load = function (request, ...args) {
            if (request === 'vscode') return { window: {
                showErrorMessage: (message) => notifications.push(message),
                showWarningMessage: async () => 'Revert Patch',
                showInformationMessage: () => {}
            } };
            if (request === './rag.handler') return {};
            return oldLoad.call(this, request, ...args);
        };
        require.extensions['.ts'] = (loaded, filename) => loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, filename);
        const { AiChatHandler } = require('../handlers/ai-chat.handler.ts');
        const handler = Object.create(AiChatHandler.prototype);
        const history = { id: 'first', commitMessage: 'Original' };
        const messages = [];
        handler.panel = { webview: { postMessage: (message) => messages.push(message) } };
        handler.aiHistoryService = {
            update: async (id, patch) => Object.assign(history, patch),
            appendError: async (id, error, patch) => Object.assign(history, patch)
        };
        handler.configService = {
            getWorkspaceRootPath: () => '/workspace',
            getTargetWorkspaceFileExporterFolder: () => '.file-exporter',
            getAiChatPatchTempFilePath: () => '/temp.patch'
        };
        handler.aiConfigService = { loadValidators: () => ({ doc: { validators: [] } }) };
        const validationCalls = [];
        handler.patchService = {
            applyAndCommit: async () => ({
                applied: true, committed: false, snapshotPath: '/snapshot',
                affectedFiles: [], validators: [], allValidatorsPassed: false, error: 'Validation failed'
            }),
            getLastSnapshotDir: () => '/snapshot',
            revertLastPatch: async () => ({ restoredCount: 1, removedNewCount: 1, restoredFiles: ['restored.ts'] }),
            runValidators: async (...args) => {
                validationCalls.push(args);
                return [{ label: 'TypeScript', status: 'passed', commandDisplay: 'check' }];
            }
        };
        handler.postTerminal = handler.postStatus = handler.postProgress = () => {};
        await handler.handleMessage({ command: 'aiChatUpdateCommitMessage', historyId: 'first', commitMessage: 'Edited' });
        assert.equal(history.commitMessage, 'Edited');
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        assert.equal(history.patchApplied, true);
        assert.equal(messages.at(-1).historyEntry.patchApplied, true);
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'first' });
        assert.match(messages.at(-1).error, /latest validated or committed/);
        assert.equal(history.patchApplied, true);
        handler.patchService.applyAndCommit = async () => ({
            applied: true, committed: true, commitSha: 'abc123', snapshotPath: '/snapshot',
            affectedFiles: [], validators: [], allValidatorsPassed: true
        });
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        assert.equal(history.commitSha, 'abc123');
        assert.equal(messages.at(-1).revertHistoryId, 'first');
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'second' });
        assert.match(messages.at(-1).error, /latest validated or committed/);
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'first' });
        assert.equal(history.patchApplied, false);
        assert.equal(messages.at(-1).historyId, 'first');
        assert.deepEqual(validationCalls[0].slice(0, 3), ['/workspace', ['restored.ts'], []]);
        assert.equal(messages.at(-1).validators[0].status, 'passed');
        assert.equal(messages.at(-1).validationError, '');
        assert.equal(notifications.length, 2);
        handler.patchService.runValidators = async () => [{ label: 'Lint', status: 'failed', commandDisplay: 'lint', output: 'bad' }];
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'first' });
        assert.match(messages.at(-1).error, /latest validated or committed/);
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'first' });
        assert.match(messages.at(-1).validationError, /validation failed: Lint/);
        assert.equal(messages.at(-1).validators[0].status, 'failed');
        handler.patchService.runValidators = async () => { throw new Error('validator crashed'); };
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        await handler.handleMessage({ command: 'aiChatRevertLastPatch', historyId: 'first' });
        assert.match(messages.at(-1).validationError, /validation could not run: validator crashed/);
        assert.equal(history.patchApplied, false);
        handler.patchService.applyAndCommit = async (params) => {
            params.onSnapshotCreated();
            params.onApplied();
            throw new Error('Validator crashed');
        };
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        assert.equal(history.patchApplied, true);
        assert.equal(messages.at(-1).result.applied, true);
    } finally {
        Module._load = oldLoad;
        if (oldTs) require.extensions['.ts'] = oldTs;
        else delete require.extensions['.ts'];
    }
});

test('patch selection retains edited commit messages and disables applied patches until reverted', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            const file = path.resolve(root, `.${url.pathname === '/' ? '/webview.html' : url.pathname}`);
            if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
            let body = fs.readFileSync(file);
            if (url.pathname === '/') {
                body = Buffer.from(body.toString()
                    .replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, '')
                    .replace(/<script[^>]*src="main\.js"[^>]*><\/script>/, ''));
            }
            const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css'
                : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
            return route.fulfill({ contentType: type, body });
        });
        await page.addInitScript(() => {
            window.messages = [];
            window.acquireVsCodeApi = () => ({ postMessage: (message) => messages.push(message), getState: () => ({}), setState: () => {} });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            const { AiChatTab } = await import('/components/ai-chat-tab/ai-chat-tab.js');
            window.tab = new AiChatTab();
            tab.init();
            const patch = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new';
            tab.state.sessionEntries = [
                { id: 'first', patchText: patch, rawResponse: patch, commitMessage: 'First commit', status: 'received' },
                { id: 'second', patchText: patch, rawResponse: patch, commitMessage: 'Second commit', status: 'received' }
            ];
            tab.llmResultPane.renderThread(tab.state.sessionEntries, 'second');
            document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click();
        });
        await page.evaluate(() => {
            tab.state.activeSession = { sessionUrl: 'session' };
            const file = { path: '/same.txt', label: 'same.txt', source: 'disk', exists: true, isFile: true, sizeBytes: 3, mtimeMs: 1 };
            tab.referencesTab.mergeExternalFiles([file]);
            tab.state.sessionLedger = { sessionUrl: 'session', files: { '/same.txt': { fingerprint: '/same.txt|3|1', turn: 1 } } };
            tab.referencesTab.renderExternalFiles();
        });
        const fileRow = page.locator('[data-file-path="/same.txt"]');
        assert.match(await fileRow.textContent(), /Attached \(T1\)/);
        assert.deepEqual(await fileRow.locator('.ai-chat-ref-row-actions button').evaluateAll((buttons) =>
            buttons.map((button) => button.title)), ['Force file to be reattached on next send', 'Open file in VS Code', 'Remove file reference', 'Copy reference title']);
        await page.evaluate(() => tab.syncActiveRefsDisplay());
        const chipDot = page.locator('#ai-chat-active-refs-chips [data-reattach-file-path="/same.txt"]');
        assert.equal(await chipDot.count(), 1, 'the attached green dot is a re-attach button');
        await chipDot.evaluate((button) => button.click());
        assert.equal(await page.evaluate(() => tab.state.reattachedFilePaths.has('/same.txt')), true);
        assert.equal(await chipDot.count(), 0, 'the dot stops offering re-attach once it is pending');
        assert.match(await fileRow.textContent(), /Will re-attach/);
        await page.evaluate(() => { tab.state.reattachedFilePaths.delete('/same.txt'); tab.syncActiveRefsDisplay(); });
        await fileRow.locator('[data-reattach-file-path]').evaluate((button) => button.click());
        assert.match(await fileRow.textContent(), /Will re-attach/);
        assert.deepEqual(await page.evaluate(() => tab.collectPromptRequest().reattachedFilePaths), ['/same.txt']);
        await page.evaluate(() => {
            tab.state.reattachedFilePaths.clear();
            tab.referencesTab.mergeExternalFiles([{ path: '/same.txt', label: 'same.txt', exists: true, isFile: true, sizeBytes: 4, mtimeMs: 2 }]);
        });
        assert.match(await fileRow.textContent(), /Will re-attach/);
        assert.equal(await page.evaluate(() => tab.state.externalFiles.find((file) => file.path === '/same.txt').sizeBytes), 4);
        await page.evaluate(() => {
            tab.referencesTab.removeExternalFile('/same.txt');
            tab.state.reattachedFilePaths.clear();
            tab.state.activeSession = null;
        });
        for (const id of ['ai-chat-context-text', 'ai-chat-expected-text', 'ai-chat-output-text']) {
            const result = await page.evaluate((target) => {
                const data = new DataTransfer();
                data.setData('text/plain', 'ordinary text');
                const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
                document.getElementById(target).dispatchEvent(event);
                const message = messages.filter((item) => item.command === 'aiChatAddWorkspaceExternalFiles').at(-1);
                tab.handleMessage({
                    command: 'aiChatPromptClipboardFiles',
                    repoKey: message.repoKey, sessionGeneration: message.sessionGeneration,
                    files: [{ path: '/copied.txt', label: 'copied.txt', exists: true, isFile: true }]
                });
                return { prevented: event.defaultPrevented, mode: message.mode, promptPaste: message.promptPaste };
            }, id);
            assert.deepEqual(result, { prevented: false, mode: 'clipboard', promptPaste: true });
        }
        assert.equal(await page.evaluate(() => tab.state.externalFiles.filter((file) => file.path === '/copied.txt').length), 1);
        assert.equal(await page.evaluate(() => tab.state.reattachedFilePaths.has('/copied.txt')), true);
        assert.match(await page.locator('[data-file-path="/copied.txt"]').textContent(), /Will re-attach/);
        await page.evaluate(() => {
            const data = new DataTransfer();
            document.getElementById('ai-chat-context-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data }));
            const message = messages.filter((item) => item.command === 'aiChatAddWorkspaceExternalFiles').at(-1);
            tab.state.sessionGeneration++;
            tab.handleMessage({
                command: 'aiChatPromptClipboardFiles', repoKey: message.repoKey,
                sessionGeneration: message.sessionGeneration,
                files: [{ path: '/stale.txt', label: 'stale.txt', exists: true, isFile: true }]
            });
        });
        assert.equal(await page.evaluate(() => tab.state.externalFiles.some((file) => file.path === '/stale.txt')), false);
        assert.ok(await page.evaluate(() => messages.some((message) => message.text?.includes('repository or session changed'))));
        await page.evaluate(() => {
            const id = 'git-patch-manifest-builder';
            const skill = { id, name: 'Git Patch', description: 'Patch', instructions: 'Latest', isExtra: false, modifiedAt: '2027-01-01' };
            tab.state.bundle = { skills: { [id]: skill }, extraSkills: [] };
            tab.state.selectedExtraSkillIds = [];
            tab.state.reattachedSkillIds.clear();
            document.getElementById('ai-chat-inject-skill-patch').checked = true;
            document.getElementById('ai-chat-inject-skill-missing').checked = false;
            tab.state.inFlightSkillIds = [id];
            tab.state.inFlightOutputSkillIds = [id];
            tab.handleMessage({ command: 'aiChatRunError', cancelled: true });
            window.failedSkillState = {
                checked: document.getElementById('ai-chat-inject-skill-patch').checked,
                retry: tab.state.reattachedSkillIds.has(id)
            };
            const request = tab.collectPromptRequest();
            window.skillRequest = request;
            tab.state.reattachedSkillIds.clear();
            tab.state.inFlightOutputSkillIds = request.injectSkills;
            const info = { fingerprint: 'hash', turn: 1, modifiedAt: skill.modifiedAt };
            window.skillEntry = {
                id: 'skill-entry', targetId: 'target', sessionUrl: 'session', sessionName: 'Session',
                contextText: '', expectedText: 'Go', outputText: '', status: 'received',
                references: request.references, skillAttachments: { [id]: info }
            };
            tab.handleMessage({
                command: 'aiChatRunResult', historyEntry: window.skillEntry,
                result: { durationMs: 1, parsed: {} },
                activeSession: { targetId: 'target', sessionUrl: 'session', sessionName: 'Session' },
                sessionLedger: { sessionUrl: 'session', notebooks: {}, files: {}, skills: { [id]: info } }
            });
        });
        assert.deepEqual(await page.evaluate(() => failedSkillState), { checked: true, retry: true });
        assert.deepEqual(await page.evaluate(() => skillRequest.references.extraSkillIds), ['git-patch-manifest-builder']);
        assert.equal(await page.locator('#ai-chat-inject-skill-patch').isChecked(), false);
        const skillRow = page.locator('[data-extra-skill-id="git-patch-manifest-builder"]');
        assert.match(await skillRow.textContent(), /Attached \(T1\)/);
        assert.ok(await page.evaluate(() => tab.state.selectedExtraSkillIds.includes('git-patch-manifest-builder')));
        await skillRow.locator('[data-reattach-skill-id]').evaluate((button) => button.click());
        assert.match(await skillRow.textContent(), /Will re-attach/);
        assert.deepEqual(await page.evaluate(() => tab.collectPromptRequest().reattachedSkillIds), ['git-patch-manifest-builder']);
        await skillRow.locator('[data-remove-skill-id]').evaluate((button) => button.click());
        assert.equal(await page.evaluate(() => tab.state.selectedExtraSkillIds.length), 0);
        await skillRow.evaluate((row) => row.click());
        assert.match(await skillRow.textContent(), /Will re-attach/);
        await page.evaluate(() => {
            tab.handleMessage({
                command: 'aiChatSessionLoaded',
                session: { targetId: 'target', sessionUrl: 'session', sessionName: 'Session' },
                latestEntry: window.skillEntry, entries: [window.skillEntry],
                sessionLedger: tab.state.sessionLedger
            });
        });
        assert.equal(await page.locator('#ai-chat-inject-skill-patch').isChecked(), false);
        assert.match(await skillRow.textContent(), /Attached \(T1\)/);
        await skillRow.locator('[data-remove-skill-id]').evaluate((button) => button.click());

        await page.evaluate(() => {
            const skill = (id, name) => ({ id, name, description: '', instructions: '', isExtra: id === 'alpha' });
            tab.state.bundle = {
                skills: {
                    'git-patch-manifest-builder': skill('git-patch-manifest-builder', 'Zeta patch'),
                    'missing-files-list-builder': skill('missing-files-list-builder', 'Missing files')
                },
                extraSkills: [skill('alpha', 'Alpha')]
            };
            tab.state.selectedExtraSkillIds = ['alpha'];
            for (const id of ['ai-chat-inject-skill-patch', 'ai-chat-inject-skill-missing']) {
                const input = document.getElementById(id);
                input.checked = true;
                input.dispatchEvent(new Event('change'));
            }
        });
        const skillOrder = () => page.locator('#ai-chat-ref-skills-list .ai-chat-ref-row')
            .evaluateAll((rows) => rows.map((row) => row.dataset.extraSkillId));
        assert.deepEqual(await skillOrder(), ['git-patch-manifest-builder', 'missing-files-list-builder', 'alpha']);
        await page.evaluate(() => tab.referencesTab.mergeExternalFiles([{ path: '/ref.txt', label: 'ref.txt', exists: true, isFile: true, sizeBytes: 1 }]));
        await page.locator('[data-file-path="/ref.txt"] .ai-chat-ref-copy-btn').evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((m) => m.command === 'aiChatCopyText' && m.text === 'External file - ref.txt')));
        await page.locator('#btn-ai-chat-copy-file-titles').evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((m) => m.command === 'aiChatCopyText' && m.text === 'External file - ref.txt')));
        await page.locator('#btn-ai-chat-ref-skills-copy').evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((m) => m.command === 'aiChatCopyText'
            && m.text === 'Extra skill - Zeta patch\nExtra skill - Missing files\nExtra skill - Alpha')));
        await page.locator('[data-extra-skill-id="alpha"] .ai-chat-ref-copy-btn').evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((m) => m.command === 'aiChatCopyText' && m.text === 'Extra skill - Alpha')));
        assert.deepEqual(await page.evaluate(() => tab.state.selectedExtraSkillIds), ['alpha'], 'copy does not toggle the row');
        await page.evaluate(() => tab.referencesTab.removeExternalFile('/ref.txt'));
        assert.match(await skillRow.textContent(), /Will re-attach/);
        await skillRow.locator('[data-remove-skill-id]').evaluate((button) => button.click());
        assert.equal(await page.locator('#ai-chat-inject-skill-patch').isChecked(), false);
        assert.deepEqual(await skillOrder(), ['missing-files-list-builder', 'alpha', 'git-patch-manifest-builder']);
        await page.locator('#btn-ai-chat-ref-skills-clear').evaluate((button) => button.click());
        assert.equal(await page.locator('#ai-chat-inject-skill-missing').isChecked(), false);
        assert.equal(await page.locator('#ai-chat-ref-skills-list input:checked').count(), 0);

        await page.evaluate(() => {
            window.aiChatView = document.getElementById('view-main-ai-chat');
            window.aiChatViewStyle = aiChatView.getAttribute('style');
            aiChatView.style.display = 'block';
        });
        const drag = await page.evaluate(() => {
            tab.leftTabsNav.switchTo('references');
            let reachedWindow = 0;
            const spy = () => reachedWindow++;
            window.addEventListener('dragenter', spy);
            const fire = (target, type, data) => {
                const event = new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true });
                target.dispatchEvent(event);
                return event.defaultPrevented;
            };
            const text = new DataTransfer();
            text.setData('text/plain', 'selected text');
            const textHeld = fire(document.body, 'dragenter', text);
            const finder = new DataTransfer();
            finder.items.add(new File(['x'], 'finder.txt'));
            const fileHeld = fire(document.body, 'dragenter', finder);
            const card = document.getElementById('ai-chat-ref-files-card');
            fire(card, 'drop', finder);
            const finderDrop = messages.filter((message) => message.mode === 'drop').at(-1);
            const explorer = new DataTransfer();
            explorer.setData('resourceurls', JSON.stringify(['file:///repo/a.txt']));
            explorer.setData('text/plain', '~/repo/a.txt');
            fire(card, 'drop', explorer);
            window.removeEventListener('dragenter', spy);
            return { textHeld, fileHeld, reachedWindow, finderDrop, explorerDrop: messages.filter((message) => message.mode === 'drop').at(-1) };
        });
        assert.equal(drag.textHeld, false);
        assert.equal(drag.fileHeld, true);
        assert.equal(drag.reachedWindow, 1, 'only the text drag may reach the VS Code window listener');
        assert.deepEqual([drag.finderDrop.rawItems, drag.finderDrop.fileNames], [[], ['finder.txt']]);
        assert.deepEqual(drag.explorerDrop.rawItems, ['file:///repo/a.txt']);
        await page.evaluate(() => {
            tab.state.bundle = null;
            tab.state.activeSession = null;
            const patch = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n+new';
            tab.state.sessionEntries = [
                { id: 'first', patchText: patch, rawResponse: patch, commitMessage: 'First commit', status: 'received' },
                { id: 'second', patchText: patch, rawResponse: patch, commitMessage: 'Second commit', status: 'received' }
            ];
            tab.llmResultPane.renderThread(tab.state.sessionEntries, 'second');
            document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click();
        });
        const commit = page.locator('#ai-chat-commit-message');
        const apply = page.locator('#btn-ai-chat-apply-only');
        const applyCommit = page.locator('#btn-ai-chat-apply-commit');
        assert.equal(await commit.inputValue(), 'First commit');
        assert.equal(await apply.isDisabled(), false);
        const footerHost = () => page.evaluate(() => {
            const footer = document.getElementById('ai-chat-commit-footer');
            return footer.closest('.ai-chat-bubble-llm')?.dataset.entryId || footer.previousElementSibling.id;
        });
        assert.equal(await footerHost(), 'first');
        await page.evaluate(() => tab.leftTabsNav.switchTo('prompt'));
        await commit.fill('');
        await commit.pressSequentially('Typed');
        assert.equal(await commit.inputValue(), 'Typed');
        assert.equal(await page.locator('[data-history-id="first"] .ai-chat-bubble-commit').innerText(), 'Typed');
        await page.evaluate(() => tab.llmResultPane.renderThread(tab.state.sessionEntries, 'first'));
        assert.equal(await page.evaluate(() => document.activeElement.id), 'ai-chat-commit-message');
        // With no response card to hold it, the Git Commit block is not shown at all.
        await page.evaluate(() => tab.llmResultPane.renderThread([], ''));
        assert.equal(await footerHost(), 'ai-chat-result-resizer');
        assert.equal(await commit.isVisible(), false);
        await page.evaluate(() => tab.llmResultPane.renderThread(tab.state.sessionEntries, 'first'));
        assert.equal(await footerHost(), 'first');
        for (const theme of ['classic', 'calm', 'pastel']) {
            const style = await page.evaluate((theme) => {
                const previous = document.documentElement.dataset.uiTheme;
                document.documentElement.dataset.uiTheme = theme;
                const computed = getComputedStyle(document.getElementById('ai-chat-commit-footer'));
                const result = [computed.borderTopColor, computed.borderLeftColor, computed.borderLeftWidth, parseFloat(computed.borderTopLeftRadius) > 0];
                if (previous) document.documentElement.dataset.uiTheme = previous;
                else delete document.documentElement.dataset.uiTheme;
                return result;
            }, theme);
            assert.deepEqual(style, ['rgb(16, 185, 129)', 'rgb(16, 185, 129)', '1px', true], theme);
        }
        await page.evaluate(() => { document.getElementById('ai-chat-commit-footer').style.flex = '0 0 128px'; });
        await commit.scrollIntoViewIfNeeded();
        const before = await commit.boundingBox();
        const corner = { x: before.x + before.width - 3, y: before.y + before.height - 3 };
        await page.mouse.move(corner.x, corner.y);
        await page.mouse.down();
        await page.mouse.move(corner.x, corner.y + 120, { steps: 5 });
        await page.mouse.up();
        const resized = (await commit.boundingBox()).height;
        assert.ok(resized >= before.height + 100, `textarea height ${before.height} -> ${resized}`);
        assert.ok(await page.evaluate(() => document.getElementById('ai-chat-commit-message').getBoundingClientRect().bottom
            <= document.getElementById('ai-chat-commit-footer').getBoundingClientRect().bottom), 'card footer grows with it');
        await page.evaluate(() => tab.llmResultPane.renderThread(tab.state.sessionEntries, 'first'));
        assert.equal((await commit.boundingBox()).height, resized);
        await page.evaluate(() => { document.getElementById('ai-chat-commit-footer').style.flex = ''; });
        await page.evaluate(() => {
            if (aiChatViewStyle === null) aiChatView.removeAttribute('style');
            else aiChatView.setAttribute('style', aiChatViewStyle);
        });
        await page.evaluate(() => {
            const input = document.getElementById('ai-chat-commit-message');
            input.value = 'Updated commit';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.dispatchEvent(new Event('change', { bubbles: true }));
            document.querySelector('[data-history-id="second"] .ai-chat-diff-details summary').click();
        });
        assert.equal(await commit.inputValue(), 'Second commit');
        assert.equal(await page.locator('[data-history-id="first"] .ai-chat-bubble-commit').innerText(), 'Updated commit');
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatUpdateCommitMessage'
            && message.historyId === 'first'
            && message.commitMessage === 'Updated commit'
        )));
        await page.evaluate(() => document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click());
        assert.equal(await commit.inputValue(), 'Updated commit');
        await page.evaluate(() => document.querySelector('[data-history-id="second"] [data-thread-action="preview-diff"]').click());
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatPreviewDiff' && message.patchText === tab.state.sessionEntries[1].patchText)));
        await page.evaluate(() => document.querySelector('[data-history-id="second"] [data-thread-action="parse"]').click());
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatParseResponse' && message.historyId === 'second'
            && message.rawResponse === tab.state.sessionEntries[1].rawResponse)));
        await page.evaluate(() => document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click());

        for (const theme of ['classic', 'calm', 'pastel']) {
            const colors = await page.evaluate((theme) => {
                document.documentElement.dataset.uiTheme = theme;
                const send = getComputedStyle(document.getElementById('btn-ai-chat-run-playwright'));
                const apply = getComputedStyle(document.getElementById('btn-ai-chat-apply-only'));
                return [send.backgroundColor, send.backgroundImage, send.borderTopColor, apply.backgroundColor, apply.backgroundImage, apply.borderTopColor];
            }, theme);
            assert.deepEqual(colors.slice(0, 3), colors.slice(3), theme);
        }

        await page.evaluate(() => {
            document.getElementById('btn-ai-chat-apply-only').click();
            tab.handleMessage({
                command: 'aiChatPatchResult',
                result: { applied: true, allValidatorsPassed: false, error: 'Validation failed', validators: [], affectedFiles: [] },
                historyEntry: { ...tab.state.sessionEntries[0], patchApplied: true, status: 'error' },
                revertHistoryId: ''
            });
        });
        assert.equal(await apply.isDisabled(), true);
        assert.equal(await page.locator('[data-history-id="first"] [data-thread-action="revert"]').isDisabled(), true);
        assert.equal(await applyCommit.isDisabled(), true);
        assert.match(await page.locator('#ai-chat-apply-only-tooltip').getAttribute('data-tooltip'), /already applied/i);
        assert.equal(await page.locator('#ai-chat-apply-only-tooltip').getAttribute('tabindex'), '0');
        await page.evaluate(() => document.querySelector('[data-history-id="second"] .ai-chat-diff-details summary').click());
        assert.equal(await apply.isDisabled(), false);
        assert.equal(await applyCommit.isDisabled(), false);
        await page.evaluate(() => document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click());
        assert.equal(await apply.isDisabled(), true);
        await page.evaluate(() => {
            tab.handleMessage({
                command: 'aiChatPatchResult',
                result: { applied: true, allValidatorsPassed: true, validators: [], affectedFiles: [] },
                historyEntry: { ...tab.state.sessionEntries[0], patchApplied: true, status: 'validated' },
                revertHistoryId: 'first'
            });
        });
        assert.equal(await page.locator('[data-history-id="first"] [data-thread-action="revert"]').isDisabled(), false);
        await page.evaluate(() => {
            tab.handleMessage({
                command: 'aiChatPatchResult',
                result: { applied: true, committed: true, commitSha: 'abc123', allValidatorsPassed: true, validators: [], affectedFiles: [] },
                historyEntry: { ...tab.state.sessionEntries[0], patchApplied: true, status: 'committed', commitSha: 'abc123' },
                revertHistoryId: 'first'
            });
        });
        const firstCard = page.locator('[data-history-id="first"]');
        const revert = firstCard.locator('[data-thread-action="revert"]');
        assert.equal(await revert.isDisabled(), false);
        assert.equal(await firstCard.locator('.ai-chat-bubble-llm .ai-chat-msg-badge').first().innerText(), 'Patch: abc123');
        assert.deepEqual(await firstCard.locator('.ai-chat-bubble-llm .ai-chat-bubble-badges > *').evaluateAll((nodes) =>
            nodes.slice(0, 5).map((node) => node.dataset.threadAction || node.innerText)), ['parse', 'preview-diff', 'Patch: abc123', 'committed', 'revert']);
        await page.evaluate(() => { tab.state.sessionEntries[1].status = 'validated'; tab.state.sessionEntries[1].patchApplied = true; });
        await page.evaluate(() => document.querySelector('[data-history-id="second"] .ai-chat-diff-details summary').click());
        assert.equal(await revert.isDisabled(), true);
        assert.equal(await page.locator('[data-history-id="second"] [data-thread-action="revert"]').isDisabled(), true);
        await page.evaluate(() => document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click());
        await revert.evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((message) => message.command === 'aiChatRevertLastPatch' && message.historyId === 'first')));
        await page.evaluate(() => {
            tab.handleMessage({ command: 'aiChatPatchRevertStarted' });
        });
        assert.equal(await apply.isDisabled(), true);
        assert.equal(await revert.isDisabled(), true);
        await page.evaluate(() => tab.handleMessage({
            command: 'aiChatPatchReverted',
            historyId: 'first',
            result: { restoredFiles: ['a.txt'] },
            validators: [{ label: 'Lint', status: 'failed', output: 'bad' }],
            validationError: 'Patch reverted, but validation failed: Lint.'
        }));
        assert.equal(await apply.isDisabled(), false);
        assert.equal(await applyCommit.isDisabled(), false);
        assert.equal(await revert.isDisabled(), true);
        assert.equal(await commit.inputValue(), 'Updated commit');
        assert.match(await page.locator('#ai-chat-validation-results').innerText(), /Lint/);
        await page.evaluate(() => tab.llmResultPane.renderAffectedFiles(['one.txt', 'two.txt']));
        const filesCollapsed = () => page.evaluate(() => document.querySelector('.ai-chat-affected-files-body').hidden);
        assert.equal(await filesCollapsed(), true, 'affected files start collapsed');
        assert.match(await page.locator('.ai-chat-affected-files-toggle').textContent(), /Files \(2\)/);
        await page.locator('.ai-chat-affected-files-toggle').evaluate((button) => button.click());
        assert.equal(await filesCollapsed(), false);
        assert.equal(await page.locator('.ai-chat-affected-files-body .ai-chat-file-chip').count(), 2);
        assert.match(await page.locator('#ai-chat-validation-results').textContent(), /Lint/, 'validation results stay visible');
        await page.evaluate(() => tab.llmResultPane.renderAffectedFiles(['one.txt']));
        assert.equal(await filesCollapsed(), false, 'the choice survives a re-render');
        await page.locator('.ai-chat-affected-files-toggle').evaluate((button) => button.click());
        assert.equal(await filesCollapsed(), true);
        assert.match(await page.locator('#ai-chat-error-banner').innerText(), /validation failed/);
        await page.evaluate(() => {
            tab.runPrompt = (prompt, files) => { window.fixSent = prompt; window.fixFiles = files; };
            tab.fixThreadErrorInChat(tab.state.sessionEntries[0], { message: 'Patch failed' });
        });
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatPrepareFix' && message.patchText === tab.state.sessionEntries[0].patchText)));
        assert.equal(await page.evaluate(() => window.fixSent), undefined);
        await page.evaluate(() => tab.handleMessage({
            command: 'aiChatFixPrepared',
            files: [{ path: '/a.txt', label: 'a.txt', exists: true, isFile: true }],
            missing: []
        }));
        assert.match(await page.evaluate(() => window.fixSent), /Patch failed/);
        assert.deepEqual(await page.evaluate(() => window.fixFiles), ['/a.txt']);
        assert.equal(await page.locator('#ai-chat-context-text').inputValue(), 'Check in attachment if files exists, use them to apply needed updates');
        assert.equal(await page.evaluate(() => tab.state.reattachedFilePaths.has('/a.txt')), true);
        const scriptPatch = 'diff --git a/scripts/check.sh b/scripts/check.sh\n--- a/scripts/check.sh\n+++ b/scripts/check.sh\n@@ -0,0 +1,2 @@\n+#!/usr/bin/env bash\n+exit 0';
        await page.evaluate((patchText) => {
            const entry = { id: 'script-entry', patchText, rawResponse: patchText, status: 'received' };
            tab.state.sessionEntries = [entry];
            tab.state.activeSelectedHistoryId = entry.id;
            tab.llmResultPane.renderThread(tab.state.sessionEntries, entry.id);
        }, scriptPatch);
        const validationScript = page.locator('[data-history-id="script-entry"] .ai-chat-validation-script-card');
        const runScript = validationScript.locator('[data-thread-action="run-validation-script"]');
        assert.equal(await validationScript.locator('code').innerText(), 'scripts/check.sh');
        assert.equal(await runScript.isDisabled(), true);
        assert.equal(await page.evaluate(() =>
            document.getElementById('ai-chat-commit-footer').nextElementSibling?.className), 'ai-chat-validation-script-card',
        'validation scripts sit under the Git Commit block');
        await page.evaluate(() => {
            tab.state.sessionEntries[0].patchApplied = true;
            tab.llmResultPane.renderThread(tab.state.sessionEntries, 'script-entry');
        });
        await page.locator('[data-history-id="script-entry"] [data-thread-action="run-validation-script"]').evaluate((button) => button.click());
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatRunValidationScript'
            && message.historyId === 'script-entry'
            && message.scriptPath === 'scripts/check.sh')));
        await page.evaluate(() => tab.handleMessage({
            command: 'aiChatValidationScriptResult',
            historyEntry: {
                ...tab.state.sessionEntries[0],
                validationScripts: [{ scriptPath: 'scripts/check.sh', status: 'passed', durationMs: 1200, output: 'validated' }]
            },
            scriptPath: 'scripts/check.sh',
            result: { status: 'passed' }
        }));
        assert.match(await validationScript.innerText(), /Passed/);
        assert.match(await validationScript.innerText(), /validated/);
        await page.addStyleTag({ content: ':root { --vscode-editor-background: #fff; --vscode-foreground: #111; --vscode-list-hoverBackground: #eee; --vscode-panel-border: #ddd; }' });
        for (const theme of ['classic', 'calm', 'pastel']) {
            const background = await validationScript.evaluate((node, theme) => {
                document.documentElement.dataset.uiTheme = theme;
                return getComputedStyle(node).backgroundColor;
            }, theme);
            assert.notEqual(background, 'rgba(0, 0, 0, 0)', theme);
        }

        // Quick message: Cmd/Ctrl+Enter sends the text alone, and the draft clears once the host records it.
        await page.evaluate(() => {
            const view = document.getElementById('view-main-ai-chat');
            view.style.cssText = 'display:flex;height:700px;width:900px';
            messages.length = 0;
            delete tab.runPrompt; // restore the real method after the Fix in Chat stub
            tab.state.isBusy = false;
            tab.state.sessionEntries = [{ id: 'copied', executionMode: 'clipboard', expectedText: 'earlier', status: 'sent' }];
            tab.state.activeSelectedHistoryId = tab.state.activeHistoryId = 'copied';
            document.getElementById('ai-chat-context-text').value = 'ignored context';
            document.getElementById('ai-chat-output-text').value = 'ignored output';
            tab.llmResultPane.renderThread(tab.state.sessionEntries, 'copied');
        });
        const runRequests = () => page.evaluate(() => messages.filter((m) => m.command === 'aiChatRunPrompt').map((m) => m.request));
        await page.locator('[data-history-id="copied"] [data-thread-action="paste-dock"]').click();
        assert.deepEqual(await page.evaluate(() => messages.find((m) => m.command === 'aiChatParseResponse')),
            { command: 'aiChatParseResponse', fromClipboard: true, saveToHistory: true, historyId: 'copied' });
        const quick = page.locator('#ai-chat-quick-message');
        const quickSend = page.locator('#btn-ai-chat-quick-send');
        assert.equal(await quickSend.isDisabled(), true);
        const quickBefore = (await quick.boundingBox()).height;
        const handle = await page.locator('#ai-chat-result-resizer').boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
        await page.mouse.down();
        await page.mouse.move(handle.x + handle.width / 2, handle.y - 100, { steps: 4 });
        await page.mouse.up();
        assert.ok((await quick.boundingBox()).height >= quickBefore + 80, 'the quick message block is resizable');
        await quick.fill('And now?');
        await quick.press('Control+Enter');
        const [request] = await runRequests();
        assert.deepEqual([request.expectedText, request.contextText, request.outputText, request.injectSkills],
            ['And now?', '', '', []]);
        assert.equal(await quick.inputValue(), 'And now?');
        await page.evaluate((expectedText) => tab.handleMessage({
            command: 'aiChatRunStarted',
            historyEntry: { id: 'quick', expectedText, status: 'sent' }
        }), request.expectedText);
        assert.equal(await quick.inputValue(), '');
        assert.equal((await page.locator('[data-history-id="quick"] .ai-chat-prompt-expected').innerText()).replace(/\s+/g, ' ').trim(),
            '<expected> And now?');

        // Sent history: ↑/↓ recall, dropdown selection, removal and conversion to a preset.
        await page.evaluate(() => {
            const at = (day) => `2027-01-0${day}T10:00:00.000Z`;
            messages.length = 0;
            tab.state.isBusy = false;
            tab.state.bundle = { expectedsDoc: { defaultId: 'p', items: [{ id: 'p', label: 'P', content: 'preset text' }] } };
            tab.handleMessage({ command: 'aiChatPromptHistory', promptHistory: { contexts: [], outputs: [], expecteds: [
                { at: at(1), content: 'oldest' }, { at: at(2), content: 'newest\nsecond line' }
            ] } });
            tab.leftTabsNav.switchTo('prompt');
        });
        const expected = page.locator('#ai-chat-expected-text');
        await expected.fill('draft');
        const caret = (position) => expected.evaluate((node, at) => node.setSelectionRange(at ?? node.value.length, at ?? node.value.length), position);
        await caret(0);
        await expected.press('ArrowUp');
        assert.equal(await expected.inputValue(), 'newest\nsecond line');
        await expected.press('ArrowUp');
        assert.equal(await expected.inputValue(), 'oldest');
        await expected.press('ArrowUp');
        assert.equal(await expected.inputValue(), 'oldest', 'stops at the oldest entry');
        await caret(null);
        await expected.press('ArrowDown');
        assert.equal(await expected.inputValue(), 'newest\nsecond line');
        await caret(null);
        await expected.press('ArrowDown');
        assert.equal(await expected.inputValue(), 'draft', 'returns to the unsent draft');
        await caret(2);
        await expected.press('ArrowUp');
        assert.equal(await expected.inputValue(), 'draft', 'the arrow only moves the caret inside the text');

        const remove = page.locator('#btn-ai-chat-expected-history-remove');
        assert.equal(await remove.evaluate((button) => button.disabled), true);
        await page.locator('#ai-chat-expected-history').selectOption('2027-01-01T10:00:00.000Z');
        assert.equal(await expected.inputValue(), 'oldest');
        await page.locator('#btn-ai-chat-expected-history-preset').click();
        assert.equal(await page.locator('#ai-chat-preset-content').inputValue(), 'oldest');
        await page.locator('#btn-ai-chat-preset-cancel').click();
        await remove.click();
        assert.deepEqual(await page.evaluate(() => messages.find((m) => m.command === 'aiChatRemovePromptHistory')),
            { command: 'aiChatRemovePromptHistory', kind: 'expecteds', at: '2027-01-01T10:00:00.000Z' });

        // The quick message shares the <expected> history and presets, without touching the <expected> text.
        await quick.fill('');
        await quick.press('ArrowUp');
        assert.equal(await quick.inputValue(), 'newest\nsecond line');
        assert.equal(await quickSend.isDisabled(), false);
        await page.evaluate(() => {
            tab.contextPromptTab.quickBlock.populate(tab.state.bundle.expectedsDoc.items, '');
            tab.state.expectedsPresetOrigin = 'quick';
            tab.handleMessage({ command: 'aiChatPresetSelected', kind: 'expecteds', id: 'p' });
        });
        assert.deepEqual([await quick.inputValue(), await expected.inputValue()], ['preset text', 'oldest']);
        assert.deepEqual(await page.evaluate(() => [...document.getElementById('btn-ai-chat-quick-send').parentElement.children]
            .map((node) => node.id || node.className.replace('ai-chat-textarea-action-btn ', ''))),
        ['btn-ai-chat-quick-send', 'ai-chat-textarea-separator', 'ai-chat-textarea-clear-btn', 'ai-chat-textarea-copy-btn']);
    } finally {
        await browser.close();
    }
});
