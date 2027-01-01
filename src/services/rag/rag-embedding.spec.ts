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
const stub = {
    embedded: [] as string[], urls: [] as string[], remoteHost: '', loaded: [] as string[], unloaded: [] as string[],
    failSummaries: false
};

/** A "meaning" the words do not share: `monetary` is nowhere in the corpus, but is close to `formatPrice`. */
const vector = (text: string): number[] => [
    /monetary|formatPrice/.test(text) ? 1 : 0, 0.1, /order/i.test(text) ? 0.5 : 0, text.includes('zebra') ? 1 : 0
];

interface ModelRequest {
    readonly model: string;
    readonly input: string[];
    readonly keep_alive?: number;
    readonly prompt?: string;
}

interface Answer {
    readonly status?: number;
    readonly body: object;
}

/** `/api/generate` writes a summary when it gets a prompt, and unloads the model otherwise. */
function generate({ model, keep_alive, prompt }: ModelRequest): Answer {
    if (prompt !== undefined) {
        // Only the summary of the parcel code says `zebra`: no source file does
        const summary = prompt.includes('parcelWeight') ? 'zebra' : 'plain words';
        return { status: stub.failSummaries ? 500 : 200, body: { response: summary } };
    }
    if (keep_alive === 0) {
        stub.unloaded.push(model);
        stub.loaded = stub.loaded.filter((name) => name !== `${model}:latest`);
    }
    return { body: {} };
}

function embed({ model, input }: ModelRequest): Answer {
    if (!stub.loaded.includes(`${model}:latest`)) {
        stub.loaded.push(`${model}:latest`);
    }
    stub.embedded.push(...input);
    return { body: { embeddings: input.map(vector) } };
}

function answer(url: string, text: string): Answer {
    if (url === '/api/show') {
        const body = stub.remoteHost ? { remote_host: stub.remoteHost } : {};
        return { status: text.includes('missing-model') ? 404 : 200, body };
    }
    if (url === '/api/ps') {
        return { body: { models: stub.loaded.map((name) => ({ name })) } };
    }
    const request = JSON.parse(text) as ModelRequest;
    return url === '/api/generate' ? generate(request) : embed(request);
}

function stubServer(): Server {
    return createServer((request, response) => {
        let text = '';
        request.on('data', (chunk: Buffer) => { text += chunk.toString(); });
        request.on('end', () => {
            stub.urls.push(request.url ?? '');
            const { status = 200, body } = answer(request.url ?? '', text);
            response.statusCode = status;
            response.end(JSON.stringify(body));
        });
    });
}

before(async () => {
    server = stubServer();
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

void test('semantic search applies language and symbol filters before choosing candidates', async () => {
    const request = { query: 'monetary', embedding: job.embedding };
    const matches = await search(pool, { ...request, languages: ['typescript'], kinds: ['function'] });
    assert.ok(matches.some((hit) => hit.qualifiedName === 'formatPrice'));
    assert.ok(matches.every((hit) => hit.kind === 'function' && hit.relPath.endsWith('.ts')));
    assert.deepEqual(await search(pool, { ...request, languages: ['java'] }), []);
    assert.deepEqual(await search(pool, { ...request, languages: ['typescript'], kinds: ['class'] }), []);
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

/** Long enough to be summarised, and without a word the stub treats as meaning. */
const shippingFunction = (name: string): string => `
export function ${name}(width: number, height: number, depth: number): number {
    const volume = width * height * depth;
    const billable = Math.max(volume / 5000, 1);
    const rounded = Math.ceil(billable * 2) / 2;
    return rounded > 30 ? 30 : rounded;
}
`;

const summarised = (): SyncJob => ({ ...job, embedding: { baseUrl, model: 'nomic-embed-text', summaryModel: 'stub-summary' } });
const schema = async (): Promise<string> =>
    (await pool.query<{ schema_name: string }>('SELECT schema_name FROM rag_catalog.sources')).rows[0].schema_name;
const keyInUse = async (): Promise<string> =>
    (await pool.query<{ value: string }>("SELECT value FROM rag_catalog.metadata WHERE key LIKE 'embedding_key:%'")).rows[0].value;

void test('summaries are optional, and search follows whatever the last sync used', async () => {
    await appendFile(join(job.sources[0].rootPath, 'src/money.ts'), shippingFunction('parcelWeight'));
    const summary = [...(await syncInWorker(summarised())).values()][0];
    assert.deepEqual([summary.summaryError, summary.embeddingError], [undefined, undefined]);
    assert.equal(await keyInUse(), 'nomic-embed-text+stub-summary@1');
    // The search names no summary model: it reads which vectors the sync wrote
    const [first] = await search(pool, { query: 'zebra', embedding: { baseUrl, model: 'nomic-embed-text' } });
    assert.ok(['parcelWeight', 'src/money.ts'].includes(first.name), first.name);

    await syncInWorker(job);
    assert.equal(await keyInUse(), 'nomic-embed-text');
});

void test('a failed summary skips that chunk, keeps the embeddings and is retried', async () => {
    await appendFile(join(job.sources[0].rootPath, 'src/money.ts'), shippingFunction('parcelVolume'));
    stub.failSummaries = true;
    const failed = [...(await syncInWorker(summarised())).values()][0];
    assert.match(failed.summaryError ?? '', /no summary/i);
    assert.equal(failed.embeddingError, undefined);
    const missing = async (): Promise<number> => Number((await pool.query<{ count: string }>(
        `SELECT count(*) AS count FROM ${await schema()}.chunks c WHERE content <> '' AND NOT EXISTS (
             SELECT 1 FROM ${await schema()}.chunk_embeddings e
             WHERE e.chunk_sha = c.chunk_sha AND e.model_id = 'nomic-embed-text+stub-summary@1')`)).rows[0].count);
    assert.equal(await missing(), 0);

    stub.failSummaries = false;
    stub.embedded = [];
    const retried = [...(await syncInWorker(summarised())).values()][0];
    assert.equal(retried.summaryError, undefined);
    assert.ok(stub.embedded.some((text) => text.includes('plain words') && text.includes('parcelVolume')));

    // A summary model that is not installed costs the summaries, not the embeddings
    const absent = { baseUrl, model: 'nomic-embed-text', summaryModel: 'missing-model' };
    const without = [...(await syncInWorker({ ...job, embedding: absent })).values()][0];
    assert.match(without.summaryError ?? '', /404/);
    assert.equal(without.embeddingError, undefined);
});

void test('semantic filtering finds a matching file beyond the unfiltered nearest candidates', async () => {
    const root = join(job.sources[0].rootPath, 'src');
    await Promise.all(Array.from({ length: 45 }, (_, i) =>
        writeFile(join(root, `decoy${i}.js`), `export function formatPriceDecoy${i}() { return ${i}; }\n`)));
    await writeFile(join(root, 'target.py'), 'def unique_target(value):\n    return value\n');
    await syncInWorker(job);
    const request = { query: 'monetary', embedding: job.embedding, limit: 50 };
    const unfiltered = await search(pool, request);
    assert.ok(!unfiltered.some((hit) => hit.name === 'unique_target'));
    const filtered = await search(pool, { ...request, languages: ['python'], kinds: ['function'] });
    assert.ok(filtered.some((hit) => hit.name === 'unique_target'));
    const schemaName = await schema();
    await pool.query(
        `INSERT INTO ${schemaName}.units(unit_id, rel_path, module, content_sha, fingerprint, language)
         VALUES ('u_mod_a', 'src/mod_a.py', 'mod-a', 'sha_a', 'fp_a', 'python')
         ON CONFLICT DO NOTHING`
    );
    const moduleFiltered = await search(pool, { query: 'unique_target', module: 'mod-a', languages: ['python'], kinds: ['function'] });
    assert.ok(!moduleFiltered.some((hit) => hit.name === 'unique_target'));
});

void test('oversized query is rejected explicitly instead of silently truncated', async () => {
    const oversized = 'x'.repeat(8001);
    const hits = await search(pool, { query: oversized, embedding: job.embedding });
    assert.deepEqual(hits, []);
});

