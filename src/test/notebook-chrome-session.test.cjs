const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function createService(platform = 'darwin') {
    const windows = platform === 'win32';
    const profile = windows ? 'C:\\Users\\Me\\Notebook Profile' : '/Users/me/Notebook Profile';
    const state = {
        lock: 'testhost-4321',
        started: 'Mon Jan  1 12:00:00 2024',
        command: `"${windows ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : '/Applications/Google Chrome'}" --user-data-dir="${profile}" --remote-debugging-pipe --headless`,
        killed: false,
        ignoreTerm: false,
        changeOnTerm: false,
        signals: [],
        foreignUser: false,
        psFailure: false
    };
    const missing = () => Object.assign(new Error('not found'), { code: 'ENOENT' });
    const fakeFs = { promises: {
        readlink: async () => { if (!state.lock) throw missing(); return state.lock; },
        lstat: async () => { if (!state.lock) throw missing(); return {}; }
    } };
    const fakeProcess = {
        platform, env: { USERDOMAIN: 'TEST' }, getuid: () => 501,
        kill(pid, signal) {
            state.signals.push([pid, signal]);
            if (signal === 0 && state.killed) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
            if (signal === 'SIGTERM' && state.changeOnTerm) state.started = 'Mon Jan  1 12:00:01 2024';
            if (signal === 'SIGTERM' && state.ignoreTerm) return;
            if (signal !== 0) { state.killed = true; state.lock = ''; }
        }
    };
    const fakeExecFile = (file, args, options, callback) => {
        if (state.psFailure) return callback(new Error('process unavailable'));
        const stdout = windows
            ? JSON.stringify({ Pid: 4321, Started: state.started, Command: state.command, User: state.foreignUser ? 'other' : 'me', Domain: 'TEST' })
            : `501 ${state.started} ${state.command}\n`;
        callback(null, { stdout });
    };
    const modules = {
        fs: fakeFs,
        os: { hostname: () => 'testhost', userInfo: () => ({ username: 'me' }) },
        path: windows ? path.win32 : path.posix,
        child_process: { execFile: fakeExecFile }
    };
    const filename = path.resolve(__dirname, '../services/notebook-chrome-session.service.ts');
    const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS }
    }).outputText;
    const loaded = { exports: {} };
    const run = vm.runInThisContext(`(function(exports, require, module, process, setTimeout) { ${source}\n})`, { filename });
    run(loaded.exports, name => modules[name] || require(name), loaded, fakeProcess, callback => queueMicrotask(callback));
    return { service: loaded.exports, profile, state };
}

test('identifies only the profile owner and revalidates it before stopping', async () => {
    const { service, profile, state } = createService();
    const session = await service.findNotebookChromeSession(profile);
    assert.equal(session.pid, 4321);
    assert.equal(session.headless, true);

    state.started = 'Mon Jan  1 12:00:01 2024';
    await assert.rejects(service.terminateNotebookChromeSession(session), /changed after confirmation/);
    assert.deepEqual(state.signals, []);

    state.started = session.started;
    assert.equal(await service.terminateNotebookChromeSession(session), true);
    assert.deepEqual(state.signals, [[4321, 'SIGTERM'], [4321, 0]]);
    assert.equal(await service.findNotebookChromeSession(profile), undefined);
});

test('force-kills an unresponsive session only after revalidating its identity', async () => {
    const { service, profile, state } = createService();
    state.ignoreTerm = true;
    const session = await service.findNotebookChromeSession(profile);
    assert.equal(await service.terminateNotebookChromeSession(session), true);
    assert.deepEqual(state.signals.filter(([, signal]) => signal !== 0), [[4321, 'SIGTERM'], [4321, 'SIGKILL']]);

    const other = createService();
    other.state.ignoreTerm = true;
    other.state.changeOnTerm = true;
    const changed = await other.service.findNotebookChromeSession(other.profile);
    await assert.rejects(other.service.terminateNotebookChromeSession(changed), /changed while stopping/);
    assert.deepEqual(other.state.signals.filter(([, signal]) => signal !== 0), [[4321, 'SIGTERM']]);
});

test('refuses foreign, stale and nonmatching profile locks', async () => {
    const { service, profile, state } = createService();
    state.lock = 'otherhost-4321';
    await assert.rejects(service.findNotebookChromeSession(profile), /not owned by this computer/);
    state.lock = 'testhost-4321';
    state.psFailure = true;
    await assert.rejects(service.findNotebookChromeSession(profile), /lock exists.*could not be inspected/);
    state.psFailure = false;
    state.command = state.command.replace('Notebook Profile', 'Notebook Profile-other');
    await assert.rejects(service.findNotebookChromeSession(profile), /unverified process/);
    state.command = state.command.replace('Notebook Profile-other', 'Notebook Profile').replace(' --remote-debugging-pipe', '');
    await assert.rejects(service.findNotebookChromeSession(profile), /unverified process/);
    assert.deepEqual(state.signals, []);
});

test('recognizes Windows visible sessions and refuses other users', async () => {
    const { service, profile, state } = createService('win32');
    state.command = state.command.replace(' --headless', '');
    const session = await service.findNotebookChromeSession(profile);
    assert.equal(session.pid, 4321);
    assert.equal(session.headless, false);
    state.foreignUser = true;
    await assert.rejects(service.findNotebookChromeSession(profile), /another or unverifiable user/);
    assert.deepEqual(state.signals, []);
});
