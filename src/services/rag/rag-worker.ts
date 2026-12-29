import { parentPort, workerData } from 'node:worker_threads';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { runSync } from './sync.service.ts';

// Parsing never runs on the Extension Host thread
runSync(workerData as SyncJob).then(
    (summaries) => parentPort?.postMessage({ summaries }),
    (error: unknown) => parentPort?.postMessage({ error: error instanceof Error ? error.message : String(error) })
);
