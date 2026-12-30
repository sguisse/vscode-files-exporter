const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const webview = path.resolve(__dirname, '../../src/webview');
const files = [
    'webview.css',
    'components/rag-tab/rag-tab.css',
    'components/rag-tab.js',
    'js/core/vscode.bridge.js',
    'js/core/dom-safe.js',
    'vendor/toolkit/toolkit.min.js',
    'vendor/codicons/codicon.css',
    'vendor/codicons/codicon.ttf'
];

test('RAG blocks and source sorting work across themes', async () => {
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.CHROME_PATH || (process.platform === 'darwin'
            ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
            : chromium.executablePath())
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
        const rag = fs.readFileSync(path.join(webview, 'components/webview/rag-tab/rag-tab.html'), 'utf8');
        await page.route('http://rag.test/**', async (route) => {
            const name = new URL(route.request().url()).pathname.slice(1);
            if (!name) {
                await route.fulfill({
                    contentType: 'text/html',
                    body: `<html><head><link rel="stylesheet" href="/vendor/codicons/codicon.css"><link rel="stylesheet" href="/webview.css"><link rel="stylesheet" href="/components/rag-tab/rag-tab.css">
                    <script>window.acquireVsCodeApi = () => ({postMessage: message => window.messages.push(message)}); window.messages = [];</script>
                    <script type="module" src="/vendor/toolkit/toolkit.min.js"></script></head><body>
                    <div class="main-tabs-wrapper"><vscode-panels id="main-mode-panels"><vscode-panel-tab id="tab-main-rag"><span class="main-tab-icon">R</span> RAG</vscode-panel-tab>${rag}</vscode-panels></div>
                    <div id="view-main-help" style="position:fixed;left:-2000px">${['amber', 'sky', 'mint', 'lavender'].map((color) => `<div class="help-card is-${color}"><div class="collapsible-block-header"><div class="collapsible-title-group"><span class="codicon codicon-chevron-down"></span><span class="codicon codicon-book help-card-icon"></span>Title</div></div></div>`).join('')}</div>
                    <script type="module">import { RagTab } from '/components/rag-tab.js'; window.rag = new RagTab(); window.rag.init();</script>
                    </body></html>`
                });
            } else if (files.includes(name)) {
                const contentType = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'font/ttf';
                await route.fulfill({ contentType, body: fs.readFileSync(path.join(webview, name)) });
            } else {
                await route.abort();
            }
        });
        await page.goto('http://rag.test/');
        await page.waitForFunction(() => window.rag);
        await page.addStyleTag({ content: ':root { --vscode-editor-background: #fff; --vscode-foreground: #111; --vscode-panel-border: #00f; --vscode-sideBar-background: #eee; --vscode-textLink-foreground: #036; --vscode-focusBorder: #06c; } body.vscode-dark { --vscode-editor-background: #222; --vscode-foreground: #eee; }' });
        await page.evaluate(() => {
            const source = (rootPath, count, syncedAt, kind = 'workspace') => ({
                rootPath, sourceId: rootPath, kind,
                tiers: rootPath === 'b' ? { typescript: 'T2' } : {},
                indexedCommit: rootPath === 'a' ? '' : rootPath.repeat(40),
                indexedBranch: rootPath === 'a' ? '' : rootPath === 'b' ? 'main' : 'HEAD',
                pendingCommits: rootPath === 'a' ? null : rootPath === 'b' ? 2 : 10,
                filesToAnalyze: rootPath === 'a' ? 0 : rootPath === 'b' ? 11 : 2,
                files: [{ count, status: 'ok' }], syncedAt, changedFiles: 0, addedFiles: 0, removedFiles: 0
            });
            window.rag.renderState({
                instance: { initialized: true, running: false },
                index: { sources: [source('b', 2, '2026-01-01'), source('a', 10, '2025-01-01', 'external'), source('c', 2, '2027-01-01')] },
                summaries: { enabled: false, available: false }
            });
            window.rag.renderResults({ hits: [{ qualifiedName: 'test', kind: 'function', sourceId: 'b', relPath: 'file', startLine: 1 }], ms: 1 });
            window.rag.selected = { symbolId: 'test' };
            window.rag.renderSnippet({ symbolId: 'test', snippet: { sourceId: 'b', relPath: 'file', startLine: 1, endLine: 1, content: 'test' } });
        });
        await page.setViewportSize({ width: 1200, height: 1100 });
        await page.evaluate(() => {
            window.rag.renderSnippet({ symbolId: 'test', snippet: {
                sourceId: 'b', relPath: 'file', startLine: 1, endLine: 300, content: `${'long line '.repeat(200)}\n${'line\n'.repeat(300)}`
            } });
        });
        const preview = await page.evaluate(() => {
            const pane = document.querySelector('#rag-split-right');
            const code = document.querySelector('.rag-code');
            return {
                height: code.clientHeight,
                bottomGap: pane.getBoundingClientRect().bottom - code.getBoundingClientRect().bottom,
                verticalScroll: code.scrollHeight > code.clientHeight,
                horizontalScroll: code.scrollWidth > code.clientWidth,
                paneScroll: pane.scrollHeight > pane.clientHeight + 1
            };
        });
        assert.ok(preview.height > 240);
        assert.ok(preview.bottomGap >= 0 && preview.bottomGap <= 10);
        assert.equal(preview.verticalScroll, true);
        assert.equal(preview.horizontalScroll, true);
        assert.equal(preview.paneScroll, false);
        await page.evaluate(() => window.rag.renderImpact({ symbolId: 'test', hits: Array.from({ length: 30 }, (_, i) => ({
            relPath: `file-${i}`, sourceId: 'b', startLine: 1, qualifiedName: `dependent-${i}`, depth: 1, linkKind: 'call'
        })) }));
        assert.equal(await page.locator('#rag-split-right').evaluate((pane) => pane.scrollHeight > pane.clientHeight), true);
        await page.locator('#rag-impact [data-rag-open]').last().click();
        assert.ok(await page.evaluate(() => window.messages.some((message) => message.command === 'ragOpen' && message.relPath === 'file-29')));
        await page.setViewportSize({ width: 1200, height: 800 });
        await page.evaluate(() => window.rag.renderSnippet({ symbolId: 'test', snippet: {
            sourceId: 'b', relPath: 'file', startLine: 1, endLine: 1, content: 'test'
        } }));
        const resizedHeight = await page.locator('.rag-code').evaluate((code) => code.clientHeight);
        assert.ok(resizedHeight >= 120 && resizedHeight < preview.height);
        await page.setViewportSize({ width: 500, height: 800 });
        await page.evaluate(() => window.rag.renderSnippet({ symbolId: 'test', snippet: {
            sourceId: 'b', relPath: 'file', startLine: 1, endLine: 300, content: 'line\n'.repeat(300)
        } }));
        const mobilePreview = await page.locator('.rag-code').evaluate((code) => ({
            height: code.getBoundingClientRect().height, clientHeight: code.clientHeight, scrollHeight: code.scrollHeight
        }));
        assert.ok(mobilePreview.height >= 120 && mobilePreview.scrollHeight > mobilePreview.clientHeight, JSON.stringify(mobilePreview));
        await page.setViewportSize({ width: 1200, height: 800 });
        const themes = ['classic', 'calm', 'pastel'].flatMap((theme) =>
            ['vscode-light', 'vscode-dark', 'vscode-high-contrast'].map((mode) => [theme, mode]));
        for (const [theme, mode] of themes) {
            await page.evaluate(([uiTheme, bodyClass]) => {
                document.documentElement.dataset.uiTheme = uiTheme;
                document.body.className = bodyClass;
            }, [theme, mode]);
            for (const block of ['instance', 'tower', 'sources', 'console']) {
                const section = page.locator(`[data-rag-block="${block}"]`);
                const toggle = section.locator('[data-rag-toggle]');
                await toggle.click();
                assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
                assert.equal(await section.locator('.rag-block-body').isVisible(), false);
                await toggle.press('Enter');
                assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
                assert.equal(await section.locator('.rag-block-body').isVisible(), true);
            }
            const geometry = await page.evaluate(() => {
                const root = document.querySelector('.rag-root').getBoundingClientRect();
                const instance = document.querySelector('[data-rag-block="instance"]').getBoundingClientRect();
                const tower = document.querySelector('[data-rag-block="tower"]').getBoundingClientRect();
                const instanceHeader = document.querySelector('[data-rag-block="instance"] .collapsible-block-header').getBoundingClientRect();
                const towerHeader = document.querySelector('[data-rag-block="tower"] .collapsible-block-header').getBoundingClientRect();
                const helpHeader = document.querySelector('#view-main-help .collapsible-block-header').getBoundingClientRect();
                const refresh = document.querySelector('#btn-rag-refresh').getBoundingClientRect();
                const headers = [...document.querySelectorAll('.rag-block > .collapsible-block-header')].map((header) => header.getBoundingClientRect().height);
                return { top: instance.top - root.top, left: instance.left - root.left, instanceBottom: instance.bottom, towerBottom: tower.bottom, instanceHeader: instanceHeader.height, towerHeader: towerHeader.height, helpHeader: helpHeader.height, headers, refreshInside: refresh.top >= instanceHeader.top && refresh.bottom <= instanceHeader.bottom, refreshHeight: refresh.height };
            });
            assert.equal(geometry.top, geometry.left);
            assert.equal(geometry.instanceBottom, geometry.towerBottom);
            assert.equal(geometry.instanceHeader, geometry.towerHeader);
            assert.equal(geometry.instanceHeader, geometry.helpHeader);
            geometry.headers.forEach((height) => assert.equal(height, geometry.helpHeader));
            assert.equal(geometry.refreshInside, true);
            assert.equal(geometry.refreshHeight, 26);
            const styling = await page.evaluate((uiTheme) => {
                const blocks = [...document.querySelectorAll('.rag-block')];
                const help = [...document.querySelectorAll('#view-main-help .help-card')];
                const compare = (element, reference, properties) => properties.map((property) =>
                    [getComputedStyle(element)[property], getComputedStyle(reference)[property]]);
                return {
                    headers: blocks.flatMap((block, i) => [
                        ...compare(block.querySelector('.rag-block-toggle'), help[i].querySelector('.collapsible-title-group'), ['fontSize', 'fontWeight', 'textTransform']),
                        ...compare(block.querySelector('.collapsible-block-header'), help[i].querySelector('.collapsible-block-header'), ['backgroundColor']),
                        ...compare(block, help[i], uiTheme === 'classic' ? ['borderLeftWidth'] : ['borderLeftColor', 'borderLeftWidth'])
                    ]),
                    borders: ['.rag-floor', '.rag-table td', '.rag-split', '.rag-result', '.rag-code'].map((selector) =>
                        getComputedStyle(document.querySelector(selector)).borderBottomColor)
                };
            }, theme);
            styling.headers.forEach(([actual, expected]) => assert.equal(actual, expected));
            styling.borders.forEach((color) => assert.notEqual(color, 'rgb(0, 0, 255)'));
        }
        await page.evaluate(() => { document.body.className = 'vscode-light'; });
        const selected = await page.locator('#tab-main-rag').evaluate((el) => {
            const probe = document.createElement('span');
            probe.style.background = 'var(--vfe-tint-amber)';
            probe.style.borderBottom = '2px solid var(--vfe-border-amber)';
            el.appendChild(probe);
            const actual = getComputedStyle(el);
            const expected = getComputedStyle(probe);
            const colors = [actual.backgroundColor, expected.backgroundColor, actual.borderBottomColor, expected.borderBottomColor];
            probe.remove();
            return colors;
        });
        assert.equal(selected[0], selected[1]);
        assert.equal(selected[2], selected[3]);
        await page.locator('#btn-rag-refresh').click();
        assert.equal(await page.locator('#rag-instance-title').getAttribute('aria-expanded'), 'true');
        assert.ok(await page.evaluate(() => window.messages.some((message) => message.command === 'ragRefresh')));
        await page.locator('[data-rag-sort="files"]').click();
        const paths = () => page.locator('.rag-table tbody tr td:first-child').evaluateAll((cells) => cells.map((cell) => cell.firstChild.textContent.trim()));
        assert.deepEqual(await paths(), ['a', 'b', 'c']);
        await page.locator('[data-rag-sort="synced"]').click({ modifiers: ['Shift'] });
        assert.deepEqual(await paths(), ['a', 'c', 'b']);
        assert.equal(await page.locator('[data-rag-sort="files"]').locator('..').getAttribute('aria-sort'), 'descending');
        assert.equal(await page.locator('[data-rag-action="rebuildSource"]').first().evaluate((el) => el.disabled), true);
        assert.deepEqual(await page.locator('.rag-table tbody tr td:nth-child(2)').allTextContents(), ['external', 'workspace', 'workspace']);
        assert.match(await page.locator('.rag-table tbody tr').last().locator('td:first-child').innerText(), /compiler: typescript/);
        await page.locator('[data-rag-sort="category"]').click();
        await page.locator('[data-rag-sort="source"]').click({ modifiers: ['Shift'] });
        assert.deepEqual(await paths(), ['c', 'b', 'a']);
        const cells = page.locator('.rag-table tbody tr').first().locator('td');
        assert.equal(await cells.nth(4).textContent(), 'cccccccccccc');
        assert.equal(await cells.nth(4).getAttribute('title'), 'c'.repeat(40));
        assert.equal(await cells.nth(5).textContent(), '10');
        assert.equal(await cells.nth(6).textContent(), 'HEAD (detached)');
        assert.equal(await cells.nth(7).textContent(), '2');
        assert.deepEqual(await cells.evaluateAll((items) => items.map((item) => [getComputedStyle(item).textAlign, getComputedStyle(item).verticalAlign])),
            ['left', 'left', 'right', 'center', 'center', 'right', 'left', 'right', 'left', 'center'].map((align) => [align, 'middle']));
        await page.locator('[data-rag-sort="commits"]').click();
        assert.deepEqual(await paths(), ['c', 'b', 'a']);
        await page.locator('[data-rag-sort="commits"]').click();
        assert.deepEqual(await paths(), ['b', 'c', 'a']);
        await page.locator('[data-rag-sort="pendingFiles"]').click();
        assert.deepEqual(await paths(), ['b', 'c', 'a']);
        await page.locator('[data-rag-sort="branch"]').click();
        assert.deepEqual(await paths(), ['b', 'c', 'a']);
        await page.locator('[data-rag-sort="commit"]').click();
        assert.deepEqual(await paths(), ['c', 'b', 'a']);
        const unavailable = page.locator('.rag-table tbody tr').last().locator('td');
        assert.equal(await unavailable.nth(4).textContent(), '—');
        assert.equal(await unavailable.nth(5).textContent(), '—');
        assert.equal(await unavailable.nth(6).textContent(), '—');
        await page.locator('#rag-sources-title').click();
        await page.reload();
        await page.waitForFunction(() => window.rag);
        assert.equal(await page.locator('#rag-sources-title').getAttribute('aria-expanded'), 'false');
        await page.setViewportSize({ width: 500, height: 400 });
        const mobile = await page.evaluate(() => {
            const first = document.querySelector('[data-rag-block="instance"]').getBoundingClientRect();
            const second = document.querySelector('[data-rag-block="tower"]').getBoundingClientRect();
            const root = document.querySelector('.rag-root');
            return { stacked: second.top >= first.bottom, scrollable: root.scrollHeight > root.clientHeight };
        });
        assert.equal(mobile.stacked, true);
        assert.equal(mobile.scrollable, true);
    } finally {
        await browser.close();
    }
});
