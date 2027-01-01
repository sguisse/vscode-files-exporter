import { Pool } from 'pg';
import type { ConnectionProfile, EmbeddingEndpoint, SearchHit } from '../../interfaces/rag/rag.interface.ts';
import { embedQuery, nearestSql, searchKey } from './embedding.service.ts';
import { redact, stripInvisible } from './redaction.util.ts';

const SCHEMA_PATTERN = /^src_[a-z0-9_]{1,59}$/;
const STOPWORDS = new Set(('the and for with that this from into are was not but you all can has have how what when '
    + 'where which why will add use using make need should would could fix new get set its our their them then than '
    + 'file files code please function class method').split(' '));

export interface SourceRow {
    readonly source_id: string;
    readonly schema_name: string;
    readonly root_path: string;
    readonly kind: string;
}

export interface Snippet {
    readonly sourceId: string;
    readonly rootPath: string;
    readonly relPath: string;
    readonly qualifiedName: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly contentSha: string;
    readonly content: string;
}

export interface SearchRequest {
    readonly query: string;
    readonly sources?: readonly string[];
    /** Module directory, as listed by `rag_list_sources`. */
    readonly module?: string;
    readonly languages?: readonly string[];
    readonly kinds?: readonly string[];
    readonly limit?: number;
    /** Adds vector ranking. Without it, or when the model is unavailable, search is lexical. */
    readonly embedding?: EmbeddingEndpoint;
}

/** Sessions are read-only: readers cannot change the index or the instance. */
export function createReadOnlyPool(profile: ConnectionProfile): Pool {
    const pool = new Pool({
        host: profile.socketDir,
        port: profile.port,
        database: profile.databaseName,
        max: 2,
        options: '-c default_transaction_read_only=on -c statement_timeout=10000'
    });
    // An idle connection dies when the user stops the instance; that must not crash the process
    pool.on('error', () => undefined);
    return pool;
}

/** The exit gate: nothing textual leaves the index without it. */
export function clean(text: string): string {
    return stripInvisible(redact(text));
}

export async function loadSources(pool: Pool, sourceIds?: readonly string[]): Promise<SourceRow[]> {
    const result = await pool.query<SourceRow>(
        `SELECT source_id, schema_name, root_path, kind FROM rag_catalog.sources
         WHERE $1::text[] IS NULL OR source_id = ANY($1::text[]) ORDER BY kind DESC, source_id`,
        [sourceIds?.length ? [...sourceIds] : null]
    );
    return result.rows.filter((row) => SCHEMA_PATTERN.test(row.schema_name));
}

export async function loadModules(pool: Pool): Promise<Array<{ source_id: string; module: string; build_tool: string }>> {
    const result = await pool.query<{ source_id: string; module: string; build_tool: string }>(
        'SELECT source_id, module, build_tool FROM rag_catalog.modules ORDER BY source_id, module'
    );
    return result.rows;
}

export function searchTerms(text: string): string[] {
    const words = text.match(/[\p{L}\p{N}_]{3,}/gu) ?? [];
    return [...new Set(words.filter((word) => !STOPWORDS.has(word.toLowerCase())))].slice(0, 24);
}

interface HitRow {
    readonly symbol_id: string;
    readonly kind: string;
    readonly name: string;
    readonly qualified_name: string;
    readonly signature: string | null;
    readonly rel_path: string;
    readonly start_line: number;
    readonly end_line: number;
    readonly content_sha: string;
    readonly score: number;
}

function searchSql(schema: string): string {
    return `
    WITH q AS (SELECT to_tsquery('simple', $1) || to_tsquery('english', $1) AS query),
    candidates AS (
        SELECT s.symbol_id FROM ${schema}.symbols s, q WHERE s.search_tsv @@ q.query
        UNION SELECT s.symbol_id FROM ${schema}.symbols s WHERE s.name % ANY($2::text[])
        UNION SELECT sc.symbol_id FROM ${schema}.chunks c
              JOIN ${schema}.symbol_chunks sc ON sc.chunk_sha = c.chunk_sha, q WHERE c.search_tsv @@ q.query
    )
    SELECT s.symbol_id, s.kind, s.name, s.qualified_name, s.signature, u.rel_path, s.start_line, s.end_line, u.content_sha,
        (ts_rank(s.search_tsv, q.query) * 10
         -- query words found in the identifier count most
         + (SELECT count(*) FROM unnest($2::text[]) AS term WHERE strpos(s.search_tokens, lower(term)) > 0)
         + (SELECT max(similarity(s.name, term)) FROM unnest($2::text[]) AS term) * 2
         + coalesce((SELECT max(ts_rank(c.search_tsv, q.query)) FROM ${schema}.symbol_chunks sc
                     JOIN ${schema}.chunks c ON c.chunk_sha = sc.chunk_sha
                     WHERE sc.symbol_id = s.symbol_id AND s.kind <> 'file'), 0)
         -- ponytail: centrality only breaks ties, and counts readers in the same source only
         + 0.2 * ln(1 + (SELECT count(*) FROM ${schema}.defs d JOIN ${schema}.links l ON l.key = d.key
                         WHERE d.symbol_id = s.symbol_id)))::float8 AS score
    FROM candidates
    JOIN ${schema}.symbols s ON s.symbol_id = candidates.symbol_id
    JOIN ${schema}.units u ON u.unit_id = s.unit_id, q
    WHERE ($4::text IS NULL OR u.module = $4)
      AND ($5::text[] IS NULL OR u.language = ANY($5::text[]))
      AND ($6::text[] IS NULL OR s.kind = ANY($6::text[]))
      AND EXISTS (SELECT 1 FROM ${schema}.snapshot_units su WHERE su.unit_id = u.unit_id AND su.rel_path = u.rel_path)
    ORDER BY score DESC, s.symbol_id LIMIT $3`;
}

/** Lexical, trigram and centrality ranking across the selected sources, fused with vector ranking if asked. */
export async function search(pool: Pool, request: SearchRequest): Promise<SearchHit[]> {
    const terms = searchTerms(request.query);
    if (terms.length === 0) {
        return [];
    }
    const limit = Math.min(Math.max(request.limit ?? 10, 1), 50);
    const sources = await loadSources(pool, request.sources);
    const module = request.module ?? null;
    const lexical: SearchHit[] = [];
    for (const source of sources) {
        const result = await pool.query<HitRow>(
            searchSql(source.schema_name), [terms.join(' | '), terms, 50, module, request.languages ?? null, request.kinds ?? null]
        );
        lexical.push(...result.rows.map((row) => toHit(source, row)));
    }
    lexical.sort((a, b) => b.score - a.score || a.symbolId.localeCompare(b.symbolId));
    const semantic = await semanticSearch(pool, sources, request);
    return (semantic.length === 0 ? lexical : fuse([lexical, semantic])).slice(0, limit);
}

/** Nearest symbols by meaning, closest first. Empty when embeddings are off or unavailable. */
async function semanticSearch(pool: Pool, sources: readonly SourceRow[], request: SearchRequest): Promise<SearchHit[]> {
    if (!request.embedding) {
        return [];
    }
    try {
        const vector = await embedQuery(request.embedding, request.query);
        const hits: SearchHit[] = [];
        for (const source of sources) {
            const result = await pool.query<HitRow>(
                nearestSql(source.schema_name, vector),
                [JSON.stringify(vector.value), await searchKey(pool, source.source_id, vector.model),
                    request.module ?? null, request.languages ?? null, request.kinds ?? null]
            );
            hits.push(...result.rows.map((row) => toHit(source, row)));
        }
        return hits.sort((a, b) => a.score - b.score || a.symbolId.localeCompare(b.symbolId));
    } catch {
        // The sync reports a broken embedding model; a search must still answer
        return [];
    }
}

/** Reciprocal rank fusion: only positions matter, so scores on different scales can be combined. */
function fuse(rankings: ReadonlyArray<readonly SearchHit[]>): SearchHit[] {
    const fused = new Map<string, SearchHit>();
    for (const ranking of rankings) {
        ranking.forEach((hit, position) => {
            const score = (fused.get(hit.symbolId)?.score ?? 0) + 1 / (60 + position + 1);
            fused.set(hit.symbolId, { ...hit, score });
        });
    }
    return [...fused.values()].sort((a, b) => b.score - a.score || a.symbolId.localeCompare(b.symbolId));
}

function toHit(source: SourceRow, row: HitRow): SearchHit {
    return {
        sourceId: source.source_id,
        rootPath: source.root_path,
        symbolId: row.symbol_id,
        kind: row.kind,
        name: clean(row.name),
        qualifiedName: clean(row.qualified_name),
        signature: clean(row.signature ?? ''),
        relPath: row.rel_path,
        startLine: row.start_line,
        endLine: row.end_line,
        contentSha: row.content_sha,
        score: row.score
    };
}

interface SnippetRow {
    readonly rel_path: string;
    readonly qualified_name: string;
    readonly start_line: number;
    readonly end_line: number;
    readonly content_sha: string;
    readonly content: string | null;
}

function snippetSql(schema: string, filter: string): string {
    return `
    SELECT u.rel_path, s.qualified_name, s.start_line, s.end_line, u.content_sha,
        (SELECT string_agg(c.content, '' ORDER BY sc.chunk_index) FROM ${schema}.symbol_chunks sc
         JOIN ${schema}.chunks c ON c.chunk_sha = sc.chunk_sha WHERE sc.symbol_id = s.symbol_id) AS content
    FROM ${schema}.symbols s JOIN ${schema}.units u ON u.unit_id = s.unit_id
    WHERE ${filter}
      AND EXISTS (SELECT 1 FROM ${schema}.snapshot_units su WHERE su.unit_id = u.unit_id AND su.rel_path = u.rel_path) LIMIT 1`;
}

async function findSnippet(pool: Pool, sourceId: string, where: [filter: string, value: string]): Promise<Snippet | null> {
    const [source] = await loadSources(pool, [sourceId]);
    if (!source) {
        return null;
    }
    const result = await pool.query<SnippetRow>(snippetSql(source.schema_name, where[0]), [where[1]]);
    const row = result.rows[0];
    return row ? {
        sourceId,
        rootPath: source.root_path,
        relPath: row.rel_path,
        qualifiedName: clean(row.qualified_name),
        startLine: row.start_line,
        endLine: row.end_line,
        contentSha: row.content_sha,
        content: clean(row.content ?? '')
    } : null;
}

export async function symbolSnippet(pool: Pool, sourceId: string, symbolId: string): Promise<Snippet | null> {
    return findSnippet(pool, sourceId, ['s.symbol_id = $1', symbolId]);
}

/** Redacted text of a whole indexed file. */
export async function fileSnippet(pool: Pool, sourceId: string, relPath: string): Promise<Snippet | null> {
    return findSnippet(pool, sourceId, ["u.rel_path = $1 AND s.kind = 'file'", relPath]);
}
