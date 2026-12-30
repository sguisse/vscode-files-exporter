import { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { checkFreshness } from '../services/rag/freshness.service.ts';
import { loadModules, loadSources, search, symbolSnippet } from '../services/rag/query.repository.ts';
import { readProfile, registerRuleTools, registerSyncTool } from './rag-admin-tools.service.ts';
import { registerImpactTools } from './rag-impact-tools.service.ts';
import { cite, responder } from './respond.util.ts';

const sourcesInput = z.array(z.string()).optional().describe('Source ids from rag_list_sources. Default: all.');

export function createRagMcpServer(pool: Pool, profilePath: string): McpServer {
    const server = new McpServer({ name: 'files-exporter-rag', version: '1.0.0' });
    const respond = responder(pool);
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
    registerSearchTools(server, pool, profilePath);
    registerImpactTools(server, pool);
    registerRuleTools(server, pool);
    if (readProfile(profilePath).sync?.allowWriteTriggers) {
        registerSyncTool(server, pool, profilePath);
    }
    return server;
}

function registerSearchTools(server: McpServer, pool: Pool, profilePath: string): void {
    const respond = responder(pool);
    server.registerTool('rag_search', {
        description: 'Find symbols and files by name or content. `stale` marks a file changed since indexing.',
        inputSchema: z.object({
            query: z.string(), sources: sourcesInput, module: z.string().optional(), limit: z.number().int().optional()
        })
    }, (args) => respond(async () => {
        // The endpoint comes from the profile only: a tool argument can never set it
        const hits = await search(pool, { ...args, embedding: readProfile(profilePath).embedding });
        return { hits: await cite(hits) };
    }));
    server.registerTool('rag_get_code_snippet', {
        description: 'Return the redacted source of a symbol found with rag_search.',
        inputSchema: z.object({ sourceId: z.string(), symbolId: z.string() })
    }, (args) => respond(async () => {
        const snippet = await symbolSnippet(pool, args.sourceId, args.symbolId);
        if (!snippet) {
            return { error: 'Unknown symbol. Run rag_search again.' };
        }
        return (await cite([snippet]))[0];
    }));
}
