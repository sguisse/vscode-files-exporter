import { readFileSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import type { McpServer } from '@modelcontextprotocol/server';
import type { Pool } from 'pg';
import * as z from 'zod';
import type { McpProfile, SyncSummary } from '../interfaces/rag/rag.interface.ts';
import { loadSources } from '../services/rag/query.repository.ts';
import { checkArchRules } from '../services/rag/rules/arch-rules.service.ts';
import { runSyncWorker } from '../services/rag/worker.util.ts';
import { cite, responder } from './respond.util.ts';

export function readProfile(path: string): McpProfile {
    return JSON.parse(readFileSync(path, 'utf8')) as McpProfile;
}

export function registerRuleTools(server: McpServer, pool: Pool): void {
    const respond = responder(pool);
    server.registerTool('rag_query_arch_rules', {
        description: 'Check the architecture rules of `.rag/arch-rules.yaml` against the index.',
        inputSchema: z.object({ rules: z.array(z.string()).optional().describe('Rule ids. Default: all.') })
    }, (args) => respond(async () => {
        const { rules } = await checkArchRules(pool, args.rules);
        return {
            rules: await Promise.all(rules.map(async (rule) => ({
                ...rule,
                violations: await Promise.all(rule.violations.map(async (item) => ({
                    from: (await cite([item.from]))[0],
                    to: item.to ? (await cite([item.to]))[0] : null,
                    key: item.key
                })))
            })))
        };
    }));
}

/** Re-reads the profile, so that disabling the setting applies at once. */
async function sync(pool: Pool, profilePath: string): Promise<SyncSummary[]> {
    const { socketDir, port, databaseName, embedding, sync: options } = readProfile(profilePath);
    if (!options?.allowWriteTriggers) {
        throw new Error('Write triggers are disabled.');
    }
    // A source removed since the profile was written must not come back
    const indexed = new Set((await loadSources(pool)).map((source) => source.root_path));
    const sources = [];
    for (const source of options.sources) {
        if (indexed.has(await realpath(source.rootPath).catch(() => ''))) {
            sources.push(source);
        }
    }
    return runSyncWorker(pathToFileURL(options.workerPath), {
        socketDir, port, databaseName, assetsDir: options.assetsDir, sources, embedding
    });
}

/** Registered only when the user opted in. It cannot add a source or manage the instance. */
export function registerSyncTool(server: McpServer, pool: Pool, profilePath: string): void {
    let running: Promise<SyncSummary[]> | null = null;
    const respond = responder(pool);
    server.registerTool('rag_trigger_sync', {
        description: 'Re-index the sources already in the index. Only changed files are parsed.',
        inputSchema: z.object({})
    }, () => respond(async () => {
        // One sync at a time: concurrent calls share the running one
        running ??= sync(pool, profilePath).finally(() => {
            running = null;
        });
        return { sources: await running };
    }));
}
