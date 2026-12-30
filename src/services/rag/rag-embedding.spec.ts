import assert from 'node:assert/strict';
import { appendFile, cp, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { copyRagAssets, startMcp, syncInWorker } from './corpus.util.ts';
import { search } from './query.repository.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

const databaseName = 'rag_embedding_0a1b2c3d';
let cluster: TestCluster;
let pool: Pool;
let server: Server;
let baseUrl = '';
let job: SyncJob;

/** What the stub model server received, which models it holds, and whether it claims the model is remote. */
const stub = { embedded: [] as string[], urls: [] as string[], remoteHost: '', loaded: [] as string[], unloaded: [] as string[] };

/** A "meaning" the words do not share: `monetary` is nowhere in the corpus, but is close to `formatPrice`. */
const vector = (text: string): number[] => [/monetary|formatPrice/.test(text) ? 1 : 0, 0.1, /order/i.test(text) ? 0.5 : 0];

before(async () => {
    server = createServer((request, response) => {
        let text = '';
        request.on('data', (chunk: Buffer) => { text += chunk.toString(); });
        request.on('end', () => {
            stub.urls.push(request.url ?? '');
            if (request.url === '/api/show') {
                response.end(JSON.stringify(stub.remoteHost ? { remote_host: stub.remoteHost } : {}));
                return;
            }
            if (request.url === '/api/ps') {
                response.end(JSON.stringify({ models: stub.loaded.map((name) => ({ name })) }));
                return;
            }
            const { model, input, keep_alive } = JSON.parse(text) as { model: string; input: string[]; keep_alive?: number };
            if (request.url === '/api/generate' && keep_alive === 0) {
                stub.unloaded.push(model);
                stub.loaded = stub.loaded.filter((name) => name !== `${model}:latest`);
                response.end('{}');
                return;
            }
            if (!stub.loaded.includes(`${model}:latest`)) {
                stub.loaded.push(`${model}:latest`);
            }
            stub.embedded.push(...input);
            response.end(JSON.stringify({ embeddings: input.map(vector) }));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-stack', corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir, databaseName, assetsDir,
        sources: [{ rootPath: join(corpus, 'shared'), kind: 'workspace' }],
        embedding: { baseUrl, model: 'nomic-embed-text' }
    };
});

after(async () => {
    server?.close();
    await pool?.end();
    await cluster?.destroy();
});

const names = async (embedding?: SyncJob['embedding']): Promise<string[]> =>
    (await search(pool, { query: 'monetary', embedding })).map((hit) => hit.name);

void test('a sync embeds each chunk once and indexes the vectors', async () => {
    const first = [...(await syncInWorker(job)).values()];
    assert.equal(first[0].embeddingError, undefined);
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
    const schema = (await pool.query<{ schema_name: string }>('SELECT schema_name FROM rag_catalog.sources')).rows[0].schema_name;
    const counts = await pool.query<{ chunks: string; vectors: string }>(
        `SELECT (SELECT count(*) FROM ${schema}.chunks WHERE content <> '') AS chunks,
                (SELECT count(*) FROM ${schema}.chunk_embeddings) AS vectors`
    );
    assert.equal(counts.rows[0].vectors, counts.rows[0].chunks);
    assert.ok(stub.embedded.every((text) => text.startsWith('search_document: ')));
    const index = await pool.query('SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexdef LIKE $2',
        [schema, '%USING hnsw%']);
    assert.equal(index.rows.length, 1);
    // The sync loaded the model, so it releases it
    assert.deepEqual(stub.unloaded, ['nomic-embed-text']);
    stub.embedded = [];
    stub.unloaded = [];
    await syncInWorker(job);
    assert.deepEqual(stub.embedded, []);
    assert.deepEqual(stub.unloaded, []);
});

void test('a model that was already in memory is left there', async () => {
    stub.loaded = ['nomic-embed-text:latest'];
    stub.embedded = [];
    stub.unloaded = [];
    await appendFile(join(job.sources[0].rootPath, 'src/money.ts'), 'export const CENTS = 100;\n');
    await syncInWorker(job);
    assert.ok(stub.embedded.length > 0);
    assert.deepEqual(stub.unloaded, []);
});

void test('search finds by meaning, and stays lexical without a usable model', async () => {
    assert.ok((await names(job.embedding)).includes('formatPrice'));
    assert.deepEqual(await names(), []);
    assert.deepEqual(await names({ baseUrl: 'http://127.0.0.1:1', model: 'nomic-embed-text' }), []);
});

void test('agents search by meaning when the profile names a model', async () => {
    const profile = join(cluster.root, 'profile.json');
    await writeFile(profile, JSON.stringify({
        socketDir: cluster.socketDir, databaseName, embedding: job.embedding
    }));
    const mcp = await startMcp(profile);
    try {
        assert.match(await mcp.call('rag_search', { query: 'monetary' }), /"qualifiedName": "formatPrice"/);
    } finally {
        mcp.close();
    }
});

void test('source text is never sent to a remote model or host, and the index survives', async () => {
    const cases = [
        { embedding: { baseUrl, model: 'other' }, remoteHost: 'https://ollama.com' },
        { embedding: { baseUrl: 'http://example.com', model: 'other' }, remoteHost: '' }
    ];
    for (const { embedding, remoteHost } of cases) {
        stub.remoteHost = remoteHost;
        stub.embedded = [];
        const summary = [...(await syncInWorker({ ...job, embedding })).values()][0];
        assert.match(summary.embeddingError ?? '', /remote server|localhost/);
        assert.ok(summary.files > 0);
        assert.deepEqual(stub.embedded, []);
    }
    stub.remoteHost = '';
});
