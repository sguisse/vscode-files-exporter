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
            if (request === 'vscode') return { window: { showErrorMessage: () => {} } };
            if (request === './rag.handler') return {};
            return oldLoad.call(this, request, ...args);
        };
        require.extensions['.ts'] = (loaded, filename) => loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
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
        const { AiChatPatchService } = require('../services/ai-chat/ai-chat-patch.service.ts');
        fs.mkdirSync(path.join(dir, 'scripts'));
        const scriptPath = path.join(dir, 'scripts', 'check.sh');
        fs.writeFileSync(scriptPath, '#!/usr/bin/env bash\npwd\n');
        const scriptResult = await new AiChatPatchService().runValidationScript(dir, 'scripts/check.sh');
        assert.equal(scriptResult.status, 'passed');
        assert.equal(scriptResult.output, fs.realpathSync(dir));
        const { extractAffectedFilesFromPatch } = require('../services/ai-chat/ai-chat-response-parser.util.ts');
        assert.deepEqual(extractAffectedFilesFromPatch('diff --git "a/old name " "b/new name "\n'), ['old name ', 'new name ']);
        const handler = Object.create(AiChatHandler.prototype);
        const messages = [];
        handler.panel = { webview: { postMessage: (message) => messages.push(message) } };
        handler.context = { globalStorageUri: { fsPath: path.join(dir, 'storage') } };
        handler.configService = { getWorkspaceRootPath: () => dir };
        handler.inspectExternalFile = (filePath) => ({ path: filePath, exists: fs.existsSync(filePath), isFile: true });
        const names = Array.from({ length: 10 }, (_, index) => `file ${index}.txt`);
        names.forEach((name) => fs.writeFileSync(path.join(dir, name), `content ${name}\n`));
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
            buttons.map((button) => button.title)), ['Force file to be reattached on next send', 'Open file in VS Code', 'Remove file reference']);
        await fileRow.locator('[data-reattach-file-path]').evaluate((button) => button.click());
        assert.match(await fileRow.textContent(), /Will reload/);
        assert.deepEqual(await page.evaluate(() => tab.collectPromptRequest().reattachedFilePaths), ['/same.txt']);
        await page.evaluate(() => {
            tab.state.reattachedFilePaths.clear();
            tab.referencesTab.mergeExternalFiles([{ path: '/same.txt', label: 'same.txt', exists: true, isFile: true, sizeBytes: 4, mtimeMs: 2 }]);
        });
        assert.match(await fileRow.textContent(), /Will reload/);
        assert.equal(await page.evaluate(() => tab.state.externalFiles.find((file) => file.path === '/same.txt').sizeBytes), 4);
        await page.evaluate(() => {
            tab.referencesTab.removeExternalFile('/same.txt');
            tab.state.reattachedFilePaths.clear();
            tab.state.activeSession = null;
        });
        const commit = page.locator('#ai-chat-commit-message');
        const apply = page.locator('#btn-ai-chat-apply-only');
        const applyCommit = page.locator('#btn-ai-chat-apply-commit');
        assert.equal(await commit.inputValue(), 'First commit');
        assert.equal(await apply.isDisabled(), false);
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
            tab.llmResultPane.setViewMode('thread');
            tab.llmResultPane.renderThread(tab.state.sessionEntries, entry.id);
        }, scriptPatch);
        const validationScript = page.locator('[data-history-id="script-entry"] .ai-chat-validation-script-card');
        const runScript = validationScript.locator('[data-thread-action="run-validation-script"]');
        assert.equal(await validationScript.locator('code').innerText(), 'scripts/check.sh');
        assert.equal(await runScript.isDisabled(), true);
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
    } finally {
        await browser.close();
    }
});
