import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface NotebookChromeSession {
    pid: number;
    started: string;
    command: string;
    profile: string;
    headless: boolean;
}

function matchesProfile(command: string, profile: string): boolean {
    const normalize = (value: string) => process.platform === 'win32' ? value.toLowerCase() : value;
    const escaped = normalize(profile).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const normalized = normalize(command);
    return (normalized.match(/(?:^|\s)"?--user-data-dir=/g) || []).length === 1
        && new RegExp(`(?:^|\\s)"?--user-data-dir=(?:"${escaped}"|${escaped}"?)(?=\\s+--|\\s*$)`).test(normalized)
        && /(?:^|\s)--remote-debugging-pipe(?:\s|$)/.test(normalized)
        && !/(?:^|\s)--type=/.test(normalized)
        && /(?:^|[\\/])(?:google chrome|google-chrome(?:-stable)?|chrome)(?:\.exe)?(?=\s|")/i.test(normalized);
}

function makeSession(pid: number, started: string, command: string, profile: string): NotebookChromeSession {
    return { pid, started, command, profile, headless: /(?:^|\s)--headless(?:[=\s]|$)/.test(command) };
}

export async function findNotebookChromeSession(profileDir: string): Promise<NotebookChromeSession | undefined> {
    const profile = path.resolve(profileDir);
    if (process.platform === 'win32') {
        const script = [
            "$ErrorActionPreference = 'Stop'",
            "Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe'\" | ForEach-Object {",
            '  $owner = Invoke-CimMethod -InputObject $_ -MethodName GetOwner',
            '  [pscustomobject]@{ Pid = $_.ProcessId; Started = $_.CreationDate.ToUniversalTime().ToString("o"); Command = $_.CommandLine; User = $owner.User; Domain = $owner.Domain }',
            '} | ConvertTo-Json -Compress'
        ].join('\n');
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
        if (!stdout.trim()) return undefined;
        const parsed: unknown = JSON.parse(stdout);
        const entries: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
        const sessions: NotebookChromeSession[] = [];
        for (const entry of entries) {
            if (!entry || typeof entry !== 'object') throw new Error('Could not inspect Chrome processes.');
            const item = entry as Record<string, unknown>;
            if (typeof item.Command !== 'string') throw new Error('A Chrome command line could not be inspected; no process was terminated.');
            if (!matchesProfile(item.Command, profile)) continue;
            if (typeof item.User !== 'string' || item.User.toLowerCase() !== os.userInfo().username.toLowerCase()
                || (process.env.USERDOMAIN && (typeof item.Domain !== 'string' || item.Domain.toLowerCase() !== process.env.USERDOMAIN.toLowerCase()))) {
                throw new Error('The Chrome profile is in use by another or unverifiable user; no process was terminated.');
            }
            if (!Number.isSafeInteger(item.Pid) || Number(item.Pid) <= 0 || typeof item.Started !== 'string') {
                throw new Error('The Chrome process identity could not be verified.');
            }
            sessions.push(makeSession(Number(item.Pid), item.Started, item.Command, profile));
        }
        if (sessions.length > 1) throw new Error('Multiple Chrome processes match this profile; no process was terminated.');
        return sessions[0];
    }

    if (process.platform !== 'darwin' && process.platform !== 'linux') {
        throw new Error('Inspecting Notebook Chrome sessions is not supported on this platform.');
    }
    let lock: string;
    try {
        lock = await fs.promises.readlink(path.join(profile, 'SingletonLock'));
    } catch (err) {
        if (err instanceof Error && 'code' in err && err.code === 'ENOENT') return undefined;
        throw new Error(`Cannot inspect the Chrome profile lock: ${err instanceof Error ? err.message : String(err)}`);
    }
    const owner = lock.match(/^(.*)-(\d+)$/);
    if (!owner || owner[1] !== os.hostname()) {
        throw new Error('The Chrome profile lock is not owned by this computer; no process was terminated.');
    }
    const pid = Number(owner[2]);
    if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error('The Chrome profile lock has an invalid process ID.');
    let stdout: string;
    try {
        ({ stdout } = await execFileAsync('ps', ['-ww', '-p', String(pid), '-o', 'uid=', '-o', 'lstart=', '-o', 'command='], {
            timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, LC_ALL: 'C' }
        }));
    } catch (err) {
        try {
            await fs.promises.lstat(path.join(profile, 'SingletonLock'));
        } catch (lockErr) {
            if (lockErr instanceof Error && 'code' in lockErr && lockErr.code === 'ENOENT') return undefined;
            throw lockErr;
        }
        throw new Error(`The profile lock exists but its owner could not be inspected; no process was terminated: ${err instanceof Error ? err.message : String(err)}`);
    }
    const details = stdout.trim().match(/^(\d+)\s+(\S+\s+\S+\s+\d+\s+\d+:\d+:\d+\s+\d{4})\s+([\s\S]+)$/);
    if (!details || !process.getuid || Number(details[1]) !== process.getuid() || !matchesProfile(details[3], profile)) {
        throw new Error('The profile is locked by an unverified process, not an identifiable Chrome automation session; nothing was terminated.');
    }
    if (await fs.promises.readlink(path.join(profile, 'SingletonLock')) !== lock) {
        throw new Error('The Chrome profile lock changed during inspection; no process was terminated.');
    }
    return makeSession(pid, details[2], details[3], profile);
}

function sameSession(a: NotebookChromeSession, b: NotebookChromeSession): boolean {
    return a.pid === b.pid && a.started === b.started && a.command === b.command && a.profile === b.profile;
}

async function waitForExit(pid: number): Promise<boolean> {
    for (let i = 0; i < 30; i++) {
        try {
            process.kill(pid, 0);
        } catch (err) {
            if (err instanceof Error && 'code' in err && err.code === 'ESRCH') return true;
            throw err;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return false;
}

export async function terminateNotebookChromeSession(expected: NotebookChromeSession): Promise<boolean> {
    const current = await findNotebookChromeSession(expected.profile);
    if (!current) return false;
    if (!sameSession(expected, current)) throw new Error('The Chrome session changed after confirmation; no process was terminated.');
    process.kill(current.pid, 'SIGTERM');
    if (!await waitForExit(current.pid)) {
        const stillRunning = await findNotebookChromeSession(expected.profile);
        if (!stillRunning || !sameSession(expected, stillRunning)) {
            throw new Error('The Chrome session changed while stopping; it was not force-killed.');
        }
        process.kill(stillRunning.pid, 'SIGKILL');
        if (!await waitForExit(stillRunning.pid)) throw new Error(`Chrome process ${stillRunning.pid} did not exit.`);
    }
    const remaining = await findNotebookChromeSession(expected.profile);
    if (remaining) throw new Error(`Chrome process ${remaining.pid} is still using the Notebook profile.`);
    return true;
}
