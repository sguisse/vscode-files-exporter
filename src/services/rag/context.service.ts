import { relative, sep, isAbsolute } from 'node:path';
import type { Pool } from 'pg';
import { isStale } from './freshness.service.ts';
import { fileSnippet, loadSources } from './query.repository.ts';
import { quarantine } from './redaction.util.ts';

const PER_FILE_CHARS = 20000;
const TOTAL_CHARS = 60000;

export interface AttachedContext {
    /** Quarantined redacted files, or an empty string. */
    readonly text: string;
    readonly skipped: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
}

/** Redacted index content for attached files. The files themselves are never read into the prompt. */
export async function buildAttachedContext(pool: Pool, paths: readonly string[]): Promise<AttachedContext> {
    const sources = await loadSources(pool);
    const blocks: string[] = [];
    const skipped: Array<{ path: string; reason: string }> = [];
    let remaining = TOTAL_CHARS;
    for (const path of paths) {
        const source = sources.find((item) => {
            const inside = relative(item.root_path, path);
            return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
        });
        const relPath = source ? relative(source.root_path, path).split(sep).join('/') : '';
        const snippet = source ? await fileSnippet(pool, source.source_id, relPath) : null;
        if (!snippet || remaining < 500) {
            skipped.push({ path, reason: snippet ? 'RAG context budget exhausted' : 'not in the RAG index' });
            continue;
        }
        const limit = Math.min(PER_FILE_CHARS, remaining);
        const content = snippet.content.length > limit ? `${snippet.content.slice(0, limit)}\n...[truncated]` : snippet.content;
        remaining -= content.length;
        const stale = await isStale(snippet.rootPath, snippet.relPath, snippet.contentSha);
        blocks.push(`<rag_file path="${snippet.sourceId}:${snippet.relPath}" changed_since_indexing="${stale}">\n${content}\n</rag_file>`);
    }
    return { text: blocks.length > 0 ? quarantine(blocks.join('\n')) : '', skipped };
}
