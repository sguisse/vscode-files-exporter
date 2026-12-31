const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const webview = path.resolve(__dirname, '../webview');

test('missing file actions stay with their response and disappear after a choice', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
        await page.addInitScript(() => {
            window.messages = [];
            window.acquireVsCodeApi = () => ({ postMessage: (message) => window.messages.push(message) });
        });
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            if (url.pathname === '/') {
                return route.fulfill({
                    contentType: 'text/html',
                    body: '<link rel="stylesheet" href="/components/ai-chat-tab/ai-chat-thread.css"><div id="ai-chat-thread-list"></div>'
                });
            }
            const file = path.resolve(webview, `.${url.pathname}`);
            if (!file.startsWith(webview + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({
                contentType: file.endsWith('.css') ? 'text/css' : 'text/javascript',
                body: fs.readFileSync(file)
            });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            const { ConversationThreadComponent } = await import('/components/ai-chat-tab/llm-result/components/conversation-thread.component.js');
            const { ContextualBannersComponent } = await import('/components/ai-chat-tab/llm-result/components/contextual-banners.component.js');
            const state = {};
            const banners = new ContextualBannersComponent(state);
            window.thread = new ConversationThreadComponent(state, {
                onMissingAction: (...args) => banners.handleMissingAction(...args)
            });
            window.entries = [
                { id: 'first', rawResponse: 'First response', status: 'received' },
                { id: 'second', rawResponse: 'Second response', status: 'received' }
            ];
            window.thread.init();
            window.thread.setMissingFiles('first', ['first.ts']);
            window.thread.setMissingFiles('second', ['second.ts', 'another.ts']);
            window.thread.render(window.entries);
        });

        const first = page.locator('[data-history-id="first"] .ai-chat-missing-footer');
        const second = page.locator('[data-history-id="second"] .ai-chat-missing-footer');
        assert.match(await first.innerText(), /1 missing file/);
        assert.match(await second.innerText(), /2 missing files/);
        assert.equal(await first.locator('button[data-tooltip][aria-label]').count(), 5);
        await first.locator('input[type="checkbox"]').check();
        await page.evaluate(() => window.thread.render(window.entries));
        assert.equal(await first.locator('input[type="checkbox"]').isChecked(), true);
        assert.equal(await second.locator('input[type="checkbox"]').isChecked(), false);
        const positions = await first.evaluate((footer) => ({
            heading: footer.querySelector('.ai-chat-missing-heading > span').getBoundingClientRect().toJSON(),
            checkbox: footer.querySelector('.ai-chat-missing-manifest').getBoundingClientRect().toJSON(),
            ignore: footer.querySelector('.ai-chat-missing-ignore').getBoundingClientRect().toJSON(),
            actions: footer.querySelector('.ai-chat-missing-actions').getBoundingClientRect().toJSON()
        }));
        assert.ok(positions.checkbox.left > positions.heading.right);
        assert.ok(Math.abs(positions.checkbox.top - positions.heading.top) < 5);
        assert.ok(Math.abs(positions.ignore.right - positions.actions.right) < 2);

        await first.getByRole('button', { name: 'Attach to References and re-send' }).click();
        assert.deepEqual(await page.evaluate(() => window.messages), [{
            command: 'aiChatAttachMissingFilesToRefs',
            paths: ['first.ts'],
            autoResend: true,
            attachAsManifest: true
        }]);
        assert.equal(await first.count(), 0);
        assert.equal(await second.count(), 1);
        await second.getByRole('button', { name: 'Ignore missing files' }).click();
        await page.evaluate(() => {
            window.thread.setMissingFiles('first', ['first.ts']);
            window.thread.render(window.entries);
        });
        assert.equal(await page.locator('.ai-chat-missing-footer').count(), 0);
        assert.equal(await page.evaluate(() => window.messages.length), 1);
    } finally {
        await browser.close();
    }
});
