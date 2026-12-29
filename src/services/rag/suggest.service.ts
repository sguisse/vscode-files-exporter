import type { Pool } from 'pg';
import type { EmbeddingEndpoint, FileSuggestion, SearchHit } from '../../interfaces/rag/rag.interface.ts';
import { clean, loadSources, search, type SourceRow } from './query.repository.ts';

interface NeighbourRow {
    readonly rel_path: string;
    readonly key: string;
}

/** Files that read (`links`) or provide (`defs`) one of the keys. */
function neighbourSql(schema: string, table: 'links' | 'defs'): string {
    return `
    SELECT DISTINCT ON (u.rel_path) u.rel_path, e.key
    FROM ${schema}.${table} e
    JOIN ${schema}.symbols s ON s.symbol_id = e.symbol_id
    JOIN ${schema}.units u ON u.unit_id = s.unit_id
    WHERE e.key = ANY($1::text[]) ORDER BY u.rel_path, e.key LIMIT 20`;
}

async function hitKeys(pool: Pool, sources: readonly SourceRow[], hits: readonly SearchHit[]): Promise<{
    readonly provided: string[];
    readonly consumed: string[];
}> {
    const provided: string[] = [];
    const consumed: string[] = [];
    for (const source of sources) {
        const ids = hits.filter((hit) => hit.sourceId === source.source_id).map((hit) => hit.symbolId);
        if (ids.length === 0) {
            continue;
        }
        for (const [table, keys] of [['defs', provided], ['links', consumed]] as const) {
            const result = await pool.query<{ key: string }>(
                `SELECT key FROM ${source.schema_name}.${table} WHERE symbol_id = ANY($1::text[])`, [ids]
            );
            keys.push(...result.rows.map((row) => row.key));
        }
    }
    return { provided, consumed };
}

const MAX_SUGGESTIONS = 12;

/** Search matches for a prompt, then their one-hop readers and providers. No LLM. */
export async function suggestFiles(pool: Pool, prompt: string, embedding?: EmbeddingEndpoint): Promise<FileSuggestion[]> {
    const hits = await search(pool, { query: prompt, limit: 8, embedding });
    const found = new Map<string, FileSuggestion>();
    const add = (suggestion: FileSuggestion): void => {
        const id = `${suggestion.sourceId}\0${suggestion.relPath}`;
        if (!found.has(id)) {
            found.set(id, suggestion);
        }
    };
    for (const hit of hits) {
        add({ sourceId: hit.sourceId, rootPath: hit.rootPath, relPath: hit.relPath, reason: `matches ${hit.qualifiedName}` });
    }
    const sources = await loadSources(pool);
    const keys = await hitKeys(pool, sources, hits);
    for (const source of sources) {
        for (const [table, values, verb] of [['links', keys.provided, 'uses'], ['defs', keys.consumed, 'provides']] as const) {
            const result = await pool.query<NeighbourRow>(neighbourSql(source.schema_name, table), [values]);
            for (const row of result.rows) {
                const reason = clean(`${verb} ${row.key.split('#').pop() ?? row.key}`);
                add({ sourceId: source.source_id, rootPath: source.root_path, relPath: row.rel_path, reason });
            }
        }
    }
    return [...found.values()].slice(0, MAX_SUGGESTIONS);
}
