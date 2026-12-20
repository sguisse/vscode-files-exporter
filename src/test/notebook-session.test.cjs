const assert = require('node:assert/strict');
const os = require('node:os');
const test = require('node:test');

test('Notebook session explains profile conflicts and closes Chrome when stopped during sign-in', async () => {
    const { withNotebookSession } = await import('../services/notebook-core.mjs');
    const options = { profileDir: os.tmpdir(), notebookUrl: 'https://example.test/notebook', action: async () => {} };

    await assert.rejects(
        withNotebookSession({
            ...options,
            chromium: { launchPersistentContext: async () => { throw new Error('Failed to create a ProcessSingleton'); } }
        }),
        /profile is in use.*Stop the other Notebook sync or simulation/i
    );

    let started;
    const navigating = new Promise(resolve => { started = resolve; });
    let closed = false;
    const context = {
        addInitScript: async () => {},
        setDefaultTimeout: () => {},
        pages: () => [{ goto: () => { started(); return new Promise(() => {}); } }],
        close: async () => { closed = true; }
    };
    const controller = new AbortController();
    const session = withNotebookSession({
        ...options,
        signal: controller.signal,
        chromium: { launchPersistentContext: async () => context }
    });
    await navigating;
    controller.abort();
    await assert.rejects(session, /Stopped by user/);
    assert.equal(closed, true);

    context.addInitScript = async () => { throw new Error('Initialization failed'); };
    closed = false;
    await assert.rejects(withNotebookSession({
        ...options,
        chromium: { launchPersistentContext: async () => context }
    }), /Initialization failed/);
    assert.equal(closed, true);
});

test('stopping an active Notebook action closes its browser without waiting for the action', async () => {
    const { withNotebookSession } = await import('../services/notebook-core.mjs');
    let actionStarted;
    const started = new Promise(resolve => { actionStarted = resolve; });
    const page = {
        goto: async () => {},
        isClosed: () => false,
        url: () => 'https://example.test/notebook',
        waitForLoadState: async () => {},
        setDefaultTimeout: () => {}
    };
    let closed = false;
    const context = {
        addInitScript: async () => {},
        setDefaultTimeout: () => {},
        pages: () => [page],
        close: async () => { closed = true; }
    };
    const controller = new AbortController();
    const session = withNotebookSession({
        profileDir: os.tmpdir(),
        notebookUrl: page.url(),
        chromium: { launchPersistentContext: async () => context },
        signal: controller.signal,
        action: () => { actionStarted(); return new Promise(() => {}); }
    });
    await started;
    controller.abort();
    await assert.rejects(session, /Stopped by user/);
    assert.equal(closed, true);
});
