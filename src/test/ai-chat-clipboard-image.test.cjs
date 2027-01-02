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

function loadVscodeLmProvider(vscode, source = 'sdk/vscode-lm.provider.ts', exportName = 'VscodeLmProvider') {
    const oldLoad = Module._load;
    const oldTs = require.extensions['.ts'];
    const filename = require.resolve(`../services/ai-chat/providers/${source}`);
    try {
        Module._load = function (request, ...args) {
            return request === 'vscode' ? vscode : oldLoad.call(this, request, ...args);
        };
        require.extensions['.ts'] = (loaded, source) => loaded._compile(ts.transpileModule(fs.readFileSync(source, 'utf8'), {
            compilerOptions: { module: ts.ModuleKind.CommonJS }
        }).outputText, source);
        delete require.cache[filename];
        return require(filename)[exportName];
    } finally {
        Module._load = oldLoad;
        if (oldTs) require.extensions['.ts'] = oldTs;
        else delete require.extensions['.ts'];
    }
}

class MockCancellationTokenSource {
    constructor() {
        this.listeners = new Set();
        this.token = {
            isCancellationRequested: false,
            onCancellationRequested: (listener) => {
                this.listeners.add(listener);
                return { dispose: () => this.listeners.delete(listener) };
            }
        };
    }
    cancel() {
        this.token.isCancellationRequested = true;
        for (const listener of this.listeners) listener();
    }
    dispose() { this.listeners.clear(); }
}

test('VS Code LM sends pasted PNGs as image parts and preserves text-only requests', async () => {
    let sent;
    const model = {
        id: 'vision-model', name: 'Vision', vendor: 'copilot',
        sendRequest: async (messages) => {
            sent = messages;
            return { text: (async function* () { yield 'response'; })() };
        }
    };
    const vscode = {
        lm: { selectChatModels: async () => [model] },
        LanguageModelChatMessage: {
            User: (content) => ({ role: 'user', content }),
            Assistant: (content) => ({ role: 'assistant', content })
        },
        LanguageModelTextPart: class { constructor(value) { this.value = value; } },
        LanguageModelDataPart: { image: (data, mime) => ({ data, mime }) },
        CancellationTokenSource: MockCancellationTokenSource
    };
    const VscodeLmProvider = loadVscodeLmProvider(vscode);
    const provider = new VscodeLmProvider();
    const target = { id: 'copilot', name: 'Copilot', vendor: 'copilot' };
    const prepared = {
        sessionId: 'session', systemInstructions: '', userTurnContent: 'Describe this',
        priorTranscript: [{ role: 'user', content: 'Earlier question' }],
        responseTimeoutMs: 5000, clipboardImages: [Buffer.from('first'), Buffer.from('second')]
    };
    await provider.sendPrompt(target, {}, prepared, {});
    assert.equal(sent[0].content, 'Earlier question');
    assert.equal(sent[1].content[0].value, 'Describe this');
    assert.deepEqual(sent[1].content.slice(1).map((part) => [part.data.toString(), part.mime]), [
        ['first', 'image/png'], ['second', 'image/png']
    ]);

    await provider.sendPrompt(target, {}, { ...prepared, clipboardImages: [] }, {});
    assert.equal(sent[1].content, 'Describe this');
    vscode.LanguageModelDataPart = undefined;
    await assert.rejects(provider.sendPrompt(target, {}, prepared, {}), /does not support image inputs/);
});

for (const stage of ['model lookup', 'prompt token count', 'request', 'stream', 'completion token count']) {
    test(`Stop cancels VS Code LM during ${stage}`, async () => {
        let reached;
        const atStage = new Promise((resolve) => { reached = resolve; });
        const stall = () => { reached(); return new Promise(() => {}); };
        let sends = 0;
        let counts = 0;
        const logs = [];
        const model = {
            id: 'model', name: 'Model', vendor: 'copilot',
            countTokens: async () => {
                counts++;
                if ((stage === 'prompt token count' && counts === 1) || (stage === 'completion token count' && counts === 2)) return stall();
                return 1;
            },
            sendRequest: async () => {
                sends++;
                if (stage === 'request') return stall();
                return {
                    text: {
                        [Symbol.asyncIterator]: () => ({
                            next: () => stage === 'stream' ? stall() : Promise.resolve({ done: false, value: 'answer' })
                        })
                    }
                };
            }
        };
        if (stage !== 'stream') {
            model.sendRequest = async () => {
                sends++;
                if (stage === 'request') return stall();
                return { text: (async function* () { yield 'answer'; })() };
            };
        }
        const vscode = {
            lm: { selectChatModels: async () => stage === 'model lookup' ? stall() : [model] },
            LanguageModelChatMessage: { User: (content) => content, Assistant: (content) => content },
            CancellationTokenSource: MockCancellationTokenSource
        };
        const provider = new (loadVscodeLmProvider(vscode))();
        const result = provider.sendPrompt(
            { id: 'copilot', name: 'Copilot', vendor: 'copilot' }, {},
            { sessionId: 'session', systemInstructions: '', userTurnContent: 'Hello', priorTranscript: [], responseTimeoutMs: 30000 },
            { onLog: (line) => logs.push(line) }
        );
        await atStage;
        provider.abort();
        await assert.rejects(result, /Stopped by user/);
        const loggedStage = {
            'model lookup': '[2/5] model lookup',
            'prompt token count': '[2/5] local token count',
            request: '[3/5] sendRequest',
            stream: '[4/5] first response chunk',
            'completion token count': '[5/5] completion token count'
        }[stage];
        assert.ok(logs.at(-1).startsWith(`Failed at ${loggedStage}:`), logs.at(-1));
        if (stage === 'model lookup' || stage === 'prompt token count') assert.equal(sends, 0);
    });
}

test('a late model lookup cannot start a request after Stop', async () => {
    let resolveLookup;
    let lookups = 0;
    const vscode = {
        lm: { selectChatModels: () => { lookups++; return new Promise((resolve) => { resolveLookup = resolve; }); } },
        LanguageModelChatMessage: { User: (content) => content, Assistant: (content) => content },
        CancellationTokenSource: MockCancellationTokenSource
    };
    const provider = new (loadVscodeLmProvider(vscode))();
    const result = provider.sendPrompt(
        { id: 'copilot', name: 'Copilot', vendor: 'copilot' }, { modelId: 'model' },
        { sessionId: 'session', systemInstructions: '', userTurnContent: 'Hello', priorTranscript: [], responseTimeoutMs: 30000 },
        {}
    );
    provider.abort();
    await assert.rejects(result, /Stopped by user/);
    resolveLookup([]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(lookups, 1);
});

test('an already-aborted signal does not start model lookup', async () => {
    let lookups = 0;
    const vscode = {
        lm: { selectChatModels: async () => { lookups++; return []; } },
        LanguageModelChatMessage: { User: (content) => content, Assistant: (content) => content },
        CancellationTokenSource: MockCancellationTokenSource
    };
    const provider = new (loadVscodeLmProvider(vscode))();
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(provider.sendPrompt(
        { id: 'copilot', name: 'Copilot' }, {},
        { sessionId: 'session', systemInstructions: '', userTurnContent: 'Hello', priorTranscript: [], responseTimeoutMs: 30000 },
        { signal: controller.signal }
    ), /Stopped by user/);
    assert.equal(lookups, 0);
});

for (const stage of ['prompt', 'completion']) {
    test(`a stalled ${stage} tokenizer does not block the Copilot response`, async () => {
        let count = 0;
        let stalledToken;
        let sends = 0;
        const logs = [];
        const model = {
            id: 'model', name: 'Model', vendor: 'copilot',
            countTokens: (_text, token) => {
                count++;
                if ((stage === 'prompt' && count === 1) || (stage === 'completion' && count === 2)) {
                    stalledToken = token;
                    return new Promise(() => {});
                }
                return Promise.resolve(3);
            },
            sendRequest: async () => {
                sends++;
                return { text: (async function* () { yield 'answer'; })() };
            }
        };
        const vscode = {
            lm: { selectChatModels: async () => [model] },
            LanguageModelChatMessage: { User: (content) => content, Assistant: (content) => content },
            CancellationTokenSource: MockCancellationTokenSource
        };
        const provider = new (loadVscodeLmProvider(vscode))();
        const result = await provider.sendPrompt(
            { id: 'copilot', name: 'Copilot' }, {},
            { sessionId: 'session', systemInstructions: '', userTurnContent: 'Hello', priorTranscript: [], responseTimeoutMs: 5000 },
            { onLog: (message, level) => logs.push({ message, level }) }
        );
        assert.equal(result.rawResponse, 'answer');
        assert.equal(sends, 1);
        assert.equal(stalledToken.isCancellationRequested, true);
        assert.ok(logs.some((entry) => entry.level === 'warn' && entry.message.includes(`${stage} tokens`) && entry.message.includes('timed out')));
    });
}

test('Ollama sends pasted images to vision models and rejects other models', async () => {
    let capabilities = ['completion', 'vision'];
    const chats = [];
    const server = require('node:http').createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities }));
            chats.push(JSON.parse(body));
            res.end(`${JSON.stringify({ message: { content: 'a cat' }, done: true })}\n`);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const provider = new (loadVscodeLmProvider({}, 'local/ollama.provider.ts', 'OllamaProvider'))();
        const target = { id: 'ollama', name: 'Ollama', baseUrl: `http://127.0.0.1:${server.address().port}` };
        const prepared = {
            sessionId: 'session', systemInstructions: '', userTurnContent: 'Describe this', priorTranscript: [],
            responseTimeoutMs: 5000, selectedModelOption: { model: 'model' }, clipboardImages: [Buffer.from('png')]
        };
        const result = await provider.sendPrompt(target, {}, prepared, {});
        assert.equal(result.rawResponse, 'a cat');
        assert.deepEqual(chats[0].messages.at(-1).images, [Buffer.from('png').toString('base64')]);

        capabilities = ['completion'];
        await assert.rejects(provider.sendPrompt(target, {}, prepared, {}), /does not support images/);
        assert.equal(chats.length, 1);
    } finally {
        server.close();
    }
});

test('External Files paste sends a clipboard image to the image flow, otherwise asks the host for files', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.addInitScript((imageBase64) => {
            window.messages = [];
            window.acquireVsCodeApi = () => ({ postMessage: (message) => window.messages.push(message) });
            window.clipboardHasImage = true;
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: {
                    read: async () => (window.clipboardHasImage
                        ? [{
                            types: ['image/png'],
                            getType: async () => new Blob([Uint8Array.from(atob(imageBase64), (c) => c.charCodeAt(0))], { type: 'image/png' })
                        }]
                        : [])
                }
            });
        }, png);
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            if (url.hostname !== 'vfe.test') return route.abort();
            if (url.pathname === '/') {
                return route.fulfill({ contentType: 'text/html', body: '<button id="btn-ai-chat-ref-paste"></button><div id="ai-chat-ref-files-list"></div><div id="ai-chat-ref-files-body"></div>' });
            }
            const file = path.resolve(root, `src/webview${url.pathname}`);
            if (!file.startsWith(path.join(root, 'src/webview') + path.sep) || !fs.existsSync(file)) return route.abort();
            return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(file) });
        });
        await page.goto('http://vfe.test/');
        await page.evaluate(async () => {
            const { ExternalFilesCardComponent } = await import('/components/ai-chat-tab/references-tab/components/external-files-card.component.js');
            window.pasted = [];
            const card = new ExternalFilesCardComponent({ isBusy: false, externalFiles: [] }, {
                onPasteImage: (file) => window.pasted.push(file)
            });
            card.init();
        });

        await page.click('#btn-ai-chat-ref-paste');
        await page.waitForFunction(() => window.pasted.length === 1);
        const pasted = await page.evaluate(() => ({ type: window.pasted[0].type, name: window.pasted[0].name }));
        assert.deepEqual(pasted, { type: 'image/png', name: 'clipboard.png' });

        await page.evaluate(() => { window.clipboardHasImage = false; });
        await page.click('#btn-ai-chat-ref-paste');
        await page.waitForFunction(() => window.messages.some((m) => m.command === 'aiChatAddWorkspaceExternalFiles'));
        assert.equal(await page.evaluate(() => window.pasted.length), 1);
        assert.ok(await page.evaluate(() => window.messages.some((m) => m.command === 'aiChatAddWorkspaceExternalFiles' && m.mode === 'clipboard')));
    } finally {
        await browser.close();
    }
});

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
                if (message.command === 'aiChatAddWorkspaceExternalFiles' && message.promptPaste) {
                    queueMicrotask(() => tab.handleMessage({
                        command: 'aiChatPromptClipboardFiles', files: [],
                        repoKey: message.repoKey, sessionGeneration: message.sessionGeneration
                    }));
                }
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
            tab.state = { currentRepo: 'one', pendingClipboardImages: 0, pendingClipboardFiles: 0, sessionGeneration: 0 };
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
        await page.evaluate(() => {
            tab.getActiveCapabilities = () => ({ referenceInjection: 'inline-envelope', transport: 'vscode-lm' });
            tab.collectPromptRequest = () => ({
                contextText: '', expectedText: 'Describe this', outputText: '',
                reattachedFilePaths: [],
                reattachedSkillIds: [],
                injectSkills: [],
                references: { externalFiles: [{ source: 'clipboard', path: '/saved.png' }] }
            });
            tab.referencesTab.countBrokenReferences = () => 0;
            tab.headerToolbar = { getSelectedTarget: () => ({}), updateProgress() {} };
            tab.llmResultPane = { startStreaming() {}, quickMessage: { markSending() {} } };
            tab.leftTabsNav = { switchTo() {} };
            tab.updateProgressScreenshotButton = () => {};
            tab.setBusy = () => {};
            tab.runPrompt();
        });
        assert.ok(await page.evaluate(() => messages.some((m) => m.command === 'aiChatRunPrompt')));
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
