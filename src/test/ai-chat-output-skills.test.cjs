const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

test('Git Patch output defaults to both skills without resetting manual choices on reload', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            if (url.pathname === '/') {
                return route.fulfill({ contentType: 'text/html', body: '<select id="ai-chat-output-select"></select><textarea id="ai-chat-output-text"></textarea><input type="checkbox" id="ai-chat-inject-skill-patch"><input type="checkbox" id="ai-chat-inject-skill-missing">' });
            }
            const file = path.resolve(root, `.${url.pathname}`);
            if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(file) });
        });
        await page.addInitScript(() => {
            window.acquireVsCodeApi = () => ({ postMessage() {} });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            const { ContextPromptTab } = await import('/components/ai-chat-tab/context-prompt-tab/context-prompt-tab.js');
            const state = { bundle: { outputsDoc: {
                defaultId: 'git-patch-manifest',
                items: [
                    { id: 'git-patch-manifest', label: 'Git Patch', content: 'patch' },
                    { id: 'other', label: 'Other', content: 'other' }
                ]
            } } };
            window.promptTab = new ContextPromptTab(state);
            promptTab.init();
            promptTab.onConfigLoaded(true);
        });
        const skills = () => page.evaluate(() => promptTab.outputSkillsBar.getSelectedSkillIds());
        assert.deepEqual(await skills(), ['git-patch-manifest-builder', 'missing-files-list-builder']);
        await page.locator('#ai-chat-inject-skill-patch').uncheck();
        await page.evaluate(() => promptTab.onConfigLoaded(false));
        assert.deepEqual(await skills(), ['missing-files-list-builder']);
        await page.selectOption('#ai-chat-output-select', 'other');
        assert.deepEqual(await skills(), ['missing-files-list-builder']);
        await page.selectOption('#ai-chat-output-select', 'git-patch-manifest');
        assert.deepEqual(await skills(), ['git-patch-manifest-builder', 'missing-files-list-builder']);
    } finally {
        await browser.close();
    }
});
