import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { ConfigService } from './config.service';
import { ProcessRunnerService } from './process-runner.service';
import { PathResolverService } from './path-resolver.service';
import { FileSystemService } from './file-system.service';

const EXPORT_TASK_ID = 'export-run';
const FILTER_SIM_TASK_ID = 'filter-sim';

export class ExportOrchestratorService {
    private isExportRunning = false;
    private isCancelled = false;
    private fileSystemService = new FileSystemService();

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly configService: ConfigService,
        private readonly processRunner: ProcessRunnerService,
        private readonly webviewPanel: vscode.WebviewPanel
    ) {}

    public getPythonScriptPath(): string {
        return this.configService.getPythonScriptPath(this.context.extensionPath);
    }

    public cancelActiveExport(): boolean {
        this.isCancelled = true;
        const killedProcess = this.processRunner.killActiveTask(EXPORT_TASK_ID);
        return killedProcess || this.isExportRunning;
    }

    public async checkOverrideTarget(formData: any): Promise<{ exists: boolean; folderName: string | null; configMd5: string }> {
        const workspaceRoot = this.configService.getWorkspaceRootPath();
        const absoluteSourcesArray = this.makePathsAbsolute(formData.paths || [], workspaceRoot);
        const baseDestDirectory = this.makeSinglePathAbsolute(formData.destDir, workspaceRoot);
        const defaultBaseFilename = workspaceRoot ? path.basename(workspaceRoot) : 'export';
        const baseFilename = formData.baseFilename?.trim() || defaultBaseFilename;

        const configMd5 = this.computeConfigMd5(formData, absoluteSourcesArray, baseDestDirectory, baseFilename);

        if (!fs.existsSync(baseDestDirectory)) {
            return { exists: false, folderName: null, configMd5 };
        }

        try {
            const entries = await fs.promises.readdir(baseDestDirectory, { withFileTypes: true });
            const folderPattern = /^(\d{3})_([a-f0-9]{32})$/i;
            for (const entry of entries) {
                if (!entry.isDirectory()) {
                    continue;
                }
                const match = entry.name.match(folderPattern);
                if (match && match[2].toLowerCase() === configMd5.toLowerCase()) {
                    return { exists: true, folderName: entry.name, configMd5 };
                }
            }
        } catch {
            // Ignore unreadable destination directory
        }

        return { exists: false, folderName: null, configMd5 };
    }

    private makePathsAbsolute(paths: string[], workspaceRoot: string): string[] {
        return paths
            .map(p => PathResolverService.resolvePath(p, workspaceRoot))
            .filter(info => Boolean(info.rawPath))
            .map(info => info.resolvedPath);
    }

    private makeSinglePathAbsolute(p: string, workspaceRoot: string): string {
        const info = PathResolverService.resolvePath(p, workspaceRoot);
        return info.rawPath ? info.resolvedPath : workspaceRoot;
    }

    private computeConfigMd5(formData: any, absoluteSources: string[], baseDestDir: string, baseFilename: string): string {
        const normalizedConfig = {
            src: absoluteSources,
            dest: baseDestDir,
            baseFilename,
            baseFilenameIcon: (formData.baseFilenameIcon || '').trim(),
            enableToggledConfigInWorkspace: !!formData.enableToggledConfigInWorkspace,
            format: (formData.format || 'yaml').toLowerCase(),
            maxFile: String(formData.maxFile ?? '50'),
            maxChunk: String(formData.maxChunk ?? '0'),
            groupByExt: !!formData.groupByExt,
            copyGeneratedFilesToClipboard: !!formData.copyGeneratedFilesToClipboard,
            generateTreeView: formData.generateTreeView !== false,
            logConsole: formData.logConsole !== false,
            logFile: !!formData.logFile,
            incPaths: formData.incPaths || '',
            excPaths: formData.excPaths || '',
            incExts: formData.incExts || '',
            excExts: formData.excExts || '',
            useGitignore: !!formData.useGitignore,
            minify: !!formData.minify,
            lineNumbers: !!formData.lineNumbers,
            asciiTree: !!formData.asciiTree,
            headerText: (formData.headerText || '').trim(),
            instructionFile: (formData.instructionFile || '').trim(),
            stdoutMode: !!formData.stdoutMode,
            includeTimestampInFilename: formData.includeTimestampInFilename !== false,
            anonymizeRules: Array.isArray(formData.anonymizeRules) ? formData.anonymizeRules : [],
            splitFileMaxLines: String(formData.splitFileMaxLines ?? '0'),
            splitFileMaxKb: String(formData.splitFileMaxKb ?? '0'),
            splitFilePattern: (formData.splitFilePattern || '').trim(),
            ...(formData.compressContent ? { compressContent: true } : {})
        };
        return crypto.createHash('md5').update(JSON.stringify(normalizedConfig)).digest('hex');
    }

    private async resolveIndexedExportSubdir(
        baseDestDir: string,
        configMd5: string,
        overrideExisting: boolean,
        workspaceRoot: string
    ): Promise<string> {
        await fs.promises.mkdir(baseDestDir, { recursive: true });
        const entries = await fs.promises.readdir(baseDestDir, { withFileTypes: true });
        const folderPattern = /^(\d{3})_([a-f0-9]{32})$/i;

        let maxIndex = 0;
        let existingMatchDir: string | null = null;

        for (const entry of entries) {
            if (!entry.isDirectory()) {
                continue;
            }
            const match = entry.name.match(folderPattern);
            if (!match) {
                continue;
            }
            const idx = parseInt(match[1], 10);
            if (idx > maxIndex) {
                maxIndex = idx;
            }
            if (match[2].toLowerCase() === configMd5.toLowerCase()) {
                existingMatchDir = path.join(baseDestDir, entry.name);
            }
        }

        if (overrideExisting && existingMatchDir) {
            // MANDATORY GUARDRAIL: Removal is ONLY allowed inside current workspace AND when .git exists
            const validation = PathResolverService.validateSafeRemoval(existingMatchDir, workspaceRoot);
            if (!validation.allowed) {
                vscode.window.showWarningMessage(
                    `🛑 Override deletion blocked: ${validation.reason} Creating a new indexed export folder instead.`
                );
            } else {
                await this.fileSystemService.clearDirectory(existingMatchDir, workspaceRoot);
                return existingMatchDir;
            }
        }

        const nextPrefix = String(maxIndex + 1).padStart(3, '0');
        const targetSubdir = path.join(baseDestDir, `${nextPrefix}_${configMd5}`);
        await fs.promises.mkdir(targetSubdir, { recursive: true });
        return targetSubdir;
    }

    private async verifyFilesReady(filePaths: string[], retries = 5, delay = 500): Promise<boolean> {
        for (const filePath of filePaths) {
            if (this.isCancelled) {
                return false;
            }
            for (let i = 0; i < retries; i++) {
                if (this.isCancelled) {
                    return false;
                }
                try {
                    await fs.promises.access(filePath, fs.constants.R_OK);
                    const stats = await fs.promises.stat(filePath);
                    if (stats.size > 0) {
                        break;
                    }
                } catch {
                    if (i === retries - 1) {
                        return false;
                    }
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }
        return !this.isCancelled;
    }

    public async run(formData: any): Promise<void> {
        this.isExportRunning = true;
        this.isCancelled = false;

        const script = this.configService.getPythonScriptPath(this.context.extensionPath);
        const workspaceRoot = this.configService.getWorkspaceRootPath();

        const absoluteSourcesArray = this.makePathsAbsolute(formData.paths || [], workspaceRoot);
        const baseDestDirectory = this.makeSinglePathAbsolute(formData.destDir, workspaceRoot);
        const concatenatedSources = absoluteSourcesArray.join(',');
        const defaultBaseFilename = workspaceRoot ? path.basename(workspaceRoot) : 'export';
        const baseFilename = formData.baseFilename?.trim() || defaultBaseFilename;
        const baseFilenameIcon = formData.baseFilenameIcon?.trim() || '';
        const enableToggledConfigInWorkspace = !!formData.enableToggledConfigInWorkspace;
        const includeTimestampInFilename = formData.includeTimestampInFilename !== false;
        const overrideExistingExport = !!formData.overrideExistingExport;

        const configMd5 = this.computeConfigMd5(formData, absoluteSourcesArray, baseDestDirectory, baseFilename);
        const effectiveDestDir = formData.stdoutMode
            ? baseDestDirectory
            : await this.resolveIndexedExportSubdir(baseDestDirectory, configMd5, overrideExistingExport, workspaceRoot);

        const runtimeTransmittedData = {
            ...formData,
            destDir: effectiveDestDir,
            baseFilename,
            baseFilenameIcon,
            enableToggledConfigInWorkspace,
            includeTimestampInFilename,
            configMd5
        };

        const execArgs = this.buildArgs(runtimeTransmittedData, concatenatedSources);
        const displayArgs = this.buildDisplayArgs(runtimeTransmittedData, concatenatedSources);

        const fullCommand = `python3 '${script}' ${displayArgs.join(' ')}`;
        this.webviewPanel.webview.postMessage({ command: 'updateCommand', text: fullCommand });

        try {
            if (this.isCancelled) {
                return;
            }

            const { code, signal, stdout, stderr } = await this.processRunner.executePython(
                script,
                execArgs,
                (out) => {
                    if (!this.isCancelled) {
                        this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: out });
                    }
                },
                (err) => {
                    if (!this.isCancelled) {
                        this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\x1b[91mERROR: ${err}\x1b[0m` });
                    }
                },
                EXPORT_TASK_ID
            );

            if (this.isCancelled || signal !== null || code === null) {
                return;
            }

            if (code === 0) {
                this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n✅ Process exited safely.\n` });
                vscode.window.showInformationMessage("Export Complete!");
                const generatedFiles = this.parseAndSendReport(
                    stdout,
                    runtimeTransmittedData.destDir,
                    runtimeTransmittedData.baseFilename,
                    runtimeTransmittedData.baseFilenameIcon,
                    includeTimestampInFilename,
                    configMd5,
                    enableToggledConfigInWorkspace
                );
                const isReady = await this.verifyFilesReady(generatedFiles);
                if (this.isCancelled) {
                    return;
                }
                if (isReady && runtimeTransmittedData.copyGeneratedFilesToClipboard && !runtimeTransmittedData.stdoutMode) {
                    await this.copyGeneratedFilesToClipboard(generatedFiles);
                } else if (!isReady) {
                    this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n❌ Clipboard copy failed: Files not ready after generation.\n` });
                }
            } else {
                const lastErrorLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop();
                const detail = lastErrorLine ? `: ${lastErrorLine}` : '';
                this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n❌ Process exited with code ${code}${detail}\n` });
                vscode.window.showErrorMessage(`Export engine failed with exit code ${code}${detail}`);
            }
        } catch (e: any) {
            if (this.isCancelled || (e.message && e.message.includes('Error: kill'))) {
                return;
            }
            vscode.window.showErrorMessage(`Engine Error : ${e.message}`);
        } finally {
            this.isExportRunning = false;
        }
    }

    private buildArgs(formData: any, sources: string): string[] {
        const args: string[] = ['--src', sources, '--dest', formData.destDir, '--base-filename', formData.baseFilename || 'export', '--format', formData.format];
        if (formData.includeTimestampInFilename === false) args.push('--no-timestamp');
        if (formData.enableToggledConfigInWorkspace) args.push('--enable-toggled-config-in-workspace');
        if (formData.mode) args.push('--mode', formData.mode);
        if (formData.maxFile) args.push('--max-file', formData.maxFile.toString());
        if (formData.maxChunk) args.push('--max-chunk', formData.maxChunk.toString());
        if (formData.groupByExt) args.push('--group-ext');
        if (formData.logConsole) args.push('--log-console');
        if (formData.logFile) args.push('--log-file');
        if (formData.generateTreeView) args.push('--tree-view');
        if (formData.useGitignore) args.push('--use-gitignore');
        if (formData.minify) args.push('--minify');
        if (formData.lineNumbers) args.push('--line-numbers');
        if (formData.asciiTree) args.push('--ascii-tree');
        if (formData.headerText && formData.headerText.trim()) args.push('--header-text', formData.headerText.trim());
        if (formData.instructionFile && formData.instructionFile.trim()) args.push('--instruction-file', formData.instructionFile.trim());
        if (formData.stdoutMode) args.push('--stdout');
        if (formData.compressContent) args.push('--compress');

        if (Array.isArray(formData.anonymizeRules) && formData.anonymizeRules.length > 0) {
            args.push('--anonymize-rules', JSON.stringify(formData.anonymizeRules));
        }
        if (Number(formData.splitFileMaxLines) > 0) {
            args.push('--split-file-max-lines', String(formData.splitFileMaxLines));
        }
        if (Number(formData.splitFileMaxKb) > 0) {
            args.push('--split-file-max-kb', String(formData.splitFileMaxKb));
        }
        if (formData.splitFilePattern && formData.splitFilePattern.trim()) {
            args.push('--split-file-pattern', formData.splitFilePattern.trim());
        }

        const cleanFilters = (val: string) => val.split(/[\n,]/).map(s => s.trim()).filter(s => s).join(',');
        if (formData.incPaths) args.push('--inc-paths', cleanFilters(formData.incPaths));
        if (formData.excPaths) args.push('--exc-paths', cleanFilters(formData.excPaths));
        if (formData.incExts) args.push('--inc-ext', cleanFilters(formData.incExts));
        if (formData.excExts) args.push('--exc-ext', cleanFilters(formData.excExts));
        return args;
    }

    private buildDisplayArgs(formData: any, sources: string): string[] {
        const args: string[] = ['--src', `'${sources}'`, '--dest', `'${formData.destDir}'`, '--base-filename', `'${formData.baseFilename || 'export'}'`, '--format', `'${formData.format}'`];
        if (formData.includeTimestampInFilename === false) args.push('--no-timestamp');
        if (formData.enableToggledConfigInWorkspace) args.push('--enable-toggled-config-in-workspace');
        if (formData.mode) args.push('--mode', `'${formData.mode}'`);
        if (formData.maxFile) args.push('--max-file', `'${formData.maxFile}'`);
        if (formData.maxChunk) args.push('--max-chunk', `'${formData.maxChunk}'`);
        if (formData.groupByExt) args.push('--group-ext');
        if (formData.logConsole) args.push('--log-console');
        if (formData.logFile) args.push('--log-file');
        if (formData.generateTreeView) args.push('--tree-view');
        if (formData.useGitignore) args.push('--use-gitignore');
        if (formData.minify) args.push('--minify');
        if (formData.lineNumbers) args.push('--line-numbers');
        if (formData.asciiTree) args.push('--ascii-tree');
        if (formData.headerText && formData.headerText.trim()) args.push('--header-text', `'${formData.headerText.trim()}'`);
        if (formData.instructionFile && formData.instructionFile.trim()) args.push('--instruction-file', `'${formData.instructionFile.trim()}'`);
        if (formData.stdoutMode) args.push('--stdout');
        if (formData.compressContent) args.push('--compress');

        if (Array.isArray(formData.anonymizeRules) && formData.anonymizeRules.length > 0) {
            args.push('--anonymize-rules', `'${JSON.stringify(formData.anonymizeRules)}'`);
        }
        if (Number(formData.splitFileMaxLines) > 0) {
            args.push('--split-file-max-lines', `'${formData.splitFileMaxLines}'`);
        }
        if (Number(formData.splitFileMaxKb) > 0) {
            args.push('--split-file-max-kb', `'${formData.splitFileMaxKb}'`);
        }
        if (formData.splitFilePattern && formData.splitFilePattern.trim()) {
            args.push('--split-file-pattern', `'${formData.splitFilePattern.trim()}'`);
        }

        const cleanFilters = (val: string) => val.split(/[\n,]/).map(s => s.trim()).filter(s => s).join(',');
        if (formData.incPaths) args.push('--inc-paths', `'${cleanFilters(formData.incPaths)}'`);
        if (formData.excPaths) args.push('--exc-paths', `'${cleanFilters(formData.excPaths)}'`);
        if (formData.incExts) args.push('--inc-ext', `'${cleanFilters(formData.incExts)}'`);
        if (formData.excExts) args.push('--exc-ext', `'${cleanFilters(formData.excExts)}'`);
        return args;
    }

    private parseAndSendReport(
        stdout: string,
        destDirOverride: string,
        baseFilename: string,
        baseFilenameIcon: string = '',
        includeTimestampInFilename: boolean = true,
        configMd5: string = '',
        enableToggledConfigInWorkspace: boolean = false
    ): string[] {
        const lines = stdout.split('\n');
        let timestamp: string | undefined;
        for (let i = lines.length - 1; i >= 0; i--) {
            if (/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(lines[i].trim())) {
                timestamp = lines[i].trim();
                break;
            }
        }
        if (timestamp) {
            const destDir = destDirOverride || this.configService.getDefaultExportDirPath();
            const prefix = includeTimestampInFilename ? `${baseFilename}-${timestamp}` : baseFilename;
            const reportFileName = `${prefix}-report.json`;
            const reportPath = path.join(destDir, reportFileName);
            if (fs.existsSync(reportPath)) {
                const reportContent = fs.readFileSync(reportPath, 'utf8');
                const reportData = JSON.parse(reportContent);
                if (!reportData.results) reportData.results = {};
                if (!reportData.results.generated_files) reportData.results.generated_files = {};
                if (!reportData.results.summary) reportData.results.summary = {};
                reportData.results.generated_files.reports = [path.join(destDir, reportFileName)];
                reportData.results.generated_files.logs = fs.existsSync(path.join(destDir, `${prefix}.log`)) ? [path.join(destDir, `${prefix}.log`)] : [];

                const exportedTreePath = path.join(destDir, `${prefix}-exported-tree.json`);
                const legacyTreePath = path.join(destDir, `${prefix}-tree.json`);
                if (fs.existsSync(exportedTreePath)) {
                    reportData.results.tree_manifest = JSON.parse(fs.readFileSync(exportedTreePath, 'utf8'));
                } else if (fs.existsSync(legacyTreePath)) {
                    reportData.results.tree_manifest = JSON.parse(fs.readFileSync(legacyTreePath, 'utf8'));
                }

                const excludedTreePath = path.join(destDir, `${prefix}-excluded-tree.json`);
                if (fs.existsSync(excludedTreePath)) {
                    reportData.results.excluded_tree_manifest = JSON.parse(fs.readFileSync(excludedTreePath, 'utf8'));
                }

                const exportedFilesList = (reportData.results.generated_files.exports || []).filter((filePath: string) => fs.existsSync(filePath));
                let totalTokens = 0;

                for (const filePath of exportedFilesList) {
                    try {
                        const text = fs.readFileSync(filePath, 'utf8').replace(/\r/g, '');
                        const normalized = text.replace(/\s+/g, ' ').trim();

                        const charCount = normalized.length;
                        const wordCount = normalized ? normalized.split(' ').length : 0;

                        const charEstimate = charCount / 4;
                        const wordEstimate = wordCount * 0.75;

                        const blended = (charEstimate + wordEstimate) / 2;
                        totalTokens += Math.max(0, Math.round(blended));
                    } catch (err) {
                        console.error('Error calculating file tokens:', filePath, err);
                    }
                }

                reportData.results.estimatedInputTokens = totalTokens;
                if (!reportData.results.summary.total_estimated_tokens || reportData.results.summary.total_estimated_tokens === 0) {
                    reportData.results.summary.total_estimated_tokens = totalTokens;
                }
                if (baseFilenameIcon) {
                    reportData.results.reportIcon = baseFilenameIcon;
                    if (reportData.configuration) {
                        reportData.configuration.base_filename_icon = baseFilenameIcon;
                    }
                }
                if (reportData.configuration) {
                    const activeWs = this.configService.getWorkspaceRootPath();
                    if (activeWs) {
                        reportData.configuration.workspace_folder_name = path.basename(activeWs);
                    }
                    reportData.configuration.enable_toggled_config_in_workspace = enableToggledConfigInWorkspace;
                    if (configMd5) {
                        reportData.configuration.config_md5 = configMd5;
                    }
                }

                try {
                    const persistedReport = {
                        ...reportData,
                        results: { ...reportData.results }
                    };
                    delete persistedReport.results.tree_manifest;
                    delete persistedReport.results.excluded_tree_manifest;
                    fs.writeFileSync(reportPath, JSON.stringify(persistedReport, null, 4), 'utf8');
                } catch (writeErr) {
                    console.error('Failed to persist enriched report metadata:', writeErr);
                }

                this.webviewPanel.webview.postMessage({ command: 'updateExportReport', data: reportData.results });
                return (reportData.results.generated_files.exports || []).filter((filePath: string) => fs.existsSync(filePath));
            }
        }
        return [];
    }

    private async copyGeneratedFilesToClipboard(filePaths: string[]) {
        if (filePaths.length === 0) {
            this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n⚠️ Clipboard auto-copy skipped: no generated export files found.\n` });
            return;
        }

        try {
            const timeoutMs = this.configService.getConfiguration().get<number>('copyFilesToClipboardTimeout') ?? 10000;
            const pyOut = await this.processRunner.copyFilesToClipboard(filePaths, timeoutMs);
            if (pyOut) this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n🐍 [Python Clipboard]:\n${pyOut}\n` });
            this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n📋 Auto-copied and verified ${filePaths.length} generated file(s) to OS clipboard.\n` });
            vscode.window.showInformationMessage(`Copied and verified ${filePaths.length} generated file(s) to clipboard.`);
        } catch (err: any) {
            this.webviewPanel.webview.postMessage({ command: 'terminalLog', text: `\n❌ Clipboard auto-copy failed: ${err.message}\n` });
            vscode.window.showErrorMessage(`Clipboard verification failed: ${err.message}`);
        }
    }

    public async simulateFilters(payload: any): Promise<void> {
        const script = this.configService.getPythonScriptPath(this.context.extensionPath);

        // Cancel any superseded filter simulation without affecting an active export run
        this.processRunner.killActiveTask(FILTER_SIM_TASK_ID);

        const args: string[] = [
            '--mode', 'filter-check',
            '--paths-to-check', payload.input
        ];

        const cleanFilters = (val: string) => val.split(/[\n,]/).map(s => s.trim()).filter(s => s).join(',');

        if (payload.incPaths) args.push('--inc-paths', cleanFilters(payload.incPaths));
        if (payload.excPaths) args.push('--exc-paths', cleanFilters(payload.excPaths));
        if (payload.incExts) args.push('--inc-ext', cleanFilters(payload.incExts));
        if (payload.excExts) args.push('--exc-ext', cleanFilters(payload.excExts));

        try {
            const { code, signal } = await this.processRunner.executePython(
                script,
                args,
                () => {},
                () => {},
                FILTER_SIM_TASK_ID
            );
            if (signal !== null) {
                return;
            }
            this.webviewPanel.webview.postMessage({ command: 'simulateFiltersResult', code });
        } catch (err: any) {
            console.error(`[Orchestrator Backend] 💥 Python process CRASHED:`, err);
            this.webviewPanel.webview.postMessage({ command: 'simulateFiltersResult', code: 2 });
        }
    }
}