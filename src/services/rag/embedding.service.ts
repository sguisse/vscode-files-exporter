import type { Pool, PoolClient } from 'pg';
import type { EmbeddingEndpoint, RagSource } from '../../interfaces/rag/rag.interface.ts';
import { sha256 } from './identity.util.ts';
import { redact } from './redaction.util.ts';
import { loopbackUrl, requestJson } from './retriever/loopback.util.ts';
import { assertLocalModel } from './retriever/model.service.ts';
import { PROMPT_VERSION, summarizeSource } from './summary.service.ts';

const BATCH = 16;
/** Candidates read from the HNSW index: its default `ef_search`. */
const NEAREST = 40;
const MAX_QUERY_CHARS = 8000;

/** Some models are trained with a task prefix. */
function prefixed(model: string, task: 'search_query' | 'search_document', text: string): string {
    return model.startsWith('nomic-embed') ? `${task}: ${text}` : text;
}

/** ponytail: a chunk longer than the model context is embedded by its beginning; split chunks if recall needs it. */
async function embed(endpoint: EmbeddingEndpoint, input: readonly string[], signal: AbortSignal): Promise<number[][]> {
    const response = await requestJson<{ embeddings?: number[][] }>(
        loopbackUrl(endpoint.baseUrl, '/api/embed'), { model: endpoint.model, input, truncate: true }, signal);
    const vectors = response.embeddings ?? [];
    const size = vectors[0]?.length ?? 0;
    if (vectors.length !== input.length || size < 1 || size > 4000 || vectors.some((item) => item.length !== size)) {
        throw new Error(`"${endpoint.model}" did not return usable embeddings (at most 4000 dimensions).`);
    }
    return vectors;
}

/** One partial HNSW index per model and dimension count, as `halfvec` needs a fixed size to be indexed. */
async function createIndex(client: PoolClient, schema: string, vector: QueryVector): Promise<void> {
    const dimensions = vector.value.length;
    await client.query(
        `CREATE INDEX IF NOT EXISTS embeddings_${sha256(vector.model).slice(0, 8)}_${dimensions} ON ${schema}.chunk_embeddings
         USING hnsw ((embedding::public.halfvec(${dimensions})) public.halfvec_cosine_ops)
         WHERE model_id = ${client.escapeLiteral(vector.model)} AND dimensions = ${dimensions}`
    );
}

/** Vectors made with and without summaries are not comparable, so they are stored apart. */
function modelKey(endpoint: EmbeddingEndpoint): string {
    return endpoint.summaryModel ? `${endpoint.model}+${endpoint.summaryModel}@${PROMPT_VERSION}` : endpoint.model;
}

/** Embeds the chunks of one source that this model has not seen. Stored chunk text is already redacted. */
export async function embedSource(pool: Pool, schema: string, endpoint: EmbeddingEndpoint): Promise<number> {
    await assertLocalModel(endpoint.baseUrl, endpoint.model, AbortSignal.timeout(10000));
    const key = modelKey(endpoint);
    const missing = await pool.query<{ chunk_sha: string; content: string }>(
        `SELECT c.chunk_sha, coalesce(cs.summary || E'\\n', '') || c.content AS content FROM ${schema}.chunks c
         LEFT JOIN ${schema}.chunk_summaries cs
             ON cs.chunk_sha = c.chunk_sha AND cs.llm_model = $2 AND cs.prompt_version = $3
         WHERE c.content <> '' AND NOT EXISTS (
             SELECT 1 FROM ${schema}.chunk_embeddings e WHERE e.chunk_sha = c.chunk_sha AND e.model_id = $1)`,
        [key, endpoint.summaryModel ?? null, PROMPT_VERSION]
    );
    const client = await pool.connect();
    try {
        for (let start = 0; start < missing.rows.length; start += BATCH) {
            const batch = missing.rows.slice(start, start + BATCH);
            const texts = batch.map((row) => prefixed(endpoint.model, 'search_document', row.content));
            const vectors = await embed(endpoint, texts, AbortSignal.timeout(120000));
            await client.query(
                `INSERT INTO ${schema}.chunk_embeddings (chunk_sha, model_id, dimensions, embedding)
                 SELECT sha, $3, $4, vector::public.halfvec FROM unnest($1::text[], $2::text[]) AS t(sha, vector)
                 ON CONFLICT DO NOTHING`,
                [batch.map((row) => row.chunk_sha), vectors.map((vector) => JSON.stringify(vector)),
                    key, vectors[0].length]
            );
            if (start === 0) {
                await createIndex(client, schema, { model: key, value: vectors[0] });
            }
        }
    } finally {
        client.release();
    }
    return missing.rows.length;
}

/**
 * Call before a sync. The returned function unloads the models that were not in memory then, so that one
 * someone else is using is left alone (plan §7).
 */
export async function holdModels(endpoint?: EmbeddingEndpoint): Promise<() => Promise<void>> {
    if (!endpoint) {
        return () => Promise.resolve();
    }
    const loaded = async (): Promise<string[]> => {
        const running = await requestJson<{ models?: Array<{ name?: string }> }>(
            loopbackUrl(endpoint.baseUrl, '/api/ps'), null, AbortSignal.timeout(5000));
        return (running.models ?? []).map((item) => item.name ?? '');
    };
    // A server that cannot say what it holds is never told to unload
    const before = await loaded().catch(() => null);
    return async () => {
        const after = before && await loaded().catch(() => null);
        for (const model of [endpoint.model, endpoint.summaryModel]) {
            const name = model?.includes(':') ? model : `${model}:latest`;
            // ponytail: a model another process loaded during the sync is unloaded too; it reloads on next use
            if (model && after && after.includes(name) && !before?.includes(name)) {
                await requestJson(loopbackUrl(endpoint.baseUrl, '/api/generate'), { model, keep_alive: 0 },
                    AbortSignal.timeout(5000)).catch(() => undefined);
            }
        }
    };
}

const keyName = (sourceId: string): string => `embedding_key:${sourceId}`;

/** The vectors the last completed sync wrote, so that a search never needs to know about summaries. */
export async function searchKey(pool: Pool, sourceId: string, model: string): Promise<string> {
    const stored = await pool.query<{ value: string }>(
        'SELECT value FROM rag_catalog.metadata WHERE key = $1', [keyName(sourceId)]);
    const value = stored.rows[0]?.value;
    return value?.startsWith(`${model}+`) ? value : model;
}

/** Summaries (when asked), then vectors. A missing model is reported and never loses the index. */
export async function indexMeaning(
    pool: Pool, source: RagSource, endpoint?: EmbeddingEndpoint
): Promise<{ embeddingError?: string; summaryError?: string }> {
    if (!endpoint) {
        return {};
    }
    const reason = (error: unknown): string => redact(error instanceof Error ? error.message : String(error));
    const summaryError = await summarizeSource(pool, source.schemaName, endpoint).catch(reason);
    try {
        await embedSource(pool, source.schemaName, endpoint);
        await pool.query(
            `INSERT INTO rag_catalog.metadata(key, value) VALUES ($1, $2)
             ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
            [keyName(source.sourceId), modelKey(endpoint)]
        );
        return { ...(summaryError && { summaryError }) };
    } catch (error) {
        return { embeddingError: reason(error), ...(summaryError && { summaryError }) };
    }
}

export interface QueryVector {
    readonly model: string;
    readonly value: readonly number[];
}

export async function embedQuery(endpoint: EmbeddingEndpoint, query: string): Promise<QueryVector> {
    const signal = AbortSignal.timeout(10000);
    await assertLocalModel(endpoint.baseUrl, endpoint.model, signal);
    if (query.length > MAX_QUERY_CHARS) {
        throw new Error(`Query exceeds maximum length of ${MAX_QUERY_CHARS} characters for embedding.`);
    }
    const [value] = await embed(endpoint, [prefixed(endpoint.model, 'search_query', query)], signal);
    return { model: endpoint.model, value };
}

/** SQL for the symbols whose chunks are closest to the query. Parameters: vector, model, module. */
export function nearestSql(schema: string, query: QueryVector): string {
    const dimensions = query.value.length;
    const distance = `embedding::public.halfvec(${dimensions}) OPERATOR(public.<=>) $1::public.halfvec(${dimensions})`;
    return `
    WITH nearest AS MATERIALIZED (
        SELECT e.chunk_sha, ${distance} AS distance FROM ${schema}.chunk_embeddings e
        WHERE model_id = $2 AND dimensions = ${dimensions}
          AND (($3::text IS NULL AND $4::text[] IS NULL AND $5::text[] IS NULL) OR EXISTS (
              SELECT 1 FROM ${schema}.symbol_chunks sc
              JOIN ${schema}.symbols s ON s.symbol_id = sc.symbol_id
              JOIN ${schema}.units u ON u.unit_id = s.unit_id
              WHERE sc.chunk_sha = e.chunk_sha
                AND ($3::text IS NULL OR u.module = $3)
                AND ($4::text[] IS NULL OR u.language = ANY($4::text[]))
                AND ($5::text[] IS NULL OR s.kind = ANY($5::text[]))
          ))
        ORDER BY ${distance} LIMIT ${NEAREST}
    )
    SELECT s.symbol_id, s.kind, s.name, s.qualified_name, s.signature, u.rel_path, s.start_line, s.end_line, u.content_sha,
        min(n.distance)::float8 AS score
    FROM nearest n
    JOIN ${schema}.symbol_chunks sc ON sc.chunk_sha = n.chunk_sha
    JOIN ${schema}.symbols s ON s.symbol_id = sc.symbol_id
    JOIN ${schema}.units u ON u.unit_id = s.unit_id
    WHERE ($3::text IS NULL OR u.module = $3)
      AND ($4::text[] IS NULL OR u.language = ANY($4::text[]))
      AND ($5::text[] IS NULL OR s.kind = ANY($5::text[]))
    GROUP BY s.symbol_id, u.unit_id
    ORDER BY score, s.symbol_id`;
}
