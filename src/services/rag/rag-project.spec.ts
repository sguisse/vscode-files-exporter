import assert from 'node:assert/strict';
import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { copyRagAssets, crossModuleRelations, syncInWorker, type Relation } from './corpus.util.ts';
import { blastRadius } from './impact/impact.service.ts';
import { loadModules, loadSources } from './query.repository.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

// The hand-testing project of dev-tools: React 19, Spring and FastAPI
const PROJECT = 'dev-tools/rag/tests/project-to-test';
const databaseName = 'rag_project_0a1b2c3d';
let cluster: TestCluster;
let pool: Pool;

before(async () => {
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'project');
    await cp(PROJECT, corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    const [summary] = (await syncInWorker({
        socketDir: cluster.socketDir, databaseName, assetsDir, sources: [{ rootPath: corpus, kind: 'workspace' }]
    })).values();
    assert.equal(summary.errors, 0);
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
});

after(async () => {
    await pool?.end();
    await cluster?.destroy();
});

void test('every file of the test project parses, in three modules', async () => {
    const [source] = await loadSources(pool);
    assert.deepEqual((await loadModules(pool)).map((item) => item.module).sort(), ['backend/java', 'backend/python', 'frontend']);
    const broken = await pool.query(`SELECT rel_path FROM ${source.schema_name}.units WHERE parse_status IN ('partial', 'error')`);
    assert.deepEqual(broken.rows, []);
});

void test('the links between React, Java and Python are exactly the expected ones', async () => {
    const { relations } = JSON.parse(await readFile(`${PROJECT}.relations.json`, 'utf8')) as { relations: Relation[] };
    const order = (items: readonly Relation[]): string[] => items.map((item) => `${item.from} → ${item.to} (${item.via})`).sort();
    assert.deepEqual(order(await crossModuleRelations(pool)), order(relations));
});

void test('a change in the Python price reaches the React order form through Java', async () => {
    const [source] = await loadSources(pool);
    const radius = await blastRadius(pool, { sourceId: source.source_id, path: 'backend/python/app/pricing.py' });
    const reached = new Set(radius.hits.map((hit) => hit.qualifiedName));
    for (const name of ['get_price', 'PricingClient.price', 'OrderService.place', 'OrderController.create', 'createOrder', 'OrderForm']) {
        assert.ok(reached.has(name), `${name} not reached: ${[...reached].join(', ')}`);
    }
});
