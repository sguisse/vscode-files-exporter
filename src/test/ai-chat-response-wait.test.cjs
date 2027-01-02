const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');
const { chromium } = require('playwright-core');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true }
}).outputText, filename);

const { AiChatPlaywrightService } = require('../services/ai-chat/ai-chat-playwright.service.ts');

for (const [host, expectedModelWait, expectedLevelWait] of [
    ['gemini.google.com', 1500, 1500],
    ['example.com', 300, 250]
]) {
    for (const inline of [true, false]) {
        test(`waits after model and ${inline ? 'inline' : 'submenu'} level selection on ${host}`, async () => {
            const events = [];
            const item = (name) => ({
                text: name,
                locator: { click: async () => events.push(name), innerText: async () => name }
            });
            const picker = item('picker');
            const model = item('model');
            const level = item('level');
            const trigger = item('trigger');
            const service = new AiChatPlaywrightService({});
            service.findFirstVisibleMatch = async () => ({ ...picker, selector: 'picker' });
            service.findVisibleMenuItemByTexts = async (_page, texts) => {
                if (texts[0] === 'model') return model;
                if (texts[0] === 'level menu') return inline ? null : trigger;
                return level;
            };
            const page = { waitForTimeout: async (ms) => events.push(ms) };
            const option = { label: 'model', model: 'model', modelMatchTexts: ['model'], levelMatchTexts: ['level'] };
            const config = { pickerSelectors: ['picker'], levelMenuTexts: ['level menu'], options: [option] };

            await service.selectModelAndLevel(page, { baseUrl: `https://${host}/app` }, config, option, {});

            assert.deepEqual(events, inline
                ? ['picker', 300, 'model', expectedModelWait, 'level', expectedLevelWait]
                : ['picker', 300, 'model', expectedModelWait, 'trigger', expectedLevelWait, 'level', expectedLevelWait]);
        });
    }
}

test('reads the picker label first and changes only what is not already selected', async () => {
    const config = {
        pickerSelectors: ['picker'], levelMenuTexts: ['level menu'],
        options: [
            { model: 'Helium', modelMatchTexts: ['Helium'], levelMatchTexts: ['Bas', 'Low'] },
            { model: 'Neon', modelMatchTexts: ['Neon'], levelMatchTexts: ['Élevé', 'High'] }
        ]
    };
    const neonHigh = { label: 'Neon - High', model: 'Neon', modelMatchTexts: ['Neon'], levelMatchTexts: ['Élevé', 'High'] };
    const run = async (labelBefore, labelAfterModel = labelBefore) => {
        const events = [];
        const logs = [];
        let label = labelBefore;
        const item = (name, onClick = () => {}) => ({ text: name, locator: { click: async () => { events.push(name); onClick(); }, innerText: async () => name } });
        const service = new AiChatPlaywrightService({});
        service.findFirstVisibleMatch = async () => ({ selector: 'picker', locator: { ...item('picker').locator, innerText: async () => label } });
        service.findVisibleMenuItemByTexts = async (_page, texts) => {
            if (texts[0] === 'Neon') return item('model', () => { label = labelAfterModel; });
            return texts[0] === 'level menu' ? null : item('level');
        };
        await service.selectModelAndLevel({ waitForTimeout: async () => {} }, { baseUrl: 'https://gemini.google.com/app' }, config, neonHigh,
            { onLog: (line) => { if (line.startsWith('No need')) logs.push(line.split(' (')[0]); } });
        return { events, logs };
    };
    const llmOk = 'No need to change LLM, already OK';
    const levelOk = 'No need to change LLM level, already OK';
    for (const shown of ['Neon Élevé', 'NeonÉlevé\nkeyboard_arrow_down']) {
        assert.deepEqual(await run(shown), { events: [], logs: [llmOk, levelOk] }, shown);
    }
    assert.deepEqual(await run('Neon Bas'), { events: ['picker', 'level'], logs: [llmOk] });
    assert.deepEqual(await run('Helium', 'Neon Élevé'), { events: ['picker', 'model'], logs: [levelOk] });
    assert.deepEqual(await run('Auto'), { events: ['picker', 'model', 'level'], logs: [] });
});

test('keeps waiting past the user timeout while the stop button is visible', async () => {
    const page = {
        url: () => 'https://gemini.google.com/app',
        keyboard: { press: async () => {}, insertText: async () => {} },
        waitForTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        locator: () => ({ count: async () => 0 })
    };
    const input = { click: async () => {}, evaluate: async () => 'textarea', fill: async () => {} };
    let answerAt;
    const service = new AiChatPlaywrightService({ getOrCreatePage: async () => page });
    const answered = () => Date.now() >= answerAt;
    Object.assign(service, {
        waitForAuthAndReady: async () => input,
        selectModelAndLevel: async () => {},
        findFirstVisibleMatch: async () => {
            answerAt = Date.now() + 1500;
            return { selector: 'send', locator: { isEnabled: async () => true, click: async () => {} } };
        },
        getElementTextLength: async () => 0,
        countResponses: async () => (answerAt && answered() ? 1 : 0),
        extractLatestResponseMarkdown: async () => (answerAt && answered() ? 'late answer' : ''),
        findVisibleNow: async () => (answered() ? null : { selector: 'stop' }),
        captureDebugScreenshot: async () => undefined,
        readSessionTitle: async () => 'session'
    });
    const target = {
        id: 'google-gemini',
        name: 'Gemini',
        baseUrl: 'https://gemini.google.com/app',
        selectors: {},
        timing: { stabilityMs: 100, responseTimeoutMs: 10000 }
    };

    const result = await service.sendPrompt(target, {}, 'hi', { responseTimeoutMs: 500 });

    assert.equal(result.rawResponse, 'late answer');
});

test('a long pause with the stop button visible does not end the capture', async () => {
    const page = {
        url: () => 'https://gemini.google.com/app',
        keyboard: { press: async () => {}, insertText: async () => {} },
        waitForTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        locator: () => ({ count: async () => 0 })
    };
    const input = { click: async () => {}, evaluate: async () => 'textarea', fill: async () => {} };
    let sentAt = Infinity;
    const elapsed = () => Date.now() - sentAt;
    const service = new AiChatPlaywrightService({ getOrCreatePage: async () => page });
    Object.assign(service, {
        waitForAuthAndReady: async () => input,
        selectModelAndLevel: async () => {},
        findFirstVisibleMatch: async () => {
            sentAt = Date.now();
            return { selector: 'send', locator: { isEnabled: async () => true, click: async () => {} } };
        },
        getElementTextLength: async () => 0,
        countResponses: async () => (elapsed() >= 0 ? 1 : 0),
        extractLatestResponseMarkdown: async () => (elapsed() < 0 ? '' : elapsed() < 5500 ? 'first part' : 'full answer'),
        findVisibleNow: async () => (elapsed() < 6000 ? { selector: 'stop' } : null),
        captureDebugScreenshot: async () => undefined,
        readSessionTitle: async () => 'session'
    });
    const target = {
        id: 'google-gemini', name: 'Gemini', baseUrl: 'https://gemini.google.com/app',
        selectors: {}, timing: { stabilityMs: 100, responseTimeoutMs: 20000 }
    };

    const result = await service.sendPrompt(target, {}, 'hi', { responseTimeoutMs: 20000 });

    assert.equal(result.rawResponse, 'full answer');
});

for (const [name, chunkBytes, stallReason] of [
    ['fails early when Gemini sends only keep-alives', 38, /only keep-alives for 150s/],
    ['fails early when the Gemini stream goes silent', 0, /no data for 90s/],
    ['keeps waiting while Gemini content chunks arrive', 177, null]
]) {
    test(name, async (t) => {
        t.mock.timers.enable({ apis: ['Date'] });
        const cdpEvents = new EventEmitter();
        let sentAt = Infinity;
        let stopped = false;
        const elapsed = () => Date.now() - sentAt;
        const page = {
            url: () => 'https://gemini.google.com/app',
            keyboard: { press: async () => {}, insertText: async () => {} },
            waitForTimeout: async () => {
                t.mock.timers.tick(10000);
                if (chunkBytes && elapsed() > 0) cdpEvents.emit('Network.dataReceived', { requestId: 'reply', dataLength: chunkBytes });
            },
            locator: () => ({ count: async () => 0 }),
            context: () => ({
                newCDPSession: async () => Object.assign(cdpEvents, { send: async () => {}, detach: async () => {} })
            })
        };
        const input = { click: async () => {}, evaluate: async () => 'textarea', fill: async () => {} };
        const service = new AiChatPlaywrightService({ getOrCreatePage: async () => page });
        const answered = () => elapsed() >= 200000;
        Object.assign(service, {
            waitForAuthAndReady: async () => input,
            selectModelAndLevel: async () => {},
            findFirstVisibleMatch: async () => ({ selector: 'send', locator: { innerText: async () => 'Neon', isEnabled: async () => true, click: async () => {
                sentAt = Date.now();
                cdpEvents.emit('Network.requestWillBeSent', { requestId: 'reply', request: { url: '/StreamGenerate' } });
            } } }),
            getElementTextLength: async () => 0,
            countResponses: async () => (answered() ? 1 : 0),
            extractLatestResponseMarkdown: async () => (answered() ? 'late answer' : ''),
            findVisibleNow: async () => (answered() ? null : { selector: 'stop', locator: { innerText: async () => 'Neon', click: async () => { stopped = true; } } }),
            captureDebugScreenshot: async () => undefined,
            readLatestResponseStatus: async () => '',
            readSessionTitle: async () => 'session'
        });
        const target = {
            id: 'google-gemini', name: 'Gemini', baseUrl: 'https://gemini.google.com/app',
            selectors: {}, timing: { stabilityMs: 100, responseTimeoutMs: 300000 }
        };
        const sent = service.sendPrompt(target, {}, 'hi', {});

        if (stallReason) {
            await assert.rejects(sent, stallReason);
        } else {
            assert.equal((await sent).rawResponse, 'late answer');
        }
        assert.equal(stopped, Boolean(stallReason));
    });
}

test('never binds the Gemini prompt box to the temporary textarea', async () => {
    const service = new AiChatPlaywrightService({});
    let asked;
    service.findFirstVisible = async (_page, selectors) => (asked = selectors, {});
    const wait = (baseUrl) => service.waitForAuthAndReady({ url: () => baseUrl },
        { baseUrl, timing: { signInTimeoutMs: 1000 } }, ['rich-textarea [contenteditable="true"]', 'textarea'], {});

    await wait('https://gemini.google.com/app');
    assert.deepEqual(asked, ['rich-textarea [contenteditable="true"]']);
    await wait('https://example.com');
    assert.deepEqual(asked, ['rich-textarea [contenteditable="true"]', 'textarea']);
});

test('shows Gemini\'s own status line in the log while it is still thinking', async () => {
    const page = {
        url: () => 'https://gemini.google.com/app',
        keyboard: { press: async () => {}, insertText: async () => {} },
        waitForTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        locator: () => ({
            count: async () => 1,
            nth: () => ({ innerText: async () => (elapsed() < 3500 ? 'Locating   the correct codebase' : 'full answer') })
        })
    };
    const input = { click: async () => {}, evaluate: async () => 'textarea', fill: async () => {} };
    let sentAt = Infinity;
    const elapsed = () => Date.now() - sentAt;
    const logs = [];
    const service = new AiChatPlaywrightService({ getOrCreatePage: async () => page });
    Object.assign(service, {
        waitForAuthAndReady: async () => input,
        selectModelAndLevel: async () => {},
        findFirstVisibleMatch: async () => {
            sentAt = Date.now();
            return { selector: 'send', locator: { isEnabled: async () => true, click: async () => {} } };
        },
        getElementTextLength: async () => 0,
        countResponses: async () => (elapsed() >= 0 ? 1 : 0),
        extractLatestResponseMarkdown: async () => (elapsed() < 3500 ? '' : 'full answer'),
        findVisibleNow: async () => (elapsed() < 6000 ? { selector: 'stop' } : null),
        captureDebugScreenshot: async () => undefined,
        readSessionTitle: async () => 'session'
    });
    const target = {
        id: 'google-gemini', name: 'Gemini', baseUrl: 'https://gemini.google.com/app',
        selectors: { responseContainer: ['model-response'] }, timing: { stabilityMs: 100, responseTimeoutMs: 20000 }
    };

    const result = await service.sendPrompt(target, {}, 'hi', {
        responseTimeoutMs: 20000,
        onLog: (message) => logs.push(message)
    });

    assert.equal(result.rawResponse, 'full answer');
    assert.ok(logs.some((line) => /^\[4\/5\] Gemini status \(\d+s\): Locating the correct codebase$/.test(line)), logs.join('\n'));
});

test('streams Gemini overlay updates separately from the answer', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async (t) => {
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const browserPage = await browser.newPage();
    await browserPage.setContent(`
        <thinking-overlay style="display:none"><div data-test-id="thinking-overlay-content">Old status</div></thinking-overlay>
        <thinking-overlay><div data-test-id="thinking-overlay-content">Evaluating   attached notebooks</div></thinking-overlay>
        <model-response></model-response>
    `);
    let sentAt = Infinity;
    const elapsed = () => Date.now() - sentAt;
    const statuses = [];
    const logs = [];
    const chunks = [];
    const progress = [];
    const page = {
        url: () => 'https://gemini.google.com/app',
        keyboard: { press: async () => {}, insertText: async () => {} },
        waitForTimeout: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        locator: (selector) => browserPage.locator(selector)
    };
    const input = { click: async () => {}, evaluate: async () => 'textarea', fill: async () => {} };
    const service = new AiChatPlaywrightService({ getOrCreatePage: async () => page });
    Object.assign(service, {
        waitForAuthAndReady: async () => input,
        selectModelAndLevel: async () => {},
        findFirstVisibleMatch: async () => {
            sentAt = Date.now();
            await browserPage.evaluate(() => {
                const status = document.querySelectorAll('[data-test-id="thinking-overlay-content"]')[1];
                setTimeout(() => { status.textContent = 'Reading sources'; }, 1300);
                setTimeout(() => { status.textContent = 'Checking answer'; }, 1800);
            });
            return { selector: 'send', locator: { isEnabled: async () => true, click: async () => {} } };
        },
        getElementTextLength: async () => 0,
        countResponses: async () => (elapsed() >= 0 ? 1 : 0),
        extractLatestResponseMarkdown: async () => (elapsed() >= 1650 ? 'The answer' : ''),
        findVisibleNow: async () => (elapsed() < 2300 ? { selector: 'stop' } : null),
        captureDebugScreenshot: async () => undefined,
        readSessionTitle: async () => 'session'
    });
    const target = {
        id: 'google-gemini', name: 'Gemini', baseUrl: 'https://gemini.google.com/app',
        selectors: { responseContainer: ['model-response'] }, timing: { stabilityMs: 100, responseTimeoutMs: 10000 }
    };
    const result = await service.sendPrompt(target, {}, 'hi', {
        onStatus: (value) => statuses.push(value),
        onLog: (value) => logs.push(value),
        onProgress: (value) => progress.push(value),
        onStreamChunk: (value) => chunks.push(value)
    });

    const expected = ['Evaluating attached notebooks', 'Reading sources', 'Checking answer'];
    assert.deepEqual(logs.filter((line) => line.includes('Gemini status')).map((line) => line.replace(/^.*: /, '')), expected);
    assert.deepEqual(progress.filter((item) => item.label === 'Thinking / searching').map((item) => item.detail), expected);
    assert.ok(expected.every((value) => statuses.includes(value)));
    assert.deepEqual(chunks, ['The answer']);
    assert.equal(result.rawResponse, 'The answer');
});

test('reads only the answer block of a model-response turn, never its thinking headline', {
    skip: !fs.existsSync(chromium.executablePath()) && 'Playwright Chromium is not installed'
}, async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        const service = new AiChatPlaywrightService({});
        const read = () => service.extractLatestResponseMarkdown(page, ['model-response']);
        const thinking = '<model-thoughts><button>Figuring out how it works</button><div class="markdown">draft</div></model-thoughts><h6>Gemini said</h6>';

        await page.setContent(`<model-response>${thinking}</model-response>`);
        assert.equal(await read(), '');

        await page.setContent(`<model-response>${thinking}<message-content><div class="markdown"><p>The answer</p></div></message-content></model-response>`);
        assert.equal(await read(), 'The answer');
    } finally {
        await browser.close();
    }
});
