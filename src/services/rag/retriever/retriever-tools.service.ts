import type { Pool } from 'pg';
import type { FileSuggestion } from '../../../interfaces/rag/rag.interface.ts';
import { blastRadius } from '../impact/impact.service.ts';
import { clean, search, symbolSnippet } from '../query.repository.ts';
import { quarantine } from '../redaction.util.ts';

const SNIPPET_CHARS = 3000;

/** Every property is required except those nested inside `files`. */
function tool(name: string, description: string, properties: Record<string, object>): object {
    const parameters = { type: 'object', properties, required: Object.keys(properties) };
    return { type: 'function', function: { name, description, parameters } };
}

const text = { type: 'string' };

export const TOOLS: readonly object[] = [
    tool('search', 'Find symbols by name or content.', { query: text }),
    tool('read_symbol', 'Read the source of a search result.', { symbol: text }),
    tool('dependents', 'List what depends on a search result.', { symbol: text }),
    tool('finish', 'Give the files needed for the task. Use the file values from search results.', {
        files: {
            type: 'array',
            items: { type: 'object', properties: { file: text, reason: text }, required: ['file'] }
        }
    })
];

/**
 * What the model has been shown. It refers to things by short labels, and anything it returns that is
 * not one of these labels is ignored: a model cannot name a path of its own.
 */
export class SeenIndex {
    private readonly symbols = new Map<string, { sourceId: string; symbolId: string }>();
    private readonly files = new Map<string, Omit<FileSuggestion, 'reason'>>();

    public add(item: { sourceId: string; rootPath: string; relPath: string; symbolId: string }): {
        symbol: string;
        file: string;
    } {
        const file = `${item.sourceId.replace(/_[0-9a-f]{8}$/, '')}:${item.relPath}`;
        this.files.set(file, { sourceId: item.sourceId, rootPath: item.rootPath, relPath: item.relPath });
        const symbol = `s${this.symbols.size + 1}`;
        this.symbols.set(symbol, { sourceId: item.sourceId, symbolId: item.symbolId });
        return { symbol, file };
    }

    public symbol(label: unknown): { sourceId: string; symbolId: string } | undefined {
        return this.symbols.get(String(label));
    }

    public pick(requested: unknown, limit: number): FileSuggestion[] {
        const picked = new Map<string, FileSuggestion>();
        for (const item of Array.isArray(requested) ? requested as Array<{ file?: unknown; reason?: unknown }> : []) {
            const file = this.files.get(String(item?.file));
            if (file && picked.size < limit) {
                const reason = clean(typeof item.reason === 'string' ? item.reason : 'chosen by the local model');
                picked.set(String(item.file), { ...file, reason: reason.slice(0, 120) });
            }
        }
        return [...picked.values()];
    }
}

/** Runs one read-only tool call and describes the result to the model. */
export async function runTool(
    pool: Pool,
    seen: SeenIndex,
    call: { readonly name: string; readonly args: Record<string, unknown> }
): Promise<string> {
    if (call.name === 'search') {
        const query = typeof call.args.query === 'string' ? call.args.query : '';
        const hits = await search(pool, { query, limit: 8 });
        return quarantine(JSON.stringify(hits.map((hit) => ({ ...seen.add(hit), name: hit.qualifiedName, kind: hit.kind }))));
    }
    const target = seen.symbol(call.args.symbol);
    if (!target) {
        return 'Unknown symbol. Use a symbol value returned by search.';
    }
    if (call.name === 'read_symbol') {
        const snippet = await symbolSnippet(pool, target.sourceId, target.symbolId);
        return quarantine(snippet?.content.slice(0, SNIPPET_CHARS) ?? '');
    }
    if (call.name === 'dependents') {
        const radius = await blastRadius(pool, { symbolId: target.symbolId }, { maxDepth: 2, maxNodes: 15 });
        return quarantine(JSON.stringify(radius.hits.map((hit) => ({ ...seen.add(hit), name: hit.qualifiedName }))));
    }
    return `There is no tool called "${call.name}".`;
}
