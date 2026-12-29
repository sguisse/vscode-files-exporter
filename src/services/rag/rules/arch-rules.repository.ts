import type { Pool } from 'pg';
import { isTestPath } from '../analyzers/facts.util.ts';
import type { SourceRow } from '../query.repository.ts';
import type { ArchRule, Selector } from './arch-rules.loader.ts';

export const MAX_VIOLATIONS = 50;

export interface Violation {
    readonly fromId: string;
    /** The dependency, for `mustNotDependOn`. */
    readonly toId: string | null;
    readonly key: string | null;
}

/** `*` matches any characters, `?` one. Everything else is literal. */
export function globToLike(glob: string): string {
    return glob.replace(/[\\%_]/g, '\\$&').replace(/\*+/g, '%').replace(/\?/g, '_');
}

export function selectSources(sources: readonly SourceRow[], glob: string | undefined): SourceRow[] {
    if (!glob) {
        return [...sources];
    }
    const pattern = new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.')}$`);
    // A source matches by id or by its directory name
    return sources.filter((source) => pattern.test(source.source_id)
        || pattern.test(source.source_id.replace(/_[0-9a-f]{8}$/, '')));
}

interface Query {
    readonly sql: string;
    readonly params: unknown[];
}

/** WHERE clause for symbols of a selector. Values are always bound, never written into the SQL. */
function filter(selector: Selector, alias: { symbol: string; unit: string }, params: unknown[]): string {
    const bind = (value: unknown): string => `$${params.push(value)}`;
    const clauses = ['TRUE'];
    if (selector.path) {
        clauses.push(`${alias.unit}.rel_path LIKE ${bind(globToLike(selector.path))}`);
    }
    if (selector.name) {
        clauses.push(`${alias.symbol}.qualified_name LIKE ${bind(globToLike(selector.name))}`);
    }
    if (selector.kind) {
        clauses.push(`${alias.symbol}.kind = ANY(${bind(selector.kind)}::text[])`);
    }
    return clauses.join(' AND ');
}

/** Symbols of a source that are part of its current snapshot. */
function symbols(schema: string, alias: { symbol: string; unit: string }): string {
    const { symbol, unit } = alias;
    return `${schema}.symbols ${symbol}
        JOIN ${schema}.units ${unit} ON ${unit}.unit_id = ${symbol}.unit_id
        JOIN ${schema}.snapshot_units ${unit}_su ON ${unit}_su.unit_id = ${unit}.unit_id`;
}

const FROM = { symbol: 's', unit: 'u' };
const TO = { symbol: 't', unit: 'v' };

function dependencyQuery(rule: ArchRule, from: SourceRow, to: SourceRow): Query {
    const params: unknown[] = [];
    const where = `${filter(rule.from, FROM, params)} AND ${filter(rule.mustNotDependOn ?? {}, TO, params)}`;
    const sql = `SELECT s.symbol_id AS "fromId", t.symbol_id AS "toId", l.key
        FROM ${symbols(from.schema_name, FROM)}
        JOIN ${from.schema_name}.links l ON l.symbol_id = s.symbol_id
        JOIN ${to.schema_name}.defs d ON d.key = l.key
        JOIN ${symbols(to.schema_name, TO)} ON t.symbol_id = d.symbol_id
        WHERE ${where} AND s.symbol_id <> t.symbol_id
        ORDER BY 1, 2 LIMIT ${MAX_VIOLATIONS + 1}`;
    return { sql, params };
}

function usageQuery(rule: ArchRule, from: SourceRow): Query {
    const params: unknown[] = [rule.mustNotUse];
    const sql = `SELECT s.symbol_id AS "fromId", NULL AS "toId", l.key
        FROM ${symbols(from.schema_name, FROM)}
        JOIN ${from.schema_name}.links l ON l.symbol_id = s.symbol_id
        WHERE l.kind = ANY($1::text[]) AND ${filter(rule.from, FROM, params)}
        ORDER BY 1, 3 LIMIT ${MAX_VIOLATIONS + 1}`;
    return { sql, params };
}

/** A symbol is tested when a test links directly to one of its keys, from any source. */
function untestedQuery(rule: ArchRule, from: SourceRow, all: readonly SourceRow[]): Query {
    const params: unknown[] = [];
    const tests = all.map((source) => `SELECT key FROM ${source.schema_name}.links WHERE kind = 'TESTS'`).join(' UNION ALL ');
    const sql = `SELECT s.symbol_id AS "fromId", NULL AS "toId", NULL AS key, u.rel_path
        FROM ${symbols(from.schema_name, FROM)}
        WHERE s.kind <> 'file' AND ${filter(rule.from, FROM, params)}
          AND NOT EXISTS (SELECT 1 FROM ${from.schema_name}.defs d
                          WHERE d.symbol_id = s.symbol_id AND d.key IN (${tests}))
        ORDER BY 1`;
    return { sql, params };
}

function queries(rule: ArchRule, all: readonly SourceRow[]): Query[] {
    return selectSources(all, rule.from.source).flatMap((from) => {
        if (rule.mustNotDependOn) {
            return selectSources(all, rule.mustNotDependOn.source).map((to) => dependencyQuery(rule, from, to));
        }
        return [rule.mustNotUse ? usageQuery(rule, from) : untestedQuery(rule, from, all)];
    });
}

/** Runs one rule. The pool must be read-only with a statement timeout. */
export async function findViolations(pool: Pool, rule: ArchRule, all: readonly SourceRow[]): Promise<Violation[]> {
    const found: Violation[] = [];
    for (const query of queries(rule, all)) {
        const result = await pool.query<Violation & { rel_path?: string }>(query.sql, query.params);
        found.push(...result.rows.filter((row) => !rule.mustBeTested || !isTestPath(row.rel_path ?? '')));
        if (found.length > MAX_VIOLATIONS) {
            break;
        }
    }
    return found;
}
