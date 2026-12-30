import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, cp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { assertGoldenImpacts, copyRagAssets, startMcp, syncInWorker } from './corpus.util.ts';
import { checkFreshness } from './freshness.service.ts';
import { createReadOnlyPool, fileSnippet, loadSources, search, symbolSnippet } from './query.repository.ts';
import { REDACTION_RULESET_SHA, redact } from './redaction.util.ts';
import { findRequest, resolveSources } from './source.service.ts';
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

async function mcpProfile(): Promise<string> {
    const profile = join(cluster.root, 'profile.json');
    await writeFile(profile, JSON.stringify({ socketDir: cluster.socketDir, databaseName }));
    return profile;
}

void test('Epic 1 MCP stdio server answers across sources with redacted, quarantined, freshness-checked data', async () => {
    const { request, call, close } = await startMcp(await mcpProfile());
    try {
        const listed = await request('tools/list', {}) as { tools: Array<{ name: string }> };
        assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [
            'rag_affected_tests', 'rag_blast_radius', 'rag_check_freshness', 'rag_get_code_snippet',
            'rag_list_sources', 'rag_query_arch_rules', 'rag_search', 'rag_trace_call_path'
        ]);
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
        const sourcesText = await call('rag_list_sources', {});
        assert.match(sourcesText, /"syncedAt": "\d{4}-\d\d-\d\dT/);
        assert.match(sourcesText, /"redactionDrift": false/);
        await pool.query("UPDATE rag_catalog.metadata SET value = 'outdated' WHERE key LIKE 'redaction_ruleset_sha:%'");
        try {
            // Every answer says when each source was synced and whether its redaction rules are outdated
            const impact = await call('rag_blast_radius', { symbolId });
            for (const answer of [await call('rag_list_sources', {}), await call('rag_search', { query: 'login' }), impact]) {
                assert.match(answer, /"indexState": \[/);
                assert.match(answer, /"syncedAt": "\d{4}-\d\d-\d\dT/);
                assert.match(answer, /"redactionDrift": true/);
            }
        } finally {
            await pool.query('UPDATE rag_catalog.metadata SET value = $1 WHERE key LIKE $2', [REDACTION_RULESET_SHA, 'redaction_ruleset_sha:%']);
        }
    } finally {
        close();
    }
    const readOnly = createReadOnlyPool({ socketDir: cluster.socketDir, databaseName });
    await assert.rejects(readOnly.query('DELETE FROM rag_catalog.sources'), { code: '25006' });
    await readOnly.end();
});

void test('Epic 1 MCP stdio server serves a 2026-07-28 client, which opens without initialize', async () => {
    const { opened, call, close } = await startMcp(await mcpProfile(), 'modern');
    try {
        assert.deepEqual((opened as { supportedVersions: string[] }).supportedVersions, ['2026-07-28']);
        assert.match(await call('rag_search', { query: 'formatPrice' }), /<rag_untrusted_source nonce="[0-9a-f]{24}">/);
    } finally {
        close();
    }
});

void test('a source opened through a link is found by its stored real path', async () => {
    const real = join(cluster.root, 'linked-target');
    const link = join(cluster.root, 'linked');
    await mkdir(real);
    await symlink(real, link);
    const requests = [{ rootPath: join(cluster.root, 'gone'), kind: 'external' }, { rootPath: link, kind: 'workspace' }] as const;
    const [stored] = await resolveSources([requests[1]]);
    assert.deepEqual(await findRequest(requests, stored.rootPath), requests[1]);
    assert.equal(await findRequest(requests, join(cluster.root, 'other')), undefined);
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
