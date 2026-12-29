import assert from 'node:assert/strict';
import { cp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { assertGoldenImpacts, copyRagAssets, syncInWorker } from './corpus.util.ts';
import { loadModules, loadSources, search } from './query.repository.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

const databaseName = 'rag_polyglot_0a1b2c3d';
let cluster: TestCluster;
let pool: Pool;
let job: SyncJob;
let corpus = '';

before(async () => {
    cluster = await startTestCluster();
    corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-polyglot', corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir,
        databaseName,
        assetsDir,
        sources: [
            { rootPath: join(corpus, 'orders'), kind: 'workspace' },
            { rootPath: join(corpus, 'money'), kind: 'external' }
        ]
    };
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
});

after(async () => {
    await pool?.end();
    await cluster?.destroy();
});

void test('Epic 2 parses every language without errors', async () => {
    const summaries = await syncInWorker(job);
    assert.deepEqual([summaries.get('orders')?.errors, summaries.get('money')?.errors], [0, 0]);
    assert.deepEqual([summaries.get('orders')?.parsed, summaries.get('money')?.parsed], [11, 4]);
    for (const source of await loadSources(pool)) {
        const rows = await pool.query<{ rel_path: string }>(
            `SELECT rel_path FROM ${source.schema_name}.units WHERE parse_status NOT IN ('ok', 'skipped')`
        );
        assert.deepEqual(rows.rows, []);
    }
});

void test('Golden Corpus v1 impacts match exactly for Java, Python, TS, TSX and JS', async () => {
    await assertGoldenImpacts(pool, 'scripts/tests/fixtures/rag-polyglot/expected.json');
});

void test('Epic 2 detects monorepo modules and filters search by module', async () => {
    const orders = (await loadSources(pool)).find((source) => source.source_id.startsWith('orders_'));
    const modules = (await loadModules(pool)).filter((item) => item.source_id === orders?.source_id);
    assert.deepEqual(modules.map((item) => `${item.module}:${item.build_tool}`),
        ['api:maven', 'jobs:python', 'persistence:maven', 'web:npm']);
    const hits = await search(pool, { query: 'find repository', module: 'persistence', limit: 20 });
    assert.ok(hits.length > 0);
    assert.ok(hits.every((hit) => hit.relPath.startsWith('persistence/')));
});

void test('Epic 2 ranks a symbol matching every query word above a more popular one, and skips minified files', async () => {
    const callers = Array.from({ length: 30 }, (_, index) => `export function use${index}() { return new ConfigService(); }`);
    await writeFile(join(corpus, 'orders/web/src/services.ts'), [
        'export class ConfigService {}', 'export class ClipboardService {}', ...callers, ''
    ].join('\n'));
    await writeFile(join(corpus, 'orders/web/src/vendor.min.js'), 'function clipboardServiceMinified(){}\n');
    await syncInWorker(job);
    const hits = await search(pool, { query: 'clipboard service', limit: 20 });
    assert.equal(hits[0].qualifiedName, 'ClipboardService');
    assert.ok(hits.every((hit) => !hit.relPath.endsWith('.min.js')));
});

void test('Epic 2 re-parses Python files when a new local top-level module changes what imports mean', async () => {
    await writeFile(join(corpus, 'orders/jobs/unrelated.py'), 'VALUE = 1\n');
    assert.equal((await syncInWorker(job)).get('orders')?.parsed, 1);
    await writeFile(join(corpus, 'orders/acme_money.py'), 'VALUE = 1\n');
    // the new file plus the four other Python files of the source
    assert.equal((await syncInWorker(job)).get('orders')?.parsed, 6);
});
