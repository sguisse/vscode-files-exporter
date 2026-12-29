export interface ImpactStepRow {
    readonly symbol_id: string;
    readonly schema_name: string;
    readonly via_symbol_id: string | null;
    readonly via_key: string;
    readonly kind: string;
    readonly confidence: number;
}

export interface ImpactHit {
    readonly symbolId: string;
    readonly schemaName: string;
    readonly viaSymbolId: string | null;
    readonly viaKey: string;
    readonly kind: string;
    readonly depth: number;
    readonly pathConfidence: number;
}

export interface ImpactRequest {
    readonly snapshotIds: readonly string[];
    readonly seedSymbolIds: readonly string[];
    readonly seedKeys: readonly string[];
    readonly maxDepth: number;
    readonly maxNodes: number;
    readonly timeBudgetMs: number;
}

export interface ImpactResult {
    readonly hits: readonly ImpactHit[];
    readonly truncatedBy: 'depth' | 'nodes' | 'time' | null;
}

export type QueryFn = (
    sql: string,
    params: readonly unknown[]
) => Promise<{ readonly rows: ImpactStepRow[] }>;

export interface ImpactTransactionRunner {
    withRepeatableReadTransaction<TResult>(
        timeoutMs: number,
        work: (query: QueryFn) => Promise<TResult>
    ): Promise<TResult>;
}

const SCHEMA_NAME_PATTERN = /^src_[a-z0-9_]{1,59}$/;
const QUERY_CANCELED = '57014';

/** Validates generated schema names and builds the multi-schema impact SQL step. */
export function buildImpactStepSql(schemas: readonly string[]): string {
    const invalid = schemas.find((schema) => !SCHEMA_NAME_PATTERN.test(schema));
    if (schemas.length === 0 || invalid !== undefined) {
        throw new Error(`Invalid source schema: ${invalid ?? '(none)'}`);
    }
    const isLive = (schema: string): string =>
        `(l.run_id IS NULL OR l.run_id IN (SELECT run_id FROM ${schema}.live_runs WHERE snapshot_id = ANY($4::text[])))`;
    const dirtyKeys = schemas.map((schema) => `
        SELECT d.symbol_id AS via, d.key, $3::boolean AS all_roles
        FROM ${schema}.defs d WHERE d.symbol_id = ANY($1::text[])
        UNION ALL
        SELECT l.symbol_id, l.key, FALSE
        FROM ${schema}.links l JOIN rag_catalog.link_kinds k ON k.kind = l.kind
        WHERE l.symbol_id = ANY($1::text[]) AND k.role = 'provides' AND ${isLive(schema)}`);
    const rawHits = schemas.map((schema) => `
        SELECT l.symbol_id, '${schema}' AS schema_name, keys.via AS via_symbol_id, keys.key AS via_key, l.kind, l.confidence
        FROM keys
        JOIN ${schema}.links l ON l.key = keys.key
        JOIN rag_catalog.link_kinds k ON k.kind = l.kind
        JOIN ${schema}.symbols sym ON sym.symbol_id = l.symbol_id
        JOIN ${schema}.snapshot_units su ON su.unit_id = sym.unit_id AND su.snapshot_id = ANY($4::text[])
        WHERE (keys.all_roles OR k.role = 'consumes')
          AND ${isLive(schema)}
          AND NOT (l.symbol_id = ANY($5::text[]))`);
    return `WITH keys AS (${dirtyKeys.join(' UNION ALL ')}
        UNION ALL SELECT NULL, seed_key, TRUE FROM unnest($2::text[]) AS seed_key),
    raw_hits AS (${rawHits.join(' UNION ALL ')}),
    best_per_symbol AS (
        SELECT DISTINCT ON (symbol_id) * FROM raw_hits ORDER BY symbol_id, confidence DESC
    )
    SELECT * FROM best_per_symbol ORDER BY confidence DESC, symbol_id ASC LIMIT $6`;
}

/** Runs bounded breadth-first impact inside a single REPEATABLE READ READ ONLY transaction. */
export async function computeImpact(
    runner: ImpactTransactionRunner,
    stepSql: string,
    request: ImpactRequest
): Promise<ImpactResult> {
    return runner.withRepeatableReadTransaction(request.timeBudgetMs, async (query) => {
        const confidence = new Map<string, number>(request.seedSymbolIds.map((id) => [id, 5]));
        const hits: ImpactHit[] = [];
        const deadline = Date.now() + request.timeBudgetMs;
        let frontier = [...request.seedSymbolIds];
        let seedKeys = [...request.seedKeys];

        for (let depth = 1; frontier.length > 0 || seedKeys.length > 0; depth++) {
            if (Date.now() > deadline) {
                return { hits, truncatedBy: 'time' };
            }
            const room = request.maxNodes - hits.length;
            const limitReason = findLimit(request, depth, hits.length);
            const rows = await runStep(query, stepSql, [
                frontier,
                seedKeys,
                depth === 1,
                request.snapshotIds,
                [...confidence.keys()],
                limitReason ? 1 : room + 1
            ]);
            if (rows === null) {
                return { hits, truncatedBy: limitReason ?? 'time' };
            }
            if (limitReason) {
                return { hits, truncatedBy: rows.length > 0 ? limitReason : null };
            }
            appendStepHits({ rows: rows.slice(0, room), depth, confidence, hits });
            if (rows.length > room) {
                return { hits, truncatedBy: 'nodes' };
            }
            frontier = rows.map((row) => row.symbol_id);
            seedKeys = [];
        }
        return { hits, truncatedBy: null };
    });
}

function findLimit(request: ImpactRequest, depth: number, found: number): 'depth' | 'nodes' | null {
    if (depth > request.maxDepth) {
        return 'depth';
    }
    return found >= request.maxNodes ? 'nodes' : null;
}

async function runStep(
    query: QueryFn,
    sql: string,
    params: readonly unknown[]
): Promise<readonly ImpactStepRow[] | null> {
    try {
        return (await query(sql, params)).rows;
    } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === QUERY_CANCELED) {
            return null;
        }
        throw error;
    }
}

function appendStepHits(args: {
    readonly rows: readonly ImpactStepRow[];
    readonly depth: number;
    readonly confidence: Map<string, number>;
    readonly hits: ImpactHit[];
}): void {
    for (const row of args.rows) {
        const inherited = row.via_symbol_id === null ? 5 : args.confidence.get(row.via_symbol_id) ?? 5;
        const pathConfidence = Math.min(inherited, row.confidence);
        args.confidence.set(row.symbol_id, pathConfidence);
        args.hits.push({
            symbolId: row.symbol_id,
            schemaName: row.schema_name,
            viaSymbolId: row.via_symbol_id,
            viaKey: row.via_key,
            kind: row.kind,
            depth: args.depth,
            pathConfidence
        });
    }
}
