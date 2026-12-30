import assert from 'node:assert/strict';
import { cp, readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:net';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { Client, Pool } from 'pg';
import { copyRagAssets } from '../corpus.util.ts';
import { startTestCluster, type TestCluster } from '../test-cluster.util.ts';
import { runSyncWorker } from '../worker.util.ts';
import { PgCtlServerController } from './pg-ctl-server.controller.ts';

let cluster: TestCluster;

before(async () => {
    cluster = await startTestCluster();
});

after(async () => {
    await cluster?.destroy();
});

async function query(database: string, sql: string): Promise<Array<Record<string, unknown>>> {
    const pool = new Pool({ host: cluster.socketDir, database });
    try {
        return (await pool.query(sql)).rows as Array<Record<string, unknown>>;
    } finally {
        await pool.end();
    }
}

const exists = async (name: string): Promise<boolean> =>
    (await query('postgres', `SELECT 1 FROM pg_database WHERE datname = '${name}'`)).length === 1;

void test('T7 only a RAG database, named in full by the user, can be dropped', async () => {
    const { controller } = cluster;
    await controller.createDatabase('rag_keep_0a1b2c3d');
    await assert.rejects(controller.dropDatabase('postgres', 'postgres'), /Invalid RAG database name/);
    await assert.rejects(controller.dropDatabase('rag_a; DROP', 'rag_a; DROP'), /Invalid RAG database name/);
    // Named like ours, but without a RAG catalog
    await assert.rejects(controller.dropDatabase('rag_keep_0a1b2c3d', 'rag_keep_0a1b2c3d'), /no RAG catalog/);
    await query('rag_keep_0a1b2c3d', await readFile('src/services/rag/schema/catalog.sql', 'utf8'));
    for (const typed of ['', 'rag_keep', 'RAG_KEEP_0A1B2C3D']) {
        await assert.rejects(controller.dropDatabase('rag_keep_0a1b2c3d', typed), /does not match/);
    }
    assert.ok(await exists('rag_keep_0a1b2c3d'));

    await controller.dropDatabase('rag_keep_0a1b2c3d', 'rag_keep_0a1b2c3d');
    assert.equal(await exists('rag_keep_0a1b2c3d'), false);
    assert.ok(await exists('postgres'));
});

void test('a restart waits for the running sync instead of cutting it off', async () => {
    const corpus = join(cluster.root, 'corpus');
    await cp('scripts/tests/fixtures/rag-corpus', corpus, { recursive: true });
    const assetsDir = join(cluster.root, 'assets');
    await copyRagAssets(assetsDir);
    let finished = false;
    const sync = runSyncWorker(pathToFileURL(join(process.cwd(), 'src/services/rag/rag-worker.ts')), {
        socketDir: cluster.socketDir, databaseName: 'rag_drain_0a1b2c3d', assetsDir,
        sources: [{ rootPath: join(corpus, 'shared'), kind: 'workspace' }]
    }).then((summaries) => {
        finished = true;
        return summaries;
    });
    const restarted = cluster.controller.restart().then(() => finished);
    const [summaries, finishedBeforeRestart] = await Promise.all([sync, restarted]);
    assert.equal(summaries.length, 1);
    assert.equal(finishedBeforeRestart, true);
});

async function freePort(): Promise<number> {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    await new Promise((resolve) => server.close(resolve));
    return port;
}

// Last: it moves the cluster to another port
void test('U1 an existing socket-only instance gains a password login on 127.0.0.1 when restarted', async () => {
    assert.equal(await cluster.controller.tcpLogin(), null);
    const port = await freePort();
    const dataDir = join(cluster.root, 'd');
    const controller = new PgCtlServerController({
        dataDir, socketDir: cluster.socketDir, logFile: join(cluster.root, 'pg.log'),
        pgBinDir: process.env.PG19_BIN_DIR, tcpPort: port
    });
    await controller.restart();
    const login = await controller.tcpLogin();
    assert.ok(login);
    assert.deepEqual([login.port, login.user], [port, userInfo().username]);
    assert.ok(login.password.length >= 16);
    const connect = async (password: string): Promise<void> => {
        const client = new Client({ host: '127.0.0.1', port, user: login.user, password, database: 'postgres' });
        await client.connect();
        await client.end();
    };
    await connect(login.password);
    await assert.rejects(connect('wrong-password'), { code: '28P01' });
    assert.equal((await stat(join(dataDir, '.vfe-rag-password'))).mode & 0o777, 0o600);

    // The password is stable, and the socket commands follow the new port
    await controller.restart();
    assert.equal((await controller.tcpLogin())?.password, login.password);
    await controller.createDatabase('rag_tcp_0a1b2c3d');
    assert.equal((await controller.status()).ready, true);
});
