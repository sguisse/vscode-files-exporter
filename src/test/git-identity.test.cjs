const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

function loadGitService(execFile) {
    const filename = path.resolve(__dirname, '../services/git.service.ts');
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = module.paths;
    loaded.require = (request) => request === 'child_process' ? { execFile } : module.require(request);
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText, filename);
    return loaded.exports.GitService;
}

test('reads workspace Git identity and distinguishes missing values from failures', async () => {
    const calls = [];
    const GitService = loadGitService((cmd, args, options, callback) => {
        calls.push({ cmd, args, options });
        if (args[2] === 'user.name') callback(null, 'Local Name\n');
        else callback(Object.assign(new Error('not found'), { code: 1 }), '');
    });
    assert.deepEqual(await new GitService().getIdentity('/workspace'), { name: 'Local Name', email: '' });
    assert.deepEqual(calls.map((call) => call.args), [['config', '--get', 'user.name'], ['config', '--get', 'user.email']]);
    assert.ok(calls.every((call) => call.options.cwd === '/workspace'));
    const FailingGitService = loadGitService((_cmd, _args, _options, callback) => {
        callback(Object.assign(new Error('git unavailable'), { code: 'ENOENT' }), '');
    });
    await assert.rejects(new FailingGitService().getIdentity('/workspace'), /git unavailable/);
});

test('toolbar displays the Git identity on hover and keyboard focus', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            const file = path.resolve(root, `.${url.pathname === '/' ? '/webview.html' : url.pathname}`);
            if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return route.abort();
            let body = fs.readFileSync(file);
            if (url.pathname === '/') {
                body = Buffer.from(body.toString().replace(/<meta http-equiv="Content-Security-Policy"[\s\S]*?>/, ''));
            }
            const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css'
                : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
            return route.fulfill({ contentType: type, body });
        });
        await page.addInitScript(() => {
            window.messages = [];
            window.copiedValues = [];
            Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value) => window.copiedValues.push(value) } });
            window.acquireVsCodeApi = () => ({ postMessage: (message) => window.messages.push(message), getState: () => ({}), setState: () => {} });
        });
        await page.goto('http://vfe.test/');
        const icon = page.locator('#toolbar-user-profile');
        const popup = page.locator('#toolbar-user-popover');
        await icon.hover();
        await page.waitForFunction(() => window.messages.some((m) => m.command === 'getWorkspaceGitIdentity'));
        const requestId = await page.evaluate(() => messages.filter((m) => m.command === 'getWorkspaceGitIdentity').at(-1).requestId);
        const version = require('../../package.json').version;
        const email = 'long.name@example-company.example.invalid';
        await page.evaluate(({ id, version, email }) => window.postMessage({ command: 'workspaceGitIdentity', requestId: id, name: 'Local Name', email, version }, '*'), { id: requestId, version, email });
        await page.waitForFunction(() => document.getElementById('toolbar-git-name').textContent === 'Local Name');
        assert.equal(await page.locator('#toolbar-git-email').textContent(), email);
        assert.equal(await page.locator('#toolbar-extension-version').textContent(), version);
        assert.equal(await popup.isVisible(), true);
        const bounds = await popup.boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0);
        assert.equal(await page.evaluate(({ x, y }) => {
            const element = document.elementFromPoint(x, y);
            return element?.closest('#toolbar-user-popover')?.id;
        }, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }), 'toolbar-user-popover');
        const nameBounds = await page.locator('#toolbar-git-name').boundingBox();
        const emailBounds = await page.locator('#toolbar-git-email').boundingBox();
        assert.ok(emailBounds.height <= nameBounds.height + 1, 'email should fit without wrapping');
        const buttons = page.locator('.toolbar-user-copy');
        const positions = await buttons.evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().right));
        assert.ok(positions.every((right) => right === positions[0]));
        for (const field of ['name', 'email', 'version']) {
            await page.locator(`[data-copy-identity="${field}"]`).click();
        }
        assert.deepEqual(await page.evaluate(() => window.copiedValues), ['Local Name', email, version]);
        assert.equal(await page.locator('#toolbar-copy-status').textContent(), 'Copied.');
        await page.evaluate(() => {
            navigator.clipboard.writeText = async () => { throw new Error('clipboard unavailable'); };
        });
        await page.locator('[data-copy-identity="name"]').click();
        await page.waitForFunction(() => document.getElementById('toolbar-copy-status').textContent === 'Copy failed.');
        for (const [theme, background, foreground] of [
            ['vscode-light', '#fff', '#222'],
            ['vscode-dark', '#202020', '#eee'],
            ['vscode-high-contrast', '#000', '#fff']
        ]) {
            await page.evaluate(({ theme, background, foreground }) => {
                document.body.className = theme;
                document.body.style.setProperty('--vscode-editorHoverWidget-background', background);
                document.body.style.setProperty('--vscode-foreground', foreground);
            }, { theme, background, foreground });
            assert.notEqual(await page.locator('.toolbar-user-popover-header').evaluate((element) => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
            assert.equal(await popup.isVisible(), true);
        }
        await page.mouse.move(0, 0);
        await icon.focus();
        assert.equal(await popup.isVisible(), true);
        const nextId = await page.evaluate(() => messages.filter((m) => m.command === 'getWorkspaceGitIdentity').at(-1).requestId);
        await page.evaluate((id) => {
            window.postMessage({ command: 'workspaceGitIdentity', requestId: id - 1, name: 'Stale' }, '*');
            window.postMessage({ command: 'workspaceGitIdentity', requestId: id, name: '', email: '', version: '1.0' }, '*');
        }, nextId);
        await page.waitForFunction(() => document.getElementById('toolbar-git-name').textContent === 'Not configured');
        assert.equal(await page.locator('#toolbar-git-email').textContent(), 'Not configured');
        assert.equal(await page.locator('[data-copy-identity="name"]').isDisabled(), true);
        assert.equal(await page.locator('[data-copy-identity="version"]').isDisabled(), false);
        await page.evaluate((id) => window.postMessage({ command: 'workspaceGitIdentity', requestId: id, version: '1.0', error: 'No workspace folder open.' }, '*'), nextId);
        await page.waitForFunction(() => document.getElementById('toolbar-git-error').textContent === 'No workspace folder open.');
        assert.equal(await page.locator('[data-copy-identity="version"]').isDisabled(), false);
    } finally {
        await browser.close();
    }
});
