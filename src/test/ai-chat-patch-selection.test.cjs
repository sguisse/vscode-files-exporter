const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Module = require('node:module');
const ts = require('typescript');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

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
    } finally {
        await browser.close();
    }
});
