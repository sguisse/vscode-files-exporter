import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { SyncJob, SyncSummary } from '../../interfaces/rag/rag.interface.ts';

/** A sync that ended because it was signalled, not because it failed. */
export const SYNC_STOPPED = 'RAG sync stopped.';

const running = new Map<Promise<unknown>, number>();

/** Resolves once no sync started by this process is running. Stop and Restart wait for it. */
export async function drainSyncWorkers(): Promise<void> {
    while (running.size > 0) {
        await Promise.allSettled([...running.keys()]);
    }
}

/** The sync this process started, known before it has reached the database. */
export function localSyncPid(): number | null {
    return running.values().next().value || null;
}

/**
 * Runs a sync in its own detached process: it can be stopped by PID, and closing VS Code does not cut it
 * off. `script` is the parser worker entry.
 */
export function runSyncWorker(script: string | URL, job: SyncJob): Promise<SyncSummary[]> {
    const child = spawn(process.execPath, [script instanceof URL ? fileURLToPath(script) : script], {
        detached: true,
        // No pipe to this process: writing to one after it is gone would kill the sync
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
        // VS Code's own binary then behaves as Node
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    });
    const run = new Promise<SyncSummary[]>((resolve, reject) => {
        let answer: { summaries?: SyncSummary[]; error?: string } | undefined;
        child.on('message', (message) => {
            answer = message as typeof answer;
        });
        child.once('error', reject);
        child.once('close', (code, signal) => {
            if (answer?.summaries) {
                resolve(answer.summaries);
            } else {
                reject(new Error(answer?.error ?? (signal ? SYNC_STOPPED : `RAG sync exited with code ${code}`)));
            }
        });
        child.send(job, (error) => error && reject(error));
    });
    running.set(run, child.pid ?? 0);
    const done = (): boolean => running.delete(run);
    run.then(done, done);
    return run;
}
