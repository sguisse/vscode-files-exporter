import assert from 'node:assert/strict';
import { access, appendFile, chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import type { AnalysisOptions, SyncJob, SyncSummary } from '../../../interfaces/rag/rag.interface.ts';
import { copyRagAssets, syncInWorker } from '../corpus.util.ts';
import { checkFreshness } from '../freshness.service.ts';
import { blastRadius } from '../impact/impact.service.ts';
import { loadSources } from '../query.repository.ts';
import { startTestCluster, type TestCluster } from '../test-cluster.util.ts';

// An untyped parameter: syntax alone cannot tell which `save` is called
const FILES = {
    'src/repo.ts': 'export class Repo {\n    save(): void {}\n}\n',
    'src/run.js': 'export function run(repo) {\n    repo.save();\n}\n',
    '.env': 'TOKEN=not-copied\n'
};

/** Stands in for `scip-typescript`: notes what it was given, then writes a two-document SCIP index. */
const indexer = (log: string): string => `
const fs = require('fs');
const bytes = (number, data) => Buffer.concat([Buffer.from([number * 8 + 2, data.length]), data]);
const occurrence = (line, column, roles) => bytes(2, Buffer.concat([
    bytes(1, Buffer.from([line, column, column + 4])), bytes(2, Buffer.from('scip-typescript npm x 1 Repo#save().')),
    Buffer.from([24, roles])
]));
const document = (path, found) => bytes(2, Buffer.concat([bytes(1, Buffer.from(path)), found]));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ cwd: process.cwd(), env: fs.existsSync('.env'),
    tsconfig: fs.existsSync('tsconfig.json') }) + '\\n');
fs.writeFileSync('index.scip', Buffer.concat([
    document('src/repo.ts', occurrence(1, 4, 1)), document('src/run.js', occurrence(1, 9, 0))
]));
`;

let cluster: TestCluster;
let pool: Pool;
let job: SyncJob;
let options: AnalysisOptions;
let workspace = '';
let log = '';

before(async () => {
    cluster = await startTestCluster();
    workspace = join(cluster.root, 'app');
    for (const [name, text] of Object.entries(FILES)) {
        await mkdir(join(workspace, name, '..'), { recursive: true });
        await writeFile(join(workspace, name), text);
    }
    log = join(cluster.root, 'runs.log');
    const tool = join(cluster.root, 'indexer.js');
    await writeFile(tool, indexer(log));
    await chmod(tool, 0o700);
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir, databaseName: 'rag_t2_0a1b2c3d', assetsDir,
        sources: [{ rootPath: workspace, kind: 'workspace' }]
    };
    await syncInWorker(job);
    pool = new Pool({ host: cluster.socketDir, database: job.databaseName });
    const [source] = await loadSources(pool);
    options = {
        trusted: true, stagingDir: join(cluster.root, 'rag-staging'), consented: [source.root_path],
        tools: { 'scip-typescript': tool }
    };
});

after(async () => {
    await pool?.end();
    await cluster?.destroy();
});

const analyse = async (changes: Partial<AnalysisOptions> = {}): Promise<SyncSummary> =>
    [...(await syncInWorker({ ...job, analysis: { ...options, ...changes } })).values()][0];

type Run = { cwd: string; env: boolean; tsconfig: boolean };

const runs = async (): Promise<Run[]> =>
    (await readFile(log, 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Run);

async function callers(): Promise<Array<[string, number]>> {
    const [source] = await loadSources(pool);
    const radius = await blastRadius(pool, { sourceId: source.source_id, path: 'src/repo.ts' });
    return radius.hits.map((hit) => [hit.qualifiedName, hit.pathConfidence]);
}

const symbolCount = async (): Promise<string> => {
    const [source] = await loadSources(pool);
    return (await pool.query<{ count: string }>(`SELECT count(*) AS count FROM ${source.schema_name}.symbols`)).rows[0].count;
};

void test('T2 runs nothing in an untrusted workspace or without consent', async () => {
    for (const changes of [{ trusted: false }, { consented: [] }]) {
        await analyse(changes);
        assert.deepEqual(await runs(), []);
    }
    assert.deepEqual(await callers(), []);
});

void test('T2 refuses an indexer taken from the indexed source', async () => {
    const planted = join(workspace, 'planted.js');
    await writeFile(planted, indexer(log));
    await chmod(planted, 0o700);
    const summary = await analyse({ tools: { 'scip-typescript': planted } });
    assert.match(summary.analysisGaps?.join() ?? '', /inside an indexed source/);
    assert.deepEqual(await runs(), []);
});

void test('T2 analyses a copy, links what the compiler resolves and adds no symbol', async () => {
    const before = await symbolCount();
    const summary = await analyse();
    assert.equal(summary.analysisGaps, undefined);
    const [run] = await runs();
    assert.ok(run.cwd.includes('rag-staging'), run.cwd);
    assert.deepEqual([run.env, run.tsconfig], [false, true]);
    assert.deepEqual(await readdir(options.stagingDir), []);
    await assert.rejects(access(join(workspace, 'index.scip')));
    assert.deepEqual(await callers(), [['run', 4]]);
    assert.equal(await symbolCount(), before);
    const [fresh] = await checkFreshness(pool);
    assert.deepEqual([fresh.tiers.typescript, fresh.tiers.javascript], ['T2', 'T2']);
});

void test('T2 results are dropped once the files change', async () => {
    await appendFile(join(workspace, 'src/repo.ts'), '// changed\n');
    await syncInWorker(job);
    assert.deepEqual(await callers(), []);
    assert.equal((await checkFreshness(pool))[0].tiers.typescript, 'T1');
});

void test('T2 records a failed indexer as a coverage gap, and the sync still succeeds', async () => {
    const broken = join(cluster.root, 'broken.js');
    await writeFile(broken, 'process.stderr.write("no compiler here"); process.exit(1);\n');
    await chmod(broken, 0o700);
    const summary = await analyse({ tools: { 'scip-typescript': broken } });
    assert.ok(summary.files > 0);
    assert.match(summary.analysisGaps?.join() ?? '', /scip-typescript.*no compiler here/);
    assert.match((await checkFreshness(pool))[0].analysisGaps.join(), /no compiler here/);
    assert.deepEqual(await readdir(options.stagingDir), []);
});
