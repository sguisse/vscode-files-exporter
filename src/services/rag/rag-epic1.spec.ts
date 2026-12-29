import assert from 'node:assert/strict';
import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process';
import { appendFile, cp, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { assertGoldenImpacts, copyRagAssets, syncInWorker } from './corpus.util.ts';
import { checkFreshness } from './freshness.service.ts';
import { createReadOnlyPool, fileSnippet, loadSources, search, symbolSnippet } from './query.repository.ts';
import { redact } from './redaction.util.ts';
import { resolveSources } from './source.service.ts';
import { suggestFiles } from './suggest.service.ts';
import { removeSource } from './sync.service.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';

const execFileAsync = promisify(execFile);
const databaseName = 'rag_corpus_0a1b2c3d';
// Assembled at run time so that no secret-shaped literal is committed
const SECRETS = [
    'AKIA' + 'ABCDEFGHIJKLMNOP',
    'ghp_' + 'a1B2c3D4'.repeat(5),
    'hunter2' + 'hunter2',
    's3cretPassw0rd' + 'Value',
    'MIIEvQIBADANBg' + 'kqhkiG9w0BAQEFAASC',
    'dotEnvOnly' + 'SecretValue'
];
let cluster: TestCluster;
let pool: Pool;
let job: SyncJob;

async function seedSecrets(backend: string): Promise<void> {
    await writeFile(join(backend, 'src/config.js'), [
        `// deploy key ${SECRETS[0]} and ${SECRETS[1]}`,
        `const dbPassword = '${SECRETS[2]}';`,
        `const databaseUrl = 'postgres://admin:${SECRETS[3]}@db.internal/orders';`,
        `const pem = \`-----BEGIN PRIVATE KEY-----\n${SECRETS[4]}\n-----END PRIVATE KEY-----\`;`,
        `function login(token = '${SECRETS[2]}') { return [token, dbPassword, databaseUrl, pem]; }`,
        'module.exports = { login };',
        ''
    ].join('\n'));
    await writeFile(join(backend, '.env'), `SECRET=${SECRETS[5]}\n`);
}

before(async () => {
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-corpus', corpus, { recursive: true });
    await seedSecrets(join(corpus, 'backend'));
    // One source is a Git repository so that both inventory paths run
    await execFileAsync('git', ['-C', join(corpus, 'web'), 'init', '-q']);
    await writeFile(join(corpus, 'web', '.gitignore'), 'generated/\n');
    await cp(join(corpus, 'web/packages/app/src/api.ts'), join(corpus, 'web/generated/api.ts'), { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir,
        databaseName,
        assetsDir,
        sources: ['web', 'backend', 'shared'].map((name) => ({
            rootPath: join(corpus, name), kind: name === 'web' ? 'workspace' : 'external'
        }))
    };
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
});

after(async () => {
    await pool?.end();
    await cluster?.destroy();
});

async function sourceId(name: string): Promise<string> {
    const found = (await loadSources(pool)).find((source) => source.source_id.startsWith(`${name}_`));
    assert.ok(found, `source ${name}`);
    return found.source_id;
}

void test('Epic 1 sync indexes two external sources and a Git monorepo', async () => {
    const summaries = await syncInWorker(job);
    assert.equal(summaries.get('web')?.errors, 0);
    assert.equal(summaries.get('web')?.parsed, 3);
    // orders.js, server.js, config.js; package.json is inventory only and .env is never read
    assert.equal(summaries.get('backend')?.parsed, 3);
    assert.equal(summaries.get('shared')?.parsed, 2);
    const freshness = await checkFreshness(pool);
    assert.equal(freshness.length, 3);
    for (const source of freshness) {
        assert.deepEqual(
            [source.changedFiles, source.addedFiles, source.removedFiles, source.redactionDrift], [0, 0, 0, false]
        );
    }
});

void test('Golden Corpus v0 impacts match exactly', async () => {
    await assertGoldenImpacts(pool, 'scripts/tests/fixtures/rag-corpus/expected.json');
});

void test('Epic 1 seeded secrets never reach the index or any query exit', async () => {
    const stored: string[] = [];
    for (const source of await loadSources(pool)) {
        const schema = source.schema_name;
        const rows = await pool.query<{ text: string }>(
            `SELECT content AS text FROM ${schema}.chunks
             UNION ALL SELECT concat_ws(' ', name, qualified_name, signature, search_tokens) FROM ${schema}.symbols
             UNION ALL SELECT key FROM ${schema}.defs UNION ALL SELECT key FROM ${schema}.links
             UNION ALL SELECT rel_path FROM ${schema}.units`
        );
        stored.push(...rows.rows.map((row) => row.text));
    }
    const backend = await sourceId('backend');
    const hits = await search(pool, { query: 'login dbPassword databaseUrl', limit: 20 });
    const exits = [
        stored,
        hits,
        await Promise.all(hits.map((hit) => symbolSnippet(pool, hit.sourceId, hit.symbolId))),
        await fileSnippet(pool, backend, 'src/config.js'),
        await suggestFiles(pool, 'why does login use dbPassword?'),
        await checkFreshness(pool)
    ];
    const text = JSON.stringify(exits).toLowerCase();
    for (const secret of SECRETS) {
        assert.ok(!text.includes(secret.toLowerCase()), `leaked ${secret.slice(0, 6)}…`);
    }
    const config = await fileSnippet(pool, backend, 'src/config.js');
    assert.match(config?.content ?? '', /\[REDACTED:assigned_secret\]/);
    assert.equal(config?.content.split('\n').length, 9);
    assert.equal(redact(redact(config?.content ?? '')), config?.content);
});

type McpProcess = ChildProcessByStdio<Writable, Readable, null>;

/** Minimal newline-delimited JSON-RPC client for the stdio server. */
function mcpClient(server: McpProcess): (method: string, params: object) => Promise<unknown> {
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
    return (method, params) => new Promise((resolve) => {
        nextId += 1;
        pending.set(nextId, resolve);
        server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: nextId, method, params })}\n`);
    });
}

interface ToolResult {
    readonly content: ReadonlyArray<{ readonly text: string }>;
    readonly isError?: boolean;
}

void test('Epic 1 MCP stdio server answers across sources with redacted, quarantined, freshness-checked data', async () => {
    const profile = join(cluster.root, 'profile.json');
    await writeFile(profile, JSON.stringify({ socketDir: cluster.socketDir, databaseName }));
    const server: McpProcess = spawn(process.execPath,
        ['--experimental-strip-types', '--no-warnings', 'src/mcp/rag-mcp-stdio.ts', profile],
        { stdio: ['pipe', 'pipe', 'inherit'] });
    const request = mcpClient(server);
    try {
        await request('initialize', {
            protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'spec', version: '1' }
        });
        const listed = await request('tools/list', {}) as { tools: Array<{ name: string }> };
        assert.deepEqual(listed.tools.map((tool) => tool.name).sort(),
            ['rag_check_freshness', 'rag_get_code_snippet', 'rag_list_sources', 'rag_search']);
        const call = async (name: string, args: object): Promise<string> => {
            const result = await request('tools/call', { name, arguments: args }) as ToolResult;
            assert.ok(!result.isError, result.content[0].text);
            return result.content[0].text;
        };
        const found = await call('rag_search', { query: 'formatPrice login', limit: 20 });
        assert.match(found, /<rag_untrusted_source nonce="[0-9a-f]{24}">/);
        assert.match(found, /"stale": false/);
        for (const name of ['shared', 'backend', 'web']) {
            assert.ok(found.includes(`"sourceId": "${await sourceId(name)}"`), name);
        }
        const symbolId = /"symbolId": "([0-9a-f]{64})"/.exec(found)?.[1];
        const owner = /"sourceId": "([a-z0-9_]+)"/.exec(found)?.[1];
        const snippet = await call('rag_get_code_snippet', { sourceId: owner, symbolId });
        assert.match(snippet, /"citation": "[a-z0-9_]+:[^"]+:\d+-\d+"/);
        const everything = `${found}${snippet}${await call('rag_list_sources', {})}${await call('rag_check_freshness', {})}`;
        SECRETS.forEach((secret) => assert.ok(!everything.includes(secret)));
    } finally {
        server.kill();
    }
    const readOnly = createReadOnlyPool({ socketDir: cluster.socketDir, databaseName });
    await assert.rejects(readOnly.query('DELETE FROM rag_catalog.sources'), { code: '25006' });
    await readOnly.end();
});

void test('Epic 1 incremental sync re-parses only what changed and reports drift first', async () => {
    const [web, backend, shared] = job.sources.map((source) => source.rootPath);
    const unchanged = await syncInWorker(job);
    assert.deepEqual([...unchanged.values()].map((summary) => summary.parsed), [0, 0, 0]);

    await appendFile(join(shared, 'src/price.ts'), 'export const CURRENCY = 1;\n');
    await writeFile(join(web, 'packages/app/src/extra.ts'), 'export const extra = 1;\n');
    await rm(join(backend, 'src/server.js'));
    const drift = new Map((await checkFreshness(pool)).map((source) => [source.sourceId, source]));
    assert.equal(drift.get(await sourceId('shared'))?.changedFiles, 1);
    assert.equal(drift.get(await sourceId('web'))?.addedFiles, 1);
    assert.equal(drift.get(await sourceId('backend'))?.removedFiles, 1);

    const changed = await syncInWorker(job);
    assert.deepEqual(['web', 'backend', 'shared'].map((name) => changed.get(name)?.parsed), [1, 0, 1]);
    assert.equal((await search(pool, { query: 'CURRENCY' }))[0]?.relPath, 'src/price.ts');
    assert.equal(await fileSnippet(pool, await sourceId('backend'), 'src/server.js'), null);
});

void test('Epic 1 refuses unsafe source roots and removes a source cleanly', async () => {
    const [web] = job.sources.map((source) => source.rootPath);
    await assert.rejects(resolveSources([{ rootPath: homedir(), kind: 'external' }]), /home directory/);
    await assert.rejects(resolveSources([{ rootPath: '/', kind: 'external' }]), /filesystem root/);
    await assert.rejects(resolveSources([
        { rootPath: web, kind: 'workspace' }, { rootPath: join(web, 'packages'), kind: 'external' }
    ]), /must not overlap/);
    const shared = await sourceId('shared');
    await rm(job.sources[2].rootPath, { recursive: true });
    const missing = (await checkFreshness(pool, [shared]))[0];
    assert.equal(missing.removedFiles, 3);
    await removeSource(pool, `src_${shared}`);
    assert.ok(!(await loadSources(pool)).some((source) => source.source_id === shared));
});
