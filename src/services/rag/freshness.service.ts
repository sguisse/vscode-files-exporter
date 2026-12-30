import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Pool } from 'pg';
import { sha256 } from './identity.util.ts';
import { git, listSourceFiles } from './inventory.service.ts';
import { loadSources, type SourceRow } from './query.repository.ts';
import { redact, REDACTION_RULESET_SHA } from './redaction.util.ts';
import { rulesetKey } from './sync.service.ts';
import { INDEXERS } from './t2/indexers.service.ts';

export interface SourceFreshness {
    readonly sourceId: string;
    readonly rootPath: string;
    readonly kind: string;
    readonly syncedAt: string | null;
    readonly indexedCommit: string;
    readonly indexedBranch: string;
    readonly headCommit: string;
    readonly pendingCommits: number | null;
    readonly filesToAnalyze: number;
    readonly changedFiles: number;
    readonly addedFiles: number;
    readonly removedFiles: number;
    /** Files moved without any change to their content. */
    readonly renamedFiles: ReadonlyArray<{ readonly from: string; readonly to: string }>;
    readonly redactionDrift: boolean;
    readonly staleT2Runs: number;
    /** How each code language was resolved: T2 while a compiler run matches the indexed files. */
    readonly tiers: Readonly<Record<string, 'T1' | 'T2'>>;
    /** Compiler analyses of this source that failed. */
    readonly analysisGaps: readonly string[];
    readonly unmatchedKeys: number;
    readonly files: ReadonlyArray<{ readonly language: string; readonly status: string; readonly count: number }>;
}

/** True when a cited file no longer has the content that was indexed. */
export async function isStale(rootPath: string, relPath: string, contentSha: string): Promise<boolean> {
    const content = await readFile(join(rootPath, relPath), 'utf8').catch(() => null);
    return content === null || sha256(content) !== contentSha;
}

interface IndexedRow {
    readonly rel_path: string;
    readonly content_sha: string;
    readonly mtime_ms: string;
    readonly size_bytes: string;
    readonly fingerprint: string;
}

interface DiskChanges {
    readonly indexableFiles: number;
    readonly changedFiles: number;
    readonly addedFiles: number;
    readonly removedFiles: number;
    readonly renamedFiles: Array<{ readonly from: string; readonly to: string }>;
}

async function compareDisk(source: SourceRow, indexed: readonly IndexedRow[]): Promise<DiskChanges> {
    const missing = new Map(indexed.map((row) => [row.rel_path, row]));
    const added: string[] = [];
    let changedFiles = 0;
    const files = await listSourceFiles(source.root_path);
    for (const file of files) {
        const row = missing.get(file.relPath);
        if (!row) {
            added.push(file.relPath);
            continue;
        }
        missing.delete(file.relPath);
        const touched = Number(row.mtime_ms) !== file.mtimeMs || Number(row.size_bytes) !== file.sizeBytes;
        if (touched && await isStale(source.root_path, file.relPath, row.content_sha)) {
            changedFiles += 1;
        }
    }
    const renamedFiles = await findRenames(source.root_path, added, [...missing.values()]);
    return {
        indexableFiles: files.length,
        changedFiles,
        addedFiles: added.length - renamedFiles.length,
        removedFiles: missing.size - renamedFiles.length,
        renamedFiles
    };
}

/** A missing file whose exact content now lives under a new path. */
async function findRenames(
    root: string,
    added: readonly string[],
    missing: readonly IndexedRow[]
): Promise<Array<{ from: string; to: string }>> {
    if (missing.length === 0) {
        return [];
    }
    const bySha = new Map(missing.map((row) => [row.content_sha, row.rel_path]));
    const renames: Array<{ from: string; to: string }> = [];
    for (const to of added) {
        const content = await readFile(join(root, to), 'utf8').catch(() => null);
        const from = content === null ? undefined : bySha.get(sha256(content));
        if (from !== undefined) {
            bySha.delete(sha256(content ?? ''));
            renames.push({ from, to });
        }
    }
    return renames;
}

/** Link keys that no definition in any source satisfies: recorded as gaps, never guessed. */
async function unmatchedKeys(pool: Pool, schema: string, all: readonly SourceRow[]): Promise<number> {
    const defs = all.map((source) => `SELECT key FROM ${source.schema_name}.defs`).join(' UNION ALL ');
    const result = await pool.query<{ count: string }>(
        `SELECT count(DISTINCT key) AS count FROM ${schema}.links WHERE key NOT IN (${defs})`
    );
    return Number(result.rows[0].count);
}

/** When the working snapshot was written, the commit it indexed, and whether its redaction rules have changed since. */
export async function syncState(
    pool: Pool,
    source: SourceRow
): Promise<Pick<SourceFreshness, 'syncedAt' | 'indexedCommit' | 'indexedBranch' | 'redactionDrift'>> {
    const snapshot = await pool.query<{ created_at: Date; commit_sha: string; branch_name: string }>(
        `SELECT created_at, commit_sha, branch_name FROM ${source.schema_name}.snapshots WHERE kind = 'working' LIMIT 1`
    );
    const ruleset = await pool.query<{ value: string }>(
        'SELECT value FROM rag_catalog.metadata WHERE key = $1', [rulesetKey(source.source_id)]
    );
    return {
        syncedAt: snapshot.rows[0]?.created_at.toISOString() ?? null,
        indexedCommit: snapshot.rows[0]?.commit_sha ?? '',
        indexedBranch: redact(snapshot.rows[0]?.branch_name ?? ''),
        redactionDrift: ruleset.rows[0]?.value !== REDACTION_RULESET_SHA
    };
}

async function pendingCommits(root: string, indexed: string, head: string): Promise<number | null> {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(indexed) || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head)) {
        return null;
    }
    const count = (await git(root, ['rev-list', '--count', `${indexed}..${head}`, '--']))?.trim();
    if (!count || !/^\d+$/.test(count) || !Number.isSafeInteger(Number(count))) {
        return null;
    }
    return Number(count);
}

/** When each source was last synced and whether its redaction rules are outdated, sent with every answer. */
export async function indexState(pool: Pool): Promise<object[]> {
    const sources = await loadSources(pool);
    return Promise.all(sources.map(
        async (source) => ({ sourceId: source.source_id, ...await syncState(pool, source) })));
}

/** Tier per code language, and why a compiler analysis is missing. */
async function analyses(
    pool: Pool, source: SourceRow, languages: readonly string[]
): Promise<Pick<SourceFreshness, 'tiers' | 'analysisGaps'>> {
    const live = await pool.query<{ analyzer: string }>(
        `SELECT analyzer FROM ${source.schema_name}.analysis_runs
         WHERE run_id IN (SELECT run_id FROM ${source.schema_name}.live_runs)`);
    const resolved = new Set(live.rows.flatMap(
        (row) => INDEXERS.find((indexer) => indexer.name === row.analyzer)?.languages ?? []));
    const gaps = await pool.query<{ value: string }>(
        'SELECT value FROM rag_catalog.metadata WHERE starts_with(key, $1) ORDER BY key', [`t2_gap:${source.source_id}:`]);
    const code = languages.filter((language) => INDEXERS.some((indexer) => indexer.languages.includes(language)));
    return {
        tiers: Object.fromEntries(code.map((language) => [language, resolved.has(language) ? 'T2' : 'T1'])),
        analysisGaps: gaps.rows.map((row) => row.value)
    };
}

async function describe(pool: Pool, source: SourceRow, all: readonly SourceRow[]): Promise<SourceFreshness> {
    const schema = source.schema_name;
    const indexed = await pool.query<IndexedRow>(
        `SELECT su.rel_path, u.content_sha, su.mtime_ms, su.size_bytes, u.fingerprint
         FROM ${schema}.snapshot_units su JOIN ${schema}.units u ON u.unit_id = su.unit_id`
    );
    const languages = await pool.query<{ language: string; status: string; count: string }>(
        `SELECT language, parse_status AS status, count(*) AS count FROM ${schema}.units GROUP BY 1, 2 ORDER BY 1, 2`
    );
    const stale = await pool.query<{ count: string }>(
        `SELECT count(*) AS count FROM ${schema}.analysis_runs
         WHERE run_id NOT IN (SELECT run_id FROM ${schema}.live_runs)`
    );
    const snapshot = await syncState(pool, source);
    const headCommit = (await git(source.root_path, ['rev-parse', 'HEAD']))?.trim() ?? '';
    const { indexableFiles, ...changes } = await compareDisk(source, indexed.rows);
    return {
        sourceId: source.source_id,
        rootPath: source.root_path,
        kind: source.kind,
        ...snapshot,
        headCommit,
        pendingCommits: await pendingCommits(source.root_path, snapshot.indexedCommit, headCommit),
        filesToAnalyze: snapshot.redactionDrift
            ? indexableFiles : changes.changedFiles + changes.addedFiles + changes.renamedFiles.length,
        ...changes,
        staleT2Runs: Number(stale.rows[0].count),
        ...await analyses(pool, source, languages.rows.map((row) => row.language)),
        unmatchedKeys: await unmatchedKeys(pool, schema, all),
        files: languages.rows.map((row) => ({ language: row.language, status: row.status, count: Number(row.count) }))
    };
}

export async function checkFreshness(pool: Pool, sourceIds?: readonly string[]): Promise<SourceFreshness[]> {
    const all = await loadSources(pool);
    const report: SourceFreshness[] = [];
    for (const source of all.filter((row) => !sourceIds?.length || sourceIds.includes(row.source_id))) {
        report.push(await describe(pool, source, all));
    }
    return report;
}
