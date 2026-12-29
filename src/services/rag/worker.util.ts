import { Worker } from 'node:worker_threads';
import type { SyncJob, SyncSummary } from '../../interfaces/rag/rag.interface.ts';

/** Runs a sync off the calling thread. `script` is the parser worker entry. */
export function runSyncWorker(script: string | URL, job: SyncJob): Promise<SyncSummary[]> {
    return new Promise((resolve, reject) => {
        const worker = new Worker(script, { workerData: job });
        worker.once('message', (message: { summaries?: SyncSummary[]; error?: string }) => {
            if (message.summaries) {
                resolve(message.summaries);
            } else {
                reject(new Error(message.error));
            }
        });
        worker.once('error', reject);
        worker.once('exit', (code) => reject(new Error(`RAG worker exited with code ${code}`)));
    });
}
