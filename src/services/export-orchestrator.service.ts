import { postTerminalLog } from './output-log.service';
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
// Indexed export folders are `NNN_<ID>`; the ID is the config MD5, or the Base Filename with Override existing.
const INDEXED_FOLDER_PATTERN = /^(\d{3,})_(.+)$/;
const INDEXED_FOLDER_UNSAFE_CHARS = /[\\/:*?"<>|\x00-\x1f]/g;

export class ExportOrchestratorService {
    private isExportRunning = false;
    private isCancelled = false;
    public lastExport: { directory: string; baseFilename: string } | null = null;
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
        const folderId = this.indexedFolderId(!!formData.overrideExistingExport, configMd5, baseFilename);

        if (!fs.existsSync(baseDestDirectory)) {
            return { exists: false, folderName: null, configMd5 };
        }

        const entries = await fs.promises.readdir(baseDestDirectory, { withFileTypes: true });
        let folderName: string | null = null;
        let latestIndex = -1;
        for (const entry of entries) {
            if (!entry.isDirectory()) {
                continue;
            }
            const match = entry.name.match(INDEXED_FOLDER_PATTERN);
            if (match && match[2].toLowerCase() === folderId.toLowerCase() && Number(match[1]) > latestIndex) {
                latestIndex = Number(match[1]);
                folderName = entry.name;
            }
        }

        return { exists: folderName !== null, folderName, configMd5 };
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

    /** Subfolder ID: the config MD5, or the Base Filename (sanitized for a folder name) when Override existing is checked. */
    private indexedFolderId(overrideExisting: boolean, configMd5: string, baseFilename: string): string {
        return overrideExisting ? baseFilename.replace(INDEXED_FOLDER_UNSAFE_CHARS, '_') : configMd5;
    }

    private async resolveIndexedExportSubdir(
        baseDestDir: string,
        configMd5: string,
        overrideExisting: boolean,
        baseFilename: string,
        workspaceRoot: string,
        countTxtFiles: boolean
    ): Promise<{ directory: string; previousTxtCount: number } | null> {
        await fs.promises.mkdir(baseDestDir, { recursive: true });
        const entries = await fs.promises.readdir(baseDestDir, { withFileTypes: true });
        const folderId = this.indexedFolderId(overrideExisting, configMd5, baseFilename);

        let maxIndex = 0;
        let matchIndex = -1;
        let existingMatchDir: string | null = null;

        for (const entry of entries) {
            if (!entry.isDirectory()) {
                continue;
            }
            const match = entry.name.match(INDEXED_FOLDER_PATTERN);
            if (!match) {
                continue;
            }
            const idx = parseInt(match[1], 10);
            if (idx > maxIndex) {
                maxIndex = idx;
            }
            if (match[2].toLowerCase() === folderId.toLowerCase() && idx > matchIndex) {
                matchIndex = idx;
                existingMatchDir = path.join(baseDestDir, entry.name);
            }
        }

        if (overrideExisting && existingMatchDir) {
            const previousTxtCount = countTxtFiles ? await this.countTxtFiles(existingMatchDir) : 0;
            const validation = PathResolverService.validateSafeRemoval(existingMatchDir, workspaceRoot);
            let allowNonGitWorkspace = false;
            if (!validation.allowed) {
                const info = PathResolverService.resolvePath(existingMatchDir, workspaceRoot);
                if (info.isExternal) {
                    const workspaceValidation = PathResolverService.validateSafeRemoval(workspaceRoot, workspaceRoot, true);
                    if (!workspaceValidation.allowed) {
                        throw new Error(`Override blocked: ${workspaceValidation.reason}`);
                    }
                    const folderStat = await fs.promises.lstat(existingMatchDir);
                    if (!folderStat.isDirectory()) {
                        throw new Error('Override blocked: export folder is not a directory.');
                    }
                    const realPath = await fs.promises.realpath(existingMatchDir);
                    const choice = await vscode.window.showWarningMessage(
                        `Warning: this export folder is outside the current workspace ("${workspaceRoot}").`,
                        { modal: true, detail: `This action will permanently replace all existing contents in folder:\n${realPath}` },
                        { title: 'Validate' },
                        { title: 'Cancel', isCloseAffordance: true }
                    );
                    if (choice?.title !== 'Validate' || this.isCancelled) {
                        return null;
                    }
                    if (this.configService.getWorkspaceRootPath() !== workspaceRoot) {
                        throw new Error('Override blocked: the active workspace has changed.');
                    }
                    await this.fileSystemService.clearConfirmedExternalExport(existingMatchDir, realPath, folderStat, workspaceRoot);
                    return { directory: realPath, previousTxtCount };
                }
                const withoutGit = PathResolverService.validateSafeRemoval(existingMatchDir, workspaceRoot, true);
                if (!withoutGit.allowed || PathResolverService.hasGitDirectory(workspaceRoot)) {
                    throw new Error(`Override blocked: ${validation.reason}`);
                }
                const choice = await vscode.window.showWarningMessage(
                    `Warning: no ".git" directory found in the current workspace ("${workspaceRoot}").`,
                    { modal: true, detail: `This action will replace the existing contents in folder:\n${existingMatchDir}` },
                    { title: 'Validate' },
                    { title: 'Cancel', isCloseAffordance: true }
                );
                if (choice?.title !== 'Validate' || this.isCancelled) {
                    return null;
                }
                allowNonGitWorkspace = true;
            }
            if (this.isCancelled) return null;
            await this.fileSystemService.clearDirectory(existingMatchDir, workspaceRoot, allowNonGitWorkspace);
            return { directory: existingMatchDir, previousTxtCount };
        }

        const nextPrefix = String(maxIndex + 1).padStart(3, '0');
        const targetSubdir = path.join(baseDestDir, `${nextPrefix}_${folderId}`);
        await fs.promises.mkdir(targetSubdir, { recursive: true });
        return { directory: targetSubdir, previousTxtCount: 0 };
    }

    private async countTxtFiles(directory: string): Promise<number> {
        const entries = await fs.promises.readdir(directory, { withFileTypes: true });
        return entries.filter(entry => entry.isFile() && path.extname(entry.name).toLowerCase() === '.txt').length;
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

    public async run(formData: any): Promise<{ previousTxtCount: number; currentTxtCount: number } | void> {
        this.isExportRunning = true;
        this.isCancelled = false;
        this.lastExport = null;

        try {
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
            const indexedDir = formData.stdoutMode
                ? null
                : await this.resolveIndexedExportSubdir(baseDestDirectory, configMd5, overrideExistingExport, baseFilename, workspaceRoot, !!formData.notebook);
            if (!formData.stdoutMode && indexedDir === null) {
                postTerminalLog(this.webviewPanel, '\nExport aborted: override cancelled.\n');
                return;
            }
            const effectiveDestDir = indexedDir?.directory ?? baseDestDirectory;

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

            if (this.isCancelled) {
                return;
            }

            const { code, signal, stdout, stderr } = await this.processRunner.executePython(
                script,
                execArgs,
                (out) => {
                    if (!this.isCancelled) {
                        postTerminalLog(this.webviewPanel, out);
                    }
                },
                (err) => {
                    if (!this.isCancelled) {
                        postTerminalLog(this.webviewPanel, `\x1b[91mERROR: ${err}\x1b[0m`);
                    }
                },
                EXPORT_TASK_ID
            );

            if (this.isCancelled || signal !== null || code === null) {
                return;
            }

            if (code === 0) {
                postTerminalLog(this.webviewPanel, `\n✅ Process exited safely.\n`);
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
                if (indexedDir) {
                    this.lastExport = { directory: effectiveDestDir, baseFilename };
                }
                if (isReady && runtimeTransmittedData.copyGeneratedFilesToClipboard && !runtimeTransmittedData.stdoutMode) {
                    await this.copyGeneratedFilesToClipboard(generatedFiles);
                } else if (!isReady) {
                    postTerminalLog(this.webviewPanel, `\n❌ Clipboard copy failed: Files not ready after generation.\n`);
                }
                if (formData.notebook && indexedDir && !this.isCancelled) {
                    const currentTxtCount = await this.countTxtFiles(effectiveDestDir);
                    if (currentTxtCount !== indexedDir.previousTxtCount) {
                        return { previousTxtCount: indexedDir.previousTxtCount, currentTxtCount };
                    }
                }
            } else {
                const lastErrorLine = stderr.trim().split(/\r?\n/).filter(Boolean).pop();
                const detail = lastErrorLine ? `: ${lastErrorLine}` : '';
                postTerminalLog(this.webviewPanel, `\n❌ Process exited with code ${code}${detail}\n`);
                vscode.window.showErrorMessage(`Export engine failed with exit code ${code}${detail}`);
            }
        } catch (e: any) {
            if (this.isCancelled || (e.message && e.message.includes('Error: kill'))) {
                return;
            }
            postTerminalLog(this.webviewPanel, `\n❌ Export failed: ${e.message}\n`);
            vscode.window.showErrorMessage(`Export failed: ${e.message}`);
        } finally {
            this.isExportRunning = false;
            this.webviewPanel.webview.postMessage({ command: 'exportFinished' });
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
            postTerminalLog(this.webviewPanel, `\n⚠️ Clipboard auto-copy skipped: no generated export files found.\n`);
            return;
        }

        try {
            const timeoutMs = this.configService.getConfiguration().get<number>('copyFilesToClipboardTimeout') ?? 10000;
            const pyOut = await this.processRunner.copyFilesToClipboard(filePaths, timeoutMs);
            if (pyOut) postTerminalLog(this.webviewPanel, `\n🐍 [Python Clipboard]:\n${pyOut}\n`);
            postTerminalLog(this.webviewPanel, `\n📋 Auto-copied and verified ${filePaths.length} generated file(s) to OS clipboard.\n`);
            vscode.window.showInformationMessage(`Copied and verified ${filePaths.length} generated file(s) to clipboard.`);
        } catch (err: any) {
            postTerminalLog(this.webviewPanel, `\n❌ Clipboard auto-copy failed: ${err.message}\n`);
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