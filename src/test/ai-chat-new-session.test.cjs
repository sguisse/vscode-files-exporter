const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '../webview');

test('Add resets references, terminal and session fields without deleting kits; Duplicate keeps configuration', async () => {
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
            const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css'
                : file.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';
            return route.fulfill({ contentType: type, body });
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
            tab.state.currentRepo = 'test';
            tab.state.bundle = {
                targetsDoc: { defaultTargetId: 'default', targets: [{ id: 'default', name: 'Default' }, { id: 'other', name: 'Other' }] },
                modelsDoc: { targets: [] },
                contextsDoc: { items: [] },
                outputsDoc: { items: [] },
                referenceKitsDoc: { items: [{ id: 'kit', label: 'Saved Kit' }] },
                extraSkills: [],
                headless: false,
                responseTimeoutSeconds: 75
            };
            tab.headerToolbar.populateTargets(tab.state.bundle.targetsDoc.targets, 'other');
            Object.assign(tab.state, {
                activeSession: { sessionKey: 'old', sessionName: 'Old' },
                sessionEntries: [{ id: 'old' }],
                selectedNotebookIds: ['notebook'],
                externalFiles: [{ path: '/test.txt', label: 'test.txt', exists: true, isFile: true }],
                includeLatestExport: true,
                selectedExtraSkillIds: ['skill'],
                selectedReferenceKitId: 'kit',
                attachPolicy: 'always',
                notebookSearchQuery: 'notebook',
                extraSkillSearchQuery: 'skill',
                notebookSortMode: 'alpha-desc',
                extraSkillSortMode: 'alpha-desc',
                includeExchangeContext: true,
                exchangeContextMode: 'full'
            });
            document.getElementById('ai-chat-ref-notebooks-search').value = 'notebook';
            document.getElementById('ai-chat-ref-skills-search').value = 'skill';
            tab.sessionBar.setHeadless(true);
            tab.leftFooter.setResponseTimeoutSeconds(300);
            tab.terminalTab.appendLog('old log');
            tab.referencesTab.syncControls();
            tab.referencesTab.renderAll();
            document.getElementById('btn-ai-chat-add-session').click();
        });
        const result = await page.evaluate(() => ({
            state: tab.state,
            saved: JSON.parse(localStorage.getItem('vfe.aiChat.refs.test')),
            target: tab.headerToolbar.getSelectedTargetId(),
            timeout: tab.leftFooter.getResponseTimeoutSeconds(),
            headless: tab.sessionBar.isHeadless(),
            notebookSearch: document.getElementById('ai-chat-ref-notebooks-search').value,
            skillSearch: document.getElementById('ai-chat-ref-skills-search').value,
            policy: document.getElementById('ai-chat-ref-attach-policy').value,
            kit: document.getElementById('ai-chat-ref-kit-select').value,
            terminal: document.getElementById('ai-chat-terminal-output').textContent,
            badgeHidden: document.getElementById('ai-chat-terminal-badge').hidden
        }));
        assert.deepEqual(result.state.selectedNotebookIds, []);
        assert.deepEqual(result.state.externalFiles, []);
        assert.deepEqual(result.state.selectedExtraSkillIds, []);
        assert.equal(result.state.includeLatestExport, false);
        assert.equal(result.state.selectedReferenceKitId, '');
        assert.equal(result.state.exchangeContextMode, 'compact');
        assert.equal(result.state.bundle.referenceKitsDoc.items.length, 1);
        assert.deepEqual(result.saved.notebookIds, []);
        assert.deepEqual(result.saved.externalFiles, []);
        assert.deepEqual(result.saved.extraSkillIds, []);
        assert.equal(result.saved.attachPolicy, 'new-session-or-changed');
        assert.equal(result.target, 'default');
        assert.equal(result.timeout, 75);
        assert.equal(result.headless, false);
        assert.equal(result.notebookSearch, '');
        assert.equal(result.skillSearch, '');
        assert.equal(result.policy, 'new-session-or-changed');
        assert.equal(result.kit, '');
        assert.equal(result.terminal, '');
        assert.equal(result.badgeHidden, true);

        await page.evaluate(() => {
            tab.state.selectedNotebookIds = ['keep'];
            tab.terminalTab.appendLog('prior session');
            tab.duplicateSessionConfig('Copy');
        });
        assert.deepEqual(await page.evaluate(() => tab.state.selectedNotebookIds), ['keep']);
        assert.equal(await page.locator('#ai-chat-terminal-output').textContent(), '');
    } finally {
        await browser.close();
    }
});
