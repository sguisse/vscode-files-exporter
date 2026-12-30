import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { checkFreshness, type SourceFreshness } from '../services/rag/freshness.service';
import { blastRadius } from '../services/rag/impact/impact.service';
import { clean, loadSources, search, symbolSnippet } from '../services/rag/query.repository';
import {
    addSource, analyze, connectionProfile, copyMcpConfig, createController, currentSyncPid, describeError, dropDatabase,
    embeddingEndpoint, initialize, isNotIndexed, lifecycle, notifyRagChanged, profilePath, rebuildIndexedSource,
    removeIndexedSource, setSummaries, setting, stopSync, summaryOption, sync, withReader
} from './rag.handler';

type Message = Record<string, unknown>;

const FILE_TYPES: Readonly<Record<string, readonly string[]>> = {
    java: ['java'],
    typescript: ['typescript', 'tsx'],
    javascript: ['javascript', 'jsx'],
    python: ['python'],
    document: ['docs', 'config', 'sql', 'iac']
};
const REFERENCE_TYPES: Readonly<Record<string, readonly string[]>> = {
    file: ['file'],
    class: ['class'],
    callable: ['method', 'function', 'constructor'],
    variable: ['variable'],
    interface: ['interface'],
    type: ['type', 'enum', 'record', 'annotation'],
    other: ['config', 'endpoint', 'topic', 'table', 'env', 'route']
};

function filterValues(value: unknown, choices: Readonly<Record<string, readonly string[]>>): readonly string[] | undefined {
    if (value === undefined || value === 'all') return undefined;
    if (typeof value !== 'string' || !Object.hasOwn(choices, value)) {
        throw new Error('Invalid search filter.');
    }
    return choices[value];
}

const ACTIONS: Readonly<Record<string, () => Promise<unknown>>> = {
    initialize,
    start: () => lifecycle('start'),
    stop: () => lifecycle('stop'),
    restart: () => lifecycle('restart'),
    sync,
    analyze,
    stopSync,
    addSource,
    copyMcpConfig,
    dropDatabase,
    browseDataDir,
    testConnection
};

const SOURCE_ACTIONS: Readonly<Record<string, typeof removeIndexedSource>> = {
    removeSource: removeIndexedSource,
    rebuildSource: rebuildIndexedSource
};

async function browseDataDir(): Promise<string | undefined> {
    // The running server keeps the socket, so one started from another folder could not use it
    if ((await createController().status()).running) {
        return 'Stop the instance before changing the data folder.';
    }
    const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Use as RAG data directory'
    });
    if (!picked?.[0]) {
        return undefined;
    }
    await vscode.workspace.getConfiguration('filesExporter.rag')
        .update('dataDir', picked[0].fsPath, vscode.ConfigurationTarget.Global);
    return `Data directory set to ${picked[0].fsPath}.`;
}

async function testConnection(): Promise<string> {
    const started = Date.now();
    return withReader(async (pool) => {
        const version = await pool.query<{ version: string }>('SELECT version()');
        const extensions = await pool.query<{ extname: string }>(
            "SELECT extname FROM pg_extension WHERE extname IN ('vector', 'pg_trgm') ORDER BY 1");
        return `Connected in ${Date.now() - started} ms · ${version.rows[0].version.split(' on ')[0]} · `
            + `extensions: ${extensions.rows.map((row) => row.extname).join(', ') || 'none'}`;
    });
}

async function instanceState(): Promise<object> {
    const dataDir = setting('dataDir', '~/.vfe-rag/pg19/data');
    const initialized = fs.existsSync(path.join(dataDir, '.vfe-rag-dedicated.json'));
    try {
        const controller = createController();
        const login = await controller.tcpLogin();
        // The password itself never reaches the webview
        const jdbc = login && { port: login.port, user: login.user, passwordLength: login.password.length };
        return { ...await controller.status(), jdbc, dataDir, initialized };
    } catch (error) {
        return { error: describeError(error), dataDir, initialized, running: false, ready: false };
    }
}

async function indexState(): Promise<{ database?: string; sources?: SourceFreshness[]; error?: string; mcpReady: boolean }> {
    try {
        const profile = await connectionProfile();
        const mcpReady = fs.existsSync(profilePath(profile));
        try {
            const sources = await withReader((pool) => checkFreshness(pool));
            return { database: profile.databaseName, sources, mcpReady };
        } catch (error) {
            return isNotIndexed(error)
                ? { database: profile.databaseName, sources: [], mcpReady: false }
                : { database: profile.databaseName, error: describeError(error), mcpReady };
        }
    } catch (error) {
        return { error: describeError(error), mcpReady: false };
    }
}

async function dashboardState(): Promise<object> {
    const instance = await instanceState() as { ready?: boolean };
    const index = instance.ready ? await indexState() : { mcpReady: false };
    return { command: 'ragState', instance, index, syncPid: await currentSyncPid(), summaries: summaryOption() };
}

async function openSource(message: Message): Promise<void> {
    const sources = await withReader((pool) => loadSources(pool, [String(message.sourceId)]));
    const root = sources[0]?.root_path;
    const file = root ? path.resolve(root, String(message.relPath)) : '';
    // The webview names a file of an indexed source, nothing else
    if (!root || !file.startsWith(`${root}${path.sep}`)) {
        throw new Error('That file is not part of an indexed source.');
    }
    const line = Math.max(0, Number(message.line) - 1 || 0);
    await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(line, 0, line, 0) });
}

const QUERIES: Readonly<Record<string, (message: Message) => Promise<object>>> = {
    ragSetSummaries: async (message) => {
        await setSummaries(message.enabled === true);
        const text = message.enabled === true ? 'Summaries are on.' : 'Summaries are off.';
        return { command: 'ragNotice', ok: true, message: `${text} Click Sync to apply.` };
    },
    ragSyncStatus: async () => ({ command: 'ragSyncStatus', pid: await currentSyncPid() }),
    ragCopyPassword: async () => {
        const login = await createController().tcpLogin();
        if (!login) {
            throw new Error('There is no database password yet. Restart the instance.');
        }
        await vscode.env.clipboard.writeText(login.password);
        return { command: 'ragNotice', ok: true, message: 'Database password copied to the clipboard.' };
    },
    ragSearch: async (message) => {
        const started = Date.now();
        const query = String(message.query ?? '');
        const languages = filterValues(message.fileType, FILE_TYPES);
        const kinds = filterValues(message.referenceType, REFERENCE_TYPES);
        const hits = await withReader(
            (pool) => search(pool, { query, languages, kinds, limit: 20, embedding: embeddingEndpoint() }));
        return { command: 'ragSearchResults', hits, ms: Date.now() - started, requestId: message.requestId };
    },
    ragSnippet: async (message) => {
        const snippet = await withReader(
            (pool) => symbolSnippet(pool, String(message.sourceId), String(message.symbolId)));
        return { command: 'ragSnippetResult', symbolId: message.symbolId, requestId: message.requestId, snippet };
    },
    ragImpact: async (message) => {
        const radius = await withReader((pool) => blastRadius(pool, { symbolId: String(message.symbolId) }));
        if (message.purpose === 'sort') {
            return { command: 'ragImpactResult', symbolId: message.symbolId, requestId: message.requestId,
                purpose: message.purpose, count: radius.hits.length, truncatedBy: radius.truncatedBy };
        }
        const hits = radius.hits.map((hit) => ({ ...hit, viaKey: clean(hit.viaKey) }));
        return { command: 'ragImpactResult', symbolId: message.symbolId, requestId: message.requestId,
            purpose: message.purpose, hits, truncatedBy: radius.truncatedBy };
    }
};

/** Thin adapter between the RAG tab and the same functions the commands use. */
export class RagPanelHandler {
    public constructor(private readonly post: (message: object) => void) {}

    public async handleMessage(message: Message): Promise<void> {
        const command = String(message.command);
        try {
            if (command === 'ragRefresh') {
                this.post(await dashboardState());
            } else if (command === 'ragAction') {
                await this.runAction(message);
            } else if (command === 'ragOpen') {
                await openSource(message);
            } else if (Object.hasOwn(QUERIES, command)) {
                this.post(await QUERIES[command](message));
            }
        } catch (error) {
            this.post({ command: 'ragNotice', ok: false, message: describeError(error),
                operation: command, requestId: message.requestId, symbolId: message.symbolId, purpose: message.purpose });
        }
    }

    private async runAction(message: Message): Promise<void> {
        const action = String(message.action);
        try {
            if (Object.hasOwn(SOURCE_ACTIONS, action)) {
                const sources = await withReader((pool) => loadSources(pool, [String(message.sourceId)]));
                if (sources[0]) {
                    await SOURCE_ACTIONS[action](sources[0]);
                }
            } else if (Object.hasOwn(ACTIONS, action)) {
                const result = await ACTIONS[action]();
                if (typeof result === 'string') {
                    this.post({ command: 'ragNotice', ok: true, message: result });
                }
            }
        } catch (error) {
            this.post({ command: 'ragNotice', ok: false, message: describeError(error) });
        } finally {
            notifyRagChanged();
            this.post(await dashboardState());
            this.post({ command: 'ragActionDone', action });
        }
    }
}
