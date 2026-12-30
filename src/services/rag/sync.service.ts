import { readFile } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import { Pool, type PoolClient } from 'pg';
import type { ConnectionProfile, RagSource, SyncJob, SyncSummary } from '../../interfaces/rag/rag.interface.ts';
import { createAnalyzer, ANALYZER_VERSION, type Analyzer } from './analyzers/analyzer.service.ts';
import { serviceName } from './analyzers/facts.util.ts';
import type { ModuleContext } from './analyzers/module-key.util.ts';
import { embedSource } from './embedding.service.ts';
import { sha256 } from './identity.util.ts';
import { git, listSourceFiles, readOptional, type InventoryFile } from './inventory.service.ts';
import { detectModules, moduleOf, pythonLayout, type ModuleInfo, type PythonLayout } from './module.service.ts';
import { redact, REDACTION_RULESET_SHA } from './redaction.util.ts';
import { resolveSources } from './source.service.ts';
import { summarizeSource } from './summary.service.ts';
import { writeUnit, type ParsedUnit, type UnitRecord } from './unit.repository.ts';

const SCHEMA_MAJOR_VERSION = 1;
const DATABASE_PATTERN = /^rag_[a-z0-9_]{1,59}$/;

interface SyncContext {
    readonly pool: Pool;
    readonly analyzer: Analyzer;
    readonly sourceSql: string;
    readonly gcSql: string;
}

interface Previous {
    readonly unit_id: string;
    readonly mtime_ms: string;
    readonly size_bytes: string;
    readonly fingerprint: string;
}

interface FileRun {
    readonly client: PoolClient;
    readonly analyzer: Analyzer;
    readonly source: RagSource;
    readonly previous: ReadonlyMap<string, Previous>;
    readonly packageNames: Map<string, string>;
    readonly modules: readonly ModuleInfo[];
    readonly python: PythonLayout;
    /** Changes when a top-level Python name appears, which moves import keys between local and global. */
    readonly pythonRootsSha: string;
    readonly summary: { files: number; parsed: number; reused: number; errors: number };
}

interface UnitRow {
    readonly unitId: string;
    readonly file: InventoryFile;
}

/** Metadata key recording which redaction ruleset a source was last synced with. */
export function rulesetKey(sourceId: string): string {
    return `redaction_ruleset_sha:${sourceId}`;
}

/** Creates the workspace database if needed and applies `catalog.sql`. */
export async function provisionDatabase(profile: ConnectionProfile, assetsDir: string): Promise<void> {
    if (!DATABASE_PATTERN.test(profile.databaseName)) {
        throw new Error(`Invalid RAG database name: ${profile.databaseName}`);
    }
    const catalogSql = await readFile(join(assetsDir, 'catalog.sql'), 'utf8');
    const admin = new Pool({ host: profile.socketDir, database: 'postgres', max: 1 });
    try {
        const existing = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [profile.databaseName]);
        if (existing.rows.length === 0) {
            await admin.query(`CREATE DATABASE ${profile.databaseName}`).catch(ignoreDuplicateDatabase);
        }
    } finally {
        await admin.end();
    }
    const pool = new Pool({ host: profile.socketDir, database: profile.databaseName, max: 1 });
    try {
        await transaction(pool, async (client) => {
            await client.query("SELECT pg_advisory_xact_lock(hashtext('rag_catalog'))");
            await client.query(catalogSql);
        });
    } finally {
        await pool.end();
    }
}

function ignoreDuplicateDatabase(error: unknown): void {
    if ((error as { readonly code?: string }).code !== '42P04') {
        throw error;
    }
}

/** Provisions, then syncs every source. Runs in the worker thread. */
export async function runSync(job: SyncJob): Promise<SyncSummary[]> {
    const sources = await resolveSources(job.sources);
    await provisionDatabase(job, job.assetsDir);
    const context: SyncContext = {
        pool: new Pool({ host: job.socketDir, database: job.databaseName, max: 1 }),
        analyzer: await createAnalyzer(job.assetsDir),
        sourceSql: await readFile(join(job.assetsDir, 'source.sql'), 'utf8'),
        gcSql: await readFile(join(job.assetsDir, 'gc.sql'), 'utf8')
    };
    try {
        const summaries: SyncSummary[] = [];
        for (const source of sources) {
            const summary = await transaction(context.pool, (client) => syncSource(client, context, source));
            summaries.push({ ...summary, ...await embedAfterSync(context.pool, source, job) });
        }
        return summaries;
    } finally {
        await context.pool.end();
    }
}

/** Outside the sync transaction: model calls are slow, and a missing model must not lose the index. */
async function embedAfterSync(pool: Pool, source: RagSource, job: SyncJob): Promise<{ embeddingError?: string }> {
    if (!job.embedding) {
        return {};
    }
    try {
        await summarizeSource(pool, source.schemaName, job.embedding);
        await embedSource(pool, source.schemaName, job.embedding);
        return {};
    } catch (error) {
        return { embeddingError: redact(error instanceof Error ? error.message : String(error)) };
    }
}

export async function removeSource(pool: Pool, schemaName: string): Promise<void> {
    if (!/^src_[a-z0-9_]{1,59}$/.test(schemaName)) {
        throw new Error(`Invalid RAG schema name: ${schemaName}`);
    }
    await transaction(pool, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [schemaName]);
        await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
        await client.query('DELETE FROM rag_catalog.sources WHERE schema_name = $1', [schemaName]);
        await client.query('DELETE FROM rag_catalog.metadata WHERE key = $1', [rulesetKey(schemaName.slice(4))]);
    });
}

async function transaction<TResult>(pool: Pool, work: (client: PoolClient) => Promise<TResult>): Promise<TResult> {
    const client = await pool.connect();
    let broken = false;
    try {
        await client.query('BEGIN');
        const result = await work(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {
            broken = true;
        });
        throw error;
    } finally {
        client.release(broken);
    }
}

/** Takes the source lock and prepares its schema inside the caller's transaction. */
async function openSource(client: PoolClient, context: SyncContext, source: RagSource): Promise<void> {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [source.schemaName]);
    const version = await client.query<{ value: string }>(
        "SELECT value FROM rag_catalog.metadata WHERE key = 'schema_major_version'"
    );
    if (Number(version.rows[0]?.value) > SCHEMA_MAJOR_VERSION) {
        throw new Error('The RAG database was written by a newer version of Files Exporter. Update the extension.');
    }
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${source.schemaName}`);
    await client.query(`SET LOCAL search_path TO ${source.schemaName}, public`);
    await client.query(context.sourceSql);
    await client.query(
        `INSERT INTO rag_catalog.sources(source_id, schema_name, root_path, kind) VALUES ($1, $2, $3, $4)
         ON CONFLICT (source_id) DO UPDATE SET kind = EXCLUDED.kind`,
        [source.sourceId, source.schemaName, source.rootPath, source.kind]
    );
}

async function syncSource(client: PoolClient, context: SyncContext, source: RagSource): Promise<SyncSummary> {
    await openSource(client, context, source);
    const snapshotId = sha256(source.rootPath, 'working');
    const existing = await client.query<Previous & { rel_path: string }>(
        `SELECT su.rel_path, su.unit_id, su.mtime_ms, su.size_bytes, u.fingerprint
         FROM snapshot_units su JOIN units u USING (unit_id) WHERE su.snapshot_id = $1`,
        [snapshotId]
    );
    const files = await listSourceFiles(source.rootPath);
    const relPaths = files.map((file) => file.relPath);
    const python = pythonLayout(relPaths);
    const run: FileRun = {
        client,
        analyzer: context.analyzer,
        source,
        previous: new Map(existing.rows.map((row) => [row.rel_path, row])),
        packageNames: new Map(),
        modules: detectModules(relPaths),
        python,
        pythonRootsSha: sha256([...python.localRoots].sort()),
        summary: { files: 0, parsed: 0, reused: 0, errors: 0 }
    };
    await writeModules(client, source, run.modules);
    const rows: UnitRow[] = [];
    for (const file of files) {
        const unitId = await indexFile(run, file);
        if (unitId) {
            rows.push({ unitId, file });
        }
    }
    await publishSnapshot(client, source, rows);
    await client.query(context.gcSql);
    await client.query(
        `INSERT INTO rag_catalog.metadata(key, value) VALUES ('redaction_ruleset_sha', $2), ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [rulesetKey(source.sourceId), REDACTION_RULESET_SHA]
    );
    return { sourceId: source.sourceId, ...run.summary, files: rows.length };
}

async function writeModules(client: PoolClient, source: RagSource, modules: readonly ModuleInfo[]): Promise<void> {
    await client.query('DELETE FROM rag_catalog.modules WHERE source_id = $1', [source.sourceId]);
    await client.query(
        `INSERT INTO rag_catalog.modules(source_id, module, rel_path, build_tool)
         SELECT $1, path, path, tool FROM unnest($2::text[], $3::text[]) AS found(path, tool)`,
        [source.sourceId, modules.map((module) => module.path), modules.map((module) => module.buildTool)]
    );
}

async function publishSnapshot(client: PoolClient, source: RagSource, rows: readonly UnitRow[]): Promise<void> {
    const snapshotId = sha256(source.rootPath, 'working');
    const branch = (await git(source.rootPath, ['rev-parse', '--abbrev-ref', 'HEAD']))?.trim() ?? '';
    const commit = (await git(source.rootPath, ['rev-parse', 'HEAD']))?.trim() ?? '';
    const manifest = sha256(rows.map((row) => [row.file.relPath, row.unitId]));
    await client.query(
        `INSERT INTO snapshots(snapshot_id, worktree_id, branch_name, commit_sha, kind, manifest_sha)
         VALUES ($1, $2, $3, $4, 'working', $5)
         ON CONFLICT (snapshot_id) DO UPDATE SET branch_name = $3, commit_sha = $4, manifest_sha = $5,
             generation = snapshots.generation + 1, created_at = NOW()`,
        [snapshotId, sha256(source.rootPath), branch, commit, manifest]
    );
    await client.query('DELETE FROM snapshot_units WHERE snapshot_id = $1', [snapshotId]);
    await client.query(
        `INSERT INTO snapshot_units(snapshot_id, rel_path, unit_id, mtime_ms, size_bytes)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::bigint[], $5::bigint[])`,
        [snapshotId, rows.map((row) => row.file.relPath), rows.map((row) => row.unitId),
            rows.map((row) => row.file.mtimeMs), rows.map((row) => row.file.sizeBytes)]
    );
}

/** Name in the nearest `package.json`, so other sources can import this file's exports by package. */
async function packageName(run: FileRun, directory: string): Promise<string> {
    const cached = run.packageNames.get(directory);
    if (cached !== undefined) {
        return cached;
    }
    const manifest = await readOptional(join(run.source.rootPath, directory, 'package.json'));
    let name = '';
    try {
        const declared = (JSON.parse(manifest || '{}') as { name?: unknown }).name;
        name = typeof declared === 'string' ? declared : '';
    } catch {
        name = '';
    }
    if (!name && directory !== '.') {
        name = await packageName(run, posix.dirname(directory));
    }
    run.packageNames.set(directory, name);
    return name;
}

/** Returns the unit for a file, parsing it only when its content or analyzer changed. */
async function indexFile(run: FileRun, file: InventoryFile): Promise<string | null> {
    const published = await packageName(run, posix.dirname(file.relPath));
    const module = moduleOf(run.modules, file.relPath);
    const python = file.language === 'python'
        ? { ...run.python.moduleName(file.relPath), localRoots: run.python.localRoots }
        : undefined;
    const fingerprint = sha256(
        ANALYZER_VERSION, REDACTION_RULESET_SHA, published, file.language, module,
        python ? [python.module, python.packaged, run.pythonRootsSha] : null
    );
    const previous = run.previous.get(file.relPath);
    const unchanged = previous?.fingerprint === fingerprint
        && Number(previous.mtime_ms) === file.mtimeMs && Number(previous.size_bytes) === file.sizeBytes;
    if (unchanged) {
        run.summary.reused += 1;
        return previous.unit_id;
    }
    const content = await readFile(join(run.source.rootPath, file.relPath), 'utf8').catch(() => null);
    if (content === null) {
        return null;
    }
    const contentSha = sha256(content);
    const unitId = sha256(run.source.sourceId, file.relPath, contentSha, fingerprint);
    const stored = await run.client.query('SELECT 1 FROM units WHERE unit_id = $1', [unitId]);
    if (stored.rows.length > 0) {
        run.summary.reused += 1;
        return unitId;
    }
    const record: UnitRecord = {
        unitId, relPath: file.relPath, module, contentSha, fingerprint,
        language: file.language, parseStatus: 'skipped', parseError: null
    };
    const context: ModuleContext = {
        sourceId: run.source.sourceId, relPath: file.relPath, packageName: published, python, module,
        service: serviceName(basename(module || run.source.rootPath))
    };
    await writeUnit(run.client, parseFile(run, { record, content, context }));
    return unitId;
}

function parseFile(
    run: FileRun,
    input: { readonly record: UnitRecord; readonly content: string; readonly context: ModuleContext }
): ParsedUnit {
    const { record, content } = input;
    const empty = { unit: record, content: '', symbols: [] };
    // A NUL byte means binary; PostgreSQL text cannot hold it either
    if (content.includes('\0')) {
        return empty;
    }
    try {
        const analysis = run.analyzer.analyze(content, record.language, input.context);
        if (!analysis) {
            return empty;
        }
        run.summary.parsed += 1;
        const parseStatus = analysis.partial ? 'partial' : 'ok';
        return { unit: { ...record, parseStatus }, content: analysis.content ?? content, symbols: analysis.symbols };
    } catch (error) {
        run.summary.errors += 1;
        const parseError = redact(error instanceof Error ? error.message : String(error));
        return { unit: { ...record, parseStatus: 'error', parseError }, content: '', symbols: [] };
    }
}
