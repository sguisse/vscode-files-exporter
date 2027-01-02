import { postTerminalLog } from '../services/output-log.service';
import { HistoryCommandHandler } from './history.handler';
import { ExportHandler } from './export.handler';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
import { HistoryService } from '../services/history.service';
import { ConfigService } from '../services/config.service';
import { ExportOrchestratorService } from '../services/export-orchestrator.service';
import { ExtensionState } from '../interfaces/export.interface';
import { ProcessRunnerService } from '../services/process-runner.service';
import { GitService } from '../services/git.service';
import { FileSystemService } from '../services/file-system.service';
import { PathResolverService } from '../services/path-resolver.service';
import { NotebookService, NotebookSyncEvent } from '../services/notebook.service';
import { HeadlessExportService } from '../services/headless-export.service';
import { AiChatHandler } from './ai-chat.handler';

export class MessageRouter {
    private exportHandler!: ExportHandler;
    private historyCommandHandler!: HistoryCommandHandler;
    private headlessExportService!: HeadlessExportService;
    private gitService = new GitService();
    private fileSystemService = new FileSystemService();
    private notebookOperation?: AbortController;
    private checkingNotebookChrome = false;
    private cachedImportTreeRoot: any = null;
    private cachedImportExtTreeRoot: any = null;
    private listedExportReports = new Map<string, string>();

    constructor(
        private panel: vscode.WebviewPanel,
        private historyService: HistoryService,
        private configService: ConfigService,
        private orchestrator: ExportOrchestratorService,
        private state: ExtensionState,
        private processRunner: ProcessRunnerService,
        private notebookService?: NotebookService,
        private aiChatHandler?: AiChatHandler
    ) {
        this.exportHandler = new ExportHandler(this.panel, this.orchestrator, this.historyService, this.configService);
        this.historyCommandHandler = new HistoryCommandHandler(this.panel, this.historyService, this.configService);
        this.headlessExportService = new HeadlessExportService(this.configService, this.processRunner);
    }

    public async handleMessage(message: any) {
        if (this.aiChatHandler && typeof message?.command === 'string' && message.command.startsWith('aiChat')) {
            const handled = await this.aiChatHandler.handleMessage(message);
            if (handled) {
                return;
            }
        }
        switch (message.command) {
            case 'checkPaths': await this.handleCheckPaths(message); break;
            case 'checkOverrideStatus': await this.handleCheckOverrideStatus(message); break;
            case 'resolveIconPreview': await this.handleResolveIconPreview(message); break;
            case 'exportStandaloneBundle': await this.handleExportStandaloneBundle(message); break;
            case 'exportStandaloneImportBundle': await this.handleExportStandaloneImportBundle(message); break;
            case 'listWorkspaceToggles': await this.handleListWorkspaceToggles(); break;
            case 'toggleWorkspaceConfig': await this.handleToggleWorkspaceConfig(message); break;
            case 'loadPluginSettings': await this.handleLoadPluginSettings(false); break;
            case 'savePluginSettings': await this.handleSavePluginSettings(message); break;
            case 'openExtensionSettings':
                await vscode.commands.executeCommand('workbench.action.openSettings', 'filesExporter');
                break;
            case 'loadGitignorePatterns': await this.handleLoadGitignorePatterns(message); break;
            case 'listExportReports': await this.handleListExportReports(message); break;
            case 'removeExportReport': await this.handleRemoveExportReport(message); break;
            case 'loadExportReport': await this.handleLoadExportReport(message); break;
            case 'loadImportTreeChildren': await this.handleLoadImportTreeChildren(message); break;
            case 'extractExportReport': await this.handleExtractExportReport(message); break;
            case 'syncPaths': this.state.selectedPaths = message.paths || []; break;
            case 'updateHistoryViewMode':
                const activeRepo = this.configService.getRepoName();
                await this.historyService.setHistoryViewMode(message.mode, activeRepo);
                break;
            case 'updateBlocLayout':
                await this.handleUpdateBlocLayout(message);
                break;
            case 'copySourceFilesToClipboard':
                await this.handleCopySourceFilesToClipboard(message);
                break;
            case 'copySourceFilesAsYaml':
                await this.handleCopySourceFilesAsYaml(message);
                break;
            case 'runExport': {
                const change = await this.exportHandler.handleRunExport(message);
                const synced = await this.autoSyncNotebook(message.data);
                if (change && !synced) {
                    const choice = await vscode.window.showWarningMessage(
                        `The number of TXT files changed from ${change.previousTxtCount} to ${change.currentTxtCount}. Please review your Gemini Notebook configuration.`,
                        { modal: true },
                        { title: 'Open Notebook' },
                        { title: 'Cancel', isCloseAffordance: true }
                    );
                    if (choice?.title === 'Open Notebook') {
                        await this.handleOpenNotebook(message.data);
                    }
                }
                break;
            }
            case 'killExport': this.exportHandler.handleKillExport(); break;
            case 'openPathAtCursor':
                await this.handleOpenPathAtCursor(message);
                break;
            case 'revealSourcePathAtCursor':
                await this.handleRevealSourcePathAtCursor(message);
                break;
            case 'duplicateHistory': await this.historyCommandHandler.handleDuplicateHistory(message); break;
            case 'addNewConfigProfile': await this.historyCommandHandler.handleAddNewConfigProfile(message); break;
            case 'toggleFreezeHistory':
                if (message.id) {
                    const modifiedHistory = await this.historyService.toggleFreeze(message.id, message.frozen);
                    this.panel.webview.postMessage({ command: 'updateHistory', history: modifiedHistory, selectedId: message.id, skipFieldSync: true });
                }
                break;
            case 'openHistoryInVSCode': await this.handleOpenHistoryInVSCode(); break;
            case 'revealHistoryInOS': await this.handleRevealHistory(); break;
            case 'applyFileFilter': await this.handleApplyFileFilter(message); break;
            case 'editHistoryName': await this.handleEditHistoryName(message); break;
            case 'clearHistory': await this.handleClearHistory(message); break;
            case 'clearPaths': this.state.selectedPaths = []; break;
            case 'addOpenFiles': await this.handleAddOpenFiles(message); break;
            case 'addGitDiffFiles': await this.handleAddGitDiffFiles(message); break;
            case 'copyLatestExportedFiles': await this.handleCopyLatestExportedFiles(message); break;
            case 'clearDestDirectory': await this.handleClearDestDirectory(message); break;
            case 'openFile':
                try {
                    const doc = await vscode.workspace.openTextDocument(message.path);
                    await vscode.window.showTextDocument(doc);
                } catch (err: any) { vscode.window.showErrorMessage(`Opening failed: ${err.message}`); }
                break;
            case 'openLocalFile':
                if (typeof message.path === 'string' && fs.existsSync(message.path)) {
                    const fileUri = vscode.Uri.file(message.path);
                    await vscode.commands.executeCommand('revealInExplorer', fileUri).then(undefined, () => {});
                    await vscode.commands.executeCommand('vscode.open', fileUri);
                } else {
                    vscode.window.showErrorMessage(`File not found: ${message.path}`);
                }
                break;
            case 'openFinder':
                if (message.path) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(message.path));
                break;
            case 'openNotebook':
                await this.handleOpenNotebook(message.data);
                break;
            case 'simulateNotebookSync':
            case 'runExportWithNotebookSync': {
                if (this.notebookOperation) {
                    vscode.window.showWarningMessage('Another Notebook operation is already running.');
                    break;
                }
                const controller = new AbortController();
                this.notebookOperation = controller;
                try {
                    if (message.command === 'simulateNotebookSync') {
                        await this.handleSimulateNotebookSync(message, controller.signal);
                    } else {
                        await this.handleRunExportWithNotebookSync(message, controller.signal);
                    }
                } catch (err: any) {
                    if (message.command === 'simulateNotebookSync') {
                        this.panel.webview.postMessage({ command: 'notebookSimulationResult', error: `Notebook simulation failed: ${err.message}` });
                    } else {
                        this.panel.webview.postMessage({ command: 'notebookSyncEvent', type: 'error', message: `Notebook sync failed: ${err.message}` });
                    }
                    this.panel.webview.postMessage({ command: 'exportFinished' });
                } finally {
                    if (this.notebookOperation === controller) this.notebookOperation = undefined;
                    this.panel.webview.postMessage({ command: 'notebookSyncEvent', type: 'finished' });
                }
                break;
            }
            case 'stopNotebookSync':
                this.notebookOperation?.abort();
                this.notebookService?.abort();
                this.exportHandler.handleKillExport();
                break;
            case 'clearNotebookChromeSession':
                await this.handleClearNotebookChromeSession();
                break;
            case 'exportNotebookAutonomousScript':
                await this.handleExportNotebookAutonomousScript(message);
                break;
            case 'openBrowserTab':
                if (message.openInVSCode === false) {
                    try {
                        await vscode.env.openExternal(vscode.Uri.parse(message.url));
                    } catch (err: any) {
                        vscode.window.showErrorMessage(`Failed to launch external user browser session: ${err.message}`);
                    }

                } else {
                    await this.handleOpenBrowserTab(message.url);
                }
                break;
            case 'showNotification':
                if (message.type === 'info') vscode.window.showInformationMessage(message.text);
                else if (message.type === 'error') vscode.window.showErrorMessage(message.text);
                else if (message.type === 'warn') vscode.window.showWarningMessage(message.text);
                break;
            case 'richNotificationCallback':
                if (message.actionCommand === 'open_report_file' && message.data?.path) {
                    vscode.workspace.openTextDocument(message.data.path).then(
                        doc => vscode.window.showTextDocument(doc, vscode.ViewColumn.Active),
                        err => vscode.window.showErrorMessage(`Failed to open report file: ${err.message}`)
                    );
                }
                break;
            case 'simulateFilters':
                await this.orchestrator.simulateFilters(message);
                break;
            case 'revealInExplorer':
                if (message.path) {
                    await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(message.path));
                }
                break;
            case 'revealDestinationInExplorer': {
                const resolved = PathResolverService.resolvePath(message.path, this.configService.getWorkspaceRootPath());
                const uri = vscode.Uri.file(resolved.resolvedPath);
                if (!resolved.rawPath || !this.fileSystemService.isDirectory(resolved.resolvedPath)) {
                    vscode.window.showWarningMessage(`Destination directory does not exist: ${message.path}`);
                } else if (!vscode.workspace.getWorkspaceFolder(uri)) {
                    vscode.window.showWarningMessage('Destination directory is not in an open VS Code workspace.');
                } else {
                    await vscode.commands.executeCommand('revealInExplorer', uri);
                }
                break;
            }
            case 'revealInWorkspaceOrFinder':
                if (message.path) await this.handleRevealInWorkspaceOrFinder(message.path);
                break;
            case 'analyzeErrorStack':
                await this.handleAnalyzeErrorStack(message);
                break;
            case 'killErrorAnalysis':
                this.handleKillErrorAnalysis();
                break;
        }
    }

    private async handleClearNotebookChromeSession(): Promise<void> {
        if (this.checkingNotebookChrome) return;
        this.checkingNotebookChrome = true;
        try {
            if (!this.notebookService) throw new Error('Notebook service is unavailable.');
            const session = await this.notebookService.findChromeSession();
            if (!session) {
                vscode.window.showInformationMessage('No automated Chrome session was detected for the Notebook profile. If a browser is starting, wait and check again before syncing.');
                return;
            }
            const choice = await vscode.window.showWarningMessage(
                'Stop the Chrome session using the Notebook profile?',
                {
                    modal: true,
                    detail: `PID: ${session.pid}\nMode: ${session.headless ? 'Headless' : 'Visible'}\nStarted: ${session.started}\nProfile: ${session.profile}\n\nThis automated Chrome process may belong to another application or window. Stopping it can interrupt a sync and leave Notebook changes partially applied.${process.platform === 'win32' ? ' Windows terminates the process immediately.' : ''}`
                },
                'Stop Chrome session'
            );
            if (choice !== 'Stop Chrome session') return;
            const stopped = await this.notebookService.terminateChromeSession(session);
            vscode.window.showInformationMessage(stopped
                ? `Chrome session ${session.pid} stopped. You can try the Notebook sync again.`
                : 'The Chrome session ended before it could be stopped.');
        } catch (err) {
            vscode.window.showErrorMessage(`Could not clear the Notebook Chrome session: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            this.checkingNotebookChrome = false;
            this.panel.webview.postMessage({ command: 'notebookChromeSessionCheckFinished' });
        }
    }

    private async handleUpdateBlocLayout(message: any) {
        if (!message.id || !message.blocLayout || typeof message.blocLayout !== 'object') {
            return;
        }
        const activeRepo = this.configService.getRepoName();
        await this.historyService.updateBlocLayout(message.id, message.blocLayout, activeRepo);
    }

    private async handleCopySourceFilesToClipboard(message: any) {
        const rawPaths: string[] = Array.isArray(message.paths) ? message.paths : [];
        if (rawPaths.length === 0) {
            vscode.window.showWarningMessage('No files defined in Source Paths.');
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const seenFiles = new Set<string>();
        const absoluteFilePaths: string[] = [];
        let totalSizeBytes = 0;

        for (const rawPath of rawPaths) {
            const info = PathResolverService.resolvePath(rawPath, wsPath);
            if (!info.rawPath || !fs.existsSync(info.resolvedPath)) {
                continue;
            }
            try {
                const stat = fs.statSync(info.resolvedPath);
                if (!stat.isFile()) {
                    continue;
                }
                const canonical = path.resolve(info.resolvedPath);
                if (!seenFiles.has(canonical)) {
                    seenFiles.add(canonical);
                    absoluteFilePaths.push(canonical);
                    totalSizeBytes += stat.size;
                }
            } catch {
                // Skip unreadable paths
            }
        }

        if (absoluteFilePaths.length === 0) {
            vscode.window.showWarningMessage('No direct file paths found in Source Paths (folders are skipped).');
            return;
        }

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Copying files to clipboard...',
            cancellable: false
        }, async () => {
            try {
                const FIVE_MEGABYTES = 5 * 1024 * 1024;
                if (absoluteFilePaths.length > 50 || totalSizeBytes > FIVE_MEGABYTES) {
                    const formattedSize = totalSizeBytes >= 1024 * 1024
                        ? `${(totalSizeBytes / (1024 * 1024)).toFixed(2)} MB`
                        : `${(totalSizeBytes / 1024).toFixed(2)} KB`;

                    const confirmation = await vscode.window.showWarningMessage(
                        `⚠️ Large Clipboard Payload Warning\n\nYou are attempting to copy ${absoluteFilePaths.length} files totaling ${formattedSize} directly into your OS clipboard. Large copy transfers can occasionally cause micro-stuttering. Do you want to continue?`,
                        { modal: true },
                        'Copy Anyway'
                    );

                    if (confirmation !== 'Copy Anyway') {
                        return;
                    }
                }

                const timeoutMs = this.configService.getConfiguration().get<number>('copyFilesToClipboardTimeout') ?? 10000;
                await this.processRunner.copyFilesToClipboard(absoluteFilePaths, timeoutMs);
                vscode.window.showInformationMessage(`📋 Successfully copied ${absoluteFilePaths.length} file(s) to the OS clipboard cache.`);
            } catch (err: any) {
                vscode.window.showErrorMessage(`Clipboard pipeline error: ${err.message}`);
            }
        });
    }

    private async handleCopySourceFilesAsYaml(message: any) {
        const rawPaths: string[] = Array.isArray(message.paths) ? message.paths : [];
        if (rawPaths.length === 0) {
            vscode.window.showWarningMessage('No files defined in Source Paths.');
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const seenFiles = new Set<string>();
        const absoluteFilePaths: string[] = [];

        for (const rawPath of rawPaths) {
            const info = PathResolverService.resolvePath(rawPath, wsPath);
            if (!info.rawPath || !fs.existsSync(info.resolvedPath)) {
                continue;
            }
            try {
                const stat = fs.statSync(info.resolvedPath);
                if (!stat.isFile()) {
                    continue;
                }
                const canonical = path.resolve(info.resolvedPath);
                if (!seenFiles.has(canonical)) {
                    seenFiles.add(canonical);
                    absoluteFilePaths.push(canonical);
                }
            } catch {
                // Skip unreadable paths
            }
        }

        if (absoluteFilePaths.length === 0) {
            vscode.window.showWarningMessage('No direct file paths found in Source Paths (folders are skipped).');
            return;
        }

        await this.headlessExportService.exportPaths(absoluteFilePaths, {
            primaryUri: vscode.Uri.file(absoluteFilePaths[0]),
            scriptPath: this.orchestrator.getPythonScriptPath(),
            panel: this.panel,
            formatOverride: 'yaml'
        });
    }

    private async handleRevealInWorkspaceOrFinder(targetPath: string) {
        const uri = vscode.Uri.file(targetPath);
        if (!fs.existsSync(targetPath)) {
            vscode.window.showErrorMessage(`Path not found: ${targetPath}`);
            return;
        }

        if (vscode.workspace.getWorkspaceFolder(uri)) {
            await vscode.commands.executeCommand('revealInExplorer', uri);
        } else {
            await vscode.commands.executeCommand('revealFileInOS', uri);
        }
    }

    private async autoSyncNotebook(formData: any, live?: (event: Record<string, unknown>) => void): Promise<boolean> {
        if (!live && (!formData?.notebook || !formData?.notebookAutoSync)) return false;
        const notebookId = typeof formData?.notebookId === 'string' ? formData.notebookId.trim() : '';
        const lastExport = this.orchestrator.lastExport;
        if (!lastExport) {
            live?.({ type: 'stopped', message: 'The export did not complete, so the notebook was not changed.' });
            return false;
        }
        if (!notebookId || !this.notebookService) {
            if (live) {
                live({ type: 'error', message: 'Enter a valid Notebook ID.' });
            } else {
                vscode.window.showWarningMessage('Notebook Auto Sync skipped: enter a valid Notebook ID.');
            }
            return false;
        }
        const sync = (onEvent: (event: NotebookSyncEvent) => void) => this.notebookService!.replaceSources(
            notebookId, lastExport.directory, 'txt', lastExport.baseFilename,
            onEvent,
            !!formData?.notebookAutoSyncHeadless
        );
        try {
            const result = live
                ? await sync((event) => live({ ...event }))
                : await this.syncWithProgressNotification(sync);
            postTerminalLog(this.panel, `\n📓 Notebook synced: ${result.removedFiles.length} source(s) removed, ${result.addedFiles.length} added.\nReport: ${result.reportPath}\n`);
            if (live) {
                live({ type: 'done', removed: result.removedFiles.length, added: result.addedFiles.length, reportPath: result.reportPath });
                return true;
            }
            const choice = await vscode.window.showInformationMessage(
                `Notebook synced: ${result.removedFiles.length} removed, ${result.addedFiles.length} added.`,
                'Open Report'
            );
            if (choice === 'Open Report') {
                await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(result.reportPath));
            }
            return true;
        } catch (err: any) {
            const stopped = /Stopped by user/.test(err.message);
            postTerminalLog(this.panel, `\n❌ Notebook sync ${stopped ? 'stopped' : 'failed'}: ${err.message}\n`);
            if (live) {
                live({ type: stopped ? 'stopped' : 'error', message: stopped ? 'Stopped by user. Notebook sources may have been partially updated.' : err.message });
            } else if (stopped) {
                vscode.window.showWarningMessage('Notebook sync stopped. Notebook sources may have been partially updated.');
            } else {
                vscode.window.showErrorMessage(`Notebook sync failed: ${err.message}`);
            }
            return false;
        }
    }

    // VS Code fixes the label of a progress notification's stop button to "Cancel".
    private syncWithProgressNotification<T>(sync: (onEvent: (event: NotebookSyncEvent) => void) => Promise<T>) {
        return vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Syncing export with Gemini Notebook', cancellable: true },
            async (progress, token) => {
                const startedAt = Date.now();
                let removed = 0, removeTotal = 0, added = 0, addTotal = 0, percent = 0;
                const report = () => {
                    // The sync creates its abort controller late, so a cancel is re-sent until the sync ends.
                    if (token.isCancellationRequested) this.notebookService?.abort();
                    const total = removeTotal + addTotal;
                    const next = total ? ((removed + added) / total) * 100 : 0;
                    const elapsed = new Date(Date.now() - startedAt).toISOString().slice(14, 19);
                    progress.report({ increment: next - percent, message: `Removal ${removed}/${removeTotal} · Add ${added}/${addTotal} · ${elapsed}` });
                    percent = next;
                };
                token.onCancellationRequested(report);
                report();
                const timer = setInterval(report, 1000);
                try {
                    return await sync((event) => {
                        if (event.type === 'plan') {
                            removeTotal = event.remove?.length ?? 0;
                            addTotal = event.upload?.length ?? 0;
                        } else if (event.type === 'removed') {
                            removed++;
                        } else {
                            added++;
                        }
                        report();
                    });
                } finally {
                    clearInterval(timer);
                }
            }
        );
    }

    private async handleRunExportWithNotebookSync(message: any, signal: AbortSignal) {
        const live = (event: Record<string, unknown>) =>
            this.panel.webview.postMessage({ command: 'notebookSyncEvent', ...event });
        live({ type: 'status', text: 'Exporting files...' });
        try {
            await this.exportHandler.handleRunExport(message, signal);
        } catch (err: any) {
            live({ type: signal.aborted ? 'stopped' : 'error', message: signal.aborted ? 'Stopped by user.' : `Export failed: ${err.message}` });
            this.panel.webview.postMessage({ command: 'exportFinished' });
            return;
        }
        if (signal.aborted) {
            live({ type: 'stopped', message: 'Stopped by user. The notebook was not changed.' });
            return;
        }
        await this.autoSyncNotebook(message.data, live);
    }

    private async handleExportNotebookAutonomousScript(message: any) {
        const formData = message.data || {};
        const notebookId = typeof formData.notebookId === 'string' ? formData.notebookId.trim() : '';
        if (!notebookId || !this.notebookService) {
            vscode.window.showWarningMessage('Enter a valid Notebook ID before exporting the sync script.');
            return;
        }
        const workspaceRoot = this.configService.getWorkspaceRootPath();
        try {
            const outputDir = PathResolverService.resolvePath(formData.destDir, workspaceRoot).resolvedPath;
            const baseFilename = formData.baseFilename?.trim() || (workspaceRoot ? path.basename(workspaceRoot) : 'export');
            const match = await this.orchestrator.checkOverrideTarget(formData);
            const sourceDir = match?.folderName ? path.join(outputDir, match.folderName) : outputDir;
            const zipPath = await this.notebookService.createAutonomousBundle({
                notebookId,
                sourceDir,
                filenameRoot: baseFilename,
                ext: 'txt',
                outputDir,
                headless: !!formData.notebookAutoSyncHeadless,
            });
            const choice = await vscode.window.showInformationMessage(
                `Notebook sync script exported: ${zipPath}`,
                'Reveal in OS'
            );
            if (choice === 'Reveal in OS') {
                await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(zipPath));
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to export notebook sync script: ${err.message}`);
        }
    }

    private async handleSimulateNotebookSync(message: any, signal: AbortSignal) {
        const formData = message.data || {};
        const notebookId = typeof formData.notebookId === 'string' ? formData.notebookId.trim() : '';
        let notebookUrl: string | undefined;
        let baseUrl = '';
        let urlError: string | undefined;
        try {
            baseUrl = this.notebookService?.getConfiguredBaseUrl() ?? '';
            notebookUrl = this.notebookService?.getNotebookUrl(notebookId);
        } catch (err: any) {
            urlError = err?.message ?? String(err);
        }
        postTerminalLog(
            this.panel,
            `\n📓 [Notebook Simulation] notebookId="${notebookId}" baseUrl="${baseUrl}" url="${notebookUrl ?? 'n/a'}"` +
            (urlError ? ` error="${urlError}"` : '') + '\n'
        );
        const post = (payload: Record<string, unknown>) =>
            this.panel.webview.postMessage({ command: 'notebookSimulationResult', notebookId, notebookUrl, ...payload });

        if (!notebookUrl || !this.notebookService) {
            post({ error: 'Enter a valid Notebook ID and Notebook Base URL before running the simulation.' });
            this.panel.webview.postMessage({ command: 'exportFinished' });
            return;
        }

        post({ stage: 'export' });
        try {
            await this.exportHandler.handleRunExport({ ...message, data: { ...formData, notebookAutoSync: false } }, signal);
        } catch (err: any) {
            post(signal.aborted ? { stage: 'stopped' } : { error: `Notebook simulation export failed: ${err.message}` });
            this.panel.webview.postMessage({ command: 'exportFinished' });
            return;
        }
        if (signal.aborted) {
            post({ stage: 'stopped' });
            return;
        }
        const lastExport = this.orchestrator.lastExport;
        if (!lastExport) {
            post({ error: 'The export failed or was cancelled: no new files to compare.' });
            return;
        }

        let filesToPush: string[];
        try {
            filesToPush = this.notebookService.listFilesToPush(lastExport.directory, 'txt', lastExport.baseFilename).map(f => path.basename(f));
        } catch (err: any) {
            post({ error: err.message });
            return;
        }
        post({ stage: 'notebook', filesToPush, exportDir: lastExport.directory, filenameRoot: lastExport.baseFilename });

        try {
            const sourcesToDelete = await this.notebookService.listSourcesToDelete(
                notebookId,
                lastExport.baseFilename,
                'txt',
                undefined,
                !!formData.notebookAutoSyncHeadless
            );
            post({
                stage: 'done',
                exportDir: lastExport.directory,
                filenameRoot: lastExport.baseFilename,
                filesToPush,
                sourcesToDelete
            });
        } catch (err: any) {
            post(signal.aborted
                ? { stage: 'stopped' }
                : { error: `Unable to read the notebook: ${err.message}`, filesToPush, exportDir: lastExport.directory, filenameRoot: lastExport.baseFilename });
        }
    }

    private async handleOpenNotebook(formData: any) {
        const notebookId = typeof formData?.notebookId === 'string' ? formData.notebookId.trim() : '';
        if (!notebookId || notebookId === '.' || notebookId === '..') {
            vscode.window.showWarningMessage('Enter a valid Notebook ID.');
            return;
        }

        const baseUrl = this.configService.getConfiguration().get<string>(
            'notebookBaseUrl', '[https://notebook.google.com/notebook/](https://notebook.google.com/notebook/)'
        );
        try {
            const url = new URL(baseUrl);
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
                throw new Error('Notebook Base URL must be an HTTP(S) URL without credentials, query, or fragment.');
            }
            url.pathname = `${url.pathname.replace(/\/+$/, '')}/${encodeURIComponent(notebookId)}`;
            try {
                const match = formData.stdoutMode ? null : await this.orchestrator.checkOverrideTarget(formData);
                if (match?.folderName) {
                    const baseDir = PathResolverService.resolvePath(formData.destDir, this.configService.getWorkspaceRootPath()).resolvedPath;
                    const folderPath = path.join(baseDir, match.folderName);
                    await vscode.env.clipboard.writeText(folderPath);
                    vscode.window.showInformationMessage(`Export folder copied to clipboard: ${folderPath}`);
                } else {
                    vscode.window.showWarningMessage('No matching indexed export folder found. Run an export before copying its folder.');
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Failed to copy export folder: ${err.message}`);
            }
            if (!await vscode.env.openExternal(vscode.Uri.parse(url.toString()))) {
                throw new Error('The default browser could not be opened.');
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to open notebook: ${err.message}`);
        }
    }

    private getImporterScriptPath(): string {
        const exporterPath = this.orchestrator.getPythonScriptPath();
        return path.join(path.dirname(exporterPath), 'files-importer.py');
    }

    private buildImportDisplayCommand(reportPath: string, targetDir: string): string {
        const importerPath = this.getImporterScriptPath();
        return `python3 '${importerPath}' --mode 'extract' --report '${reportPath}' --target-dir '${targetDir}'`;
    }

    private async runPythonImporter(
        mode: 'extract' | 'list-targets' | 'status' | 'remove',
        reportPath: string,
        targetDir: string,
        reverseAnonymize: boolean = false,
        streamLogsToImportTab: boolean = false,
        requireGit: boolean = false,
        workspaceRoot: string = '',
        requireToggleFlag: boolean = false,
        backupBeforeRemove: boolean = false
    ): Promise<any> {
        const importerPath = this.getImporterScriptPath();
        if (!fs.existsSync(importerPath)) {
            throw new Error(`Python importer script not found at: ${importerPath}`);
        }

        const args = ['--mode', mode, '--report', reportPath, '--target-dir', targetDir];
        if (reverseAnonymize) {
            args.push('--reverse-anonymize');
        }
        if (requireGit) {
            args.push('--require-git');
        }
        if (workspaceRoot) {
            args.push('--workspace-root', workspaceRoot);
        }
        if (requireToggleFlag) {
            args.push('--require-toggle-flag');
        }
        if (backupBeforeRemove) {
            args.push('--backup-before-remove');
        }

        const { code, stdout, stderr } = await this.processRunner.executePython(
            importerPath,
            args,
            (out) => {
                if (streamLogsToImportTab) {
                    this.panel.webview.postMessage({ command: 'importTerminalLog', text: out });
                }
            },
            (err) => {
                if (streamLogsToImportTab) {
                    this.panel.webview.postMessage({ command: 'importTerminalLog', text: `ERROR: ${err}` });
                }
            }
        );

        if (code !== 0) {
            let errMsg = stderr?.trim() || `files-importer.py exited with code ${code}`;
            try {
                const parsedErr = JSON.parse(errMsg);
                if (parsedErr?.error) errMsg = parsedErr.error;
            } catch {
                // keep raw stderr
            }
            throw new Error(errMsg);
        }

        return JSON.parse((stdout || '{}').trim() || '{}');
    }

    private async handleLoadPluginSettings(saved: boolean) {
        const cfg = this.configService.getConfiguration();
        const settings = {
            defaultFormat: cfg.get<string>('defaultFormat', 'yaml'),
            maxFileSizeKb: cfg.get<number>('maxFileSizeKb', 50),
            tooltipDelay: cfg.get<number>('tooltipDelay', 400),
            defaultImportPath: cfg.get<string>('defaultImportPath', '${workspaceFolder}/import'),
            maxParentExclusionLevel: cfg.get<number>('maxParentExclusionLevel', 0),
            historyYamlPath: cfg.get<string>('historyYamlPath', ''),
            notebookBaseUrl: cfg.get<string>('notebookBaseUrl', '[https://notebook.google.com/notebook/](https://notebook.google.com/notebook/)'),
            copyFilesToClipboardTimeout: cfg.get<number>('copyFilesToClipboardTimeout', 10000),
            includePathsRegex: cfg.get<string>('includePathsRegex', '.*'),
            excludePathsRegex: cfg.get<string>('excludePathsRegex', ''),
            includeExtensionsRegex: cfg.get<string>('includeExtensionsRegex', ''),
            excludeExtensionsRegex: cfg.get<string>('excludeExtensionsRegex', ''),
            toggledConfigSearchPaths: cfg.get<string[]>(
                'toggledConfigSearchPaths',
                this.configService.getDefaultToggledConfigSearchPaths()
            )
        };
        this.panel.webview.postMessage({ command: 'pluginSettingsResult', settings, saved });
    }

    private async handleSavePluginSettings(message: any) {
        const updates = message.updates || {};
        const target = message.scope === 'global'
            ? vscode.ConfigurationTarget.Global
            : vscode.ConfigurationTarget.Workspace;
        const cfg = this.configService.getConfiguration();

        try {
            for (const [key, value] of Object.entries(updates)) {
                await cfg.update(key, value, target);
            }
            if (!message.silent) {
                vscode.window.showInformationMessage('✅ Files Exporter settings saved.');
            }
            await this.handleLoadPluginSettings(!message.silent);
            if ('toggledConfigSearchPaths' in updates || 'targetExportedFilesFolder' in updates || 'targetWorkspaceFileExporterFolder' in updates) {
                await this.handleListWorkspaceToggles();
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to save settings: ${err.message}`);
        }
    }

    private resolveIconSource(rawIcon: string): string {
        const trimmed = String(rawIcon || '').trim();
        if (!trimmed) return '';
        if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) {
            return trimmed;
        }

        let localPath = '';
        if (/^file:\/\//i.test(trimmed)) {
            try {
                localPath = vscode.Uri.parse(trimmed).fsPath;
            } catch {
                localPath = decodeURIComponent(trimmed.replace(/^file:\/\//i, ''));
            }
        } else if (trimmed.startsWith('~/')) {
            localPath = path.join(os.homedir(), trimmed.slice(2));
        } else if (path.isAbsolute(trimmed)) {
            localPath = trimmed;
        } else {
            return trimmed;
        }

        try {
            if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
                return '';
            }
            const ext = path.extname(localPath).toLowerCase();
            const mimeMap: Record<string, string> = {
                '.png': 'image/png',
                '.jpg': 'image/jpeg',
                '.jpeg': 'image/jpeg',
                '.gif': 'image/gif',
                '.svg': 'image/svg+xml',
                '.webp': 'image/webp',
                '.ico': 'image/x-icon',
                '.bmp': 'image/bmp'
            };
            const mime = mimeMap[ext] || 'image/png';
            const b64 = fs.readFileSync(localPath).toString('base64');
            return `data:${mime};base64,${b64}`;
        } catch {
            return '';
        }
    }

    private async handleResolveIconPreview(message: any) {
        const rawIcon = String(message.rawIcon || '');
        const resolvedSrc = this.resolveIconSource(rawIcon);
        this.panel.webview.postMessage({
            command: 'iconPreviewResolved',
            rawIcon,
            resolvedSrc
        });
    }

    private buildPortableRunScript(rawCommand: string, scriptFileName: string, scriptFullPath?: string): string {
        const targetScriptPath = scriptFullPath || this.orchestrator.getPythonScriptPath();
        const escapedScript = targetScriptPath.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
        let adapted = rawCommand.replace(
            new RegExp(`(['"]?)${escapedScript}\\1`),
            `"\${SCRIPT_DIR}/${scriptFileName}"`
        );

        if (!adapted.includes(`\${SCRIPT_DIR}/${scriptFileName}`)) {
            const escapedFileName = scriptFileName.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
            adapted = adapted.replace(
                new RegExp(`(['"]?)[^'"\\s]*${escapedFileName}\\1`),
                `"\${SCRIPT_DIR}/${scriptFileName}"`
            );
        }

        return [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            '',
            'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
            '',
            adapted.trim(),
            ''
        ].join('\n');
    }

    private collectExportConfigBundleFiles(reportPath: string): Array<{ name: string; sourcePath: string }> {
        const collected = new Map<string, string>();
        if (!reportPath || !fs.existsSync(reportPath)) {
            return [];
        }

        const reportDir = path.dirname(path.resolve(reportPath));
        const addFile = (candidatePath: string) => {
            if (!candidatePath) return;
            let resolved = path.isAbsolute(candidatePath)
                ? candidatePath
                : path.join(reportDir, candidatePath);
            if (!fs.existsSync(resolved)) {
                const fallback = path.join(reportDir, path.basename(candidatePath));
                if (fs.existsSync(fallback)) {
                    resolved = fallback;
                } else {
                    return;
                }
            }
            try {
                if (fs.statSync(resolved).isFile()) {
                    collected.set(path.basename(resolved), resolved);
                }
            } catch {
                // ignore unreadable entries
            }
        };

        addFile(reportPath);

        try {
            const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
            const gen = parsed?.results?.generated_files || {};
            for (const group of ['exports', 'manifests', 'logs', 'reports']) {
                const items = gen[group];
                if (Array.isArray(items)) {
                    items.forEach((fp: string) => addFile(fp));
                }
            }
            if (parsed?.results?.anonymization_map_path) {
                addFile(parsed.results.anonymization_map_path);
            }
            if (parsed?.results?.ai_context_manifest_path) {
                addFile(parsed.results.ai_context_manifest_path);
            }
        } catch {
            // keep at least reportPath
        }

        return Array.from(collected.entries()).map(([name, sourcePath]) => ({ name, sourcePath }));
    }

    private buildPortableImporterPython(scriptPath: string, unarchiveTargetDir: string): string {
        const rawPy = fs.readFileSync(scriptPath, 'utf8');
        const escapedTarget = JSON.stringify(unarchiveTargetDir);
        return rawPy.replace(
            /^DEFAULT_TARGET_DIR\s*=\s*.*$/m,
            `DEFAULT_TARGET_DIR = ${escapedTarget}`
        );
    }

    private buildPortableImportRunScript(scriptFileName: string, reportFileName: string, unarchiveTargetDir: string): string {
        return [
            '#!/usr/bin/env bash',
            'set -euo pipefail',
            '',
            'SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
            `TARGET_DIR="\${1:-${unarchiveTargetDir}}"`,
            '',
            `python3 "\${SCRIPT_DIR}/${scriptFileName}" --mode extract --report "\${SCRIPT_DIR}/${reportFileName}" --target-dir "\${TARGET_DIR}"`,
            ''
        ].join('\n');
    }

    private async createZipArchiveWithPython(zipPath: string, files: Array<{ name: string; sourcePath: string; executable?: boolean }>): Promise<void> {
        const pyCode = [
            'import json, sys, zipfile',
            'zip_path = sys.argv[1]',
            'entries = json.loads(sys.argv[2])',
            'with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:',
            '    for item in entries:',
            '        with open(item["sourcePath"], "rb") as f:',
            '            data = f.read()',
            '        info = zipfile.ZipInfo(item["name"])',
            '        info.compress_type = zipfile.ZIP_DEFLATED',
            '        perms = 0o755 if item.get("executable") else 0o644',
            '        info.external_attr = perms << 16',
            '        zf.writestr(info, data)'
        ].join('\n');

        const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
        await new Promise<void>((resolve, reject) => {
            execFile(pythonCmd, ['-c', pyCode, zipPath, JSON.stringify(files)], (err, _stdout, stderr) => {
                if (err) {
                    reject(new Error(stderr?.trim() || err.message));
                } else {
                    resolve();
                }
            });
        });
    }

    private async handleExportStandaloneBundle(message: any) {
        const rawCommand: string = (message.rawCommand || '').trim();
        const mode: 'zip' | 'folder' = message.mode === 'folder' ? 'folder' : 'zip';

        if (!rawCommand) {
            vscode.window.showWarningMessage('No export command available yet. Run an export first.');
            return;
        }

        const scriptPath = this.orchestrator.getPythonScriptPath();
        if (!scriptPath || !fs.existsSync(scriptPath)) {
            vscode.window.showErrorMessage(`Python exporter script not found at: ${scriptPath}`);
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(wsPath),
            openLabel: mode === 'zip' ? 'Save Bundle ZIP Here' : 'Export Bundle Files Here'
        });

        if (!picked || picked.length === 0) {
            return;
        }

        const targetDir = picked[0].fsPath;
        const scriptFileName = path.basename(scriptPath);
        const shFileName = 'run-export.sh';
        const shContent = this.buildPortableRunScript(rawCommand, scriptFileName, scriptPath);

        try {
            if (mode === 'folder') {
                await fs.promises.mkdir(targetDir, { recursive: true });
                const destScriptPath = path.join(targetDir, scriptFileName);
                const destShPath = path.join(targetDir, shFileName);

                await fs.promises.copyFile(scriptPath, destScriptPath);
                await fs.promises.writeFile(destShPath, shContent, { encoding: 'utf8', mode: 0o755 });
                try {
                    await fs.promises.chmod(destShPath, 0o755);
                } catch {
                    // Ignore chmod errors on Windows
                }

                vscode.window.showInformationMessage(`✅ Exported standalone scripts (${scriptFileName}, ${shFileName}) to ${targetDir}`);
            } else {
                const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fe-bundle-'));
                const tmpShPath = path.join(tmpDir, shFileName);
                await fs.promises.writeFile(tmpShPath, shContent, 'utf8');

                const now = new Date();
                const pad = (n: number) => n.toString().padStart(2, '0');
                const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
                const zipFilePath = path.join(targetDir, `files-exporter-bundle-${ts}.zip`);

                try {
                    await this.createZipArchiveWithPython(zipFilePath, [
                        { name: scriptFileName, sourcePath: scriptPath, executable: true },
                        { name: shFileName, sourcePath: tmpShPath, executable: true }
                    ]);
                } finally {
                    await fs.promises.rm(tmpDir, { recursive: true, force: true });
                }

                vscode.window.showInformationMessage(`✅ Standalone bundle saved: ${zipFilePath}`);
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to create standalone bundle: ${err.message}`);
        }
    }

    private async handleExportStandaloneImportBundle(message: any) {
        const rawCommand: string = (message.rawCommand || '').trim();
        const reportPath: string = (message.reportPath || '').trim();
        const mode: 'zip' | 'folder' = message.mode === 'folder' ? 'folder' : 'zip';

        if (!rawCommand && !reportPath) {
            vscode.window.showWarningMessage('No import configuration selected yet. Select an export report first.');
            return;
        }

        const scriptPath = this.getImporterScriptPath();
        if (!scriptPath || !fs.existsSync(scriptPath)) {
            vscode.window.showErrorMessage(`Python importer script not found at: ${scriptPath}`);
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(wsPath),
            openLabel: mode === 'zip' ? 'Save Complete Import Bundle ZIP Here' : 'Copy Complete Import Bundle Here'
        });

        if (!picked || picked.length === 0) {
            return;
        }

        const targetDir = picked[0].fsPath;
        const scriptFileName = path.basename(scriptPath);
        const shFileName = 'run-import.sh';
        const reportFileName = reportPath ? path.basename(reportPath) : 'export-report.json';
        const configFiles = this.collectExportConfigBundleFiles(reportPath);

        // Populate DEFAULT_TARGET_DIR in the standalone copy only (keep textarea command untouched)
        const adaptedPyContent = this.buildPortableImporterPython(scriptPath, wsPath);
        const shContent = this.buildPortableImportRunScript(scriptFileName, reportFileName, wsPath);

        try {
            if (mode === 'folder') {
                await fs.promises.mkdir(targetDir, { recursive: true });
                const destScriptPath = path.join(targetDir, scriptFileName);
                const destShPath = path.join(targetDir, shFileName);

                await fs.promises.writeFile(destScriptPath, adaptedPyContent, { encoding: 'utf8', mode: 0o755 });
                await fs.promises.writeFile(destShPath, shContent, { encoding: 'utf8', mode: 0o755 });
                try {
                    await fs.promises.chmod(destScriptPath, 0o755);
                    await fs.promises.chmod(destShPath, 0o755);
                } catch {
                    // Ignore chmod errors on Windows
                }

                for (const item of configFiles) {
                    await fs.promises.copyFile(item.sourcePath, path.join(targetDir, item.name));
                }

                vscode.window.showInformationMessage(
                    `✅ Copied complete import bundle (${configFiles.length + 2} file(s)) to ${targetDir}`
                );
            } else {
                const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'fi-bundle-'));
                const tmpPyPath = path.join(tmpDir, scriptFileName);
                const tmpShPath = path.join(tmpDir, shFileName);
                await fs.promises.writeFile(tmpPyPath, adaptedPyContent, 'utf8');
                await fs.promises.writeFile(tmpShPath, shContent, 'utf8');

                const now = new Date();
                const pad = (n: number) => n.toString().padStart(2, '0');
                const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
                const zipFilePath = path.join(targetDir, `files-importer-bundle-${ts}.zip`);

                const zipEntries: Array<{ name: string; sourcePath: string; executable?: boolean }> = [
                    { name: scriptFileName, sourcePath: tmpPyPath, executable: true },
                    { name: shFileName, sourcePath: tmpShPath, executable: true },
                    ...configFiles.map((item) => ({ name: item.name, sourcePath: item.sourcePath, executable: false }))
                ];

                try {
                    await this.createZipArchiveWithPython(zipFilePath, zipEntries);
                } finally {
                    await fs.promises.rm(tmpDir, { recursive: true, force: true });
                }

                vscode.window.showInformationMessage(
                    `✅ Complete standalone import bundle (${zipEntries.length} file(s)) saved: ${zipFilePath}`
                );
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to create standalone import bundle: ${err.message}`);
        }
    }

    private async handleListWorkspaceToggles() {
        const wsPath = this.configService.getWorkspaceRootPath();
        const scanRoots = this.configService.getToggledConfigSearchPaths();

        const reportFiles: string[] = [];
        const scanDir = (dirPath: string, depth: number) => {
            if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) return;
            const entries = fs.readdirSync(dirPath, { withFileTypes: true });
            for (const entry of entries) {
                const full = path.join(dirPath, entry.name);
                if (entry.isFile() && entry.name.endsWith('-report.json')) {
                    reportFiles.push(full);
                } else if (entry.isDirectory() && depth < 1) {
                    scanDir(full, depth + 1);
                }
            }
        };

        for (const root of scanRoots) {
            try { scanDir(root, 0); } catch {}
        }

        const byKey = new Map<string, {
            reportPath: string;
            name: string;
            icon: string;
            isActive: boolean;
            correspondencePercent: number;
            existingFiles: number;
            totalFiles: number;
            mtimeMs: number;
        }>();

        for (const reportPath of reportFiles) {
            try {
                const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
                if (!parsed?.configuration?.enable_toggled_config_in_workspace) continue;

                const stat = fs.statSync(reportPath);
                const name = parsed.configuration.base_filename || path.basename(reportPath, '-report.json');
                const rawIcon = String(parsed.configuration.base_filename_icon || parsed.results?.reportIcon || '').trim();
                const icon = this.resolveIconSource(rawIcon);
                const dedupeKey = parsed.configuration.config_md5 || name;

                const existing = byKey.get(dedupeKey);
                if (existing && existing.mtimeMs >= stat.mtimeMs) continue;

                const statusRes = await this.runPythonImporter('status', reportPath, wsPath);

                byKey.set(dedupeKey, {
                    reportPath,
                    name,
                    icon,
                    isActive: Boolean(statusRes.is_active),
                    correspondencePercent: Number(statusRes.correspondence_percent || 0),
                    existingFiles: Number(statusRes.existing_files || 0),
                    totalFiles: Number(statusRes.total_files || 0),
                    mtimeMs: stat.mtimeMs
                });
            } catch {
                // Skip malformed or unreadable reports
            }
        }

        const toggles = Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
        this.panel.webview.postMessage({ command: 'workspaceTogglesResult', toggles });
    }

    private async handleToggleWorkspaceConfig(message: any) {
        const reportPath: string = message.reportPath || '';
        const enable: boolean = Boolean(message.enable);
        const wsPath = path.resolve(this.configService.getWorkspaceRootPath());

        if (!reportPath || !fs.existsSync(reportPath)) {
            vscode.window.showErrorMessage(`Toggled config report not found: ${reportPath}`);
            await this.handleListWorkspaceToggles();
            return;
        }

        try {
            if (enable) {
                const res = await this.runPythonImporter('extract', reportPath, wsPath);
                vscode.window.showInformationMessage(`✅ Extracted ${res.extracted_count ?? 0} file(s) into ${wsPath}`);
            } else {
                // MANDATORY GUARDRAIL: Removal is ONLY allowed inside current workspace AND when .git exists
                const validation = PathResolverService.validateSafeRemoval(wsPath, wsPath);
                if (!validation.allowed) {
                    vscode.window.showWarningMessage(`🛑 ${validation.reason}`);
                    await this.handleListWorkspaceToggles();
                    return;
                }

                const res = await this.runPythonImporter('remove', reportPath, wsPath, false, false, true, wsPath, true, true);
                const snapshotInfo = res.recovery_snapshot ? ` Snapshot: ${path.basename(res.recovery_snapshot)}.` : '';
                const gitHint = res.git_restore_hint ? ` Restore via Git: ${res.git_restore_hint}` : '';
                vscode.window.showInformationMessage(`🗑️ Removed ${res.removed_count ?? 0} file(s) from workspace.${snapshotInfo}${gitHint}`);
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Toggle workspace config failed: ${err.message}`);
        }

        await this.handleListWorkspaceToggles();
    }

    private async handleCheckOverrideStatus(message: any) {
        try {
            const result = await this.orchestrator.checkOverrideTarget(message.data || {});
            this.panel.webview.postMessage({
                command: 'overrideStatusResult',
                exists: result.exists,
                folderName: result.folderName,
                configMd5: result.configMd5
            });
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to check override target: ${err.message}`);
            this.panel.webview.postMessage({
                command: 'overrideStatusResult',
                exists: false,
                folderName: null,
                configMd5: ''
            });
        }
    }

    private extractTimestampKey(fileName: string): string {
        const match = fileName.match(/(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})/);
        return match ? match[1] : '';
    }

    private readReportIcon(reportFilePath: string): string {
        try {
            const raw = fs.readFileSync(reportFilePath, 'utf8');
            const parsed = JSON.parse(raw);
            const rawIcon = String(parsed?.configuration?.base_filename_icon || parsed?.results?.reportIcon || '').trim();
            return this.resolveIconSource(rawIcon);
        } catch {
            return '';
        }
    }

    private readReportCompressed(reportFilePath: string): boolean {
        try {
            const parsed = JSON.parse(fs.readFileSync(reportFilePath, 'utf8'));
            return parsed?.configuration?.compression?.enabled === true;
        } catch {
            return false;
        }
    }

    private async handleListExportReports(message: any) {
        const wsPath = this.configService.getWorkspaceRootPath();
        const rawDir = (message.destDir || '').trim() || this.configService.getDefaultExportDirPath();
        const targetDir = PathResolverService.resolvePath(rawDir, wsPath).resolvedPath;

        const reports: Array<{ fileName: string; filePath: string; sizeBytes: number; modifiedAt: string; mtimeMs: number; tsKey: string; reportIcon: string; compressed: boolean }> = [];

        const scanDirectoryForReports = (dirPath: string, prefixLabel: string) => {
            if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) return;
            const entries = fs.readdirSync(dirPath, { withFileTypes: true });
            for (const entry of entries) {
                const fullPath = path.join(dirPath, entry.name);
                if (entry.isFile() && entry.name.endsWith('-report.json')) {
                    try {
                        const stat = fs.statSync(fullPath);
                        const displayName = prefixLabel ? `${prefixLabel}/${entry.name}` : entry.name;
                        reports.push({
                            fileName: displayName,
                            filePath: fullPath,
                            sizeBytes: stat.size,
                            modifiedAt: stat.mtime.toISOString().replace('T', ' ').substring(0, 19),
                            mtimeMs: stat.mtimeMs,
                            tsKey: this.extractTimestampKey(entry.name),
                            reportIcon: this.readReportIcon(fullPath),
                            compressed: this.readReportCompressed(fullPath)
                        });
                    } catch {
                        // Skip unreadable entries
                    }
                } else if (entry.isDirectory() && !prefixLabel) {
                    scanDirectoryForReports(fullPath, entry.name);
                }
            }
        };

        try {
            scanDirectoryForReports(targetDir, '');
            reports.sort((a, b) => {
                if (a.tsKey && b.tsKey && a.tsKey !== b.tsKey) {
                    return b.tsKey.localeCompare(a.tsKey);
                }
                return b.mtimeMs - a.mtimeMs || b.fileName.localeCompare(a.fileName);
            });
        } catch (err) {
            console.error('Failed to list export reports:', err);
        }

        this.listedExportReports = new Map(reports.map(report => [report.filePath, targetDir]));
        this.panel.webview.postMessage({
            command: 'exportReportsListResult',
            destDir: targetDir,
            reports
        });
    }

    private async handleRemoveExportReport(message: any): Promise<void> {
        const reportPath = typeof message.reportPath === 'string' ? message.reportPath : '';
        try {
            const listDir = this.listedExportReports.get(reportPath);
            if (!listDir) throw new Error('The report is not in the current report list. Refresh and try again.');
            const exportDir = path.dirname(reportPath);
            if (path.dirname(exportDir) !== listDir || !/^\d{3,}_[^\\/:*?"<>|\x00-\x1f]+$/.test(path.basename(exportDir))) {
                throw new Error('Only indexed export folders inside the reports directory can be removed.');
            }
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            const validation = PathResolverService.validateSafeRemoval(exportDir, workspaceRoot);
            if (!validation.allowed) throw new Error(validation.reason || 'Removal blocked by the workspace safety guardrail.');
            if (!fs.lstatSync(exportDir).isDirectory() || !fs.lstatSync(reportPath).isFile()
                || fs.realpathSync(exportDir) === fs.realpathSync(workspaceRoot)) {
                throw new Error('The export folder or report changed; refresh and try again.');
            }
            const removedPaths = [...this.listedExportReports.keys()].filter(file => path.dirname(file) === exportDir);
            await vscode.workspace.fs.delete(vscode.Uri.file(exportDir), { recursive: true, useTrash: true });
            for (const file of removedPaths) this.listedExportReports.delete(file);
            this.panel.webview.postMessage({ command: 'exportReportRemovalResult', reportPath, removedPaths });
        } catch (err) {
            vscode.window.showErrorMessage(`Failed to remove export: ${err instanceof Error ? err.message : String(err)}`);
            this.panel.webview.postMessage({ command: 'exportReportRemovalResult', reportPath });
        }
    }

    private buildExtensionTreeRoot(rootNode: any): any {
        const extRoot: any = {
            name: 'Workspace grouped by Extension',
            type: 'directory',
            absolute_path: rootNode?.absolute_path || '',
            children: {}
        };

        const traverse = (node: any) => {
            if (!node) return;
            if (node.type === 'file') {
                const ext = node.extension || 'no_ext';
                if (!extRoot.children[ext]) {
                    extRoot.children[ext] = { name: ext, type: 'directory', absolute_path: '', children: {} };
                }
                const fullName = ext === 'no_ext' ? node.name : `${node.name}.${ext}`;
                const uniqueKey = extRoot.children[ext].children[fullName]
                    ? `${fullName} (${node.absolute_path || ''})`
                    : fullName;
                extRoot.children[ext].children[uniqueKey] = node;
            } else if (node.children) {
                Object.values(node.children).forEach(traverse);
            }
        };
        traverse(rootNode);
        return extRoot;
    }

    private buildShallowTreeChildren(node: any, parentPath: string[], offset: number, limit: number) {
        const childrenMap = node?.children || {};
        const sortedKeys = Object.keys(childrenMap).sort((a, b) => {
            const childA = childrenMap[a];
            const childB = childrenMap[b];
            if (childA.type === 'directory' && childB.type !== 'directory') return -1;
            if (childA.type !== 'directory' && childB.type === 'directory') return 1;
            return a.localeCompare(b);
        });

        const totalCount = sortedKeys.length;
        const sliceKeys = sortedKeys.slice(offset, offset + limit);
        const children = sliceKeys.map((key) => {
            const child = childrenMap[key];
            const childCount = child.type === 'directory' && child.children ? Object.keys(child.children).length : 0;
            return {
                name: child.name || key,
                type: child.type || 'file',
                extension: child.extension || '',
                absolute_path: child.absolute_path || '',
                nodePath: [...parentPath, key],
                childCount
            };
        });

        return {
            children,
            totalCount,
            hasMore: offset + sliceKeys.length < totalCount
        };
    }

    private async handleLoadExportReport(message: any) {
        const reportPath: string = message.reportPath || '';
        const pageSize: number = Number(message.pageSize) || 50;
        const viewMode: 'standard' | 'extension' = message.viewMode === 'extension' ? 'extension' : 'standard';
        this.cachedImportTreeRoot = null;
        this.cachedImportExtTreeRoot = null;

        if (!reportPath || !fs.existsSync(reportPath)) {
            this.panel.webview.postMessage({
                command: 'exportReportDetailResult',
                reportPath,
                error: `Report file not found: ${reportPath}`
            });
            return;
        }

        try {
            const raw = fs.readFileSync(reportPath, 'utf8');
            const parsed = JSON.parse(raw);

            let treeRoot = parsed?.results?.tree_manifest?.root || null;
            if (!treeRoot) {
                const exportedTreePath = reportPath.replace(/-report\.json$/, '-exported-tree.json');
                const legacyTreePath = reportPath.replace(/-report\.json$/, '-tree.json');
                const targetTreePath = fs.existsSync(exportedTreePath) ? exportedTreePath : legacyTreePath;
                if (fs.existsSync(targetTreePath)) {
                    try {
                        const treeRaw = fs.readFileSync(targetTreePath, 'utf8');
                        treeRoot = JSON.parse(treeRaw)?.root || null;
                    } catch {
                        treeRoot = null;
                    }
                }
            }

            if (parsed.results) {
                if (!parsed.results.summary) parsed.results.summary = {};
                let tokens = Number(parsed.results.summary.total_estimated_tokens || parsed.results.estimatedInputTokens || 0);
                if (tokens === 0 && parsed.results.metrics_per_extension) {
                    tokens = Object.values(parsed.results.metrics_per_extension).reduce(
                        (acc: number, m: any) => acc + Number(m?.estimated_tokens || 0),
                        0
                    );
                }
                if (tokens === 0 && Array.isArray(parsed.results.generated_files?.exports)) {
                    for (const fp of parsed.results.generated_files.exports) {
                        if (typeof fp === 'string' && fs.existsSync(fp)) {
                            try {
                                const txt = fs.readFileSync(fp, 'utf8');
                                tokens += Math.round(txt.length / 4);
                            } catch {
                                // ignore
                            }
                        }
                    }
                }
                parsed.results.summary.total_estimated_tokens = tokens;
            }

            this.cachedImportTreeRoot = treeRoot;
            this.cachedImportExtTreeRoot = treeRoot ? this.buildExtensionTreeRoot(treeRoot) : null;

            const lightReport = {
                ...parsed,
                results: parsed.results ? { ...parsed.results } : {}
            };
            if (lightReport.results && lightReport.results.tree_manifest) {
                delete lightReport.results.tree_manifest;
            }

            const activeRoot = viewMode === 'extension' ? this.cachedImportExtTreeRoot : this.cachedImportTreeRoot;
            let rootNode = null;
            if (activeRoot) {
                const rootSlice = this.buildShallowTreeChildren(activeRoot, [], 0, pageSize);
                rootNode = {
                    name: activeRoot.name || 'Workspace',
                    absolute_path: activeRoot.absolute_path || '',
                    ...rootSlice
                };
            }

            const wsPath = this.configService.getWorkspaceRootPath();
            const importCommand = this.buildImportDisplayCommand(reportPath, wsPath);

            this.panel.webview.postMessage({
                command: 'exportReportDetailResult',
                reportPath,
                fileName: path.basename(reportPath),
                report: lightReport,
                hasTree: Boolean(treeRoot),
                viewMode,
                rootNode,
                importCommand
            });
        } catch (err: any) {
            this.panel.webview.postMessage({
                command: 'exportReportDetailResult',
                reportPath,
                error: `Failed to parse report: ${err.message}`
            });
        }
    }

    private async handleLoadImportTreeChildren(message: any) {
        const nodePath: string[] = Array.isArray(message.nodePath) ? message.nodePath : [];
        const offset: number = Number(message.offset) || 0;
        const limit: number = Number(message.limit) || 50;
        const viewMode: 'standard' | 'extension' = message.viewMode === 'extension' ? 'extension' : 'standard';

        const activeRoot = viewMode === 'extension' ? this.cachedImportExtTreeRoot : this.cachedImportTreeRoot;

        if (!activeRoot) {
            this.panel.webview.postMessage({
                command: 'importTreeChildrenResult',
                nodePath,
                viewMode,
                children: [],
                totalCount: 0,
                offset,
                hasMore: false
            });
            return;
        }

        let current = activeRoot;
        for (const key of nodePath) {
            if (!current || !current.children || !current.children[key]) {
                current = null;
                break;
            }
            current = current.children[key];
        }

        const slice = current
            ? this.buildShallowTreeChildren(current, nodePath, offset, limit)
            : { children: [], totalCount: 0, hasMore: false };

        this.panel.webview.postMessage({
            command: 'importTreeChildrenResult',
            nodePath,
            viewMode,
            rootName: activeRoot.name || 'Workspace',
            offset,
            ...slice
        });
    }

    private async handleExtractExportReport(message: any) {
        const reportPath: string = message.reportPath || '';
        const mode: 'workspace' | 'custom' = message.mode === 'custom' ? 'custom' : 'workspace';
        const wsPath = this.configService.getWorkspaceRootPath();

        if (!reportPath || !fs.existsSync(reportPath)) {
            const msg = `Cannot extract: report not found at ${reportPath}`;
            this.panel.webview.postMessage({ command: 'importTerminalLog', text: `❌ ${msg}\n` });
            vscode.window.showErrorMessage(msg);
            return;
        }

        let targetBaseDir = wsPath;
        if (mode === 'custom') {
            const picked = await vscode.window.showOpenDialog({
                canSelectFolders: true,
                canSelectFiles: false,
                canSelectMany: false,
                defaultUri: vscode.Uri.file(wsPath),
                openLabel: 'Extract Here'
            });
            if (!picked || picked.length === 0) {
                this.panel.webview.postMessage({ command: 'importTerminalLog', text: '🚫 Extraction cancelled by user.\n' });
                return;
            }
            targetBaseDir = picked[0].fsPath;
        }

        const cmdText = this.buildImportDisplayCommand(reportPath, targetBaseDir);
        this.panel.webview.postMessage({ command: 'updateImportCommand', text: cmdText });
        this.panel.webview.postMessage({ command: 'importTerminalLog', text: `$ ${cmdText}\n` });

        try {
            const res = await this.runPythonImporter('extract', reportPath, targetBaseDir, false, true);
            this.panel.webview.postMessage({
                command: 'importTerminalLog',
                text: `\n✅ Extracted ${res.extracted_count ?? 0} file(s) into ${targetBaseDir}\n`
            });
            vscode.window.showInformationMessage(`✅ Extracted ${res.extracted_count ?? 0} file(s) into ${targetBaseDir}`);
        } catch (err: any) {
            this.panel.webview.postMessage({ command: 'importTerminalLog', text: `\n❌ Extraction failed: ${err.message}\n` });
            vscode.window.showErrorMessage(`Extraction failed: ${err.message}`);
        }
    }

    private async handleLoadGitignorePatterns(message: any) {
        try {
            const wsPath = this.configService.getWorkspaceRootPath();
            const rawPaths: string[] = Array.isArray(message.paths) && message.paths.length > 0
                ? message.paths
                : [wsPath];

            const seenGitignoreFiles = new Set<string>();
            const patterns: string[] = [];
            const seenPatterns = new Set<string>();

            const collectFromGitignoreFile = (giPath: string) => {
                const resolvedGiPath = path.resolve(giPath);
                if (seenGitignoreFiles.has(resolvedGiPath) || !fs.existsSync(resolvedGiPath)) {
                    return;
                }
                seenGitignoreFiles.add(resolvedGiPath);
                try {
                    const content = fs.readFileSync(resolvedGiPath, 'utf8');
                    for (const rawLine of content.split(/\r?\n/)) {
                        const line = rawLine.trim();
                        if (!line || line.startsWith('#') || line.startsWith('!')) continue;
                        if (!seenPatterns.has(line)) {
                            seenPatterns.add(line);
                            patterns.push(line);
                        }
                    }
                } catch (readErr) {
                    console.error(`Failed to read .gitignore file at ${resolvedGiPath}:`, readErr);
                }
            };

            const normalizedWsRoot = path.resolve(wsPath);

            for (const rawPath of rawPaths) {
                const resolvedInfo = PathResolverService.resolvePath(rawPath, normalizedWsRoot);
                if (!resolvedInfo.rawPath) continue;
                const clean = resolvedInfo.resolvedPath;

                let currentDir = clean;
                try {
                    if (fs.existsSync(clean) && !fs.statSync(clean).isDirectory()) {
                        currentDir = path.dirname(clean);
                    } else if (!fs.existsSync(clean)) {
                        currentDir = path.dirname(clean);
                    }
                } catch {
                    continue;
                }

                while (currentDir) {
                    collectFromGitignoreFile(path.join(currentDir, '.gitignore'));

                    const hasGitDir = fs.existsSync(path.join(currentDir, '.git'));
                    if (hasGitDir || currentDir === normalizedWsRoot) {
                        break;
                    }

                    const parentDir = path.dirname(currentDir);
                    if (parentDir === currentDir) {
                        break;
                    }
                    currentDir = parentDir;
                }
            }

            collectFromGitignoreFile(path.join(normalizedWsRoot, '.gitignore'));

            this.panel.webview.postMessage({ command: 'gitignorePatternsResult', patterns });
        } catch (err) {
            console.error('Failed to load .gitignore patterns:', err);
            this.panel.webview.postMessage({ command: 'gitignorePatternsResult', patterns: [] });
        }
    }

    private async handleOpenHistoryInVSCode() {
        try {
            const historyPath = this.configService.getHistoryFilePath();
            if (fs.existsSync(historyPath)) {
                const doc = await vscode.workspace.openTextDocument(historyPath);
                await vscode.window.showTextDocument(doc);
            } else {
                vscode.window.showWarningMessage("History log file does not exist yet.");
            }
        } catch (err: any) { vscode.window.showErrorMessage(`Unable to open history file: ${err.message}`); }
    }

    private async handleRevealHistory() {
        try {
            const historyPath = this.configService.getHistoryFilePath();
            if (fs.existsSync(historyPath)) {
                await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(historyPath));
            } else {
                const parentDir = path.dirname(historyPath);
                await fs.promises.mkdir(parentDir, { recursive: true });
                await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(parentDir));
            }
        } catch (err: any) { vscode.window.showErrorMessage(`Unable to open targeted file location: ${err.message}`); }
    }

    private handleKillErrorAnalysis() {
        let currentDir = __dirname;
        let scriptPath = '';
        while (currentDir !== path.dirname(currentDir)) {
            const testPath = path.join(currentDir, 'scripts', 'error-parser.py');
            if (fs.existsSync(testPath)) { scriptPath = testPath; break; }
            currentDir = path.dirname(currentDir);
        }
        if (scriptPath) {
            const killed = this.processRunner.killActivePythonScript(scriptPath);
            if (killed) {
                this.panel.webview.postMessage({ command: 'analyzeErrorStackResult', paths: [] });
                postTerminalLog(this.panel, `\n🛑 Error log scanning process killed manually via interface selection parameters.\n`);
                vscode.window.showWarningMessage("Error Analysis Process Terminated Successfully.");
            }
        }
    }

    private async handleAnalyzeErrorStack(message: any) {
        const { stackType, content, includeOutWorkspace } = message;
        const wsPath = this.configService.getWorkspaceRootPath();

        postTerminalLog(this.panel, `\n⏳ [Backend Analysis] Starting extraction for stack type: ${stackType} (Include out workspace: ${includeOutWorkspace ? 'Yes' : 'No'})\n`);

        let currentDir = __dirname;
        let scriptPath = '';
        while (currentDir !== path.dirname(currentDir)) {
            const testPath = path.join(currentDir, 'scripts', 'error-parser.py');
            if (fs.existsSync(testPath)) { scriptPath = testPath; break; }
            currentDir = path.dirname(currentDir);
        }

        let paths: string[] = [];
        try {
            const logCallback = (err: string) => {
                postTerminalLog(this.panel, `\x1b[94m${err}\x1b[0m`);
            };

            if (stackType === 'Java') {
                const { JavaErrorIdentifierService } = require('../services/error-identifiers/java-error-identifier.service');
                paths = await new JavaErrorIdentifierService(this.processRunner, scriptPath).searchFiles(content, wsPath, logCallback, includeOutWorkspace);
            } else if (stackType === 'Browser console') {
                const { BrowserErrorIdentifierService } = require('../services/error-identifiers/browser-error-identifier.service');
                paths = await new BrowserErrorIdentifierService(this.processRunner, scriptPath).searchFiles(content, wsPath, logCallback, includeOutWorkspace);
            } else if (stackType === 'python') {
                const { PythonErrorIdentifierService } = require('../services/error-identifiers/python-error-identifier.service');
                paths = await new PythonErrorIdentifierService(this.processRunner, scriptPath).searchFiles(content, wsPath, logCallback, includeOutWorkspace);
            }

            postTerminalLog(this.panel, `✨ [Backend Analysis] Service completed. Found ${paths.length} matching file path(s).\n`);
        } catch (e: any) {
            postTerminalLog(this.panel, `\x1b[91m❌ [Backend Analysis] Error: ${e.message}\x1b[0m\n`);
        }
        this.panel.webview.postMessage({ command: 'analyzeErrorStackResult', paths });
    }

    private async handleOpenPathAtCursor(message: any) {
        const { path: rawPath, lineNum } = message;

        if (!rawPath || !rawPath.trim()) {
            vscode.window.showErrorMessage(`No path defined on line n° ${lineNum}`);
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const resolvedInfo = PathResolverService.resolvePath(rawPath, wsPath);
        if (!resolvedInfo.rawPath) return;
        const cleanPath = resolvedInfo.resolvedPath;

        if (!fs.existsSync(cleanPath)) {
            vscode.window.showWarningMessage(`The path '${rawPath}' at line n° ${lineNum} does not exist`);
            return;
        }

        try {
            const pathStat = fs.statSync(cleanPath);
            if (pathStat.isDirectory()) {
                await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(cleanPath));
            } else {
                const targetDoc = await vscode.workspace.openTextDocument(cleanPath);
                await vscode.window.showTextDocument(targetDoc);
            }
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to resolve workspace item: ${err.message}`);
        }
    }

    private async handleRevealSourcePathAtCursor(message: any) {
        const { path: rawPath, lineNum } = message;

        if (!rawPath || !rawPath.trim()) {
            vscode.window.showErrorMessage(`No path defined on line n° ${lineNum}`);
            return;
        }

        const wsPath = this.configService.getWorkspaceRootPath();
        const resolvedInfo = PathResolverService.resolvePath(rawPath, wsPath);
        if (!resolvedInfo.rawPath) return;

        const cleanPath = resolvedInfo.resolvedPath;
        if (!fs.existsSync(cleanPath)) {
            vscode.window.showWarningMessage(`The path '${rawPath}' at line n° ${lineNum} does not exist`);
            return;
        }

        await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(cleanPath));
    }

    private async handleOpenBrowserTab(url: string) {
        try {
            const labelTarget = url.includes('gemini') ? 'Gemini' : 'NotebookLM';
            let foundTab: vscode.Tab | undefined;
            let targetGroup: vscode.TabGroup | undefined;

            for (const group of vscode.window.tabGroups.all) {
                for (const tab of group.tabs) {
                    const inputUrl = (tab.input as any)?.uri?.toString() || '';
                    if (tab.label === labelTarget || inputUrl.includes(url) || tab.label.toLowerCase().includes(labelTarget.toLowerCase())) {
                        foundTab = tab;
                        targetGroup = group;
                        break;
                    }
                }
                if (foundTab) { break; }
            }

            let finalColumn = vscode.ViewColumn.Two;

            if (foundTab && targetGroup) {
                if (targetGroup.viewColumn !== undefined) {
                    finalColumn = targetGroup.viewColumn;
                }

                if (targetGroup.viewColumn === vscode.ViewColumn.One) {
                    await vscode.commands.executeCommand('workbench.action.focusFirstEditorGroup');
                } else if (targetGroup.viewColumn === vscode.ViewColumn.Two) {
                    await vscode.commands.executeCommand('workbench.action.focusSecondEditorGroup');
                } else if (targetGroup.viewColumn === vscode.ViewColumn.Three) {
                    await vscode.commands.executeCommand('workbench.action.focusThirdEditorGroup');
                }

                const index = targetGroup.tabs.indexOf(foundTab);
                if (index !== -1) {
                    await vscode.commands.executeCommand('workbench.action.openEditorAtIndex', index);
                }
            }

            await vscode.commands.executeCommand('simpleBrowser.show', url, {
                viewColumn: finalColumn,
                preserveFocus: false
            });

            if (this.configService.shouldPinBrowserTab()) {
                await vscode.commands.executeCommand('workbench.action.pinEditor');
            }

        } catch (err: any) {
            vscode.window.showErrorMessage(`Unable to manage integrated browser tab: ${err.message}`);
        }
    }

    private async handleCheckPaths(message: any) {
        try {
            const wsPath = this.configService.getWorkspaceRootPath();
            const paths = message.paths || [];
            const invalidPaths = this.fileSystemService.getInvalidPaths(paths, wsPath);
            const pathCounts = this.fileSystemService.countPathsByType(paths, wsPath);
            this.panel.webview.postMessage({ command: 'checkPathsResult', invalidPaths, pathCounts });
        } catch (e) { console.error(e); }
    }

    private async handleAddOpenFiles(message: any) {
        const existingPaths: string[] = message.currentPaths || [];
        const openFiles: string[] = [...existingPaths];
        vscode.window.tabGroups.all.forEach(group => {
            group.tabs.forEach(tab => {
                if (tab.input instanceof vscode.TabInputText) {
                    const fsPath = tab.input.uri.fsPath;
                    if (!openFiles.includes(fsPath)) openFiles.push(fsPath);
                }
            });
        });
        this.state.selectedPaths = openFiles;
        this.panel.webview.postMessage({ command: 'updatePaths', paths: this.state.selectedPaths });
    }

    private async handleAddGitDiffFiles(message: any) {
        const existingPaths: string[] = message.currentPaths || [];
        const wsPath = this.configService.getWorkspaceRootPath();

        const result = await this.gitService.getLocalModifiedFilesFromLastCommit(wsPath);

        if (!result.success) {
            postTerminalLog(this.panel, `\x1b[93m${result.message}\x1b[0m\n`);
            return;
        }

        if (result.files.length === 0 && result.message) {
            postTerminalLog(this.panel, `\n✨ [Git Diff Sync]: ${result.message}\n`);
            return;
        }

        const gitFiles = [...existingPaths];
        let additionsCount = 0;

        result.files.forEach((fullPath: string) => {
            if (!gitFiles.includes(fullPath)) {
                gitFiles.push(fullPath);
                additionsCount++;
            }
        });

        this.state.selectedPaths = gitFiles;
        this.panel.webview.postMessage({ command: 'updatePaths', paths: this.state.selectedPaths });
        postTerminalLog(this.panel, `\n🌿 [Git Diff Sync Complete]: Injected ${additionsCount} remote delta file(s) into Source Manifest layout.\n`);
    }

    private async handleCopyLatestExportedFiles(message: any) {
        try {
            const destDir = message.path;
            if (!destDir || !fs.existsSync(destDir)) {
                vscode.window.showWarningMessage("⚠️ No files to copy, do an export before !");
                return;
            }

            const files = fs.readdirSync(destDir);
            let maxTimestamp = '';
            const fileTimestamps: { file: string, timestamp: string }[] = [];

            for (const file of files) {
                if (file.endsWith('.log') || file.endsWith('-report.json') || file.endsWith('-tree.json')) continue;
                const match = file.match(/^.+-(\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2})(?:_|-)/);
                if (match) {
                    const ts = match[1];
                    fileTimestamps.push({ file, timestamp: ts });
                    if (ts > maxTimestamp) maxTimestamp = ts;
                }
            }

            const latestFiles = fileTimestamps.filter(f => f.timestamp === maxTimestamp).map(f => path.join(destDir, f.file));

            if (latestFiles.length === 0) {
                vscode.window.showWarningMessage("⚠️ No files to copy, do an export before !");
                return;
            }

            const timeoutMs = this.configService.getConfiguration().get<number>('copyFilesToClipboardTimeout') ?? 10000;

            const pyOut = await this.processRunner.copyFilesToClipboard(latestFiles, timeoutMs);
            if (pyOut) postTerminalLog(this.panel, `\n🐍 [Python Clipboard]:\n${pyOut}\n`);
            postTerminalLog(this.panel, `\n📋 Copied and verified ${latestFiles.length} file(s) to OS clipboard.\n`);
            vscode.window.showInformationMessage(`Copied and verified ${latestFiles.length} file(s) to clipboard.`);
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to copy files: ${err.message}`);
        }
    }

    private async handleClearDestDirectory(message: any) {
        try {
            const wsPath = this.configService.getWorkspaceRootPath();
            const rawDestDir = message.path;
            if (!rawDestDir) {
                vscode.window.showWarningMessage('Destination directory does not exist or is empty.');
                return;
            }

            // MANDATORY GUARDRAIL: Removal is ONLY allowed inside current workspace AND when .git exists
            const validation = PathResolverService.validateSafeRemoval(rawDestDir, wsPath);
            if (!validation.allowed) {
                vscode.window.showWarningMessage(`🛑 ${validation.reason}`);
                return;
            }

            const destDir = validation.resolvedTargetPath!;
            if (!this.fileSystemService.exists(destDir)) {
                vscode.window.showWarningMessage('Destination directory does not exist or is empty.');
                return;
            }

            const choice = await vscode.window.showWarningMessage(
                `Are you sure you want to permanently delete all contents inside: ${destDir}?`,
                { modal: true }, 'Clean Directory'
            );
            if (choice === 'Clean Directory') {
                await this.fileSystemService.clearDirectory(destDir, wsPath);
                vscode.window.showInformationMessage('Destination directory content successfully cleaned.');
                postTerminalLog(this.panel, `\n🧹 Destination directory cleared: ${destDir}\n`);
            }
        } catch (err: any) { vscode.window.showErrorMessage(`Failed to clean destination directory: ${err.message}`); }
    }

    private async handleApplyFileFilter(message: any) {
        try {
            const { fileNameRegex, fileContentRegex, destDir, files } = message.data;
            let filteredList = [...files];
            if (fileNameRegex && fileNameRegex.trim()) {
                const nameReg = new RegExp(fileNameRegex.trim());
                filteredList = filteredList.filter((fileItem: string) => nameReg.test(fileItem.split(/[\\/]/).pop() || ''));
            }
            if (fileContentRegex && fileContentRegex.trim() && filteredList.length > 0) {
                const contentReg = new RegExp(fileContentRegex.trim());
                const cleanDestDir = (destDir || '').replace(/[\\/]$/, '');
                const sep = cleanDestDir.includes('\\') ? '\\' : '/';
                const validContentFiles: string[] = [];
                for (const fileItem of filteredList) {
                    const baseName = fileItem.split(/[\\/]/).pop() || '';
                    const fullPath = path.isAbsolute(fileItem) ? fileItem : `${cleanDestDir}${sep}${baseName}`;
                    if (fs.existsSync(fullPath)) {
                        const content = fs.readFileSync(fullPath, 'utf8');
                        if (contentReg.test(content)) validContentFiles.push(fileItem);
                    }
                }
                filteredList = validContentFiles;
            }
            this.panel.webview.postMessage({ command: 'filteredFilesResult', files: filteredList });
        } catch (err: any) { postTerminalLog(this.panel, `Filter Error: ${err.message}\n`); }
    }

    private async handleEditHistoryName(message: any) {
        if (message.newName && message.newName.trim()) {
            const newHistory = await this.historyService.updateEntryDisplay(message.id, message.newName.trim());
            this.panel.webview.postMessage({ command: 'updateHistory', history: newHistory, selectedId: message.id });
        }
    }

    private async handleClearHistory(message: any) {
        const activeId = message.selectedId;
        const options: string[] = [];
        if (activeId && activeId !== 'default') options.push("Remove Selected Item (Hard)", "Remove Selected Item (Soft .del)");
        options.push("Clear All History (Hard)", "Clear All History (Soft .del)");
        const choice = await vscode.window.showWarningMessage("History logs removal workspace management console.", { modal: true }, ...options);
        if (!choice) return;
        if (choice.includes("Selected Item")) {
            if (choice.includes("Soft .del")) await this.historyService.softClearHistory();
            const finalHist = await this.historyService.removeEntry(activeId);
            this.panel.webview.postMessage({ command: 'updateHistory', history: finalHist, selectedId: 'default' });
        } else {
            if (choice.includes("Soft .del")) await this.historyService.softClearHistory();
            await this.historyService.clearHistory();
            this.panel.webview.postMessage({ command: 'updateHistory', history: [], selectedId: 'default' });
        }
    }
}