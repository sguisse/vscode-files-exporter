import type { Pool } from 'pg';
import { clean, loadSources, type SourceRow } from '../query.repository.ts';
import { createImpactTransactionRunner } from './impact.repository.ts';
import { buildImpactStepSql, computeImpact, type ImpactResult } from './impact.ts';

const TIME_BUDGET_MS = 5000;

/** What changes: one symbol, every symbol of a file, or a contract key such as `topic:orders`. */
export interface ImpactTarget {
    readonly symbolId?: string;
    readonly sourceId?: string;
    readonly path?: string;
    readonly key?: string;
}

export interface SymbolRef {
    readonly symbolId: string;
    readonly sourceId: string;
    readonly rootPath: string;
    readonly relPath: string;
    readonly kind: string;
    readonly qualifiedName: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly contentSha: string;
}

export interface ImpactedSymbol extends SymbolRef {
    readonly depth: number;
    readonly pathConfidence: number;
    readonly linkKind: string;
    readonly viaKey: string;
    readonly viaSymbolId: string | null;
}

export interface BlastRadius {
    readonly seeds: readonly SymbolRef[];
    readonly hits: readonly ImpactedSymbol[];
    readonly truncatedBy: ImpactResult['truncatedBy'];
}

export interface ImpactLimits {
    readonly maxDepth?: number;
    readonly maxNodes?: number;
}

interface SymbolRow {
    readonly symbol_id: string;
    readonly rel_path: string;
    readonly kind: string;
    readonly qualified_name: string;
    readonly start_line: number;
    readonly end_line: number;
    readonly content_sha: string;
}

async function findSymbols(pool: Pool, source: SourceRow, where: [filter: string, value: unknown]): Promise<SymbolRef[]> {
    const schema = source.schema_name;
    const result = await pool.query<SymbolRow>(
        `SELECT s.symbol_id, u.rel_path, s.kind, s.qualified_name, s.start_line, s.end_line, u.content_sha
         FROM ${schema}.symbols s JOIN ${schema}.units u ON u.unit_id = s.unit_id
         JOIN ${schema}.snapshot_units su ON su.unit_id = u.unit_id
         WHERE ${where[0]} ORDER BY s.start_line, s.symbol_id`,
        [where[1]]
    );
    return result.rows.map((row) => ({
        symbolId: row.symbol_id,
        sourceId: source.source_id,
        rootPath: source.root_path,
        relPath: row.rel_path,
        kind: row.kind,
        qualifiedName: clean(row.qualified_name),
        startLine: row.start_line,
        endLine: row.end_line,
        contentSha: row.content_sha
    }));
}

export async function symbolsById(pool: Pool, sources: readonly SourceRow[], ids: readonly string[]): Promise<Map<string, SymbolRef>> {
    const found = new Map<string, SymbolRef>();
    for (const source of sources) {
        const symbols = await findSymbols(pool, source, ['s.symbol_id = ANY($1::text[])', ids]);
        symbols.forEach((symbol) => found.set(symbol.symbolId, symbol));
    }
    return found;
}

async function resolveSeeds(pool: Pool, sources: readonly SourceRow[], target: ImpactTarget): Promise<SymbolRef[]> {
    if (target.symbolId) {
        return [...(await symbolsById(pool, sources, [target.symbolId])).values()];
    }
    const source = sources.find((item) => item.source_id === target.sourceId);
    return source && target.path ? findSymbols(pool, source, ['u.rel_path = $1', target.path]) : [];
}

async function snapshotIds(pool: Pool, sources: readonly SourceRow[]): Promise<string[]> {
    const ids: string[] = [];
    for (const source of sources) {
        const result = await pool.query<{ snapshot_id: string }>(
            `SELECT snapshot_id FROM ${source.schema_name}.snapshots WHERE kind = 'working'`
        );
        ids.push(...result.rows.map((row) => row.snapshot_id));
    }
    return ids;
}

function bounded(value: number | undefined, fallback: number, maximum: number): number {
    return Math.min(Math.max(Math.trunc(value ?? fallback), 1), maximum);
}

/** Everything that depends on the target, across all sources. */
export async function blastRadius(pool: Pool, target: ImpactTarget, limits: ImpactLimits = {}): Promise<BlastRadius> {
    const sources = await loadSources(pool);
    const seeds = await resolveSeeds(pool, sources, target);
    if (seeds.length === 0 && !target.key) {
        throw new Error('Unknown target. Give a symbolId from rag_search, a sourceId with a path, or a key.');
    }
    const result = await computeImpact(
        createImpactTransactionRunner(pool),
        buildImpactStepSql(sources.map((source) => source.schema_name)),
        {
            snapshotIds: await snapshotIds(pool, sources),
            seedSymbolIds: seeds.map((seed) => seed.symbolId),
            seedKeys: target.key ? [target.key] : [],
            maxDepth: bounded(limits.maxDepth, 8, 20),
            maxNodes: bounded(limits.maxNodes, 100, 500),
            timeBudgetMs: TIME_BUDGET_MS
        }
    );
    const symbols = await symbolsById(pool, sources, result.hits.map((hit) => hit.symbolId));
    const hits = result.hits.flatMap((hit) => {
        const symbol = symbols.get(hit.symbolId);
        return symbol ? [{
            ...symbol,
            depth: hit.depth,
            pathConfidence: hit.pathConfidence,
            linkKind: hit.kind,
            viaKey: clean(hit.viaKey),
            viaSymbolId: hit.viaSymbolId
        }] : [];
    });
    return { seeds, hits, truncatedBy: result.truncatedBy };
}

/** Shortest dependency chain from `from` down to `to`; empty when `from` does not depend on it. */
export async function tracePath(pool: Pool, from: string, to: string): Promise<{
    readonly path: ReadonlyArray<SymbolRef | ImpactedSymbol>;
    readonly truncatedBy: BlastRadius['truncatedBy'];
}> {
    const radius = await blastRadius(pool, { symbolId: to }, { maxDepth: 20, maxNodes: 500 });
    const hits = new Map(radius.hits.map((hit) => [hit.symbolId, hit]));
    const path: Array<SymbolRef | ImpactedSymbol> = [];
    let next: string | null = from;
    for (let hit = hits.get(from); hit; hit = next ? hits.get(next) : undefined) {
        path.push(hit);
        next = hit.viaSymbolId;
    }
    const seed = radius.seeds.find((item) => item.symbolId === next);
    return { path: path.length > 0 && seed ? [...path, seed] : [], truncatedBy: radius.truncatedBy };
}
