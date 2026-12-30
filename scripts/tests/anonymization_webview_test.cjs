const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');

const webview = path.resolve(__dirname, '../../src/webview');

test('anonymization table sorts without changing rule order and resizes with its card', async () => {
    const browser = await chromium.launch({
        headless: true,
        executablePath: process.env.CHROME_PATH || (process.platform === 'darwin'
            ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
            : chromium.executablePath())
    });
    try {
        const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
        const options = fs.readFileSync(path.join(webview, 'components/webview/export-tab/blocks/options.html'), 'utf8');
        const report = fs.readFileSync(path.join(webview, 'components/webview/export-tab/blocks/results-tabs.html'), 'utf8');
        await page.route('http://export.test/**', async (route) => {
            const name = new URL(route.request().url()).pathname;
            if (name === '/') {
                await route.fulfill({ contentType: 'text/html', body: `<html><head>
                    <link rel="stylesheet" href="/webview.css">
                    <script>window.acquireVsCodeApi = () => ({postMessage() {}});</script>
                    <script type="module" src="/vendor/toolkit/toolkit.min.js"></script>
                    </head><body><div id="view-main-export">${options}${report}</div>
                    <script type="module">
                        import { AnonymizationManager } from '/js/services/anonymization-manager.js';
                        import { ReportTableView } from '/components/report-tab/report-table.js';
                        window.manager = AnonymizationManager;
                        window.manager.init();
                        window.report = new ReportTableView();
                    </script></body></html>` });
                return;
            }
            const file = path.resolve(webview, `.${name}`);
            if (!file.startsWith(`${webview}${path.sep}`) || !/\.(js|css|ttf)$/.test(file) || !fs.existsSync(file)) {
                await route.abort();
                return;
            }
            const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'font/ttf';
            await route.fulfill({ contentType: type, body: fs.readFileSync(file) });
        });
        await page.goto('http://export.test/');
        await page.waitForFunction(() => window.manager && window.report);
        await page.addStyleTag({ content: ':root { --vscode-editor-background: #fff; --vscode-foreground: #111; --vscode-panel-border: #08f; --vscode-sideBar-background: #eee; --vscode-descriptionForeground: #555; --vscode-focusBorder: #06c; } * { transition: none !important; }' });
        await page.evaluate(() => {
            document.getElementById('content-block-options-anonymization').style.display = 'flex';
            document.getElementById('content-block-options-ai-context').style.display = 'flex';
            document.getElementById('block-options-ai-context').style.minHeight = '500px';
            window.manager.setRules([
                { pattern: 'bravo', replacement: 'TOKEN2', extensions: 'ts' },
                { pattern: 'alpha', replacement: 'TOKEN2', extensions: 'js' },
                { pattern: 'charlie', replacement: 'TOKEN1', extensions: '' }
            ]);
            window.report.render({ metrics_per_extension: {
                a: { exported: 1, size_rejected: { count: 0 }, regex_excluded: 0 },
                b: { exported: 2, size_rejected: { count: 0 }, regex_excluded: 0 },
                c: { exported: 2, size_rejected: { count: 0 }, regex_excluded: 1 }
            } });
        });
        const patterns = () => page.locator('#anonRulesTableBody tr td:first-child').allTextContents();
        await page.locator('[data-anon-sort="replacement"]').click();
        await page.locator('[data-anon-sort="pattern"]').click({ modifiers: ['Shift'] });
        assert.deepEqual(await patterns(), ['bravo', 'alpha', 'charlie']);
        assert.equal(await page.locator('[data-anon-sort="replacement"] span').last().textContent(), '▼1');
        assert.equal(await page.locator('[data-anon-sort="pattern"] span').last().textContent(), '▼2');
        assert.equal(await page.locator('[data-anon-sort="replacement"]').locator('..').getAttribute('aria-sort'), 'descending');
        await page.locator('[data-anon-sort="pattern"]').click({ modifiers: ['Shift'] });
        assert.deepEqual(await patterns(), ['alpha', 'bravo', 'charlie']);
        assert.deepEqual(await page.evaluate(() => window.manager.getRules().map((rule) => rule.pattern)), ['bravo', 'alpha', 'charlie']);
        await page.locator('#anonRulesTableBody tr').first().locator('.btn-anon-edit').click();
        assert.equal(await page.locator('#anonPatternInput').evaluate((input) => input.value), 'alpha');
        await page.evaluate(() => { document.getElementById('anonReplacementInput').value = 'TOKEN3'; });
        await page.locator('#btn-anon-save').click();
        assert.deepEqual(await page.evaluate(() => window.manager.getRules().map((rule) => rule.replacement)), ['TOKEN2', 'TOKEN3', 'TOKEN1']);
        await page.locator('#anonRulesTableBody tr').first().locator('.btn-anon-delete').click();
        assert.deepEqual(await page.evaluate(() => window.manager.getRules().map((rule) => rule.pattern)), ['bravo', 'charlie']);
        await page.locator('[data-anon-sort="extensions"]').click();
        assert.deepEqual(await patterns(), ['bravo', 'charlie']);
        await page.locator('[data-anon-sort="extensions"]').click();
        assert.deepEqual(await patterns(), ['charlie', 'bravo']);

        await page.locator('#th-exported').click();
        await page.locator('#th-excluded').click({ modifiers: ['Shift'] });
        assert.deepEqual((await page.locator('#reportTableBody tr td:first-child').allTextContents()).map((value) => value.trim()), ['a', 'c', 'b']);
        assert.deepEqual(await page.evaluate(() => window.report.sortConfig), [
            { column: 'exported', direction: 'asc' }, { column: 'excluded', direction: 'desc' }
        ]);

        for (const theme of ['classic', 'calm', 'pastel']) {
            await page.evaluate((value) => { document.documentElement.dataset.uiTheme = value; }, theme);
            const styles = await page.evaluate(() => {
                const anon = getComputedStyle(document.querySelector('#anon-rules-table thead tr'));
                const report = getComputedStyle(document.querySelector('#reportTable thead tr'));
                return [anon.backgroundColor, report.backgroundColor, anon.color, report.color];
            });
            assert.equal(styles[0], styles[1]);
            assert.equal(styles[2], styles[3]);
        }
        const before = await page.locator('#anon-table-container').boundingBox();
        const card = await page.locator('#block-options-anonymization').boundingBox();
        assert.ok(before.height > 120);
        assert.ok(card.y + card.height - (before.y + before.height) < 20);
        await page.mouse.move(before.x + before.width - 4, before.y + before.height - 4);
        await page.mouse.down();
        await page.mouse.move(before.x + before.width - 4, before.y + before.height + 76, { steps: 5 });
        await page.mouse.up();
        const after = await page.locator('#anon-table-container').boundingBox();
        assert.ok(after.height >= before.height + 60, `${before.height} -> ${after.height}`);
        assert.equal(await page.locator('#anon-table-container').evaluate((element) => getComputedStyle(element).resize), 'vertical');
        await page.locator('#anon-table-container').focus();
        await page.keyboard.press('Alt+ArrowDown');
        const keyboardHeight = await page.locator('#anon-table-container').evaluate((element) => element.getBoundingClientRect().height);
        assert.ok(keyboardHeight >= after.height + 19);
    } finally {
        await browser.close();
    }
});
