import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { ConfigService } from '../services/config.service';
import { HistoryService } from '../services/history.service';
import { ProcessRunnerService } from '../services/process-runner.service';
import { ExtensionState } from '../interfaces/export.interface';
import { ExportOrchestratorService } from '../services/export-orchestrator.service';
import { MessageRouter } from '../handlers/message.router';
import { NotebookService } from '../services/notebook.service';
import { postTerminalLog } from '../services/output-log.service';
import { BrowserDaemonService } from '../services/browser-daemon.service';
import { AiChatHandler } from '../handlers/ai-chat.handler';
import { RagPanelHandler } from '../handlers/rag-panel.handler';
import { GitService } from '../services/git.service';
import { HeadlessExportService } from '../services/headless-export.service';

const WEBVIEW_INCLUDE_REGEX = /^([ \t]*)<!--\s*@include\s+([^\s]+)\s*-->$/gm;

export class ExporterWebviewPanel {
    private _panel: vscode.WebviewPanel | undefined;
    private _currentLaunchType: 'open' | 'add' = 'open';
    private _configListener: vscode.Disposable | undefined;
    private _ragTabRequested = false;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly configService: ConfigService,
        private readonly historyService: HistoryService,
        private readonly processRunner: ProcessRunnerService,
        private readonly state: ExtensionState,
        private readonly browserDaemon: BrowserDaemonService = new BrowserDaemonService()
    ) {
        this.rebuildWebviewHtmlIfDev();
    }

    public excludePathFromExplorer(fsPath: string) {
        this._panel?.webview.postMessage({ command: 'excludeExplorerPathSelection', path: fsPath });
    }

    public addExternalPaths(paths: string[]) {
        paths.forEach(p => {
            if (p && !this.state.selectedPaths.includes(p)) {
                this.state.selectedPaths.push(p);
            }
        });
        if (this._panel) {
            this._panel.reveal(vscode.ViewColumn.One);
            this.updatePaths();
        } else {
            this.show('add');
        }
    }

    public show(launchType: 'open' | 'add') {
        this._currentLaunchType = launchType;
        this.configService.ensureTargetFolderInGitignore();

        if (this._panel) {
            if (this.rebuildWebviewHtmlIfDev()) {
                this._panel.webview.html = this.getHtmlContent();
            }
            this._panel.reveal(vscode.ViewColumn.One);
            if (launchType === 'add') this.updatePaths();

            this.pinPanelIfEnabled();
            return;
        }

        this._panel = vscode.window.createWebviewPanel(
            'filesExporterUI', 'Files Exporter Tool', vscode.ViewColumn.One,
            {
                enableScripts: true,
                retainContextWhenHidden: true,
                localResourceRoots: [
                    vscode.Uri.joinPath(this.context.extensionUri, 'src', 'webview'),
                    vscode.Uri.joinPath(this.context.extensionUri, 'assets', 'brands')
                ]
            }
        );

        // ✨ Set custom context to TRUE when the panel is created
        vscode.commands.executeCommand('setContext', 'filesExporter.isToolOpened', true);

        this._panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'assets', 'icon.png');
        this._panel.webview.html = this.getHtmlContent();

        this._panel.onDidDispose(() => {
            this._panel = undefined;

            // ✨ Set custom context to FALSE when the panel is closed
            vscode.commands.executeCommand('setContext', 'filesExporter.isToolOpened', false);

            if (this._configListener) {
                this._configListener.dispose();
                this._configListener = undefined;
            }
        });

        this.registerMessageRouter();

        this._configListener = vscode.workspace.onDidChangeConfiguration((e) => {
            if (e.affectsConfiguration('filesExporter.fileExtsCategoryGroups')) {
                this._panel?.webview.postMessage({
                    command: 'updateFileExtsCategoryGroups',
                    fileExtsCategoryGroups: this.configService.getFileExtsCategoryGroups()
                });
            }
            if (e.affectsConfiguration('filesExporter.targetWorkspaceFileExporterFolder')) {
                this.configService.ensureWorkspaceStorage(this.context.extensionPath);
            }
            if (e.affectsConfiguration('filesExporter.targetExportedFilesFolder') || e.affectsConfiguration('filesExporter.targetWorkspaceFileExporterFolder')) {
                this.configService.ensureTargetFolderInGitignore();
            }
            if (e.affectsConfiguration('filesExporter.aiChat')) {
                this._panel?.webview.postMessage({ command: 'aiChatSettingsChanged' });
            }
        });

        this.pinPanelIfEnabled();
    }

    private pinPanelIfEnabled() {
        if (this.configService.shouldPinWebview()) {
            vscode.commands.executeCommand('workbench.action.pinEditor');
        }
    }

    private updatePaths() {
        this._panel?.webview.postMessage({ command: 'updatePaths', paths: this.state.selectedPaths });
    }

    private resolveHtmlIncludes(filePath: string, webviewDir: string, stack: Set<string>): string {
        const absPath = path.resolve(filePath);
        if (stack.has(absPath)) {
            throw new Error(`Circular @include detected: ${[...stack, absPath].join(' -> ')}`);
        }
        if (!fs.existsSync(absPath)) {
            throw new Error(`Included partial not found: ${absPath}`);
        }

        stack.add(absPath);
        const raw = fs.readFileSync(absPath, 'utf8').replace(/\r\n/g, '\n');
        const dir = path.dirname(absPath);

        const resolved = raw.replace(WEBVIEW_INCLUDE_REGEX, (_match: string, indent: string, relTarget: string) => {
            const targetPath = path.resolve(dir, relTarget);
            const childContent = this.resolveHtmlIncludes(targetPath, webviewDir, stack);
            const trimmedChild = childContent.replace(/\n+$/, '');
            const indented = trimmedChild
                .split('\n')
                .map((line) => (line.length > 0 ? `${indent}${line}` : line))
                .join('\n');
            const label = path.relative(webviewDir, targetPath).replace(/\\/g, '/');
            return `${indent}<!-- BEGIN: ${label} -->\n${indented}\n${indent}<!-- END: ${label} -->`;
        });

        stack.delete(absPath);
        return resolved;
    }

    private rebuildWebviewHtmlIfDev(): boolean {
        if (this.context.extensionMode !== vscode.ExtensionMode.Development) {
            return false;
        }

        const webviewDir = vscode.Uri.joinPath(this.context.extensionUri, 'src', 'webview').fsPath;
        const templatePath = path.join(webviewDir, 'webview.template.html');
        const outputPath = path.join(webviewDir, 'webview.html');

        if (!fs.existsSync(templatePath)) {
            return false;
        }

        try {
            const body = this.resolveHtmlIncludes(templatePath, webviewDir, new Set<string>());
            const banner = [
                '<!-- ========================================================================== -->',
                '<!-- AUTO-GENERATED FILE — DO NOT MODIFY DIRECTLY!                              -->',
                '<!-- Any manual changes made to this file will be overwritten on next build.    -->',
                '<!--                                                                            -->',
                '<!-- Edit the source template and partials instead:                             -->',
                '<!--   - src/webview/webview.template.html                                      -->',
                '<!--   - src/webview/components/webview/**                                      -->',
                '<!--                                                                            -->',
                '<!-- Rebuild via: npm run build:webview (or npm run compile / npm run package)  -->',
                '<!-- ========================================================================== -->',
                ''
            ].join('\n');
            const finalHtml = `${banner}${body}`;
            const previous = fs.existsSync(outputPath) ? fs.readFileSync(outputPath, 'utf8') : null;

            if (previous !== finalHtml) {
                fs.writeFileSync(outputPath, finalHtml, 'utf8');
                return true;
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error(`[webview-html] Rebuild failed in development mode: ${msg}`);
            vscode.window.showErrorMessage(`Failed to rebuild webview.html: ${msg}`);
        }

        return false;
    }

    private async initWebviewData(launchType: 'open' | 'add') {
        const currentRepo = this.configService.getRepoName();
        const wrapper = await this.historyService.getFullWrapper(currentRepo);
        const history = wrapper.history;

        const repoEntry = wrapper.config.repo.find((r: any) => r.repo === currentRepo);
        const historyViewMode = repoEntry ? repoEntry.historyViewMode : 'scope-current-repo';
        const lastRunId = repoEntry ? repoEntry.lastRunConfigId : 'default';

        const workspacePath = this.configService.getWorkspaceRootPath();
        const extensionConfig = this.configService.getConfiguration();
        const tooltipDelay = extensionConfig.get<number>('tooltipDelay') ?? 400;

        const defaultSettings = {
            src: workspacePath,
            dest: this.configService.getDefaultExportDirPath(),
            format: extensionConfig.get<string>('defaultFormat') || 'yaml',
            max_file: (extensionConfig.get<number>('maxFileSizeKb') ?? 50).toString(),
            max_chunk: (extensionConfig.get<number>('maxChunkSizeKb') ?? 0).toString(),
            groupByExt: extensionConfig.get<boolean>('splitChunkByFileExtension') ?? false,
            copyGeneratedFilesToClipboard: extensionConfig.get<boolean>('copyGeneratedFilesToClipboard') ?? true,
            generateTreeView: extensionConfig.get<boolean>('generateTreeView') ?? true,
            logConsole: extensionConfig.get<boolean>('generateLogConsole') ?? true,
            logFile: extensionConfig.get<boolean>('generateLogFile') ?? false,
            inc_paths: extensionConfig.get<string>('includePathsRegex') || '.*',
            exc_paths: extensionConfig.get<string>('excludePathsRegex') || '',
            inc_ext: extensionConfig.get<string>('includeExtensionsRegex') || '',
            exc_ext: extensionConfig.get<string>('excludeExtensionsRegex') || '',
            useGitignore: false,
            minify: false,
            lineNumbers: false,
            asciiTree: false,
            compressContent: false,
            headerText: '',
            instructionFile: '',
            stdoutMode: false
        };

        let targetSelectedId = 'default';
        let targetSettings = defaultSettings;

        if (launchType === 'open' && lastRunId !== 'default') {
            const foundEntry = history.find((h: any) => h.id === lastRunId);
            if (foundEntry) {
                targetSelectedId = lastRunId;
                targetSettings = foundEntry.config as any;
            }
        }

        const initialPaths = launchType === 'add' ? this.state.selectedPaths : [];

        const exchangeFromHistory = wrapper.config?.exchange;
        const exchangeFromConfig = extensionConfig.get<any[]>('exchange');
        const fileExtsCategoryGroups = this.configService.getFileExtsCategoryGroups();

        const exchange = (exchangeFromHistory && exchangeFromHistory.length > 0)
            ? exchangeFromHistory
            : (exchangeFromConfig || []);

        this._panel?.webview.postMessage({
            command: 'initSettings',
            defaultSettings,
            currentSettings: targetSettings,
            history,
            selectedId: targetSelectedId,
            paths: initialPaths,
            tooltipDelay,
            historyViewMode,
            currentRepo,
            exchange,
            fileExtsCategoryGroups,
            osHome: os.homedir()
        });
    }

    private registerMessageRouter() {
        if (!this._panel) return;
        const orchestrator = new ExportOrchestratorService(this.context, this.configService, this.processRunner, this._panel);
        const panel = this._panel;
        const notebookService = new NotebookService(
            () => this.configService.getConfiguration().get<string>('notebookChromeProfileDir', '').trim()
                || vscode.Uri.joinPath(this.context.globalStorageUri, 'chrome-sso-profile').fsPath,
            () => this.configService.getConfiguration().get<string>('notebookBaseUrl', '[https://notebook.google.com/notebook/](https://notebook.google.com/notebook/)'),
            (text) => postTerminalLog(panel, `${text}\n`),
            () => path.join(this.context.extensionPath, 'src', 'services'),
            () => this.browserDaemon.releaseProfile(
                this.configService.getChromeProfileDir(this.context.globalStorageUri.fsPath)
            )
        );
        const aiChatHandler = new AiChatHandler(
            this.context,
            this._panel,
            this.configService,
            this.state,
            this.browserDaemon,
            () => this.refreshLatestExportForAiChat(orchestrator),
            () => this.resolveRefreshExportConfigInfo(),
            (paths) => new HeadlessExportService(this.configService, this.processRunner).exportPaths(paths, {
                primaryUri: vscode.Uri.file(paths[0]),
                scriptPath: this.configService.getPythonScriptPath(this.context.extensionPath),
                panel: this._panel,
                formatOverride: 'yaml'
            })
        );
        const router = new MessageRouter(
            this._panel,
            this.historyService,
            this.configService,
            orchestrator,
            this.state,
            this.processRunner,
            notebookService,
            aiChatHandler
        );

        const ragPanel = new RagPanelHandler((message) => {
            void panel.webview.postMessage(message);
        });

        this._panel.webview.onDidReceiveMessage(async (msg) => {
            if (msg.command === 'webviewReady') {
                if (this._panel && this.rebuildWebviewHtmlIfDev()) {
                    this._panel.webview.html = this.getHtmlContent();
                    return;
                }
                await this.initWebviewData(this._currentLaunchType);
                if (this._currentLaunchType === 'add') this.updatePaths();
                if (this._ragTabRequested) {
                    this._ragTabRequested = false;
                    this._panel?.webview.postMessage({ command: 'ragShowTab' });
                }
            } else if (msg.command === 'getWorkspaceGitIdentity') {
                const root = this.configService.getActiveWorkspaceRootPath();
                const version = String(this.context.extension.packageJSON.version || '');
                try {
                    const identity = root ? await new GitService().getIdentity(root) : undefined;
                    void panel.webview.postMessage({
                        command: 'workspaceGitIdentity',
                        requestId: msg.requestId,
                        version,
                        name: identity?.name || '',
                        email: identity?.email || '',
                        error: root ? '' : 'No workspace folder open.'
                    });
                } catch (error: unknown) {
                    const detail = error instanceof Error ? error.message : String(error);
                    console.error(`[Git identity] ${detail}`);
                    void panel.webview.postMessage({
                        command: 'workspaceGitIdentity',
                        requestId: msg.requestId,
                        version,
                        error: `Unable to read Git identity: ${detail}`
                    });
                }
            } else if (typeof msg.command === 'string' && msg.command.startsWith('rag')) {
                await ragPanel.handleMessage(msg);
            } else {
                router.handleMessage(msg);
            }
        });
    }

    /** Opens the tool on the RAG tab. */
    public showRagTab(): void {
        if (this._panel) {
            this._panel.reveal(vscode.ViewColumn.One);
            this._panel.webview.postMessage({ command: 'ragShowTab' });
            return;
        }
        this._ragTabRequested = true;
        this.show('open');
    }

    private getHtmlContent(): string {
        this.rebuildWebviewHtmlIfDev();
        const htmlPath = vscode.Uri.joinPath(this.context.extensionUri, 'src', 'webview', 'webview.html');
        const html = fs.readFileSync(htmlPath.fsPath, 'utf8');
        const baseUri = this._panel!.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'src', 'webview'));
        const notebookIcon = this._panel!.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'assets', 'brands', 'notebook.png'));
        const cspSource = this._panel!.webview.cspSource;
        const nonce = crypto.randomBytes(16).toString('base64');
        return html
            .replace('<head>', `<head>\n        <base href="${baseUri}/">`)
            .replace(/\{\{notebookIcon\}\}/g, notebookIcon.toString())
            .replace(/\{\{cspSource\}\}/g, cspSource)
            .replace(/\{\{nonce\}\}/g, nonce);
    }

    private async resolveRefreshExportConfigContext(): Promise<{
        configId: string;
        configName: string;
        cfg: any;
    }> {
        const currentRepo = this.configService.getRepoName();
        const wrapper = await this.historyService.getFullWrapper(currentRepo);
        const repoEntry = wrapper.config.repo.find((r: any) => r.repo === currentRepo);
        const lastRunId = repoEntry ? repoEntry.lastRunConfigId : 'default';
        const foundEntry = lastRunId !== 'default'
            ? wrapper.history.find((h: any) => h.id === lastRunId)
            : undefined;
        if (foundEntry) {
            return {
                configId: String(foundEntry.id || lastRunId),
                configName: String(foundEntry.display || foundEntry.id || '< Default Configuration >'),
                cfg: foundEntry.config
            };
        }
        return {
            configId: 'default',
            configName: '< Default Configuration >',
            cfg: undefined
        };
    }

    private async resolveRefreshExportConfigInfo(): Promise<{ configId: string; configName: string }> {
        const { configId, configName } = await this.resolveRefreshExportConfigContext();
        return { configId, configName };
    }

    private async refreshLatestExportForAiChat(orchestrator: ExportOrchestratorService): Promise<string> {
        const { cfg } = await this.resolveRefreshExportConfigContext();
        const extensionConfig = this.configService.getConfiguration();
        const workspacePath = this.configService.getWorkspaceRootPath();

        const parsedConfigPaths = cfg?.src
            ? String(cfg.src).split(/[\r\n;]+/).map((p) => p.trim()).filter(Boolean)
            : [];
        const targetPaths = this.state.selectedPaths.length > 0
            ? [...this.state.selectedPaths]
            : (parsedConfigPaths.length > 0 ? parsedConfigPaths : (workspacePath ? [workspacePath] : []));
        if (targetPaths.length === 0) {
            throw new Error('No source paths or open workspace available to refresh export.');
        }

        const destDir = cfg?.dest || this.configService.getDefaultExportDirPath();
        const formData: Record<string, unknown> = {
            paths: targetPaths,
            destDir,
            baseFilename: cfg?.base_filename || '',
            format: cfg?.format || extensionConfig.get<string>('defaultFormat') || 'yaml',
            maxFile: cfg?.max_file ?? (extensionConfig.get<number>('maxFileSizeKb') ?? 50),
            maxChunk: cfg?.max_chunk ?? (extensionConfig.get<number>('maxChunkSizeKb') ?? 0),
            groupByExt: cfg?.groupByExt ?? (extensionConfig.get<boolean>('splitChunkByFileExtension') ?? false),
            copyGeneratedFilesToClipboard: false,
            generateTreeView: cfg?.generateTreeView ?? (extensionConfig.get<boolean>('generateTreeView') ?? true),
            logConsole: cfg?.logConsole ?? (extensionConfig.get<boolean>('generateLogConsole') ?? true),
            logFile: cfg?.logFile ?? (extensionConfig.get<boolean>('generateLogFile') ?? false),
            incPaths: cfg?.inc_paths ?? (extensionConfig.get<string>('includePathsRegex') || '.*'),
            excPaths: cfg?.exc_paths ?? (extensionConfig.get<string>('excludePathsRegex') || ''),
            incExts: cfg?.inc_ext ?? (extensionConfig.get<string>('includeExtensionsRegex') || ''),
            excExts: cfg?.exc_ext ?? (extensionConfig.get<string>('excludeExtensionsRegex') || ''),
            useGitignore: Boolean(cfg?.useGitignore),
            minify: Boolean(cfg?.minify),
            lineNumbers: Boolean(cfg?.lineNumbers),
            asciiTree: Boolean(cfg?.asciiTree),
            compressContent: Boolean(cfg?.compressContent),
            headerText: cfg?.headerText || '',
            instructionFile: cfg?.instructionFile || '',
            stdoutMode: false,
            overrideExistingExport: Boolean(cfg?.overrideExistingExport),
            includeTimestampInFilename: Boolean(cfg?.includeTimestampInFilename),
            anonymizeRules: cfg?.anonymizeRules || []
        };
        await orchestrator.run(formData);
        return destDir;
    }

    public async exportSelectedPaths(paths: string[]) {
        this.show('open'); // Ensure the Webview panel is active to receive process logs

        const extensionConfig = this.configService.getConfiguration();

        // Assemble payload using defined default settings
        const formData = {
            paths: paths,
            destDir: this.configService.getDefaultExportDirPath(),
            format: extensionConfig.get<string>('defaultFormat') || 'yaml',
            maxFile: extensionConfig.get<number>('maxFileSizeKb') ?? 50,
            maxChunk: extensionConfig.get<number>('maxChunkSizeKb') ?? 0,
            groupByExt: extensionConfig.get<boolean>('splitChunkByFileExtension') ?? false,
            copyGeneratedFilesToClipboard: extensionConfig.get<boolean>('copyGeneratedFilesToClipboard') ?? true,
            generateTreeView: extensionConfig.get<boolean>('generateTreeView') ?? true,
            logConsole: extensionConfig.get<boolean>('generateLogConsole') ?? true,
            logFile: extensionConfig.get<boolean>('generateLogFile') ?? false,
            incPaths: extensionConfig.get<string>('includePathsRegex') || '.*',
            excPaths: extensionConfig.get<string>('excludePathsRegex') || '',
            incExts: extensionConfig.get<string>('includeExtensionsRegex') || '',
            excExts: extensionConfig.get<string>('excludeExtensionsRegex') || '',
            useGitignore: false,
            minify: false,
            lineNumbers: false,
            asciiTree: false,
            compressContent: false,
            headerText: '',
            instructionFile: '',
            stdoutMode: false
        };

        if (this._panel) {
            const orchestrator = new ExportOrchestratorService(this.context, this.configService, this.processRunner, this._panel);
            await orchestrator.run(formData);
        }
    }

    public get panel(): vscode.WebviewPanel | undefined {
        return this._panel;
    }
}