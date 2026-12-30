import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { Pool } from 'pg';
import type { SyncJob, SyncSummary } from '../../interfaces/rag/rag.interface.ts';
import { createImpactTransactionRunner } from './impact/impact.repository.ts';
import { buildImpactStepSql, computeImpact } from './impact/impact.ts';
import { loadSources } from './query.repository.ts';
import { runSyncWorker } from './worker.util.ts';

const execFileAsync = promisify(execFile);

/** Sent with every request of a 2026-07-28 client, which has no `initialize` handshake. */
const MODERN_META = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'spec', version: '1' },
    'io.modelcontextprotocol/clientCapabilities': {}
};

export interface McpSession {
    /** The answer to the opening request: `initialize`, or `server/discover` for a modern client. */
    readonly opened: unknown;
    readonly request: (method: string, params: object) => Promise<unknown>;
    /** Calls a tool and returns its text; fails the test on a tool error. */
    readonly call: (name: string, args: object) => Promise<string>;
    readonly close: () => void;
}

/** Starts the real stdio server and speaks newline-delimited JSON-RPC to it. */
export async function startMcp(profile: string, era: 'legacy' | 'modern' = 'legacy'): Promise<McpSession> {
    const envelope = era === 'modern' ? { _meta: MODERN_META } : {};
    const server = spawn(process.execPath,
        ['--experimental-strip-types', '--no-warnings', 'src/mcp/rag-mcp-stdio.ts', profile],
        { stdio: ['pipe', 'pipe', 'inherit'] });
    const pending = new Map<number, (result: unknown) => void>();
    let buffer = '';
    let nextId = 0;
    server.stdout.on('data', (chunk: Buffer) => {
        const lines = (buffer + chunk.toString('utf8')).split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines.filter(Boolean)) {
            const message = JSON.parse(line) as { id: number; result?: unknown; error?: unknown };
            pending.get(message.id)?.(message.result ?? message.error);
        }
    });
    const request = (method: string, params: object): Promise<unknown> => new Promise((resolve) => {
        nextId += 1;
        pending.set(nextId, resolve);
        server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params: { ...params, ...envelope } })}\n`);
    });
    const opened = era === 'modern' ? await request('server/discover', {}) : await request('initialize', {
        protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'spec', version: '1' }
    });
    return {
        opened,
        request,
        call: async (name: string, args: object): Promise<string> => {
            const result = await request('tools/call', { name, arguments: args }) as {
                readonly content: ReadonlyArray<{ readonly text: string }>;
                readonly isError?: boolean;
            };
            assert.ok(!result.isError, result.content[0].text);
            return result.content[0].text;
        },
        close: (): void => {
            server.kill();
        }
    };
}

export async function copyRagAssets(outDir: string): Promise<void> {
    await execFileAsync(process.execPath, ['dev-tools/rag/copy-rag-assets.mjs', outDir]);
}

/** Runs the real sync process. Summaries are keyed by source directory name. */
export async function syncInWorker(job: SyncJob): Promise<Map<string, SyncSummary>> {
    const summaries = await runSyncWorker(pathToFileURL(join(process.cwd(), 'src/services/rag/rag-worker.ts')), job);
    return new Map(summaries.map((summary) => [summary.sourceId.replace(/_[0-9a-f]{8}$/, ''), summary]));
}

export interface Relation {
    /** Who calls or publishes. */
    readonly from: string;
    /** Who serves or consumes. */
    readonly to: string;
    /** `METHOD /path`, or the topic. */
    readonly via: string;
}

/** HTTP and event links between symbols of different modules, in the direction the data flows. */
export async function crossModuleRelations(pool: Pool): Promise<Relation[]> {
    const ends = (await loadSources(pool)).map(({ source_id: source, schema_name: schema }) =>
        `SELECT l.key, k.role, '${source}/' || u.module AS module, u.rel_path || '#' || s.qualified_name AS symbol
         FROM ${schema}.links l JOIN rag_catalog.link_kinds k ON k.kind = l.kind
         JOIN ${schema}.symbols s ON s.symbol_id = l.symbol_id JOIN ${schema}.units u ON u.unit_id = s.unit_id
         WHERE l.key ~ '^(http|topic):'`).join(' UNION ALL ');
    // An HTTP client calls its server, but an event flows from its producer to its consumer
    const found = await pool.query<Relation>(
        `WITH ends AS (${ends})
         SELECT DISTINCT CASE WHEN c.key LIKE 'topic:%' THEN p.symbol ELSE c.symbol END AS "from",
             CASE WHEN c.key LIKE 'topic:%' THEN c.symbol ELSE p.symbol END AS "to",
             regexp_replace(c.key, '^(http:[^:]*|topic):', '') AS via
         FROM ends c JOIN ends p ON p.key = c.key AND p.role = 'provides'
         WHERE c.role = 'consumes' AND c.module <> p.module
         ORDER BY 1, 2`
    );
    return found.rows;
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
            snapshotIds, seedSymbolIds: [seed], seedKeys: [], maxDepth: 12, maxNodes: 100, timeBudgetMs: 5000
        });
        assert.deepEqual(result.hits.map((hit) => names.get(hit.symbolId)).sort(), [...impact.expected].sort(), impact.seed);
    }
}
