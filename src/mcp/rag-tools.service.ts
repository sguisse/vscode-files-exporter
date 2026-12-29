import { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { checkFreshness, isStale } from '../services/rag/freshness.service.ts';
import { loadModules, loadSources, search, symbolSnippet } from '../services/rag/query.repository.ts';
import { quarantine, REDACTION_RULESET_SHA } from '../services/rag/redaction.util.ts';

const sourcesInput = z.array(z.string()).optional().describe('Source ids from rag_list_sources. Default: all.');

async function respond(produce: () => Promise<object>): Promise<{
    content: Array<{ type: 'text'; text: string }>;
    isError?: boolean;
}> {
    try {
        const data = { redactionRulesetSha: REDACTION_RULESET_SHA, ...await produce() };
        return { content: [{ type: 'text', text: quarantine(JSON.stringify(data, null, 2)) }] };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: 'text', text: `RAG index unavailable: ${message}` }], isError: true };
    }
}

export function createRagMcpServer(pool: Pool): McpServer {
    const server = new McpServer({ name: 'files-exporter-rag', version: '1.0.0' });
    server.registerTool('rag_list_sources', {
        description: 'List the indexed sources and their monorepo modules.',
        inputSchema: z.object({})
    }, () => respond(async () => {
        const modules = await loadModules(pool);
        return {
            sources: (await loadSources(pool)).map((row) => ({
                sourceId: row.source_id,
                rootPath: row.root_path,
                kind: row.kind,
                modules: modules.filter((item) => item.source_id === row.source_id)
                    .map((item) => ({ module: item.module, buildTool: item.build_tool }))
            }))
        };
    }));
    server.registerTool('rag_check_freshness', {
        description: 'Report drift between the index and the files on disk.',
        inputSchema: z.object({ sources: sourcesInput })
    }, (args) => respond(async () => ({ sources: await checkFreshness(pool, args.sources) })));
    registerSearchTools(server, pool);
    return server;
}

function registerSearchTools(server: McpServer, pool: Pool): void {
    server.registerTool('rag_search', {
        description: 'Find symbols and files by name or content. `stale` marks a file changed since indexing.',
        inputSchema: z.object({
            query: z.string(), sources: sourcesInput, module: z.string().optional(), limit: z.number().int().optional()
        })
    }, (args) => respond(async () => {
        const hits = await search(pool, args);
        return {
            hits: await Promise.all(hits.map(async (hit) => ({
                ...hit,
                citation: `${hit.sourceId}:${hit.relPath}:${hit.startLine}-${hit.endLine}`,
                stale: await isStale(hit.rootPath, hit.relPath, hit.contentSha)
            })))
        };
    }));
    server.registerTool('rag_get_code_snippet', {
        description: 'Return the redacted source of a symbol found with rag_search.',
        inputSchema: z.object({ sourceId: z.string(), symbolId: z.string() })
    }, (args) => respond(async () => {
        const snippet = await symbolSnippet(pool, args.sourceId, args.symbolId);
        if (!snippet) {
            return { error: 'Unknown symbol. Run rag_search again.' };
        }
        return {
            ...snippet,
            citation: `${snippet.sourceId}:${snippet.relPath}:${snippet.startLine}-${snippet.endLine}`,
            stale: await isStale(snippet.rootPath, snippet.relPath, snippet.contentSha)
        };
    }));
}
