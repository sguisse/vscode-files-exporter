import type { PoolClient } from 'pg';
import type { AnalyzerName, RagSource } from '../../../interfaces/rag/rag.interface.ts';
import { isTestPath } from '../analyzers/facts.util.ts';
import { sha256 } from '../identity.util.ts';
import { redact } from '../redaction.util.ts';
import type { ScipDocument, ScipOccurrence } from './scip.util.ts';

const RESOLVED_CONFIDENCE = 4;
const TYPE_KINDS = new Set(['class', 'interface', 'type', 'enum', 'record', 'annotation']);

export interface IndexedSymbol {
    readonly symbol_id: string;
    readonly rel_path: string;
    readonly kind: string;
    readonly name_line: number;
    readonly name_col: number;
    readonly start_line: number;
    readonly end_line: number;
}

interface CompilerLink {
    readonly symbolId: string;
    readonly key: string;
    readonly kind: string;
    readonly line: number;
}

export interface CompilerFacts {
    readonly defs: Array<{ symbolId: string; key: string }>;
    readonly links: CompilerLink[];
}

/** The smallest symbol holding the line; the file symbol only when nothing else does. */
function enclosing(symbols: readonly IndexedSymbol[], line: number): IndexedSymbol | undefined {
    const size = (symbol: IndexedSymbol): number =>
        symbol.kind === 'file' ? Number.MAX_SAFE_INTEGER : symbol.end_line - symbol.start_line;
    return symbols.filter((symbol) => symbol.start_line <= line && line <= symbol.end_line)
        .sort((a, b) => size(a) - size(b))[0];
}

function linkKind(path: string, found: ScipOccurrence, target: IndexedSymbol): string {
    if (isTestPath(path)) {
        return 'TESTS';
    }
    // `scip-typescript` marks no import, but only an import refers to a whole file
    if (found.imported || target.kind === 'file') {
        return 'IMPORTS';
    }
    return TYPE_KINDS.has(target.kind) ? 'USES_TYPE' : 'CALLS';
}

/**
 * Turns resolved references into links between symbols the syntax pass already stored: no symbol is added.
 * A definition is matched by the line and column of its name, which both passes agree on.
 */
export function compilerFacts(sourceId: string, documents: readonly ScipDocument[], symbols: readonly IndexedSymbol[]): CompilerFacts {
    const byPath = new Map<string, IndexedSymbol[]>();
    for (const symbol of symbols) {
        byPath.set(symbol.rel_path, [...byPath.get(symbol.rel_path) ?? [], symbol]);
    }
    const targets = new Map<string, { symbol: IndexedSymbol; key: string }>();
    for (const document of documents) {
        for (const found of document.occurrences.filter((item) => item.definition && !item.symbol.startsWith('local '))) {
            const symbol = byPath.get(document.path)
                ?.find((item) => item.name_line === found.line + 1 && item.name_col === found.column);
            if (symbol) {
                targets.set(found.symbol, { symbol, key: redact(`t2:${sourceId}/${found.symbol}`) });
            }
        }
    }
    const links = documents.flatMap((document) => document.occurrences.flatMap((found) => {
        const target = found.definition ? undefined : targets.get(found.symbol);
        const from = target && enclosing(byPath.get(document.path) ?? [], found.line + 1);
        return !target || !from || from === target.symbol ? [] : [{
            symbolId: from.symbol_id, key: target.key, line: found.line + 1,
            kind: linkKind(document.path, found, target.symbol)
        }];
    }));
    return { defs: [...targets.values()].map(({ symbol, key }) => ({ symbolId: symbol.symbol_id, key })), links };
}

/** Replaces this analyzer's previous run, bound to the snapshot it read. Call inside a transaction. */
export async function bindRun(
    client: PoolClient,
    source: RagSource,
    run: { readonly analyzer: AnalyzerName; readonly version: string; readonly documents: readonly ScipDocument[] }
): Promise<void> {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [source.schemaName]);
    await client.query(`SET LOCAL search_path TO ${source.schemaName}, public`);
    const snapshot = (await client.query<{ snapshot_id: string; manifest_sha: string }>(
        "SELECT snapshot_id, manifest_sha FROM snapshots WHERE kind = 'working' LIMIT 1")).rows[0];
    const symbols = await client.query<IndexedSymbol>(
        `SELECT s.symbol_id, u.rel_path, s.kind, s.name_line, s.name_col, s.start_line, s.end_line
         FROM symbols s JOIN units u USING (unit_id) JOIN snapshot_units su USING (unit_id)
         WHERE su.snapshot_id = $1`, [snapshot.snapshot_id]);
    const facts = compilerFacts(source.sourceId, run.documents, symbols.rows);
    const runId = sha256(source.sourceId, run.analyzer, snapshot.manifest_sha, Date.now());
    await client.query('DELETE FROM analysis_runs WHERE analyzer = $1', [run.analyzer]);
    await client.query('INSERT INTO analysis_runs(run_id, analyzer, version, manifest_sha) VALUES ($1, $2, $3, $4)',
        [runId, run.analyzer, run.version, snapshot.manifest_sha]);
    await client.query('INSERT INTO snapshot_active_runs(snapshot_id, analyzer, run_id) VALUES ($1, $2, $3)',
        [snapshot.snapshot_id, run.analyzer, runId]);
    await client.query(
        'INSERT INTO defs(symbol_id, key) SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING',
        [facts.defs.map((item) => item.symbolId), facts.defs.map((item) => item.key)]);
    await client.query(
        `INSERT INTO links(symbol_id, key, kind, line, confidence, run_id)
         SELECT symbol_id, key, kind, line, $5, $6
         FROM unnest($1::text[], $2::text[], $3::text[], $4::int[]) AS found(symbol_id, key, kind, line)
         ON CONFLICT DO NOTHING`,
        [facts.links.map((item) => item.symbolId), facts.links.map((item) => item.key),
            facts.links.map((item) => item.kind), facts.links.map((item) => item.line), RESOLVED_CONFIDENCE, runId]);
}
