import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { buildImpactStepSql, computeImpact } from './impact.ts';
import type { ImpactStepRow, QueryFn } from './impact';
import { PgCtlServerController } from '../server/pg-ctl-server.controller.ts';

const execFileAsync = promisify(execFile);
const databaseName = `rag_epic0_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
const sourceSchemas = ['src_front_12345678', 'src_back_12345678', 'src_shared_12345678'] as const;
const snapshotIds = ['snap_front', 'snap_back', 'snap_shared'] as const;
let temporaryRoot = '';
let socketDir = '';
let pgBinDir = '';
let controller: PgCtlServerController;
let serverStarted = false;

async function psql(sql: string, database = databaseName): Promise<string> {
    const result = await execFileAsync(join(pgBinDir, 'psql'), [
        '-h', socketDir, '-d', database, '-X', '-v', 'ON_ERROR_STOP=1',
        '-At', '-F', '\t', '-P', 'null=__NULL__', '-c', sql
    ], { encoding: 'utf8' });
    return result.stdout.trim();
}

async function findPgBinDir(): Promise<string> {
    const known = [
        '/opt/homebrew/opt/postgresql@19/bin',
        '/usr/local/opt/postgresql@19/bin',
        '/Library/PostgreSQL/19/bin',
        '/usr/lib/postgresql/19/bin',
        '/usr/pgsql-19/bin',
        '/usr/local/pgsql/bin'
    ];
    const pathEntries = (process.env.PATH ?? '').split(delimiter)
        .filter(Boolean).map((directory) => resolve(directory));
    for (const candidate of [...(process.env.PG19_BIN_DIR ? [process.env.PG19_BIN_DIR] : []), ...known, ...pathEntries]) {
        try {
            await access(join(candidate, 'initdb'));
            const { stdout } = await execFileAsync(join(candidate, 'pg_config'), ['--version'], { encoding: 'utf8' });
            if (/^PostgreSQL 19(?:\.|\s|$)/.test(stdout.trim())) {
                return candidate;
            }
        } catch {
            continue;
        }
    }
    throw new Error('Tests require PostgreSQL 19 with initdb; set PG19_BIN_DIR to its bin directory.');
}

async function addSymbol(schema: string, symbolId: string, snapshotId: string): Promise<void> {
    await psql(`
        INSERT INTO ${schema}.units(unit_id, rel_path, content_sha, fingerprint, language)
        VALUES ('${symbolId}_unit', '${symbolId}.ts', 'sha', 'fp', 'typescript');
        INSERT INTO ${schema}.symbols(
            symbol_id, unit_id, kind, name, qualified_name, name_line, name_col, start_line, end_line
        ) VALUES (
            '${symbolId}', '${symbolId}_unit', 'method', '${symbolId}', '${symbolId}',
            1, 1, 1, 1
        );
        INSERT INTO ${schema}.snapshot_units(snapshot_id, rel_path, unit_id, mtime_ms, size_bytes)
        VALUES ('${snapshotId}', '${symbolId}.ts', '${symbolId}_unit', 1, 1)
    `);
}

function literal(value: string): string {
    return `'${value.replaceAll("'", "''")}'`;
}

function renderParam(value: unknown): string {
    if (Array.isArray(value)) {
        return `ARRAY[${value.map((item) => literal(String(item))).join(',')}]::text[]`;
    }
    if (typeof value === 'string') {
        return literal(value);
    }
    if (typeof value === 'boolean' || typeof value === 'number') {
        return String(value);
    }
    throw new Error(`Unsupported test query parameter: ${String(value)}`);
}

function createImpactRunner(): {
    readonly withRepeatableReadTransaction: <Result>(
        timeoutMs: number,
        work: (query: QueryFn) => Promise<Result>
    ) => Promise<Result>;
} {
    return {
        withRepeatableReadTransaction: async <Result>(
            timeoutMs: number,
            work: (query: QueryFn) => Promise<Result>
        ): Promise<Result> => {
            assert.ok(timeoutMs > 0);
            const query: QueryFn = async (sql, params) => {
                const statement = sql.replace(/\$(\d+)/g, (_match, index: string) => {
                    const value = params[Number(index) - 1];
                    if (value === undefined) {
                        throw new Error(`Missing query parameter $${index}`);
                    }
                    return renderParam(value);
                });
                const output = await psql(statement);
                const rows: ImpactStepRow[] = output.length === 0 ? [] : output.split('\n').map((line) => {
                    const [symbolId, schemaName, viaSymbolId, viaKey, kind, confidence] = line.split('\t');
                    return {
                        symbol_id: symbolId,
                        schema_name: schemaName,
                        via_symbol_id: viaSymbolId === '__NULL__' ? null : viaSymbolId,
                        via_key: viaKey,
                        kind,
                        confidence: Number(confidence)
                    };
                });
                return { rows };
            };
            return work(query);
        }
    };
}

async function seedImpactGraph(): Promise<void> {
    const [front, back, shared] = sourceSchemas;
    const [frontSnapshot, backSnapshot, sharedSnapshot] = snapshotIds;
    await psql(`
        INSERT INTO rag_catalog.sources(source_id, schema_name, root_path, kind) VALUES
            ('front', '${front}', '/tmp/front', 'workspace'),
            ('back', '${back}', '/tmp/back', 'external'),
            ('shared', '${shared}', '/tmp/shared', 'external');
        INSERT INTO rag_catalog.modules(source_id, module, rel_path, build_tool) VALUES
            ('front', 'frontend', 'apps/front', 'npm'),
            ('back', 'backend', 'apps/back', 'maven');
    `);
    for (const [schema, snapshot, manifest] of [
        [front, frontSnapshot, 'front-manifest'],
        [back, backSnapshot, 'back-manifest'],
        [shared, sharedSnapshot, 'shared-manifest']
    ]) {
        await psql(`
            INSERT INTO ${schema}.snapshots(snapshot_id, worktree_id, kind, manifest_sha)
            VALUES ('${snapshot}', '${schema}', 'working', '${manifest}')
        `);
    }
    const symbolSets = [
        [front, frontSnapshot, [
            'front-import', 'front-http-client', 'front-http-handler', 'front-module-config'
        ]],
        [back, backSnapshot, [
            'back-import', 'backend-http-handler', 'back-t2-live', 'back-t2-stale',
            'back-t2-unbound', 'back-t2-superseded', 'back-module-config'
        ]],
        [shared, sharedSnapshot, ['shared-change', 'root-config']]
    ] as const;
    for (const [schema, snapshot, symbols] of symbolSets) {
        for (const symbol of symbols) {
            await addSymbol(schema, symbol, snapshot);
        }
    }
    await psql(`
        INSERT INTO ${shared}.defs(symbol_id, key) VALUES
            ('shared-change', 'ts:@acme/shared#formatPrice'),
            ('root-config', 'config:workspace/:server.port');
        INSERT INTO ${front}.defs(symbol_id, key) VALUES
            ('front-module-config', 'config:workspace/frontend:server.port');
        INSERT INTO ${back}.defs(symbol_id, key) VALUES
            ('back-module-config', 'config:workspace/backend:server.port');
        INSERT INTO ${front}.links(symbol_id, key, kind, confidence) VALUES
            ('front-import', 'ts:@acme/shared#formatPrice', 'IMPORTS', 4),
            ('front-import', 'config:workspace/:server.port', 'READS_CONFIG', 1),
            ('front-import', 'config:workspace/frontend:server.port', 'READS_CONFIG', 1),
            ('front-http-client', 'http:*:GET /orders', 'CALLS_REMOTE', 1),
            ('front-http-handler', 'http:*:GET /orders', 'EXPOSES', 5);
        INSERT INTO ${back}.links(symbol_id, key, kind, confidence) VALUES
            ('back-import', 'ts:@acme/shared#formatPrice', 'IMPORTS', 3),
            ('back-import', 'config:workspace/:server.port', 'READS_CONFIG', 1),
            ('back-import', 'config:workspace/backend:server.port', 'READS_CONFIG', 1),
            ('backend-http-handler', 'http:backend:GET /orders', 'EXPOSES', 5),
            ('backend-http-handler', 'http:*:GET /orders', 'EXPOSES', 5);
        INSERT INTO ${back}.analysis_runs(run_id, analyzer, version, manifest_sha) VALUES
            ('run_live', 'scip-java', '1', 'back-manifest'),
            ('run_stale', 'scip-stale', '1', 'old-manifest'),
            ('run_unbound', 'scip-unbound', '1', 'back-manifest'),
            ('run_superseded', 'scip-old', '1', 'back-manifest');
        INSERT INTO ${back}.snapshot_active_runs(snapshot_id, analyzer, run_id) VALUES
            ('${backSnapshot}', 'scip-java', 'run_live'),
            ('${backSnapshot}', 'scip-stale', 'run_stale');
        INSERT INTO ${back}.links(symbol_id, key, kind, confidence, run_id) VALUES
            ('back-t2-live', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_live'),
            ('back-t2-stale', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_stale'),
            ('back-t2-unbound', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_unbound'),
            ('back-t2-superseded', 'ts:@acme/shared#formatPrice', 'IMPORTS', 5, 'run_superseded');
    `);
}

before(async () => {
    pgBinDir = await findPgBinDir();
    temporaryRoot = await mkdtemp(join(tmpdir(), 'vfe-t-'));
    socketDir = join(temporaryRoot, 's');
    controller = new PgCtlServerController({
        dataDir: join(temporaryRoot, 'd'),
        socketDir,
        logFile: join(temporaryRoot, 'pg.log')
    });
    await controller.initialize();
    await controller.start();
    serverStarted = true;
});

after(async () => {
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
    await controller.start();
    serverStarted = true;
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
    await seedImpactGraph();
    assert.equal(await psql("SELECT count(*) FROM rag_catalog.modules WHERE source_id IN ('front', 'back')"), '2');
    const sql = buildImpactStepSql(sourceSchemas);
    const runner = createImpactRunner();
    const shared = await computeImpact(runner, sql, {
        snapshotIds,
        seedSymbolIds: ['shared-change'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 20,
        timeBudgetMs: 5000
    });
    const sharedSymbols = shared.hits.map((hit) => hit.symbolId);
    assert.ok(sharedSymbols.includes('front-import'));
    assert.ok(sharedSymbols.includes('back-import'));
    assert.ok(sharedSymbols.includes('back-t2-live'));
    assert.ok(!sharedSymbols.includes('back-t2-stale'));
    assert.ok(!sharedSymbols.includes('back-t2-unbound'));

    const http = await computeImpact(runner, sql, {
        snapshotIds,
        seedSymbolIds: ['backend-http-handler'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 20,
        timeBudgetMs: 5000
    });
    assert.ok(http.hits.some((hit) => hit.symbolId === 'front-http-client'));
    assert.ok(!http.hits.some((hit) => hit.symbolId === 'front-http-handler'));

    const rootConfig = await computeImpact(runner, sql, {
        snapshotIds,
        seedSymbolIds: ['root-config'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 20,
        timeBudgetMs: 5000
    });
    assert.ok(rootConfig.hits.some((hit) => hit.symbolId === 'front-import'));
    assert.ok(rootConfig.hits.some((hit) => hit.symbolId === 'back-import'));

    const frontendConfig = await computeImpact(runner, sql, {
        snapshotIds,
        seedSymbolIds: ['front-module-config'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 20,
        timeBudgetMs: 5000
    });
    assert.ok(frontendConfig.hits.some((hit) => hit.symbolId === 'front-import'));
    assert.ok(!frontendConfig.hits.some((hit) => hit.symbolId === 'back-import'));
});

void test('Epic 0 impact truncates confidence-first and returns partial results after timeout', async () => {
    const sql = buildImpactStepSql(sourceSchemas);
    const limited = await computeImpact(createImpactRunner(), sql, {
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

    let queries = 0;
    const canceled = Object.assign(new Error('statement timeout'), { code: '57014' });
    const runner = {
        withRepeatableReadTransaction: <Result>(
            _timeoutMs: number,
            work: (query: QueryFn) => Promise<Result>
        ): Promise<Result> => work(() => {
            queries += 1;
            if (queries === 1) {
                return Promise.resolve({
                    rows: [{
                        symbol_id: 'partial-hit',
                        schema_name: sourceSchemas[0],
                        via_symbol_id: 'seed',
                        via_key: 'partial',
                        kind: 'CALLS',
                        confidence: 3
                    }]
                });
            }
            return Promise.reject(canceled);
        })
    };
    const partial = await computeImpact(runner, sql, {
        snapshotIds,
        seedSymbolIds: ['seed'],
        seedKeys: [],
        maxDepth: 3,
        maxNodes: 10,
        timeBudgetMs: 5000
    });
    assert.equal(partial.truncatedBy, 'time');
    assert.equal(partial.hits[0].symbolId, 'partial-hit');
});

void test('Epic 0 verifies repeatable reads, advisory locks, chunking, anchors, GC, and schema removal', async () => {
    const beforeValue = 'rr-before';
    await psql(`UPDATE rag_catalog.metadata SET value = '${beforeValue}' WHERE key = 'redaction_ruleset_sha'`);
    const repeatableRead = execFileAsync(join(pgBinDir, 'psql'), [
        '-h', socketDir, '-d', databaseName, '-X', '-v', 'ON_ERROR_STOP=1', '-At', '-c',
        `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
         SELECT value FROM rag_catalog.metadata WHERE key = 'redaction_ruleset_sha';
         SELECT pg_sleep(0.5);
         SELECT value FROM rag_catalog.metadata WHERE key = 'redaction_ruleset_sha';
         COMMIT`
    ], { encoding: 'utf8' });
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
    await psql("UPDATE rag_catalog.metadata SET value = 'rr-after' WHERE key = 'redaction_ruleset_sha'");
    const transactionOutput = (await repeatableRead).stdout;
    assert.equal(transactionOutput.split('\n').filter((line) => line === beforeValue).length, 2);

    const advisoryLock = await psql(`
        BEGIN;
        SELECT pg_advisory_xact_lock(hashtext('${sourceSchemas[0]}'));
        SELECT 'locked';
        COMMIT
    `);
    assert.ok(advisoryLock.includes('locked'));

    const [front] = sourceSchemas;
    await addSymbol(front, 'chunked-symbol', snapshotIds[0]);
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
