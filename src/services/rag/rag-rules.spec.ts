import assert from 'node:assert/strict';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { copyRagAssets, startMcp, syncInWorker } from './corpus.util.ts';
import { createReadOnlyPool } from './query.repository.ts';
import { checkArchRules, type RuleResult } from './rules/arch-rules.service.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

const databaseName = 'rag_rules_0a1b2c3d';
const RULES = `
rules:
  - id: front-not-on-database
    description: The front end never touches tables
    from: { source: front }
    mustNotUse: [READS_TABLE, WRITES_TABLE]
  - id: api-not-on-shared
    from: { source: back, path: "orders-api/*" }
    mustNotDependOn: { source: shared }
  - id: handlers-tested
    from: { source: back, path: "orders-api/src/handlers.ts", kind: [function] }
    mustBeTested: true
`;
let cluster: TestCluster;
let pool: Pool;

before(async () => {
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-stack', corpus, { recursive: true });
    await mkdir(join(corpus, 'front/.rag'));
    await writeFile(join(corpus, 'front/.rag/arch-rules.yaml'), RULES);
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    await syncInWorker({
        socketDir: cluster.socketDir,
        databaseName,
        assetsDir,
        sources: ['front', 'back', 'shared'].map((name) => ({
            rootPath: join(corpus, name), kind: name === 'front' ? 'workspace' : 'external'
        }))
    });
    pool = createReadOnlyPool({ socketDir: cluster.socketDir, databaseName });
});

after(async () => {
    await pool?.end();
    await cluster?.destroy();
});

function summary(rule: RuleResult): string[] {
    return rule.violations.map((item) => `${item.from.qualifiedName} -> ${item.to?.qualifiedName ?? '-'}`).sort();
}

void test('architecture rules report exactly the violations across sources', async () => {
    const { rules } = await checkArchRules(pool);
    const [front, shared, tested] = rules;
    assert.deepEqual([front.passed, summary(front)], [true, []]);
    assert.deepEqual([shared.passed, summary(shared)], [false, [
        'getOrder -> formatPrice',
        'orders-api/src/handlers.ts -> formatPrice'
    ]]);
    assert.deepEqual([tested.passed, summary(tested)], [false, ['createOrder -> -']]);
    assert.deepEqual((await checkArchRules(pool, ['handlers-tested'])).rules.map((rule) => rule.id), ['handlers-tested']);
});

void test('rag_query_arch_rules answers through MCP with citations', async () => {
    const profile = join(cluster.root, 'profile.json');
    await writeFile(profile, JSON.stringify({ socketDir: cluster.socketDir, databaseName }));
    const mcp = await startMcp(profile);
    try {
        const answer = await mcp.call('rag_query_arch_rules', { rules: ['api-not-on-shared'] });
        assert.match(answer, /"passed": false/);
        assert.match(answer, /"citation": "back_[0-9a-f]{8}:orders-api\/src\/handlers\.ts:\d+-\d+"/);
        assert.ok(!answer.includes('handlers-tested'));
    } finally {
        mcp.close();
    }
});
