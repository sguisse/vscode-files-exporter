import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { runSync } from './sync.service.ts';

// The entry of the sync process: parsing never runs on the Extension Host
function reply(message: object): void {
    // The window that started this sync may be closed by now; the index is written either way
    if (process.connected) {
        process.send?.(message, undefined, undefined, () => process.exit());
    } else {
        process.exit();
    }
}

process.once('message', (job: SyncJob) => {
    runSync(job).then(
        (summaries) => reply({ summaries }),
        (error: unknown) => reply({ error: error instanceof Error ? error.message : String(error) })
    );
});
