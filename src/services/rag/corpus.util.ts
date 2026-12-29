import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import type { Pool } from 'pg';
import type { SyncJob, SyncSummary } from '../../interfaces/rag/rag.interface.ts';
import { createImpactTransactionRunner } from './impact/impact.repository.ts';
import { buildImpactStepSql, computeImpact } from './impact/impact.ts';
import { loadSources } from './query.repository.ts';

const execFileAsync = promisify(execFile);

export async function copyRagAssets(outDir: string): Promise<void> {
    await execFileAsync(process.execPath, ['dev-tools/rag/copy-rag-assets.mjs', outDir]);
}

/** Runs the real worker entry. Summaries are keyed by source directory name. */
export async function syncInWorker(job: SyncJob): Promise<Map<string, SyncSummary>> {
    const message = await new Promise<{ summaries?: SyncSummary[]; error?: string }>((resolve, reject) => {
        const worker = new Worker(pathToFileURL(join(process.cwd(), 'src/services/rag/rag-worker.ts')), { workerData: job });
        worker.once('message', resolve);
        worker.once('error', reject);
    });
    assert.equal(message.error, undefined);
    return new Map((message.summaries ?? []).map((summary) => [summary.sourceId.replace(/_[0-9a-f]{8}$/, ''), summary]));
}

/** `source:path#qualifiedName` for each symbol id. */
async function symbolLabels(pool: Pool): Promise<Map<string, string>> {
    const all = new Map<string, string>();
    for (const source of await loadSources(pool)) {
        const rows = await pool.query<{ symbol_id: string; rel_path: string; qualified_name: string }>(
            `SELECT s.symbol_id, u.rel_path, s.qualified_name FROM ${source.schema_name}.symbols s
             JOIN ${source.schema_name}.units u USING (unit_id)`
        );
        const name = source.source_id.replace(/_[0-9a-f]{8}$/, '');
        rows.rows.forEach((row) => all.set(row.symbol_id, `${name}:${row.rel_path}#${row.qualified_name}`));
    }
    return all;
}

/** Every Golden Corpus seed must impact exactly the expected symbols: precision and recall of 1. */
export async function assertGoldenImpacts(pool: Pool, corpusFile: string): Promise<void> {
    const corpus = JSON.parse(await readFile(corpusFile, 'utf8')) as {
        readonly impacts: ReadonlyArray<{ readonly seed: string; readonly expected: readonly string[] }>;
    };
    const sources = await loadSources(pool);
    const snapshotIds: string[] = [];
    for (const source of sources) {
        const rows = await pool.query<{ snapshot_id: string }>(`SELECT snapshot_id FROM ${source.schema_name}.snapshots`);
        snapshotIds.push(rows.rows[0].snapshot_id);
    }
    const names = await symbolLabels(pool);
    const sql = buildImpactStepSql(sources.map((source) => source.schema_name));
    for (const impact of corpus.impacts) {
        const seed = [...names].find(([, label]) => label === impact.seed)?.[0];
        assert.ok(seed, `seed ${impact.seed}`);
        const result = await computeImpact(createImpactTransactionRunner(pool), sql, {
            snapshotIds, seedSymbolIds: [seed], seedKeys: [], maxDepth: 6, maxNodes: 100, timeBudgetMs: 5000
        });
        assert.deepEqual(result.hits.map((hit) => names.get(hit.symbolId)).sort(), [...impact.expected].sort(), impact.seed);
    }
}
