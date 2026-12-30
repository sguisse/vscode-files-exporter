const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true }
}).outputText, filename);

const { AiChatPlaywrightService } = require('../services/ai-chat/ai-chat-playwright.service.ts');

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
