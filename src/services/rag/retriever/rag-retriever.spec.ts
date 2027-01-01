import assert from 'node:assert/strict';
import { cp } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { copyRagAssets, syncInWorker } from '../corpus.util.ts';
import { startTestCluster, type TestCluster } from '../test-cluster.util.ts';
import { loopbackUrl } from './loopback.util.ts';
import { openModel, type ModelEndpoint } from './model.service.ts';
import { findSuggestions, retrieveWithModel } from './retriever.service.ts';

const databaseName = 'rag_retriever_0a1b2c3d';
let cluster: TestCluster;
let pool: Pool;
let server: Server;
let baseUrl = '';

interface Request {
    readonly url: string;
    readonly body: Record<string, unknown>;
}

/** What the stub model server saw, and what it answers next. */
const stub = {
    requests: [] as Request[],
    loaded: [] as object[],
    remoteHost: '',
    replies: [] as Array<(body: Record<string, unknown>) => object>
};

function answer({ url, body }: Request): object {
    if (url === '/api/show') {
        return stub.remoteHost ? { remote_host: stub.remoteHost } : {};
    }
    if (url === '/api/ps') {
        return { models: stub.loaded };
    }
    return url === '/api/chat' ? { message: stub.replies.shift()?.(body) ?? { role: 'assistant', content: 'no idea' } } : {};
}

const calls = (name: string, args: object): object => ({
    role: 'assistant', content: '', tool_calls: [{ function: { name, arguments: args } }]
});
before(async () => {
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-stack', corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    await syncInWorker({
        socketDir: cluster.socketDir, databaseName, assetsDir,
        sources: [{ rootPath: join(corpus, 'front'), kind: 'workspace' }]
    });
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
    server = createServer((request, response) => {
        let text = '';
        request.on('data', (chunk: Buffer) => { text += chunk.toString(); });
        request.on('end', () => {
            const seen = { url: request.url ?? '', body: JSON.parse(text || '{}') as Record<string, unknown> };
            stub.requests.push(seen);
            response.end(JSON.stringify(answer(seen)));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});

after(async () => {
    server?.close();
    await pool?.end();
    await cluster?.destroy();
});

const endpoint = (model = 'qwen3:8b'): ModelEndpoint => ({ transport: 'ollama', baseUrl, model });
const unloads = (): Request[] => stub.requests.filter((request) => request.body.keep_alive === 0);

void test('only http on this machine is reachable', async () => {
    for (const url of ['http://example.com', 'https://localhost', 'http://user:pw@localhost', 'http://127.0.0.1.nip.io', 'file:///x']) {
        assert.throws(() => loopbackUrl(url, '/api/chat'), url);
    }
    await assert.rejects(openModel({ transport: 'openai-compatible', baseUrl: 'http://10.0.0.1', model: 'm' }, AbortSignal.timeout(1000)));
});

void test('a model that Ollama would run remotely never receives a prompt', async () => {
    stub.requests = [];
    stub.remoteHost = 'https://ollama.com';
    await assert.rejects(retrieveWithModel(pool, endpoint(), 'secret prompt'), /remote server/);
    assert.deepEqual(stub.requests.map((request) => request.url), ['/api/show']);
    stub.remoteHost = '';
    await assert.rejects(retrieveWithModel(pool, endpoint('gpt-oss:120b-cloud'), 'secret prompt'), /remote server/);
});

void test('the model can only return files it was shown, and its own load is released', async () => {
    stub.requests = [];
    let file = '';
    stub.replies = [
        (): object => calls('search', { query: 'order' }),
        (body): object => {
            const messages = body.messages as Array<{ role: string; content: string }>;
            file = /"file":"([^"]+)"/.exec(messages.at(-1)?.content ?? '')?.[1] ?? '';
            return calls('finish', { files: [{ file, reason: 'calls\nthe API' }, { file: 'front:../../etc/passwd' }] });
        }
    ];
    const files = await retrieveWithModel(pool, endpoint(), 'change the order call');
    assert.equal(files.length, 1);
    assert.equal(`front:${files[0].relPath}`, file);
    assert.equal(unloads().length, 1);
});

void test('the model receives hybrid search results on a distinct tool query when embedding is passed', async () => {
    stub.requests = [];
    const embedding = { baseUrl, model: 'nomic-embed-text' };
    stub.replies = [
        (): object => calls('search', { query: 'monetary' }),
        (): object => ({ role: 'assistant', content: 'done' })
    ];
    const result = await findSuggestions(pool, 'change OrderPage', { model: endpoint(), embedding });
    assert.match(result.note ?? '', /Local model not used: The model chose no file\./);
    assert.ok(result.suggestions.length > 0);
    const chat = stub.requests.find((request) => request.url === '/api/chat');
    assert.ok(Boolean(chat));
});

void test('the model puts its picks first and never drops a search result', async () => {
    const prompt = 'change OrderPage';
    stub.replies = [
        (): object => calls('search', { query: 'loadOrder' }),
        (body): object => {
            const messages = body.messages as Array<{ role: string; content: string }>;
            const file = /"file":"([^"]+)"/.exec(messages.at(-1)?.content ?? '')?.[1] ?? '';
            return calls('finish', { files: [{ file, reason: 'the model' }] });
        }
    ];
    const plain = await findSuggestions(pool, prompt);
    const merged = await findSuggestions(pool, prompt, { model: endpoint() });
    assert.equal(merged.note, undefined);
    assert.equal(merged.suggestions[0].reason, 'the model');
    const paths = merged.suggestions.map((file) => file.relPath);
    assert.equal(new Set(paths).size, paths.length);
    assert.ok(plain.suggestions.every((file) => paths.includes(file.relPath)));

    const fallback = await findSuggestions(pool, prompt, { model: endpoint('gpt-oss:120b-cloud') });
    assert.match(fallback.note ?? '', /Local model not used/);
    assert.deepEqual(fallback.suggestions, plain.suggestions);
});

void test('a model already in memory keeps its context and is not unloaded', async () => {
    stub.requests = [];
    stub.loaded = [{ name: 'qwen3:8b', context_length: 4096, expires_at: new Date(Date.now() + 120000).toISOString() }];
    stub.replies = [];
    await assert.rejects(retrieveWithModel(pool, endpoint(), 'anything'), /chose no file/);
    assert.deepEqual(unloads(), []);
    const chat = stub.requests.find((request) => request.url === '/api/chat');
    assert.deepEqual(chat?.body.options, { num_ctx: 4096 });
    stub.loaded = [];
});
