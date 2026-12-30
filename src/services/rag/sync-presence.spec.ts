import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import type { SyncJob } from '../../interfaces/rag/rag.interface.ts';
import { copyRagAssets } from './corpus.util.ts';
import { killSync, runningSyncPid } from './sync-presence.util.ts';
import { startTestCluster, type TestCluster } from './test-cluster.util.ts';
import { runSyncWorker } from './worker.util.ts';

const databaseName = 'rag_stop_0a1b2c3d';
const script = pathToFileURL(join(process.cwd(), 'src/services/rag/rag-worker.ts'));
let cluster: TestCluster;
let pool: Pool;
let server: Server;
let job: SyncJob;

/** A model server that never answers, so that a sync stays running until it is stopped. */
before(async () => {
    server = createServer((request, response) => {
        if (request.url !== '/api/embed') {
            response.end('{}');
        }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cluster = await startTestCluster();
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-stack', corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    job = {
        socketDir: cluster.socketDir, databaseName, assetsDir,
        sources: [{ rootPath: join(corpus, 'shared'), kind: 'workspace' }],
        embedding: { baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, model: 'stub' }
    };
    pool = new Pool({ host: cluster.socketDir, database: databaseName });
    pool.on('error', () => undefined);
});

after(async () => {
    server?.closeAllConnections();
    server?.close();
    await pool?.end();
    await cluster?.destroy();
});

async function eventually<T>(read: () => Promise<T>): Promise<NonNullable<T>> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const value = await read().catch(() => undefined);
        if (value) {
            return value;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Timed out');
}

const stopped = async (): Promise<boolean> => await runningSyncPid(pool) === null;

void test('U2 a running sync refuses a second one and can be stopped, leaving a usable index', async () => {
    const first = runSyncWorker(script, job);
    const rejected = assert.rejects(first, /RAG sync stopped/);
    const pid = await eventually(() => runningSyncPid(pool));
    assert.notEqual(pid, process.pid);
    await assert.rejects(runSyncWorker(script, { ...job, embedding: undefined }), /already running/);

    killSync(pid);
    await rejected;
    await eventually(stopped);
    const [summary] = await runSyncWorker(script, { ...job, embedding: undefined });
    assert.ok(summary.files > 0);
    assert.equal(summary.errors, 0);
});

void test('U3 a sync outlives its starter, is found with its PID, and a restart waits for it', async () => {
    const launcher = spawn(process.execPath, ['--input-type=module', '-e', `
        const { runSyncWorker } = await import(process.env.UTIL);
        runSyncWorker(new URL(process.env.SCRIPT), JSON.parse(process.env.JOB)).catch(() => {});
        setTimeout(() => process.exit(0), 1500);
    `], {
        stdio: 'ignore',
        env: {
            ...process.env, JOB: JSON.stringify(job), SCRIPT: script.href,
            UTIL: pathToFileURL(join(process.cwd(), 'src/services/rag/worker.util.ts')).href
        }
    });
    await new Promise((resolve) => launcher.once('exit', resolve));
    const pid = await eventually(() => runningSyncPid(pool));
    assert.ok(process.kill(pid, 0), 'the sync is still alive');

    let restarted = false;
    const restart = cluster.controller.restart().then(() => {
        restarted = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    assert.equal(restarted, false);
    killSync(pid);
    await restart;
    assert.equal(await eventually(stopped), true);
});

void test('only another process is ever signalled', () => {
    for (const pid of [0, 1, -1, process.pid, Number.NaN]) {
        killSync(pid);
    }
});
