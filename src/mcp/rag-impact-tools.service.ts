import type { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import { blastRadius, tracePath } from '../services/rag/impact/impact.service.ts';
import { affectedTests } from '../services/rag/impact/tests.service.ts';
import { cite, responder } from './respond.util.ts';

const target = {
    symbolId: z.string().optional().describe('From rag_search.'),
    sourceId: z.string().optional().describe('With `path`: every symbol of that file.'),
    path: z.string().optional(),
    key: z.string().optional().describe('A contract key, e.g. `topic:orders` or `http:*:GET /orders/{}`.')
};

export function registerImpactTools(server: McpServer, pool: Pool): void {
    const respond = responder(pool);
    server.registerTool('rag_blast_radius', {
        description: 'What depends on a symbol, file or contract key, across all sources. '
            + 'A `truncatedBy` value means the answer is partial.',
        inputSchema: z.object({ ...target, maxDepth: z.number().int().optional(), maxNodes: z.number().int().optional() })
    }, (args) => respond(async () => {
        const radius = await blastRadius(pool, args, args);
        return { seeds: await cite(radius.seeds), hits: await cite(radius.hits), truncatedBy: radius.truncatedBy };
    }));
    server.registerTool('rag_trace_call_path', {
        description: 'Shortest dependency chain from one symbol down to another. Empty when there is none.',
        inputSchema: z.object({ fromSymbolId: z.string(), toSymbolId: z.string() })
    }, (args) => respond(async () => {
        const trace = await tracePath(pool, args.fromSymbolId, args.toSymbolId);
        return { path: await cite(trace.path), truncatedBy: trace.truncatedBy };
    }));
    server.registerTool('rag_affected_tests', {
        description: 'Tests that reach a symbol, file or contract key, and the coverage of the impacted code '
            + 'according to the coverage reports already in the repository.',
        inputSchema: z.object(target)
    }, (args) => respond(async () => {
        const affected = await affectedTests(pool, args);
        return { tests: await cite(affected.tests), code: await cite(affected.code), truncatedBy: affected.truncatedBy };
    }));
}
