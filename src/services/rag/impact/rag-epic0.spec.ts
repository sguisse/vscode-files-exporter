import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { Pool } from 'pg';
import { buildImpactStepSql, computeImpact, type ImpactResult } from './impact.ts';
import type { ImpactTransactionRunner, QueryFn } from './impact';
import { createImpactTransactionRunner } from './impact.repository.ts';
import { PgCtlServerController } from '../server/pg-ctl-server.controller.ts';
import { findPgBinDir } from '../test-cluster.util.ts';
import { addSymbol, seedImpactGraph, snapshotIds, sourceSchemas } from './impact-seed.util.ts';

const execFileAsync = promisify(execFile);
const databaseName = `rag_epic0_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
let temporaryRoot = '';
let socketDir = '';
let pgBinDir = '';
let controller: PgCtlServerController;
let serverStarted = false;
let pool: Pool;

async function psql(sql: string, database = databaseName): Promise<string> {
    const result = await execFileAsync(join(pgBinDir, 'psql'), [
        '-h', socketDir, '-d', database, '-X', '-v', 'ON_ERROR_STOP=1',
        '-At', '-F', '\t', '-P', 'null=__NULL__', '-c', sql
    ], { encoding: 'utf8' });
    return result.stdout.trim();
}

/** Real runner that runs `beforeSecondStep` between impact steps 1 and 2, inside the same transaction. */
function interceptSecondStep(beforeSecondStep: (query: QueryFn) => Promise<unknown>): ImpactTransactionRunner {
    const runner = createImpactTransactionRunner(pool);
    return {
        withRepeatableReadTransaction: (timeoutMs, work) => runner.withRepeatableReadTransaction(timeoutMs, (query) => {
            let steps = 0;
            return work(async (sql, params) => {
                steps += 1;
                if (steps === 2) {
                    await beforeSecondStep(query);
                }
                return query(sql, params);
            });
        })
    };
}

before(async () => {
    pgBinDir = await findPgBinDir();
    temporaryRoot = await mkdtemp(join(tmpdir(), 'vfe-t-'));
    socketDir = join(temporaryRoot, 's');
    controller = new PgCtlServerController({
        dataDir: join(temporaryRoot, 'd'),
        socketDir,
        logFile: join(temporaryRoot, 'pg.log'),
        pgBinDir: process.env.PG19_BIN_DIR
    });
    await controller.initialize();
    await controller.start();
    serverStarted = true;
    // Connects lazily: the database is created by a later test
    pool = new Pool({ host: socketDir, database: databaseName });
});

after(async () => {
    await pool?.end();
    if (serverStarted) {
        await controller.stop();
        serverStarted = false;
    }
    if (temporaryRoot) {
        await rm(temporaryRoot, { recursive: true, force: true });
    }
});

void test('Epic 0 creates and verifies a dedicated PG 19 Unix-socket cluster', async () => {
    const status = await controller.status();
    assert.equal(status.pgVersion.startsWith('PostgreSQL 19'), true);
    assert.equal(status.running, true);
    assert.equal(status.ready, true);
    assert.equal(status.pgvectorAvailable, true);
    assert.ok(status.pid !== null);
    assert.ok(status.dataDirBytes > 0);

    const dataDir = join(temporaryRoot, 'd');
    const config = await readFile(join(dataDir, 'postgresql.conf'), 'utf8');
    assert.match(config, /listen_addresses\s*=\s*''/);
    assert.match(config, new RegExp(`unix_socket_directories\\s*=\\s*'${socketDir}'`));
    assert.match(config, /unix_socket_permissions\s*=\s*0700/);
    const hostRules = (await readFile(join(dataDir, 'pg_hba.conf'), 'utf8'))
        .split('\n').map((line) => line.trim()).filter((line) => /^(host|hostssl|hostnossl)\s/.test(line));
    assert.ok(hostRules.length > 0);
    assert.ok(hostRules.every((line) => line.split(/\s+/).at(-1) === 'reject'));
    assert.equal(await psql('SELECT inet_server_addr() IS NULL', 'postgres'), 't');
    await controller.reload();
    await controller.restart();
    assert.equal((await controller.status()).ready, true);
    await controller.stop();
    serverStarted = false;
    assert.equal((await controller.status()).running, false);
    // A removed socket directory (cleaned temp folder) is recreated, private
    await rm(socketDir, { recursive: true });
    await controller.start();
    serverStarted = true;
    assert.equal((await stat(socketDir)).mode & 0o777, 0o700);
});

void test('Epic 0 provisions validated database and source schemas and loads the v5.1 DDL', async () => {
    await assert.rejects(controller.createDatabase('not_a_rag_database'), /Invalid RAG database name/);
    await assert.rejects(controller.createSourceSchema(databaseName, 'bad-name'), /Invalid RAG schema name/);
    await controller.createDatabase(databaseName);
    await psql(await readFile('src/services/rag/schema/catalog.sql', 'utf8'));
    for (const schema of sourceSchemas) {
        await controller.createSourceSchema(databaseName, schema);
        await psql(`SET search_path TO ${schema}, public; ${await readFile('src/services/rag/schema/source.sql', 'utf8')}`);
    }
    assert.equal(await psql("SELECT count(*) FROM pg_extension WHERE extname IN ('vector', 'pg_trgm')"), '2');
    await psql(`
        INSERT INTO ${sourceSchemas[0]}.chunks(chunk_sha, content) VALUES ('accent', 'École ÉTÉ');
        SELECT 1
    `);
    assert.equal(await psql(`
        SELECT lower('ÉCOLE') = 'école'
            AND 'École' % 'école'
            AND to_tsvector('simple', 'École ÉTÉ') @@ plainto_tsquery('simple', 'École')
    `), 't');
});

void test('Epic 0 impact resolves cross-source, HTTP, root-config, and only live T2 links', async () => {
    await seedImpactGraph(psql);
    assert.equal(await psql("SELECT count(*) FROM rag_catalog.modules WHERE source_id IN ('front', 'back')"), '2');
    const sql = buildImpactStepSql(sourceSchemas);
    const runner = createImpactTransactionRunner(pool);
    const impactOf = (seedSymbolIds: string[]): Promise<ImpactResult> => computeImpact(runner, sql, {
        snapshotIds, seedSymbolIds, seedKeys: [], maxDepth: 3, maxNodes: 20, timeBudgetMs: 5000
    });
    const shared = await impactOf(['shared-change']);
    const sharedSymbols = shared.hits.map((hit) => hit.symbolId);
    assert.ok(sharedSymbols.includes('front-import'));
    assert.ok(sharedSymbols.includes('back-import'));
    assert.ok(sharedSymbols.includes('back-t2-live'));
    assert.ok(!sharedSymbols.includes('back-t2-stale'));
    assert.ok(!sharedSymbols.includes('back-t2-unbound'));

    const http = await impactOf(['backend-http-handler']);
    assert.ok(http.hits.some((hit) => hit.symbolId === 'front-http-client'));
    assert.ok(!http.hits.some((hit) => hit.symbolId === 'front-http-handler'));

    const rootConfig = await impactOf(['root-config']);
    assert.ok(rootConfig.hits.some((hit) => hit.symbolId === 'front-import'));
    assert.ok(rootConfig.hits.some((hit) => hit.symbolId === 'back-import'));

    const frontendConfig = await impactOf(['front-module-config']);
    assert.ok(frontendConfig.hits.some((hit) => hit.symbolId === 'front-import'));
    assert.ok(!frontendConfig.hits.some((hit) => hit.symbolId === 'back-import'));
});

void test('Epic 0 impact truncates confidence-first under the node budget', async () => {
    const sql = buildImpactStepSql(sourceSchemas);
    const limited = await computeImpact(createImpactTransactionRunner(pool), sql, {
        snapshotIds,
        seedSymbolIds: ['shared-change'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 1,
        timeBudgetMs: 5000
    });
    assert.equal(limited.truncatedBy, 'nodes');
    assert.equal(limited.hits.length, 1);
    assert.equal(limited.hits[0].symbolId, 'back-t2-live');
});

void test('Epic 0 impact returns partial hits when PostgreSQL cancels a step', async () => {
    const runner = interceptSecondStep((query) => query('SELECT pg_sleep(5)', []));
    const partial = await computeImpact(runner, buildImpactStepSql(sourceSchemas), {
        snapshotIds,
        seedSymbolIds: ['shared-change'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 10,
        timeBudgetMs: 1000
    });
    assert.equal(partial.truncatedBy, 'time');
    assert.deepEqual(
        partial.hits.map((hit) => hit.symbolId).sort(),
        ['back-import', 'back-t2-live', 'front-import']
    );
});

void test('Epic 0 impact reads one snapshot across steps, in a read-only transaction', async () => {
    const [front] = sourceSchemas;
    const sql = buildImpactStepSql(sourceSchemas);
    const request = {
        snapshotIds,
        seedSymbolIds: ['shared-change'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 20,
        timeBudgetMs: 5000
    };
    // Another connection commits a depth-2 caller while the traversal is running
    const during = await computeImpact(interceptSecondStep(() => psql(`
        INSERT INTO ${front}.defs(symbol_id, key) VALUES ('front-import', 'ts:front#late');
        INSERT INTO ${front}.links(symbol_id, key, kind, confidence)
        VALUES ('front-http-client', 'ts:front#late', 'CALLS', 3)
    `)), sql, request);
    const afterCommit = await computeImpact(createImpactTransactionRunner(pool), sql, request);
    assert.ok(!during.hits.some((hit) => hit.symbolId === 'front-http-client'));
    assert.ok(afterCommit.hits.some((hit) => hit.symbolId === 'front-http-client' && hit.depth === 2));

    await assert.rejects(
        createImpactTransactionRunner(pool).withRepeatableReadTransaction(
            1000,
            (query) => query(`DELETE FROM ${front}.links`, [])
        ),
        { code: '25006' }
    );
});

void test('Epic 0 advisory lock blocks a second writer on the same source', async () => {
    const lock = 'SELECT pg_advisory_xact_lock(hashtext($1))';
    const writer = await pool.connect();
    const contender = await pool.connect();
    try {
        await writer.query('BEGIN');
        await writer.query(lock, [sourceSchemas[0]]);
        await contender.query("BEGIN; SET LOCAL lock_timeout = '200ms'");
        await assert.rejects(contender.query(lock, [sourceSchemas[0]]), { code: '55P03' });
        await contender.query('ROLLBACK; BEGIN');
        const waiting = contender.query(lock, [sourceSchemas[0]]);
        await writer.query('COMMIT');
        await waiting;
    } finally {
        // Destroying the connections rolls back whatever is still open
        writer.release(true);
        contender.release(true);
    }
});

void test('Epic 0 verifies chunking, anchors, GC, and schema removal', async () => {
    const [front] = sourceSchemas;
    await addSymbol(psql, { schema: front, symbolId: 'chunked-symbol', snapshotId: snapshotIds[0] });
    await psql(`
        INSERT INTO ${front}.chunks(chunk_sha, content) VALUES
            ('chunk_a', repeat('a', 20000)),
            ('chunk_b', repeat('b', 20000));
        INSERT INTO ${front}.symbol_chunks(symbol_id, chunk_index, chunk_sha) VALUES
            ('chunked-symbol', 0, 'chunk_a'),
            ('chunked-symbol', 1, 'chunk_b');
        INSERT INTO ${front}.symbols(
            symbol_id, unit_id, kind, name, qualified_name, name_line, name_col, start_line, end_line
        ) VALUES
            ('lombok-getter', 'chunked-symbol_unit', 'method', 'getValue', 'Model.getValue', 10, 4, 10, 10),
            ('lombok-setter', 'chunked-symbol_unit', 'method', 'setValue', 'Model.setValue', 10, 4, 10, 10)
    `);
    assert.equal(await psql(`SELECT sum(length(content)) FROM ${front}.symbol_chunks sc JOIN ${front}.chunks c USING (chunk_sha)`), '40000');
    assert.equal(await psql(`SELECT count(*) FROM ${front}.symbols WHERE name_line = 10 AND name_col = 4 AND name IN ('getValue', 'setValue')`), '2');

    const [back] = sourceSchemas.slice(1, 2);
    await psql(`
        INSERT INTO ${back}.snapshots(snapshot_id, worktree_id, branch_name, kind, manifest_sha, created_at)
        SELECT 'commit-' || value, 'gc-worktree', 'gc-branch', 'commit', 'gc-manifest',
               NOW() - (value || ' hours')::interval
        FROM generate_series(1, 7) AS value;
        BEGIN;
        SELECT pg_advisory_xact_lock(hashtext('${back}'));
        SET LOCAL search_path TO ${back}, public;
        ${await readFile('src/services/rag/schema/gc.sql', 'utf8')}
        COMMIT
    `);
    assert.equal(await psql(`SELECT count(*) FROM ${back}.snapshots WHERE kind = 'commit'`), '5');
    assert.equal(await psql(`SELECT count(*) FROM ${back}.analysis_runs WHERE run_id = 'run_superseded'`), '0');
    assert.equal(await psql(`SELECT count(*) FROM ${back}.links WHERE run_id = 'run_superseded'`), '0');
    assert.equal(await psql(`SELECT count(*) FROM ${back}.analysis_runs WHERE run_id = 'run_live'`), '1');

    const removalSchema = 'src_remove_abcdef12';
    await controller.createSourceSchema(databaseName, removalSchema);
    await psql(`CREATE TABLE ${removalSchema}.temporary_source_data(id integer)`);
    await controller.removeSourceSchema(databaseName, removalSchema);
    assert.equal(await psql(`SELECT count(*) FROM pg_namespace WHERE nspname = '${removalSchema}'`), '0');
    assert.throws(() => buildImpactStepSql([]), /Invalid source schema/);
    assert.throws(() => buildImpactStepSql(['public; DROP SCHEMA public']), /Invalid source schema/);
});
