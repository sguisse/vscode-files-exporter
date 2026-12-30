import type { Pool } from 'pg';
import { indexState, isStale } from '../services/rag/freshness.service.ts';
import { quarantine, REDACTION_RULESET_SHA } from '../services/rag/redaction.util.ts';

export interface ToolResponse {
    [key: string]: unknown;
    content: Array<{ type: 'text'; text: string }>;
    isError?: boolean;
}

export type Responder = (produce: () => Promise<object>) => Promise<ToolResponse>;

/** Every tool answer is quarantined repository data; failures are reported, never replaced. */
export function responder(pool: Pool): Responder {
    return async (produce) => {
        try {
            const data = await produce();
            // Read after the tool ran, so that a sync it triggered is already reported
            const answer = { redactionRulesetSha: REDACTION_RULESET_SHA, ...data, indexState: await indexState(pool) };
            return { content: [{ type: 'text', text: quarantine(JSON.stringify(answer, null, 2)) }] };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            return { content: [{ type: 'text', text: `RAG index unavailable: ${message}` }], isError: true };
        }
    };
}

interface Cited {
    readonly sourceId: string;
    readonly rootPath: string;
    readonly relPath: string;
    readonly startLine: number;
    readonly endLine: number;
    readonly contentSha: string;
}

/** Adds a `source:path:start-end` citation and whether the file changed since indexing. */
export async function cite<T extends Cited>(items: readonly T[]): Promise<Array<T & { citation: string; stale: boolean }>> {
    const checked = new Map<string, Promise<boolean>>();
    return Promise.all(items.map(async (item) => {
        const file = `${item.rootPath}\0${item.relPath}`;
        const stale = checked.get(file) ?? isStale(item.rootPath, item.relPath, item.contentSha);
        checked.set(file, stale);
        const citation = `${item.sourceId}:${item.relPath}:${item.startLine}-${item.endLine}`;
        return { ...item, citation, stale: await stale };
    }));
}
