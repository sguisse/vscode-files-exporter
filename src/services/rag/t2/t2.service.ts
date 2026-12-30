import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import type { AnalysisOptions, RagSource } from '../../../interfaces/rag/rag.interface.ts';
import { listSourceFiles } from '../inventory.service.ts';
import { redact } from '../redaction.util.ts';
import { INDEXERS, resolveTool, runTool, type Indexer } from './indexers.service.ts';
import { parseScipIndex, type ScipDocument } from './scip.util.ts';
import { createStaging, removeAbandoned, removeStaging } from './staging.service.ts';
import { bindRun } from './t2.repository.ts';

const MAX_INDEX_BYTES = 200 * 1024 * 1024;

const gapKey = (source: RagSource, indexer: Indexer): string => `t2_gap:${source.sourceId}:${indexer.name}`;

export interface AnalysisContext {
    readonly pool: Pool;
    readonly source: RagSource;
    readonly options: AnalysisOptions;
    /** Every indexed root: no tool is taken from one. */
    readonly roots: readonly string[];
}

async function readIndex(copy: string): Promise<ScipDocument[]> {
    const file = join(copy, 'index.scip');
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile() || info.size > MAX_INDEX_BYTES) {
        throw new Error('it wrote no usable index.');
    }
    return parseScipIndex(await readFile(file));
}

/** Runs one indexer on a fresh copy of the source, which is removed afterwards whatever happens. */
async function index(context: AnalysisContext, indexer: Indexer): Promise<ScipDocument[]> {
    const { source, options } = context;
    const tool = await resolveTool(indexer.name, options.tools[indexer.name], context.roots);
    const files = (await listSourceFiles(source.rootPath)).map((file) => file.relPath);
    const copy = await createStaging(options.stagingDir, source.rootPath, files);
    try {
        await runTool(tool, await indexer.prepare(copy), copy);
        return await readIndex(copy);
    } finally {
        await removeStaging(options.stagingDir, copy);
    }
}

async function record(context: AnalysisContext, indexer: Indexer, documents: ScipDocument[]): Promise<void> {
    const client = await context.pool.connect();
    try {
        await client.query('BEGIN');
        await bindRun(client, context.source, { analyzer: indexer.name, version: '1', documents });
        await client.query('DELETE FROM rag_catalog.metadata WHERE key = $1', [gapKey(context.source, indexer)]);
        await client.query('COMMIT');
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

/**
 * Compiler analysis (T2) of one source, after its sync. It runs code from tools and, for Java, from the
 * project's build, so it needs a trusted workspace and the user's consent for this source. A failure is
 * recorded as a coverage gap and returned; nothing is made up in its place.
 */
export async function analyzeSource(context: AnalysisContext): Promise<string[]> {
    const { pool, source, options } = context;
    if (options.trusted !== true || !options.consented.includes(source.rootPath)) {
        return [];
    }
    await removeAbandoned(options.stagingDir);
    const present = await pool.query<{ language: string }>(`SELECT DISTINCT language FROM ${source.schemaName}.units`);
    const languages = new Set(present.rows.map((row) => row.language));
    const gaps: string[] = [];
    for (const indexer of INDEXERS.filter((item) => item.languages.some((language) => languages.has(language)))) {
        try {
            await record(context, indexer, await index(context, indexer));
        } catch (error) {
            const reason = redact(`${indexer.name}: ${error instanceof Error ? error.message : String(error)}`);
            await pool.query(
                `INSERT INTO rag_catalog.metadata(key, value) VALUES ($1, $2)
                 ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
                [gapKey(source, indexer), reason]);
            gaps.push(reason);
        }
    }
    return gaps;
}
