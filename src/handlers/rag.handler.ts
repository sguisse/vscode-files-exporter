import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { Pool } from 'pg';
import type {
    AnalysisOptions, AnalyzerName, ConnectionProfile, EmbeddingEndpoint, McpProfile, SourceRequest
} from '../interfaces/rag/rag.interface';
import { buildAttachedContext, type AttachedContext } from '../services/rag/context.service';
import { scopedId } from '../services/rag/identity.util';
import { git } from '../services/rag/inventory.service';
import { proposeMcpConfig, writeMcpConfig } from '../services/rag/mcp-config.service';
import { readProposals } from '../services/rag/proposals.util';
import { createReadOnlyPool, loadSources } from '../services/rag/query.repository';
import { PgCtlServerController } from '../services/rag/server/pg-ctl-server.controller';
import { findRequest, resolveSources } from '../services/rag/source.service';
import { killSync, runningSyncPid } from '../services/rag/sync-presence.util';
import { removeSource } from '../services/rag/sync.service';
import { localSyncPid, runSyncWorker, SYNC_STOPPED } from '../services/rag/worker.util';
import { findSuggestions } from '../services/rag/retriever/retriever.service';
import type { ModelEndpoint } from '../services/rag/retriever/model.service';
import { createRagStatusBar } from '../views/rag-status-bar';

let extensionContext: vscode.ExtensionContext | undefined;
const mcpDefinitionsChanged = new vscode.EventEmitter<void>();
const ragStateListeners = new Set<() => void>();

/** Instance state for the status bar and dashboard. */
export function onRagStateChanged(listener: () => void): { dispose(): void } {
    ragStateListeners.add(listener);
    return { dispose: () => ragStateListeners.delete(listener) };
}

export function notifyRagChanged(): void {
    ragStateListeners.forEach((listener) => listener());
}

/** PostgreSQL "invalid_catalog_name": the workspace database is only created by the first sync. */
export function isNotIndexed(error: unknown): boolean {
    return (error as { code?: unknown } | null)?.code === '3D000';
}

export function describeError(error: unknown): string {
    if (isNotIndexed(error)) {
        return 'Nothing is indexed for this workspace yet. Run Sync first.';
    }
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('.s.PGSQL') ? `${message} Is the instance running? Start it first.` : message;
}

export function setting(name: string, fallback: string): string {
    const value = vscode.workspace.getConfiguration('filesExporter.rag').get<string>(name, '').trim() || fallback;
    return value.replace(/^~(?=$|\/)/, os.homedir());
}

/** What the RAG tab shows next to Sync. Summaries only improve embeddings, so they need a model for those. */
export function summaryOption(): { enabled: boolean; available: boolean; model: string } {
    return {
        enabled: vscode.workspace.getConfiguration('filesExporter.rag').get<boolean>('summaries', false),
        available: Boolean(setting('embeddingModel', '')),
        model: setting('summaryModel', 'qwen2.5-coder:7b')
    };
}

export async function setSummaries(enabled: boolean): Promise<void> {
    await vscode.workspace.getConfiguration('filesExporter.rag')
        .update('summaries', enabled, vscode.ConfigurationTarget.Global);
}

/** Undefined when no embedding model is chosen: search then stays lexical. */
export function embeddingEndpoint(): EmbeddingEndpoint | undefined {
    const model = setting('embeddingModel', '');
    if (!model) {
        return undefined;
    }
    const summaries = summaryOption();
    return {
        baseUrl: setting('embeddingUrl', 'http://localhost:11434'), model,
        ...(summaries.enabled && { summaryModel: summaries.model })
    };
}

export function createController(): PgCtlServerController {
    const dataDir = setting('dataDir', '~/.vfe-rag/pg19/data');
    return new PgCtlServerController({
        dataDir,
        socketDir: setting('socketDir', '~/.vfe-rag/s'),
        logFile: path.join(path.dirname(dataDir), 'pg.log'),
        pgBinDir: setting('pgBinDir', '') || undefined,
        tcpPort: vscode.workspace.getConfiguration('filesExporter.rag').get<number>('port', 54329)
    });
}

/** One database per repository: worktrees of a repository share it. */
export async function connectionProfile(): Promise<ConnectionProfile> {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!folder) {
        throw new Error('Open a workspace folder first.');
    }
    const gitDir = (await git(folder, ['rev-parse', '--path-format=absolute', '--git-common-dir']))?.trim();
    const identity = fs.realpathSync(gitDir || folder);
    const label = path.basename(path.basename(identity) === '.git' ? path.dirname(identity) : identity);
    return {
        socketDir: setting('socketDir', '~/.vfe-rag/s'),
        databaseName: `rag_${scopedId(label, identity)}`,
        port: await createController().port()
    };
}

export async function withReader<T>(work: (pool: ReturnType<typeof createReadOnlyPool>) => Promise<T>): Promise<T> {
    const pool = createReadOnlyPool(await connectionProfile());
    try {
        return await work(pool);
    } finally {
        await pool.end();
    }
}

export interface RagReferences {
    readonly files: Array<{ path: string; label: string }>;
    /** Why the local model was not used, when it was asked to. */
    readonly note?: string;
}

/**
 * AI Chat references: the deterministic search (step 1), with the picks of a local model first when one
 * is configured (step 2).
 */
export async function findRagReferences(prompt: string, endpoint?: ModelEndpoint): Promise<RagReferences> {
    const { suggestions, note } = await withReader(
        (pool) => findSuggestions(pool, prompt, { model: endpoint, embedding: embeddingEndpoint() }));
    const files = suggestions.map((item) => ({
        path: path.join(item.rootPath, item.relPath),
        label: `${item.sourceId.replace(/_[0-9a-f]{8}$/, '')}: ${item.reason}`
    }));
    return { files, note };
}

export async function buildRagContext(paths: readonly string[]): Promise<AttachedContext> {
    return withReader((pool) => buildAttachedContext(pool, paths));
}

/** Approvals are stored per machine, never in the repository. */
function approvedKey(profile: ConnectionProfile): string {
    return `rag.externalSources.${profile.databaseName}`;
}

function approvedSources(profile: ConnectionProfile): string[] {
    return extensionContext?.globalState.get<string[]>(approvedKey(profile), []) ?? [];
}

async function approve(profile: ConnectionProfile, candidate: string): Promise<boolean> {
    const workspaces = (vscode.workspace.workspaceFolders ?? [])
        .map((folder): SourceRequest => ({ rootPath: folder.uri.fsPath, kind: 'workspace' }));
    const approved = approvedSources(profile);
    const resolved = await resolveSources([
        ...workspaces,
        ...approved.filter((root) => fs.existsSync(root)).map((rootPath): SourceRequest => ({ rootPath, kind: 'external' })),
        { rootPath: candidate, kind: 'external' }
    ]);
    const rootPath = resolved[resolved.length - 1].rootPath;
    const choice = await vscode.window.showWarningMessage(
        `Index "${rootPath}" (read-only) into this workspace's RAG database?`, { modal: true }, 'Index'
    );
    if (choice !== 'Index') {
        return false;
    }
    await extensionContext?.globalState.update(approvedKey(profile), [...approved, rootPath]);
    return true;
}

/** External paths listed by the repository are proposals: each needs approval on this machine. */
async function reviewProposals(profile: ConnectionProfile): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    for (const candidate of folder ? await readProposals(folder) : []) {
        if (approvedSources(profile).includes(candidate)) {
            continue;
        }
        // An unsafe proposal is reported and skipped; it must not block the sync
        try {
            await approve(profile, candidate);
        } catch (error) {
            vscode.window.showWarningMessage(`RAG: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
}

export function profilePath(profile: ConnectionProfile): string {
    return path.join(extensionContext?.globalStorageUri.fsPath ?? '', 'rag', `${profile.databaseName}.json`);
}

function extensionFile(...parts: string[]): string {
    return path.join(extensionContext?.extensionPath ?? '', ...parts);
}

/** Workspace folders, then the external sources approved on this machine. */
function syncSources(profile: ConnectionProfile): SourceRequest[] {
    return [
        ...(vscode.workspace.workspaceFolders ?? []).map(
            (folder): SourceRequest => ({ rootPath: folder.uri.fsPath, kind: 'workspace' })),
        ...approvedSources(profile).filter((root) => fs.existsSync(root)).map(
            (rootPath): SourceRequest => ({ rootPath, kind: 'external' }))
    ];
}

/** What the MCP server reads: no secret, and write triggers only when the user opted in. */
function writeProfile(profile: ConnectionProfile): void {
    const content: McpProfile = {
        ...profile,
        embedding: embeddingEndpoint(),
        sync: {
            allowWriteTriggers: vscode.workspace.getConfiguration('filesExporter.rag').get('allowWriteTriggers', false),
            workerPath: extensionFile('dist', 'rag-parser-worker.js'),
            assetsDir: extensionFile('dist', 'rag'),
            sources: syncSources(profile)
        }
    };
    fs.mkdirSync(path.dirname(profilePath(profile)), { recursive: true });
    fs.writeFileSync(profilePath(profile), JSON.stringify(content));
    mcpDefinitionsChanged.fire();
}

/** Applies a settings or source change to an existing profile. */
async function refreshProfile(): Promise<void> {
    const profile = await connectionProfile();
    if (fs.existsSync(profilePath(profile))) {
        writeProfile(profile);
    }
}

export async function sync(): Promise<void> {
    const profile = await connectionProfile();
    await reviewProposals(profile);
    await indexSources(profile, syncSources(profile));
}

/** Sources the user allowed the compiler indexers to run on, stored on this machine only. */
function analysedKey(profile: ConnectionProfile): string {
    return `rag.analysedSources.${profile.databaseName}`;
}

const TOOL_SETTINGS: Readonly<Record<AnalyzerName, string>> = {
    'scip-typescript': 'scipTypescriptPath', 'scip-python': 'scipPythonPath', 'scip-java': 'scipJavaPath'
};

/** Approval to read a source is not approval to run tools on it: that is asked once per source. */
async function consentedRoots(profile: ConnectionProfile, roots: readonly string[]): Promise<string[]> {
    const granted = [...extensionContext?.globalState.get<string[]>(analysedKey(profile), []) ?? []];
    for (const root of roots.filter((item) => !granted.includes(item))) {
        const choice = await vscode.window.showWarningMessage(
            `Run compiler analysis on "${root}"? Tools installed on this machine analyse a copy of it. For Java they `
            + 'run the Maven or Gradle build of the project, which can run any code it contains. Allow only a '
            + 'project you trust.', { modal: true }, 'Allow'
        );
        if (choice === 'Allow') {
            granted.push(root);
        }
    }
    await extensionContext?.globalState.update(analysedKey(profile), granted);
    return roots.filter((root) => granted.includes(root));
}

/** A sync followed by the compiler indexers (T2), for the sources the user allows. */
export async function analyze(): Promise<void> {
    if (!vscode.workspace.isTrusted) {
        throw new Error('Compiler analysis needs a trusted workspace.');
    }
    const profile = await connectionProfile();
    await reviewProposals(profile);
    const sources = syncSources(profile);
    const consented = await consentedRoots(profile, (await resolveSources(sources)).map((source) => source.rootPath));
    if (consented.length === 0) {
        return;
    }
    const tools = Object.entries(TOOL_SETTINGS)
        .map(([name, key]) => [name, setting(key, '')]).filter(([, file]) => file);
    await indexSources(profile, sources, {
        trusted: true, consented, tools: Object.fromEntries(tools),
        stagingDir: path.join(extensionContext?.globalStorageUri.fsPath ?? '', 'rag-staging')
    });
}

async function indexSources(
    profile: ConnectionProfile, sources: SourceRequest[], analysis?: AnalysisOptions
): Promise<void> {
    const job = {
        ...profile, assetsDir: extensionFile('dist', 'rag'), sources, embedding: embeddingEndpoint(), analysis
    };
    const summaries = await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: analysis ? 'RAG: indexing and analysing sources…' : 'RAG: indexing sources…'
        },
        () => runSyncWorker(extensionFile('dist', 'rag-parser-worker.js'), job)
    ).then(undefined, (error: unknown) => {
        if (error instanceof Error && error.message === SYNC_STOPPED) {
            return null;
        }
        throw error;
    });
    if (!summaries) {
        vscode.window.showInformationMessage('RAG: sync stopped. Sync again to finish indexing.');
        return;
    }
    writeProfile(profile);
    const total = (key: 'files' | 'parsed' | 'errors'): number => summaries.reduce((sum, item) => sum + item[key], 0);
    vscode.window.showInformationMessage(
        `RAG: ${summaries.length} source(s), ${total('files')} files, ${total('parsed')} parsed, ${total('errors')} errors.`
    );
    const failed = summaries.find((item) => item.embeddingError)?.embeddingError;
    if (failed) {
        vscode.window.showWarningMessage(`RAG: indexed without embeddings, search stays lexical. ${failed}`);
    }
    const unsummarised = summaries.find((item) => item.summaryError)?.summaryError;
    if (unsummarised) {
        vscode.window.showWarningMessage(`RAG: ${unsummarised} Sync again to retry.`);
    }
    const gaps = summaries.flatMap((item) => item.analysisGaps ?? []);
    if (gaps.length > 0) {
        vscode.window.showWarningMessage(`RAG: compiler analysis is incomplete. ${gaps.join(' · ')}`);
    }
}

/** The process syncing this workspace's database, whoever started it. */
export async function currentSyncPid(): Promise<number | null> {
    return await withReader(runningSyncPid).catch(() => null) ?? localSyncPid();
}

export async function stopSync(): Promise<string | undefined> {
    const pid = await currentSyncPid();
    if (!pid) {
        return undefined;
    }
    killSync(pid);
    return `Sync stopped (PID ${pid}).`;
}

export async function addSource(): Promise<void> {
    const profile = await connectionProfile();
    const picked = await vscode.window.showOpenDialog({
        canSelectFiles: false, canSelectFolders: true, canSelectMany: false, openLabel: 'Add RAG source'
    });
    if (picked?.[0] && await approve(profile, picked[0].fsPath)) {
        await sync();
    }
}

interface IndexedSource {
    readonly root_path: string;
    readonly schema_name: string;
}

/** Drops the index of one source after confirmation. Files on disk are never touched. */
export async function removeIndexedSource(source: IndexedSource): Promise<void> {
    const profile = await connectionProfile();
    const choice = await vscode.window.showWarningMessage(
        `Drop the index of "${source.root_path}"? No file is deleted.`, { modal: true }, 'Drop Index'
    );
    if (choice !== 'Drop Index') {
        return;
    }
    await dropSourceIndex(profile, source);
    await extensionContext?.globalState.update(
        approvedKey(profile), approvedSources(profile).filter((root) => root !== source.root_path)
    );
    // Adding the source again asks again
    const analysed = extensionContext?.globalState.get<string[]>(analysedKey(profile), []) ?? [];
    await extensionContext?.globalState.update(analysedKey(profile), analysed.filter((root) => root !== source.root_path));
    await refreshProfile();
}

/** Drops one source's index and reads it again. Unlike Remove, its approval is kept. */
export async function rebuildIndexedSource(source: IndexedSource): Promise<void> {
    const profile = await connectionProfile();
    // Dropping first and then failing to sync would leave the source empty
    if (await currentSyncPid()) {
        throw new Error('A sync is running. Stop it, or wait for it to end.');
    }
    const request = await findRequest(syncSources(profile), source.root_path);
    if (!request) {
        throw new Error(`"${source.root_path}" is no longer a workspace folder or an approved external source.`);
    }
    const choice = await vscode.window.showWarningMessage(
        `Rebuild the index of "${source.root_path}"? It is dropped and read again; no file is deleted.`,
        { modal: true }, 'Rebuild Index'
    );
    if (choice !== 'Rebuild Index') {
        return;
    }
    await dropSourceIndex(profile, source);
    await indexSources(profile, [request]);
}

async function dropSourceIndex(profile: ConnectionProfile, source: IndexedSource): Promise<void> {
    const writer = new Pool({ host: profile.socketDir, port: profile.port, database: profile.databaseName, max: 1 });
    try {
        await removeSource(writer, source.schema_name);
    } finally {
        await writer.end();
    }
}

async function removeExternalSource(): Promise<void> {
    const indexed = await withReader((pool) => loadSources(pool));
    const picked = await vscode.window.showQuickPick(
        indexed.map((source) => ({ label: source.root_path, description: source.kind, source })),
        { placeHolder: 'Source to remove from the RAG index (files on disk are not touched)' }
    );
    if (picked) {
        await removeIndexedSource(picked.source);
    }
}

/** Drops this workspace's index after its database name is typed. No file is deleted. */
export async function dropDatabase(): Promise<string | undefined> {
    const { databaseName } = await connectionProfile();
    const typed = await vscode.window.showInputBox({
        title: 'RAG: Drop Database',
        prompt: `Type ${databaseName} to drop the index of this workspace. No file is deleted.`,
        placeHolder: databaseName,
        ignoreFocusOut: true
    });
    if (typed === undefined) {
        return undefined;
    }
    await createController().dropDatabase(databaseName, typed);
    return `Dropped ${databaseName}. Sync builds it again.`;
}

function mcpArguments(profile: ConnectionProfile): string[] {
    return [path.join(extensionContext?.extensionPath ?? '', 'dist', 'rag-mcp-stdio.js'), profilePath(profile)];
}

const PREVIEW_SCHEME = 'vfe-rag-preview';

/** Shows `.mcp.json` as it is and as it would be; writes only after the user confirms. */
async function previewMcpConfig(servers: Record<string, object>): Promise<void> {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!folder) {
        return;
    }
    const proposal = await proposeMcpConfig(folder, servers);
    // The content travels in the query, so both sides are read-only and nothing is saved
    const side = (name: string, content: string): vscode.Uri =>
        vscode.Uri.from({ scheme: PREVIEW_SCHEME, path: `/${name}/.mcp.json`, query: content });
    await vscode.commands.executeCommand('vscode.diff',
        side('current', proposal.current), side('proposed', proposal.proposed), '.mcp.json: current ↔ proposed');
    // Not modal, so that the diff can be read before deciding
    if (await vscode.window.showInformationMessage('Write these changes to .mcp.json?', 'Write') === 'Write') {
        await writeMcpConfig(proposal);
    }
}

export async function copyMcpConfig(): Promise<void> {
    const profile = await connectionProfile();
    const servers = { 'files-exporter-rag': { command: 'node', args: mcpArguments(profile) } };
    await vscode.env.clipboard.writeText(JSON.stringify({ mcpServers: servers }, null, 2));
    // Not awaited: the dashboard button must not stay busy while the message is open
    void vscode.window.showInformationMessage(
        'RAG: MCP server configuration copied. Run "RAG: Sync" once before using it.', 'Write to .mcp.json…'
    ).then((choice) => choice && previewMcpConfig(servers).catch(
        (error: unknown) => vscode.window.showErrorMessage(`RAG: ${describeError(error)}`)));
}

async function showStatus(): Promise<void> {
    const status = await createController().status();
    const megabytes = Math.round(status.dataDirBytes / 1024 / 1024);
    vscode.window.showInformationMessage(
        `RAG instance: ${status.ready ? `running (PID ${status.pid})` : 'stopped'} · ${status.pgVersion} · pgvector `
        + `${status.pgvectorAvailable ? 'available' : 'missing'} · ${megabytes} MB · ${status.activeDatabaseCount} database(s)`
    );
}

export async function initialize(): Promise<void> {
    const controller = createController();
    await controller.initialize();
    await controller.start();
    vscode.window.showInformationMessage('RAG instance initialized and started. Run "RAG: Sync" to index the workspace.');
}

export async function lifecycle(action: 'start' | 'stop' | 'restart'): Promise<void> {
    // Stop and Restart wait for a running sync, which can take minutes
    await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `RAG instance: ${action}, after any running sync…` },
        () => createController()[action]()
    );
    // The MCP server reads the port from the profile; without a workspace there is no profile
    await refreshProfile().catch(() => undefined);
    vscode.window.showInformationMessage(`RAG instance: ${action} done.`);
}

const COMMANDS: Readonly<Record<string, () => Promise<void>>> = {
    initialize,
    start: () => lifecycle('start'),
    stop: () => lifecycle('stop'),
    restart: () => lifecycle('restart'),
    status: showStatus,
    sync,
    analyze,
    addSource,
    removeSource: removeExternalSource,
    copyMcpConfig,
    dropDatabase: async () => {
        const dropped = await dropDatabase();
        if (dropped) {
            vscode.window.showInformationMessage(`RAG: ${dropped}`);
        }
    }
};

function registerMcpProvider(): vscode.Disposable | undefined {
    return vscode.lm?.registerMcpServerDefinitionProvider?.('files-exporter.rag', {
        onDidChangeMcpServerDefinitions: mcpDefinitionsChanged.event,
        provideMcpServerDefinitions: async () => {
            const profile = await connectionProfile().catch(() => null);
            if (!profile || !fs.existsSync(profilePath(profile))) {
                return [];
            }
            return [new vscode.McpStdioServerDefinition(
                'Files Exporter RAG', process.execPath, mcpArguments(profile), { ELECTRON_RUN_AS_NODE: '1' }
            )];
        }
    });
}

export function registerRag(context: vscode.ExtensionContext, openDashboard: () => void): void {
    extensionContext = context;
    context.subscriptions.push(createRagStatusBar(onRagStateChanged));
    context.subscriptions.push(vscode.commands.registerCommand('files-exporter.rag.openDashboard', openDashboard));
    for (const [name, run] of Object.entries(COMMANDS)) {
        context.subscriptions.push(vscode.commands.registerCommand(`files-exporter.rag.${name}`, async () => {
            try {
                await run();
            } catch (error) {
                vscode.window.showErrorMessage(`RAG: ${describeError(error)}`);
            } finally {
                notifyRagChanged();
            }
        }));
    }
    context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(
        PREVIEW_SCHEME, { provideTextDocumentContent: (uri) => uri.query }));
    const provider = registerMcpProvider();
    if (provider) {
        context.subscriptions.push(provider);
    }
    context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
        const shared = ['allowWriteTriggers', 'embeddingModel', 'embeddingUrl', 'summaries', 'summaryModel'];
        if (shared.some((name) => event.affectsConfiguration(`filesExporter.rag.${name}`))) {
            refreshProfile().catch((error: unknown) => {
                vscode.window.showErrorMessage(`RAG: ${error instanceof Error ? error.message : String(error)}`);
            });
        }
    }));
    let dirtyTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleDirty = (): void => {
        if (dirtyTimer) {
            return;
        }
        dirtyTimer = setTimeout(() => {
            dirtyTimer = undefined;
            notifyRagChanged();
        }, 250);
    };
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    watcher.onDidChange(scheduleDirty);
    watcher.onDidCreate(scheduleDirty);
    watcher.onDidDelete(scheduleDirty);
    context.subscriptions.push(watcher, { dispose: () => { if (dirtyTimer) clearTimeout(dirtyTimer); } });
}
