import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, cp, mkdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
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

void test('search filters languages and reference types before limiting results', async () => {
    const query = 'formatPrice';
    const all = await search(pool, { query, limit: 50 });
    const functions = await search(pool, { query, languages: ['typescript', 'tsx'], kinds: ['function'], limit: 50 });
    assert.ok(functions.some((hit) => hit.qualifiedName === 'formatPrice'));
    assert.ok(functions.every((hit) => hit.kind === 'function' && /\.tsx?$/.test(hit.relPath)), JSON.stringify(functions));
    assert.ok(all.length > 1);
    assert.deepEqual(await search(pool, { query, languages: ['java'], kinds: ['function'] }), []);
    assert.deepEqual(await search(pool, { query, languages: ['typescript'], kinds: ['class'] }), []);
    const filteredFirst = await search(pool, { query, languages: ['typescript'], kinds: ['function'], limit: 1 });
    assert.equal(filteredFirst[0].symbolId, functions[0].symbolId);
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

void test('freshness reports indexed Git state and pending indexable files', async () => {
    const root = join(cluster.root, 'freshness-repo');
    await mkdir(root);
    const git = async (...args: string[]): Promise<string> =>
        (await execFileAsync('git', ['-C', root, ...args])).stdout.trim();
    await git('-c', 'init.defaultBranch=indexed', 'init', '-q');
    await writeFile(join(root, 'changed.ts'), 'export const changed = 1;\n');
    await writeFile(join(root, 'deleted.ts'), 'export const deleted = 1;\n');
    await writeFile(join(root, 'old.ts'), 'export const renamed = 1;\n');
    await writeFile(join(root, 'unchanged.ts'), 'export const unchanged = 1;\n');
    await git('add', '--all');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'initial');
    const indexedCommit = await git('rev-parse', 'HEAD');
    await syncInWorker({ ...job, sources: [{ rootPath: root, kind: 'workspace' }] });
    const resolvedRoot = await realpath(root);
    const source = (await loadSources(pool)).find((item) => item.root_path === resolvedRoot);
    assert.ok(source);
    const initial = (await checkFreshness(pool, [source.source_id]))[0];
    assert.deepEqual([initial.indexedCommit, initial.indexedBranch, initial.pendingCommits, initial.filesToAnalyze],
        [indexedCommit, 'indexed', 0, 0]);

    await git('switch', '-qc', 'current');
    await appendFile(join(root, 'changed.ts'), 'export const more = 2;\n');
    await rm(join(root, 'deleted.ts'));
    await rename(join(root, 'old.ts'), join(root, 'renamed.ts'));
    await writeFile(join(root, 'new.ts'), 'export const added = 1;\n');
    await git('add', '--all');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'changes');
    await git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '--allow-empty', '-qm', 'empty');
    await writeFile(join(root, 'untracked.ts'), 'export const untracked = 1;\n');
    const current = (await checkFreshness(pool, [source.source_id]))[0];
    assert.deepEqual([current.indexedCommit, current.indexedBranch, current.pendingCommits, current.filesToAnalyze],
        [indexedCommit, 'indexed', 2, 4]);
    assert.deepEqual([current.changedFiles, current.addedFiles, current.removedFiles, current.renamedFiles.length], [1, 2, 1, 1]);

    await pool.query('UPDATE rag_catalog.metadata SET value = $1 WHERE key = $2', ['old', `redaction_ruleset_sha:${source.source_id}`]);
    assert.equal((await checkFreshness(pool, [source.source_id]))[0].filesToAnalyze, 5);
    await pool.query('UPDATE rag_catalog.metadata SET value = $1 WHERE key = $2', [REDACTION_RULESET_SHA, `redaction_ruleset_sha:${source.source_id}`]);
    const secret = 'ghp_' + 'a1B2c3D4'.repeat(5);
    await pool.query(`UPDATE ${source.schema_name}.snapshots SET commit_sha = $1, branch_name = $2 WHERE kind = 'working'`,
        ['f'.repeat(40), secret]);
    const missing = (await checkFreshness(pool, [source.source_id]))[0];
    assert.equal(missing.pendingCommits, null);
    assert.ok(!missing.indexedBranch.includes(secret));
    const nonGit = (await checkFreshness(pool, [await sourceId('backend')]))[0];
    assert.equal(nonGit.pendingCommits, null);
});

void test('lexical filtering includes matches beyond the unfiltered candidate limit', async () => {
    const root = join(cluster.root, 'filter-repo');
    await mkdir(root);
    await Promise.all(Array.from({ length: 60 }, (_, i) =>
        writeFile(join(root, `zzzzlexical${i}.js`), `export function zzzzlexicalDecoy${i}() { return ${i}; }\n`)));
    await writeFile(join(root, 'target.ts'), "export function target() { return 'zzzzlexical'; }\n");
    await syncInWorker({ ...job, sources: [{ rootPath: root, kind: 'workspace' }] });
    const resolvedRoot = await realpath(root);
    const source = (await loadSources(pool)).find((item) => item.root_path === resolvedRoot);
    assert.ok(source);
    const request = { query: 'zzzzlexical', sources: [source.source_id], limit: 50 };
    const unfiltered = await search(pool, request);
    assert.equal(unfiltered.length, 50);
    assert.ok(!unfiltered.some((hit) => hit.name === 'target'));
    const filtered = await search(pool, { ...request, languages: ['typescript'], kinds: ['function'] });
    assert.ok(filtered.some((hit) => hit.name === 'target'));
});
