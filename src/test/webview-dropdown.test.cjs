const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

test('dropdown hosts stay transparent around rounded controls without clipping menus', {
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
            if (url.pathname === '/') body = Buffer.from(body.toString()
                .replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, '')
                .replace(/<script[^>]*src="main\.js"[^>]*><\/script>/, ''));
            const contentType = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css'
                : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
            return route.fulfill({ contentType, body });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            await customElements.whenDefined('vscode-dropdown');
            const dropdown = document.createElement('vscode-dropdown');
            dropdown.id = 'test-dropdown';
            dropdown.style.width = '250px';
            for (const label of ['First', 'Second']) {
                const option = document.createElement('vscode-option');
                option.textContent = label;
                dropdown.appendChild(option);
            }
            document.body.prepend(dropdown);
        });
        const dropdown = page.locator('#test-dropdown');
        for (const theme of ['classic', 'calm', 'pastel']) {
            for (const mode of ['vscode-light', 'vscode-dark', 'vscode-high-contrast']) {
                await page.evaluate(({ theme, mode }) => {
                    document.documentElement.dataset.uiTheme = theme;
                    document.body.className = mode;
                    document.documentElement.style.setProperty('--vscode-dropdown-background', '#333333');
                    document.documentElement.style.setProperty('--vscode-input-background', '#333333');
                }, { theme, mode });
                for (const state of ['normal', 'hover', 'open', 'disabled']) {
                    await dropdown.evaluate((element) => { element.disabled = false; element.open = false; });
                    await page.mouse.move(1000, 500);
                    if (state === 'hover') await dropdown.hover();
                    if (state === 'open') await dropdown.evaluate((element) => { element.open = true; });
                    if (state === 'disabled') await dropdown.evaluate((element) => { element.disabled = true; });
                    await page.evaluate(() => new Promise(requestAnimationFrame));
                    const styles = await dropdown.evaluate((element) => ({
                        host: getComputedStyle(element).backgroundColor,
                        control: getComputedStyle(element.shadowRoot.querySelector('[part="control"]')).backgroundColor,
                        overflow: getComputedStyle(element).overflow,
                        menu: getComputedStyle(element.shadowRoot.querySelector('[part="listbox"]')).display
                    }));
                    assert.equal(styles.host, 'rgba(0, 0, 0, 0)', `${theme}/${mode}/${state}`);
                    assert.notEqual(styles.control, 'rgba(0, 0, 0, 0)');
                    assert.notEqual(styles.overflow, 'hidden');
                    if (state === 'open') assert.notEqual(styles.menu, 'none');
                }
            }
        }
    } finally {
        await browser.close();
    }
});
