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
        handler.patchService = {
            applyAndCommit: async () => ({
                applied: true, committed: false, snapshotPath: '/snapshot',
                affectedFiles: [], validators: [], allValidatorsPassed: false, error: 'Validation failed'
            }),
            getLastSnapshotDir: () => '/snapshot',
            revertLastPatch: async () => ({ restoredCount: 1, removedNewCount: 0 })
        };
        handler.postTerminal = handler.postStatus = handler.postProgress = () => {};
        await handler.handleMessage({ command: 'aiChatUpdateCommitMessage', historyId: 'first', commitMessage: 'Edited' });
        assert.equal(history.commitMessage, 'Edited');
        await handler.handleMessage({ command: 'aiChatApplyPatch', historyId: 'first', patchText: 'patch', commitMessage: 'Edited' });
        assert.equal(history.patchApplied, true);
        assert.equal(messages.at(-1).historyEntry.patchApplied, true);
        await handler.handleMessage({ command: 'aiChatRevertLastPatch' });
        assert.equal(history.patchApplied, false);
        assert.equal(messages.at(-1).historyId, 'first');
        assert.deepEqual(notifications, []);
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
                hasRevertSnapshot: true
            });
        });
        assert.equal(await apply.isDisabled(), true);
        assert.equal(await applyCommit.isDisabled(), true);
        assert.match(await page.locator('#ai-chat-apply-only-tooltip').getAttribute('data-tooltip'), /already applied/i);
        assert.equal(await page.locator('#ai-chat-apply-only-tooltip').getAttribute('tabindex'), '0');
        await page.evaluate(() => document.querySelector('[data-history-id="second"] .ai-chat-diff-details summary').click());
        assert.equal(await apply.isDisabled(), false);
        assert.equal(await applyCommit.isDisabled(), false);
        await page.evaluate(() => document.querySelector('[data-history-id="first"] .ai-chat-diff-details summary').click());
        assert.equal(await apply.isDisabled(), true);
        await page.evaluate(() => tab.handleMessage({ command: 'aiChatPatchReverted', historyId: 'first' }));
        assert.equal(await apply.isDisabled(), false);
        assert.equal(await applyCommit.isDisabled(), false);
        assert.equal(await commit.inputValue(), 'Updated commit');
    } finally {
        await browser.close();
    }
});
