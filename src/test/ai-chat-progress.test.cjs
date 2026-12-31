const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

test('response footer shows progress, step states and screenshot actions', {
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
            const contentType = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css'
                : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
            return route.fulfill({ contentType, body });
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
        });
        assert.equal(await page.locator('#ai-chat-split-right > #ai-chat-progress-wrap').count(), 1);
        assert.equal(await page.locator('#ai-chat-progress-toggle').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#ai-chat-progress-label').textContent(), 'No activity yet');

        await page.evaluate(() => {
            document.getElementById('ai-chat-progress-toggle').click();
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 1, total: 3, label: 'Check', state: 'running' } });
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 2, total: 3, label: '<Validate>', state: 'running' } });
        });
        assert.equal(await page.locator('#ai-chat-progress-toggle').getAttribute('aria-expanded'), 'true');
        assert.deepEqual(await page.locator('.ai-chat-progress-item').allTextContents(), ['1. CheckDone', '2. <Validate>Running']);
        assert.equal(await page.locator('#ai-chat-progress-bar').evaluate((bar) => bar.style.width), '67%');
        assert.equal(await page.locator('#ai-chat-progress-steps img').count(), 0);

        await page.evaluate(() => tab.handleMessage({
            command: 'aiChatProgress',
            progress: { step: 0, total: 3, label: 'Validation failed', detail: 'bad', state: 'error', screenshotPath: '/tmp/debug.png' }
        }));
        assert.deepEqual(await page.locator('.ai-chat-progress-item').allTextContents(), ['1. CheckDone', '2. <Validate>Failed']);
        await page.evaluate(() => {
            document.getElementById('ai-chat-progress-toggle').click();
            document.getElementById('btn-ai-chat-progress-screenshot').click();
        });
        assert.ok(await page.evaluate(() => messages.some((message) =>
            message.command === 'aiChatOpenDebugScreenshot' && message.path === '/tmp/debug.png')));
        assert.equal(await page.locator('#ai-chat-progress-steps').evaluate((steps) => steps.hidden), true);

        await page.evaluate(() => {
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 1, total: 2, label: 'New task', state: 'running' } });
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 2, total: 2, label: 'Completed', state: 'done' } });
        });
        assert.deepEqual(await page.locator('.ai-chat-progress-item').allTextContents(), ['1. New taskDone', '2. CompletedDone']);
        assert.equal(await page.locator('#btn-ai-chat-progress-screenshot').evaluate((button) => button.hidden), true);
        await page.evaluate(() => {
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 1, total: 3, label: 'Streaming', state: 'running' } });
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 0, total: 0, label: 'Stopped', state: 'error' } });
            tab.handleMessage({ command: 'aiChatProgress', progress: { step: 0, total: 3, label: 'Request cancelled', state: 'error' } });
        });
        assert.deepEqual(await page.locator('.ai-chat-progress-item').allTextContents(), ['1. StreamingStopped']);
        assert.equal(await page.locator('#ai-chat-progress-label').textContent(), 'Request cancelled');
        for (const theme of ['classic', 'calm', 'pastel']) {
            for (const mode of ['vscode-light', 'vscode-dark', 'vscode-high-contrast']) {
                const styles = await page.evaluate(({ theme, mode }) => {
                    document.documentElement.dataset.uiTheme = theme;
                    document.body.className = mode;
                    const root = document.documentElement.style;
                    root.setProperty('--vscode-editor-background', mode === 'vscode-light' ? '#ffffff' : '#202020');
                    root.setProperty('--vscode-foreground', mode === 'vscode-light' ? '#202020' : '#eeeeee');
                    root.setProperty('--vscode-descriptionForeground', '#888888');
                    root.setProperty('--vscode-panel-border', '#888888');
                    root.setProperty('--vscode-contrastBorder', '#ffffff');
                    const source = getComputedStyle(document.getElementById('block-sourcepaths'));
                    const progress = getComputedStyle(document.getElementById('ai-chat-progress-wrap'));
                    const properties = ['backgroundColor', 'borderLeftColor', 'borderLeftWidth', 'borderRadius', 'padding'];
                    return [
                        ...properties.map((property) => [source[property], progress[property]]),
                        [getComputedStyle(document.querySelector('#block-sourcepaths .collapsible-block-header')).fontSize,
                            getComputedStyle(document.querySelector('.ai-chat-progress-title')).fontSize]
                    ];
                }, { theme, mode });
                for (const [source, progress] of styles) assert.equal(progress, source, `${theme}/${mode}`);
            }
        }
        await page.evaluate(() => {
            document.documentElement.style.setProperty('--vscode-toolbar-hoverBackground', '#ff0000');
            document.body.appendChild(document.getElementById('ai-chat-progress-wrap'));
        });
        const toggle = page.locator('#ai-chat-progress-toggle');
        const background = await toggle.evaluate((button) => getComputedStyle(button).backgroundColor);
        await toggle.hover();
        assert.equal(await toggle.evaluate((button) => getComputedStyle(button).backgroundColor), background);
        await page.evaluate(() => tab.headerToolbar.updateProgress(null));
        assert.equal(await page.locator('#ai-chat-progress-label').textContent(), 'No activity yet');
        assert.equal(await page.locator('#ai-chat-progress-steps').textContent(), 'No steps yet');
    } finally {
        await browser.close();
    }
});
