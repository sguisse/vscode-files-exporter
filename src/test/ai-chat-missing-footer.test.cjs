const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const webview = path.resolve(__dirname, '../webview');

test('conversation bubble tails match the actual border in every state', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent('<div class="ai-chat-root"><div class="ai-chat-bubble ai-chat-bubble-llm"></div><div class="ai-chat-bubble ai-chat-bubble-user"></div></div>');
        await page.addStyleTag({ content: fs.readFileSync(path.join(webview, 'components/ai-chat-tab/ai-chat-thread.css'), 'utf8') });
        await page.addStyleTag({ content: ':root { --vscode-focusBorder: rgb(0, 120, 255); --vscode-contrastBorder: rgb(255, 255, 0); --vscode-editor-background: white; --vscode-foreground: black; --vscode-panel-border: gray; } .ai-chat-bubble { transition: none; }' });
        for (const bodyClass of ['', 'vscode-dark', 'vscode-high-contrast']) {
            for (const state of ['', 'is-selected', 'is-error', 'is-error is-selected', 'is-cancelled', 'is-cancelled is-selected']) {
                const colors = await page.evaluate(({ bodyClass, state }) => {
                    document.body.className = bodyClass;
                    const bubble = document.querySelector('.ai-chat-bubble-llm');
                    bubble.className = `ai-chat-bubble ai-chat-bubble-llm ${state}`;
                    const user = document.querySelector('.ai-chat-bubble-user');
                    return [
                        getComputedStyle(bubble).borderLeftColor,
                        getComputedStyle(bubble, '::before').borderLeftColor,
                        getComputedStyle(user).borderBottomColor,
                        getComputedStyle(user, '::before').borderBottomColor
                    ];
                }, { bodyClass, state });
                assert.equal(colors[1], colors[0], `${bodyClass} ${state}: response tail`);
                assert.equal(colors[3], colors[2], `${bodyClass}: user tail`);
            }
        }
    } finally {
        await browser.close();
    }
});

test('missing file toolbar supports repeated actions until dismissed or a new request', {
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
                    body: '<link rel="stylesheet" href="/components/ai-chat-tab/ai-chat-thread.css"><style>.ai-chat-bubble-llm { width: 520px; } .ai-chat-msg-action-btn { transition: none; }</style><div id="ai-chat-thread-list"></div>'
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
        assert.equal(await first.locator('button[data-tooltip][aria-label]').count(), 6);
        assert.equal(await first.locator('.ai-chat-missing-separator').count(), 2);
        const toggle = first.getByRole('button', { name: 'Attach as YAML manifest' });
        await toggle.click();
        assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        await page.evaluate(() => window.thread.render(window.entries));
        assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
        assert.equal(await second.getByRole('button', { name: 'Attach as YAML manifest' }).getAttribute('aria-pressed'), 'false');
        const positions = await first.evaluate((footer) => ({
            count: footer.querySelector('.ai-chat-missing-count').getBoundingClientRect().toJSON(),
            icon: footer.querySelector('.ai-chat-missing-count .codicon').getBoundingClientRect().toJSON(),
            toggle: footer.querySelector('.ai-chat-missing-manifest').getBoundingClientRect().toJSON(),
            ignore: footer.querySelector('.ai-chat-missing-ignore').getBoundingClientRect().toJSON(),
            actions: footer.querySelector('.ai-chat-missing-actions').getBoundingClientRect().toJSON()
        }));
        assert.ok(positions.toggle.left > positions.count.right);
        assert.ok(Math.abs((positions.icon.top + positions.icon.bottom) / 2 - (positions.count.top + positions.count.bottom) / 2) < 1);
        assert.ok(Math.abs((positions.toggle.top + positions.toggle.bottom) / 2 - (positions.count.top + positions.count.bottom) / 2) < 1);
        assert.ok(Math.abs(positions.ignore.right - positions.actions.right) < 2);
        const narrow = await first.evaluate((footer) => {
            const bubble = footer.closest('.ai-chat-bubble');
            bubble.style.width = '200px';
            const bar = footer.querySelector('.ai-chat-missing-actions').getBoundingClientRect();
            const close = footer.querySelector('.ai-chat-missing-ignore').getBoundingClientRect();
            bubble.style.width = '';
            return { barWidth: bar.width, closeRight: close.right - bar.right };
        });
        assert.ok(narrow.barWidth >= 188);
        assert.ok(Math.abs(narrow.closeRight) < 2);

        for (const [background, foreground] of [['rgb(220, 230, 240)', 'rgb(20, 30, 40)'], ['rgb(20, 30, 40)', 'rgb(240, 240, 240)'], ['rgb(0, 0, 0)', 'rgb(255, 255, 255)']]) {
            await page.evaluate(([bg, fg]) => {
                document.body.style.setProperty('--vscode-inputOption-activeBackground', bg);
                document.body.style.setProperty('--vscode-inputOption-activeForeground', fg);
                document.body.style.setProperty('--vscode-focusBorder', fg);
            }, [background, foreground]);
            assert.deepEqual(await toggle.evaluate((button) => {
                const style = getComputedStyle(button);
                return [style.backgroundColor, style.color, style.borderTopColor];
            }), [background, foreground, foreground]);
        }

        await first.getByRole('button', { name: 'Attach to References', exact: true }).click();
        await first.getByRole('button', { name: 'Add to Export' }).click();
        await first.getByRole('button', { name: 'Attach to References and re-send' }).click();
        await toggle.click();
        await first.getByRole('button', { name: 'Attach to References', exact: true }).click();
        assert.deepEqual(await page.evaluate(() => window.messages), [
            { command: 'aiChatAttachMissingFilesToRefs', paths: ['first.ts'], autoResend: false, attachAsManifest: true },
            { command: 'aiChatAddMissingFilesToExport', paths: ['first.ts'], autoRunExport: false },
            { command: 'aiChatAttachMissingFilesToRefs', paths: ['first.ts'], autoResend: true, attachAsManifest: true },
            { command: 'aiChatAttachMissingFilesToRefs', paths: ['first.ts'], autoResend: false, attachAsManifest: false }
        ]);
        assert.equal(await first.count(), 1);
        assert.equal(await second.count(), 1);
        await second.getByRole('button', { name: 'Ignore missing files' }).click();
        assert.equal(await second.count(), 0);
        await page.evaluate(async () => {
            const { LlmResultPane } = await import('/components/ai-chat-tab/llm-result/llm-result-pane.js');
            LlmResultPane.prototype.startStreaming.call({
                thread: window.thread,
                state: {},
                clearOutput: () => window.thread.render(window.entries),
                viewer: { renderHtml() {} },
                setResultMode() {},
                setViewMode() {}
            });
            window.thread.setMissingFiles('first', ['first.ts']);
            window.thread.render(window.entries);
        });
        assert.equal(await page.locator('.ai-chat-missing-footer').count(), 0);
        assert.equal(await page.evaluate(() => window.messages.length), 4);
        await page.evaluate(() => {
            window.entries.push({ id: 'third', rawResponse: 'New response', status: 'received' });
            window.thread.setMissingFiles('third', ['first.ts']);
            window.thread.render(window.entries);
        });
        assert.equal(await page.locator('[data-history-id="third"] .ai-chat-missing-footer').count(), 1);
    } finally {
        await browser.close();
    }
});
