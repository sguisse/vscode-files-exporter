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
                    <button id="btn-collapse-tab-blocks">Collapse all</button><button id="btn-expand-tab-blocks">Expand all</button>
                    <div class="main-tabs-wrapper"><vscode-panels id="main-mode-panels"><vscode-panel-tab id="tab-main-rag"><span class="main-tab-icon">R</span> RAG</vscode-panel-tab><vscode-panel-tab id="tab-main-export">Export</vscode-panel-tab>${rag}<vscode-panel-view id="view-main-export"><div id="export-dummy" class="collapsible-block"><div class="collapsible-block-header"><div class="collapsible-title-group"><span class="codicon codicon-chevron-down"></span>Export block</div></div><div class="collapsible-block-content">Export content</div></div></vscode-panel-view></vscode-panels></div>
                    <vscode-panels style="position:fixed;left:-2000px"><vscode-panel-tab id="reference-export-tab">Exported Files</vscode-panel-tab><vscode-panel-view>Export</vscode-panel-view></vscode-panels>
                    <div id="view-main-help" style="position:fixed;left:-2000px">${['amber', 'sky', 'mint', 'lavender'].map((color) => `<div class="help-card is-${color}"><div class="collapsible-block-header"><div class="collapsible-title-group"><span class="codicon codicon-chevron-down"></span><span class="codicon codicon-book help-card-icon"></span>Title</div></div></div>`).join('')}</div>
                    <script type="module">import { RagTab } from '/components/rag-tab.js'; import { bindWorkspaceHeaderEvents } from '/js/core/initialization/event-bindings.js'; window.rag = new RagTab(); window.rag.init(); bindWorkspaceHeaderEvents({ ragTab: window.rag });</script>
                    </body></html>`
                });
            } else if (files.includes(name) || (name.endsWith('.js') && path.resolve(webview, name).startsWith(`${webview}${path.sep}`) && fs.existsSync(path.resolve(webview, name)))) {
                const contentType = name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'font/ttf';
                await route.fulfill({ contentType, body: fs.readFileSync(path.join(webview, name)) });
            } else {
                await route.abort();
            }
        });
        await page.goto('http://rag.test/');
        await page.waitForFunction(() => window.rag);
        await page.locator('#rag-console-title').click();
        await page.locator('#btn-collapse-tab-blocks').click();
        for (const block of ['instance', 'tower', 'sources']) {
            assert.equal(await page.locator(`[data-rag-block="${block}"] [data-rag-toggle]`).getAttribute('aria-expanded'), 'false');
            assert.equal(await page.locator(`[data-rag-block="${block}"] > .rag-block-body`).isVisible(), false);
        }
        assert.equal(await page.locator('#rag-console-title').getAttribute('aria-expanded'), 'true');
        await page.reload();
        await page.waitForFunction(() => window.rag);
        assert.equal(await page.locator('#rag-sources-title').getAttribute('aria-expanded'), 'false');
        assert.equal(await page.locator('#rag-console-title').getAttribute('aria-expanded'), 'true');
        await page.locator('#btn-expand-tab-blocks').click();
        for (const block of ['instance', 'tower', 'sources', 'console']) {
            assert.equal(await page.locator(`[data-rag-block="${block}"] [data-rag-toggle]`).getAttribute('aria-expanded'), 'true');
        }
        await page.locator('#tab-main-export').click();
        await page.locator('#btn-collapse-tab-blocks').click();
        assert.equal(await page.locator('#export-dummy .collapsible-block-content').isVisible(), false);
        await page.locator('#btn-expand-tab-blocks').click();
        assert.equal(await page.locator('#export-dummy .collapsible-block-content').isVisible(), true);
        await page.locator('#tab-main-rag').click();
        assert.equal(await page.locator('#rag-sources-title').getAttribute('aria-expanded'), 'true');
        await page.locator('#rag-console-title').click();
        await page.locator('#btn-expand-tab-blocks').click();
        assert.equal(await page.locator('#rag-console-title').getAttribute('aria-expanded'), 'true');
        await page.addStyleTag({ content: ':root { --vscode-editor-background: #fff; --vscode-foreground: #111; --vscode-panel-border: #00f; --vscode-sideBar-background: #eee; --vscode-textLink-foreground: #036; --vscode-focusBorder: #06c; --vscode-list-activeSelectionBackground: #007acc; --vscode-list-activeSelectionForeground: #fff; --vscode-list-hoverBackground: #ddd; } body.vscode-dark { --vscode-editor-background: #222; --vscode-foreground: #eee; } * { transition: none !important; }' });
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
            window.rag.renderResults({ hits: [{ symbolId: 'test', qualifiedName: 'test', kind: 'function', sourceId: 'b', relPath: 'file', startLine: 1 }], ms: 1 });
            window.rag.select(0);
            window.rag.renderImpact({ symbolId: 'test', hits: [] });
            window.rag.renderSnippet({ symbolId: 'test', snippet: { sourceId: 'b', relPath: 'file', startLine: 1, endLine: 1, content: 'test' } });
        });
        assert.equal(await page.locator('#rag-tab-dependencies').getAttribute('aria-selected'), 'true');
        assert.equal(await page.locator('#rag-dependencies-count').textContent(), '0');
        assert.equal(await page.locator('#rag-content').isVisible(), false);
        assert.deepEqual(await page.evaluate(() => window.messages.map((message) => message.command).slice(-2)), ['ragSnippet', 'ragImpact']);
        await page.locator('.rag-detail-heading [data-rag-open]').click();
        assert.ok(await page.evaluate(() => window.messages.some((message) => message.command === 'ragOpen' && message.relPath === 'file')));
        await page.locator('#rag-tab-dependencies').press('ArrowRight');
        assert.equal(await page.locator('#rag-tab-content').getAttribute('aria-selected'), 'true');
        assert.equal(await page.locator('#rag-content').isVisible(), true);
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
        assert.equal(await page.locator('#rag-dependencies-count').textContent(), '30');
        await page.locator('#rag-tab-dependencies').click();
        assert.equal(await page.locator('#rag-split-right').evaluate((pane) => pane.scrollHeight > pane.clientHeight), true);
        await page.locator('#rag-dependencies [data-rag-open]').last().click();
        assert.ok(await page.evaluate(() => window.messages.some((message) => message.command === 'ragOpen' && message.relPath === 'file-29')));
        await page.locator('#rag-tab-content').click();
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
            ['vscode-light', 'vscode-dark', 'vscode-high-contrast', 'vscode-high-contrast-light'].map((mode) => [theme, mode]));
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
            const styling = await page.evaluate(({ uiTheme, mode }) => {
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
                        getComputedStyle(document.querySelector(selector)).borderBottomColor),
                    tabs: compare(document.querySelector('#rag-tab-content'), document.querySelector('#reference-export-tab'),
                        ['color', 'backgroundColor', 'borderBottomColor', 'fontSize', 'fontWeight', 'padding', 'borderRadius']),
                    selection: getComputedStyle(document.querySelector('#rag-results .rag-result[aria-pressed="true"]')).backgroundColor,
                    expectedSelection: (() => {
                        const probe = document.createElement('span');
                        probe.style.background = mode.startsWith('vscode-high-contrast') || uiTheme === 'classic'
                            ? 'var(--vscode-list-activeSelectionBackground)'
                            : uiTheme === 'calm' ? 'var(--vfe-tint-brand-soft)' : 'var(--vfe-tint-amber)';
                        document.body.appendChild(probe);
                        const color = getComputedStyle(probe).backgroundColor;
                        probe.remove();
                        return color;
                    })()
                };
            }, { uiTheme: theme, mode });
            styling.headers.forEach(([actual, expected]) => assert.equal(actual, expected));
            styling.borders.forEach((color) => assert.notEqual(color, 'rgb(0, 0, 255)'));
            styling.tabs.forEach(([actual, expected]) => assert.equal(actual, expected));
            assert.equal(styling.selection, styling.expectedSelection);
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
        await page.evaluate(() => {
            document.getElementById('rag-query').value = 'formatPrice';
            document.getElementById('rag-file-type').value = 'typescript';
            document.getElementById('rag-reference-type').value = 'callable';
        });
        await page.locator('#btn-rag-search').click();
        const request = await page.evaluate(() => window.messages.findLast((message) => message.command === 'ragSearch'));
        assert.deepEqual({ query: request.query, fileType: request.fileType, referenceType: request.referenceType },
            { query: 'formatPrice', fileType: 'typescript', referenceType: 'callable' });
        await page.evaluate((requestId) => window.rag.handle({ command: 'ragSearchResults', requestId, ms: 1, hits: [
            { symbolId: 'filtered', qualifiedName: 'formatPrice', kind: 'function', sourceId: 'b', relPath: 'file.ts', startLine: 1 }
        ] }), request.requestId);
        await page.locator('[data-rag-hit="0"]').click();
        const firstSelection = await page.evaluate(() => window.messages.findLast((message) => message.command === 'ragImpact').requestId);
        await page.locator('[data-rag-hit="0"]').click();
        const secondSelection = await page.evaluate(() => window.messages.findLast((message) => message.command === 'ragImpact').requestId);
        await page.evaluate(({ first, second }) => {
            window.rag.handle({ command: 'ragImpactResult', symbolId: 'filtered', requestId: first, hits: [{ qualifiedName: 'stale' }] });
            window.rag.handle({ command: 'ragImpactResult', symbolId: 'filtered', requestId: second, hits: [], truncatedBy: 'time' });
            window.rag.handle({ command: 'ragSnippetResult', symbolId: 'filtered', requestId: second, snippet: {
                sourceId: 'b', relPath: 'file.ts', startLine: 1, endLine: 2, content: 'filtered content'
            } });
        }, { first: firstSelection, second: secondSelection });
        assert.equal(await page.locator('#rag-dependencies-count').textContent(), '0+');
        assert.match(await page.locator('#rag-dependencies').innerText(), /No dependents found before the limit/);
        assert.equal(await page.locator('#rag-tab-dependencies').getAttribute('aria-selected'), 'true');
        await page.locator('#rag-tab-content').click();
        assert.equal(await page.locator('.rag-code').textContent(), 'filtered content');
        await page.evaluate((requestId) => window.rag.handle({
            command: 'ragNotice', operation: 'ragImpact', symbolId: 'filtered', requestId, ok: false, message: 'Dependents unavailable'
        }), secondSelection);
        assert.equal(await page.locator('#rag-dependencies-count').textContent(), '?');
        assert.equal(await page.locator('#rag-dependencies').textContent(), 'Dependents unavailable');
        assert.equal(await page.locator('#rag-notice').isVisible(), true);
        await page.locator('#btn-rag-reset').click();
        assert.deepEqual(await page.evaluate(() => [
            document.getElementById('rag-query').value,
            document.getElementById('rag-file-type').value,
            document.getElementById('rag-reference-type').value,
            document.getElementById('rag-results').textContent,
            document.getElementById('rag-search-meta').textContent
        ]), ['', 'all', 'all', '', '']);
        await page.evaluate(({ requestId, selection }) => {
            window.rag.handle({ command: 'ragSearchResults', requestId, ms: 1, hits: [{ symbolId: 'stale' }] });
            window.rag.handle({ command: 'ragImpactResult', requestId: selection, symbolId: 'filtered', hits: [] });
            window.rag.handle({ command: 'ragNotice', operation: 'ragSearch', requestId, ok: false, message: 'stale error' });
        }, { requestId: request.requestId, selection: secondSelection });
        assert.equal(await page.locator('#rag-results').textContent(), '');
        assert.notEqual(await page.locator('#rag-notice').textContent(), 'stale error');
        await page.evaluate(() => {
            window.rag.notice('', true);
            document.getElementById('rag-query').value = 'price';
        });
        const searches = await page.evaluate(() => window.messages.filter((message) => message.command === 'ragSearch').length);
        await page.locator('#rag-query').press('Enter');
        assert.equal(await page.evaluate(() => window.messages.filter((message) => message.command === 'ragSearch').length), searches + 1);
        const searchId = await page.evaluate(() => window.messages.filter((message) => message.command === 'ragSearch').at(-1).requestId);
        await page.evaluate(() => window.rag.handle({ command: 'ragNotice', operation: 'ragRefresh', ok: false, message: 'Refresh failed' }));
        assert.equal(await page.locator('#rag-search-meta').textContent(), 'Searching…');
        await page.evaluate((requestId) => window.rag.handle({
            command: 'ragNotice', operation: 'ragSearch', requestId, ok: false, message: 'Search unavailable'
        }), searchId);
        assert.equal(await page.locator('#rag-search-meta').textContent(), 'Search failed');
        await page.locator('#btn-rag-reset').click();
        await page.evaluate(() => window.rag.renderResults({ ms: 1, hits: [
            { symbolId: 'one', qualifiedName: 'one', kind: 'function', sourceId: 'b', relPath: 'one.ts', startLine: 1 },
            { symbolId: 'two', qualifiedName: 'two', kind: 'class', sourceId: 'b', relPath: 'two.java', startLine: 1 },
            { symbolId: 'three', qualifiedName: 'three', kind: 'method', sourceId: 'b', relPath: 'three.py', startLine: 1 }
        ] }));
        const resultOrder = () => page.locator('#rag-results strong').allTextContents();
        await page.locator('[data-rag-hit="0"]').click();
        await page.locator('[data-rag-result-sort="file"]').click();
        assert.deepEqual(await resultOrder(), ['two', 'three', 'one']);
        assert.equal(await page.locator('[data-rag-hit="0"]').getAttribute('aria-pressed'), 'true');
        await page.locator('[data-rag-result-sort="file"]').click();
        assert.deepEqual(await resultOrder(), ['one', 'three', 'two']);
        await page.locator('[data-rag-result-sort="category"]').click();
        assert.deepEqual(await resultOrder(), ['two', 'one', 'three']);
        await page.locator('[data-rag-result-sort="dependents"]').click();
        assert.match(await page.locator('#rag-sort-status').textContent(), /0\/3/);
        const sortRequest = () => page.evaluate(() => window.messages.findLast((message) => message.purpose === 'sort'));
        const firstCount = await sortRequest();
        assert.equal(firstCount.symbolId, 'one');
        await page.locator('[data-rag-hit="0"]').click();
        await page.evaluate((request) => window.rag.handle({ ...request, command: 'ragImpactResult', count: 2, truncatedBy: null }), firstCount);
        assert.equal(await page.locator('[data-rag-hit="0"]').evaluate((button) => document.activeElement === button), true);
        const secondCount = await sortRequest();
        assert.equal(secondCount.symbolId, 'two');
        await page.evaluate((request) => window.rag.handle({ ...request, command: 'ragImpactResult', count: 5, truncatedBy: 'nodes' }), secondCount);
        const thirdCount = await sortRequest();
        assert.equal(thirdCount.symbolId, 'three');
        await page.evaluate((request) => window.rag.handle({ ...request, command: 'ragImpactResult', count: 1, truncatedBy: null }), thirdCount);
        assert.deepEqual(await resultOrder(), ['two', 'one', 'three']);
        assert.match(await page.locator('[data-rag-hit="1"]').textContent(), /5\+ dependent/);
        assert.match(await page.locator('#rag-sort-status').textContent(), /partial/);
        await page.locator('[data-rag-result-sort="dependents"]').click();
        assert.deepEqual(await resultOrder(), ['three', 'one', 'two']);
        await page.locator('[data-rag-result-sort="relevance"]').click();
        assert.deepEqual(await resultOrder(), ['one', 'two', 'three']);
        await page.locator('#btn-rag-reset').click();
        await page.evaluate(() => window.rag.renderResults({ ms: 1, hits: [
            { symbolId: 'failed', qualifiedName: 'failed', kind: 'class', sourceId: 'b', relPath: 'failed.ts', startLine: 1 },
            { symbolId: 'next', qualifiedName: 'next', kind: 'class', sourceId: 'b', relPath: 'next.ts', startLine: 1 }
        ] }));
        await page.locator('[data-rag-result-sort="dependents"]').click();
        const failedCount = await sortRequest();
        await page.evaluate((request) => window.rag.handle({
            ...request, command: 'ragNotice', operation: 'ragImpact', ok: false, message: 'Count failed'
        }), failedCount);
        assert.equal(await page.locator('#rag-notice').textContent(), 'Count failed');
        const pendingCount = await sortRequest();
        assert.equal(pendingCount.symbolId, 'next');
        await page.locator('#btn-rag-reset').click();
        await page.evaluate((request) => window.rag.handle({ ...request, command: 'ragImpactResult', count: 9 }), pendingCount);
        assert.equal(await page.locator('#rag-results').textContent(), '');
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
