const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../..');
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWJiYGD4DwAAAP//cGajQwAAAAZJREFUAwABDgEC81VxbAAAAABJRU5ErkJggg==';

function loadClipboardImageService() {
    const filename = path.join(root, 'src/services/ai-chat/clipboard-image.service.ts');
    const loaded = new Module(filename, module);
    loaded.filename = filename;
    loaded.paths = module.paths;
    loaded._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText, filename);
    return loaded.exports;
}

test('clipboard image storage validates input and generates distinct private PNG files', async () => {
    const { saveClipboardImage, isClipboardImage, readClipboardImage } = loadClipboardImageService();
    const storage = fs.mkdtempSync(path.join(root, '.clipboard-image-test-'));
    const created = [];
    try {
        await assert.rejects(saveClipboardImage(storage, 'data:image/png;base64,AAAA'));
        created.push(await saveClipboardImage(storage, `data:image/png;base64,${png}`));
        created.push(await saveClipboardImage(storage, `data:image/png;base64,${png}`));
        assert.notEqual(created[0], created[1]);
        assert.match(path.basename(created[0]), /^img_[a-f0-9-]{36}\.png$/);
        assert.deepEqual(fs.readFileSync(created[0]), Buffer.from(png, 'base64'));
        assert.equal(isClipboardImage(storage, created[0]), true);
        const legacyFile = path.join(path.dirname(created[0]), path.basename(created[0]).slice(4));
        fs.copyFileSync(created[0], legacyFile);
        created.push(legacyFile);
        assert.equal(isClipboardImage(storage, legacyFile), true);
        assert.equal(isClipboardImage(storage, path.join(storage, 'other.png')), false);
        assert.equal(await readClipboardImage(storage, created[0]), `data:image/png;base64,${png}`);
        assert.equal(await readClipboardImage(storage, legacyFile), `data:image/png;base64,${png}`);
        await assert.rejects(readClipboardImage(storage, path.join(storage, 'other.png')));
        await fs.promises.truncate(legacyFile, 20 * 1024 * 1024 + 1);
        await assert.rejects(readClipboardImage(storage, legacyFile), /20 MB/);
    } finally {
        created.forEach((file) => fs.unlinkSync(file));
        const directory = path.join(storage, 'ai-chat-images');
        if (fs.existsSync(directory)) fs.rmdirSync(directory);
        fs.rmdirSync(storage);
    }
});

test('pasting from each prompt block attaches PNGs, preserves text paste, and previews images', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const { saveClipboardImage, readClipboardImage } = loadClipboardImageService();
    const storage = fs.mkdtempSync(path.join(root, '.clipboard-preview-test-'));
    let file;
    let browser;
    try {
        file = await saveClipboardImage(storage, `data:image/png;base64,${png}`);
        browser = await chromium.launch({ headless: true });
        const page = await browser.newPage();
        await page.exposeFunction('hostReadImage', (filePath) => readClipboardImage(storage, filePath));
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            if (url.pathname === '/') {
                return route.fulfill({ contentType: 'text/html', body: '<meta http-equiv="Content-Security-Policy" content="img-src data:"><link rel="stylesheet" href="/vendor/codicons/codicon.css"><link rel="stylesheet" href="/webview.css"><textarea id="ai-chat-context-text"></textarea><textarea id="ai-chat-expected-text"></textarea><textarea id="ai-chat-output-text"></textarea><div id="preview-list" class="ai-chat-ref-list"></div>' });
            }
            const file = path.resolve(root, `src/webview${url.pathname}`);
            if (!file.startsWith(path.join(root, 'src/webview') + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : file.endsWith('.ttf') ? 'font/ttf' : 'text/javascript', body: fs.readFileSync(file) });
        });
        await page.addInitScript(() => {
            window.messages = [];
            window.acquireVsCodeApi = () => ({ postMessage: (message) => {
                window.messages.push(message);
                if (message.command === 'aiChatReadClipboardImage') {
                    window.hostReadImage(message.path).then(
                        (dataUrl) => tab.handleMessage({ command: 'aiChatClipboardImagePreview', path: message.path, dataUrl }),
                        (error) => tab.handleMessage({ command: 'aiChatClipboardImagePreview', path: message.path, error: error.message })
                    );
                }
            } });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            const { AiChatTab } = await import('/components/ai-chat-tab/ai-chat-tab.js');
            window.tab = Object.create(AiChatTab.prototype);
            tab.state = { currentRepo: 'one', pendingClipboardImages: 0, sessionGeneration: 0 };
            tab.sessionBar = { setStatus() {} };
            tab.referencesTab = { mergeExternalFiles(files) { window.attached = (window.attached || []).concat(files); } };
            tab.initPromptBlockSmartPaste();
        });
        for (const id of ['ai-chat-context-text', 'ai-chat-expected-text', 'ai-chat-output-text']) {
            await page.evaluate(({ id, png }) => {
                const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
                const clipboardData = new DataTransfer();
                clipboardData.items.add(new File([bytes], 'image.png', { type: 'image/png' }));
                document.getElementById(id).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
            }, { id, png });
        }
        await page.waitForFunction(() => window.messages.filter((m) => m.command === 'aiChatSaveClipboardImage').length === 3);
        const saves = await page.evaluate(() => window.messages.filter((m) => m.command === 'aiChatSaveClipboardImage'));
        assert.ok(saves.every((m) => m.dataUrl.startsWith('data:image/png;base64,') && m.repoKey.endsWith('.one')));
        await page.evaluate(() => {
            tab.runPrompt();
            tab.handleMessage({ command: 'aiChatClipboardImageSaved', repoKey: 'vfe.aiChat.refs.one', sessionGeneration: 0, file: { path: '/one.png', label: 'one.png', source: 'clipboard' } });
            tab.state.currentRepo = 'two';
            tab.handleMessage({ command: 'aiChatClipboardImageSaved', repoKey: 'vfe.aiChat.refs.one', sessionGeneration: 0, file: { path: '/two.png', label: 'two.png', source: 'clipboard' } });
            tab.handleMessage({ command: 'aiChatClipboardImageSaved', error: 'disk error' });
        });
        const outcome = await page.evaluate(() => ({ messages, attached, pending: tab.state.pendingClipboardImages }));
        assert.equal(outcome.attached.length, 1);
        assert.equal(outcome.pending, 0);
        assert.ok(outcome.messages.some((m) => m.text?.includes('finish saving')));
        assert.ok(outcome.messages.some((m) => m.text?.includes('repository or session changed')));
        await page.evaluate(() => {
            tab.state.currentRepo = 'one';
            tab.state.sessionGeneration = 1;
            tab.state.pendingClipboardImages = 1;
            tab.handleMessage({ command: 'aiChatClipboardImageSaved', repoKey: 'vfe.aiChat.refs.one', sessionGeneration: 0, file: { path: '/old.png', label: 'old.png', source: 'clipboard' } });
        });
        assert.equal(await page.evaluate(() => attached.length), 1);
        assert.equal(await page.evaluate(() => tab.state.pendingClipboardImages), 0);
        await page.evaluate(async () => tab.savePastedImage(new File(['bad'], 'bad.png', { type: 'image/png' }), 'vfe.aiChat.refs.two'));
        assert.ok(await page.evaluate(() => messages.some((m) => m.text?.includes('Failed to paste image'))));
        await page.evaluate(() => {
            tab.collectPromptRequest = () => ({ references: { externalFiles: [{ source: 'clipboard' }] } });
            tab.getActiveCapabilities = () => ({ referenceInjection: 'inline-envelope' });
            tab.runPrompt();
            const data = new DataTransfer();
            data.setData('text/plain', '<expected>hello</expected>');
            document.getElementById('ai-chat-expected-text').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        });
        assert.equal(await page.locator('#ai-chat-expected-text').inputValue(), 'hello');
        assert.ok(await page.evaluate(() => messages.some((m) => m.text?.includes('cannot receive pasted images'))));
        await page.evaluate(async (file) => {
            const { imageReferenceIcon, initImagePreviews } = await import('/components/ai-chat-tab/components/image-preview.component.js');
            const list = document.getElementById('preview-list');
            const icon = imageReferenceIcon({ source: 'clipboard', label: 'one.png', path: file }, false);
            const badIcon = imageReferenceIcon({ source: 'clipboard', label: 'bad.png', path: '/outside.png' }, false);
            list.innerHTML = `<div class="ai-chat-ref-row">${icon}<span>Reference row</span></div><span class="ai-chat-ref-chip">${icon}<span>Reference chip</span><button>Remove</button></span><span class="ai-chat-ref-chip">${badIcon}<span>Invalid image</span></span>`;
            initImagePreviews(list);
        }, file);
        await page.getByText('Reference chip').hover();
        assert.equal(await page.locator('#ai-chat-image-preview:popover-open').count(), 1);
        await page.waitForFunction(() => {
            const image = document.querySelector('#ai-chat-image-preview img');
            return image.naturalWidth === 1 && !image.hidden;
        });
        await page.getByRole('button', { name: 'Remove' }).hover();
        assert.equal(await page.locator('#ai-chat-image-preview:popover-open').count(), 0);
        await page.getByText('Reference row').hover();
        assert.equal(await page.locator('#ai-chat-image-preview:popover-open').count(), 1);
        await page.locator('.ai-chat-ref-chip [data-image-preview]').first().focus();
        await page.waitForFunction(() => document.querySelector('#ai-chat-image-preview img').naturalWidth === 1);
        assert.equal(await page.locator('#ai-chat-image-preview img').getAttribute('src'), `data:image/png;base64,${png}`);
        const bounds = await page.locator('#ai-chat-image-preview').boundingBox();
        assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0);
        await page.locator('.ai-chat-ref-chip [data-image-preview]').first().blur();
        await page.getByText('Invalid image').hover();
        await page.waitForFunction(() => document.querySelector('[data-preview-status]').textContent.includes('Image preview unavailable'));
        const restored = await page.evaluate(async () => {
            const stateModule = await import('/components/ai-chat-tab/ai-chat-state.js');
            const { ExternalFilesCardComponent } = await import('/components/ai-chat-tab/references-tab/components/external-files-card.component.js');
            const state = stateModule.createAiChatState();
            state.currentRepo = 'persistence-test';
            const card = new ExternalFilesCardComponent(state);
            card.render = () => {};
            card.mergeFiles([{ path: '/saved.png', label: 'saved.png', source: 'clipboard' }]);
            stateModule.loadPersistedReferencesForRepo(state);
            const persisted = state.externalFiles[0];
            return persisted;
        });
        assert.equal(restored.source, 'clipboard');
        assert.equal(restored.path, '/saved.png');
    } finally {
        if (browser) await browser.close();
        if (file) fs.unlinkSync(file);
        const directory = path.join(storage, 'ai-chat-images');
        if (fs.existsSync(directory)) fs.rmdirSync(directory);
        fs.rmdirSync(storage);
    }
});
