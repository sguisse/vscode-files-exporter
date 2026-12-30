import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { copyRagAssets, syncInWorker } from './corpus.util.ts';
import { blastRadius } from './impact/impact.service.ts';
import { loadSources } from './query.repository.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

// Assembled at run time so that no secret-shaped literal is committed
const VALUE = 'kept-out-' + 'of-the-index';

const FILES: Readonly<Record<string, string>> = {
    'src/pricing.py': 'def price_for(sku):\n    return 1\n',
    'src/config.py': 'import os\n\ndef pricing_url():\n    return os.getenv("PRICING_URL")\n',
    'src/TaxClient.java': 'class TaxClient {\n    @Value("${pricing.url}")\n    String url;\n\n    String read() { return url; }\n}\n',
    'src/env.ts': 'export function taxRate() {\n    return process.env.TAX_RATE;\n}\n',
    'docs/architecture.md': [
        '# Shop', 'Prices come from [pricing](../src/pricing.py#L1).', 'Inline `[no](../src/env.ts)` is code.',
        '```', '[no](../src/env.ts)', '```', '[site](https://example.com/src/env.ts) [out](../../env.ts)', ''
    ].join('\n'),
    'docs/flow.mmd': 'graph TD\n  A[pricing.py] --> B[config.py]\n  click A "../src/env.ts" "Tax"\n',
    'infra/main.tf': [
        'resource "aws_lambda_function" "jobs" {',
        '  function_name = "NOT_A_VARIABLE"',
        '  environment {',
        '    variables = {',
        `      PRICING_URL = "${VALUE}" # } a brace in a comment`,
        '    }',
        '  }',
        '  tags = { Name = "NOT_ONE_EITHER" }',
        '}',
        ''
    ].join('\n'),
    'k8s/deployment.yaml': [
        'apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: tax', 'spec:', '  template:', '    spec:',
        '      containers:', '        - name: tax', '          env:', '            - name: TAX_RATE',
        `              value: ${VALUE}`, '---', 'apiVersion: v1', 'kind: Secret', 'metadata:', '  name: keys',
        'stringData:', `  API_TOKEN: ${VALUE}`, ''
    ].join('\n')
};

let cluster: TestCluster;
let pool: Pool;

before(async () => {
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'shop');
    for (const [name, text] of Object.entries(FILES)) {
        await mkdir(dirname(join(corpus, name)), { recursive: true });
        await writeFile(join(corpus, name), text);
    }
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    const databaseName = 'rag_docs_0a1b2c3d';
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

async function reached(path: string): Promise<string[]> {
    const [source] = await loadSources(pool);
    const radius = await blastRadius(pool, { sourceId: source.source_id, path });
    return [...new Set(radius.hits.map((hit) => hit.relPath))].sort();
}

void test('E2 only a real file link ties a document to code', async () => {
    assert.deepEqual(await reached('src/pricing.py'), ['docs/architecture.md']);
    assert.deepEqual(await reached('src/env.ts'), ['docs/flow.mmd']);
});

void test('E6 a variable set by Terraform or Kubernetes reaches the code that reads it', async () => {
    assert.deepEqual(await reached('infra/main.tf'), ['src/TaxClient.java', 'src/config.py']);
    assert.deepEqual(await reached('k8s/deployment.yaml'), ['docs/flow.mmd', 'src/env.ts']);
});

void test('E6 keeps variable names, never their values', async () => {
    const [source] = await loadSources(pool);
    const chunks = await pool.query<{ content: string }>(`SELECT content FROM ${source.schema_name}.chunks`);
    const stored = chunks.rows.map((row) => row.content).join('\n');
    assert.ok(!stored.includes(VALUE));
    const names = await pool.query<{ name: string }>(`SELECT name FROM ${source.schema_name}.symbols WHERE kind = 'env' ORDER BY 1`);
    assert.deepEqual(names.rows.map((row) => row.name), ['API_TOKEN', 'PRICING_URL', 'TAX_RATE']);
});
