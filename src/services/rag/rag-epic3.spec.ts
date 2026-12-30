import assert from 'node:assert/strict';
import { appendFile, cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { assertGoldenImpacts, copyRagAssets, startMcp, syncInWorker, type McpSession } from './corpus.util.ts';
import { loadSources } from './query.repository.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

const databaseName = 'rag_stack_0a1b2c3d';
// Assembled at run time so that no secret-shaped literal is committed
const CONFIG_VALUE = 'kept-out-' + 'of-the-index';
let cluster: TestCluster;
let pool: Pool;
let job: SyncJob;
let mcp: McpSession;
let corpus = '';

before(async () => {
    cluster = await startTestCluster();
    corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-stack', corpus, { recursive: true });
    await appendFile(join(corpus, 'back/billing/src/main/resources/application.yml'), `  label: ${CONFIG_VALUE}\n`);
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir,
        databaseName,
        assetsDir,
        sources: ['front', 'back', 'shared'].map((name) => ({
            rootPath: join(corpus, name), kind: name === 'front' ? 'workspace' : 'external'
        }))
    };
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
});

after(async () => {
    mcp?.close();
    await pool?.end();
    await cluster?.destroy();
});

interface Hit {
    readonly symbolId: string;
    readonly qualifiedName: string;
    readonly relPath: string;
    readonly citation: string;
    readonly stale: boolean;
    readonly coverage?: string;
}

async function ask<T>(name: string, args: object): Promise<T> {
    const text = await mcp.call(name, args);
    return JSON.parse(/<rag_untrusted_source nonce="\w+">\n([\s\S]*)\n<\/rag_untrusted_source/.exec(text)?.[1] ?? '') as T;
}

async function sourceId(name: string): Promise<string> {
    const found = (await loadSources(pool)).find((source) => source.source_id.startsWith(`${name}_`));
    assert.ok(found, `source ${name}`);
    return found.source_id;
}

async function symbolId(source: string, path: string, name: string): Promise<string> {
    const radius = await ask<{ seeds: Hit[] }>('rag_blast_radius', { sourceId: await sourceId(source), path, maxDepth: 1 });
    const found = radius.seeds.find((seed) => seed.qualifiedName === name);
    assert.ok(found, name);
    return found.symbolId;
}

void test('Golden Corpus v2 impacts match exactly from real front, back and shared source', async () => {
    const summaries = await syncInWorker(job);
    assert.deepEqual([...summaries.values()].map((summary) => summary.errors), [0, 0, 0]);
    await assertGoldenImpacts(pool, 'scripts/tests/fixtures/rag-stack/expected.json');
    const profile = join(cluster.root, 'profile.json');
    await writeFile(profile, JSON.stringify({ socketDir: cluster.socketDir, databaseName }));
    mcp = await startMcp(profile);
});

void test('Epic 3 keeps configuration keys and never their values', async () => {
    const stored: string[] = [];
    for (const source of await loadSources(pool)) {
        const rows = await pool.query<{ content: string }>(`SELECT content FROM ${source.schema_name}.chunks`);
        stored.push(...rows.rows.map((row) => row.content));
    }
    const text = stored.join('\n');
    assert.ok(text.includes('billing.label'));
    assert.ok(!text.includes(CONFIG_VALUE));
    assert.ok(!text.includes('8080\n') && !/rate: 0\.2/.test(text));
});

void test('Epic 3 blast radius and call path work through MCP', async () => {
    const report = await symbolId('front', 'src/api.ts', 'loadReport');
    const price = await symbolId('shared', 'src/money.ts', 'formatPrice');
    const trace = await ask<{ path: Hit[] }>('rag_trace_call_path', { fromSymbolId: report, toSymbolId: price });
    assert.deepEqual(trace.path.map((step) => step.qualifiedName), [
        'loadReport', 'report', 'consume_invoices', 'InvoiceController.invoice', 'OrdersClient.order',
        'GET /orders/{}', 'getOrder', 'formatPrice'
    ]);
    assert.match(trace.path[0].citation, /^front_[0-9a-f]{8}:src\/api\.ts:\d+-\d+$/);
    assert.deepEqual((await ask<{ path: Hit[] }>('rag_trace_call_path', { fromSymbolId: price, toSymbolId: report })).path, []);

    const byTopic = await ask<{ hits: Hit[] }>('rag_blast_radius', { key: 'topic:invoices' });
    // Seeding a contract key reaches both sides: the producer and the consumer
    assert.deepEqual(byTopic.hits.map((hit) => hit.qualifiedName).sort(),
        ['InvoiceController.invoice', 'consume_invoices', 'loadReport', 'report']);
    const cut = await ask<{ truncatedBy: string; hits: Hit[] }>('rag_blast_radius', { symbolId: price, maxDepth: 2 });
    assert.equal(cut.truncatedBy, 'depth');
});

void test('Epic 3 affected tests report reaching tests and existing coverage', async () => {
    const handlers = { sourceId: await sourceId('back'), path: 'orders-api/src/handlers.ts' };
    const coverageOf = async (): Promise<Record<string, string>> => {
        const affected = await ask<{ tests: Hit[]; code: Hit[] }>('rag_affected_tests', handlers);
        assert.deepEqual(affected.tests.map((hit) => hit.relPath), ['orders-api/src/handlers.test.ts']);
        return Object.fromEntries(affected.code.map((item) => [`${item.relPath}#${item.qualifiedName}`, item.coverage ?? '']));
    };
    const getOrder = 'orders-api/src/handlers.ts#getOrder';
    assert.equal((await coverageOf())[getOrder], 'unknown');

    await mkdir(join(corpus, 'back/orders-api/coverage'));
    await writeFile(join(corpus, 'back/orders-api/coverage/lcov.info'),
        'SF:src/handlers.ts\nDA:4,1\nDA:5,1\nDA:6,1\nDA:9,1\nDA:10,0\nend_of_record\n');
    const covered = await coverageOf();
    assert.deepEqual([
        covered[getOrder],
        covered['orders-api/src/handlers.ts#createOrder'],
        covered['jobs/app.py#report']
    ], ['covered', 'uncovered', 'unknown']);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    await appendFile(join(corpus, 'back/orders-api/src/handlers.ts'), '// changed\n');
    assert.equal((await coverageOf())[getOrder], 'outdated');
});

void test('an AsyncAPI contract defines its topics, so a change reaches producer and consumer', async () => {
    await mkdir(join(corpus, 'back/contracts'));
    await writeFile(join(corpus, 'back/contracts/events.yaml'), [
        'asyncapi: 3.0.0',
        'channels:',
        '  invoiceEvents:',
        '    address: invoices',
        '  orders.created:',
        '    publish: {}',
        '  unknownAddress:',
        '    address: null',
        ''
    ].join('\n'));
    await syncInWorker(job);
    const radius = await ask<{ seeds: Hit[]; hits: Hit[] }>(
        'rag_blast_radius', { sourceId: await sourceId('back'), path: 'contracts/events.yaml' });
    assert.deepEqual(radius.seeds.map((seed) => seed.qualifiedName).sort(), ['invoices', 'orders.created']);
    const reached = radius.hits.map((hit) => hit.qualifiedName);
    assert.ok(reached.includes('InvoiceController.invoice'), 'producer');
    assert.ok(reached.includes('consume_invoices'), 'consumer');
});
