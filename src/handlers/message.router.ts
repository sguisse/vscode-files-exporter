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

export class MessageRouter {
    private exportHandler!: ExportHandler;
    private historyCommandHandler!: HistoryCommandHandler;
    private gitService = new GitService();
    private fileSystemService = new FileSystemService();
    private cachedImportTreeRoot: any = null;
    private cachedImportExtTreeRoot: any = null;

    constructor(
        private panel: vscode.WebviewPanel,
        private historyService: HistoryService,
        private configService: ConfigService,
        private orchestrator: ExportOrchestratorService,
        private state: ExtensionState,
        private processRunner: ProcessRunnerService
    ) {
        this.exportHandler = new ExportHandler(this.panel, this.orchestrator, this.historyService, this.configService);
        this.historyCommandHandler = new HistoryCommandHandler(this.panel, this.historyService, this.configService);
    }

    public async handleMessage(message: any) {
        switch (message.command) {
            case 'checkPaths': await this.handleCheckPaths(message); break;
            case 'checkOverrideStatus': await this.handleCheckOverrideStatus(message); break;
            case 'resolveIconPreview': await this.handleResolveIconPreview(message); break;
            case 'exportStandaloneBundle': await this.handleExportStandaloneBundle(message); break;
            case 'listWorkspaceToggles': await this.handleListWorkspaceToggles(); break;
            case 'toggleWorkspaceConfig': await this.handleToggleWorkspaceConfig(message); break;
            case 'loadGitignorePatterns': await this.handleLoadGitignorePatterns(message); break;
            case 'listExportReports': await this.handleListExportReports(message); break;
            case 'loadExportReport': await this.handleLoadExportReport(message); break;
            case 'loadImportTreeChildren': await this.handleLoadImportTreeChildren(message); break;
            case 'extractExportReport': await this.handleExtractExportReport(message); break;
            case 'syncPaths': this.state.selectedPaths = message.paths || []; break;
            case 'updateHistoryViewMode':
                const activeRepo = this.configService.getRepoName();
                await this.historyService.setHistoryViewMode(message.mode, activeRepo);
                break;
            case 'runExport': await this.exportHandler.handleRunExport(message); break;
            case 'killExport': this.exportHandler.handleKillExport(); break;
            case 'openPathAtCursor':
                await this.handleOpenPathAtCursor(message);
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
            case 'openFinder':
                if (message.path) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(message.path));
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
            case 'analyzeErrorStack':
                await this.handleAnalyzeErrorStack(message);
                break;
            case 'killErrorAnalysis':
                    this.handleKillErrorAnalysis();
                    break;
        }
    }

    /**
     * Resolves local file:// URLs or filesystem paths to Base64 data URIs so they can
     * be safely rendered inside the VS Code Webview without CSP/localResourceRoots blocks.
     */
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
            // Likely an emoji or plain text symbol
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

    private buildPortableRunScript(rawCommand: string, scriptFileName: string): string {
        const escapedScript = this.orchestrator.getPythonScriptPath().replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
        let adapted = rawCommand.replace(
            new RegExp(`(['"]?)${escapedScript}\\1`),
            `"\${SCRIPT_DIR}/${scriptFileName}"`
        );

        if (!adapted.includes(`\${SCRIPT_DIR}/${scriptFileName}`)) {
            adapted = adapted.replace(
                /(['"]?)[^'"\s]*files-exporter\.py\1/,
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
        const shContent = this.buildPortableRunScript(rawCommand, scriptFileName);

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

    private resolveEntryRelativeDir(entryFolder: string, workspaceFolderName: string, normalizedSources: string[]): string {
        if (!entryFolder) return '';

        if (workspaceFolderName) {
            const segments = entryFolder.replace(/\\/g, '/').split('/').filter(Boolean);
            let matchIdx = -1;
            for (let i = segments.length - 1; i >= 0; i--) {
                if (segments[i] === workspaceFolderName) {
                    matchIdx = i;
                    break;
                }
            }
            if (matchIdx !== -1) {
                const relSegments = segments.slice(matchIdx + 1);
                return relSegments.length > 0 ? path.join(...relSegments) : '';
            }
        }

        const resolvedFolder = path.resolve(entryFolder);
        const matchedRoot = normalizedSources.find((src) => resolvedFolder === src || resolvedFolder.startsWith(src + path.sep));
        if (matchedRoot) {
            return path.relative(matchedRoot, resolvedFolder);
        }

        return path.basename(resolvedFolder);
    }

    private collectTargetPathsForReport(reportPath: string, wsPath: string): string[] {
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        const exportFiles: string[] = report?.results?.generated_files?.exports || [];
        const sourceDirs: string[] = report?.configuration?.source_dirs || [];
        const workspaceFolderName: string = String(report?.configuration?.workspace_folder_name || '').trim();
        const normalizedSources = sourceDirs.map((s) => path.resolve(s));
        const outPaths = new Set<string>();

        for (const archivePath of exportFiles) {
            if (!fs.existsSync(archivePath)) continue;
            const entries = this.parseExportedArchiveEntries(archivePath);
            for (const entry of entries) {
                const fullName = entry.extension ? `${entry.filename}.${entry.extension}` : entry.filename;
                if (!fullName) continue;

                const relDir = this.resolveEntryRelativeDir(entry.folder, workspaceFolderName, normalizedSources);
                outPaths.add(path.join(wsPath, relDir, fullName));
            }
        }
        return Array.from(outPaths);
    }

    private async handleListWorkspaceToggles() {
        const wsPath = this.configService.getWorkspaceRootPath();
        const homeSaveDir = path.join(os.homedir(), '.exported-files', 'save');
        const wsExportDir = this.configService.getDefaultExportDirPath();
        const scanRoots = Array.from(new Set([homeSaveDir, wsExportDir]));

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

                const targetPaths = this.collectTargetPathsForReport(reportPath, wsPath);
                const totalFiles = targetPaths.length;
                const existingFiles = targetPaths.filter((p) => fs.existsSync(p)).length;
                const correspondencePercent = totalFiles > 0 ? Math.round((existingFiles / totalFiles) * 100) : 0;
                const isActive = totalFiles > 0 && correspondencePercent >= 80;

                byKey.set(dedupeKey, {
                    reportPath,
                    name,
                    icon,
                    isActive,
                    correspondencePercent,
                    existingFiles,
                    totalFiles,
                    mtimeMs: stat.mtimeMs
                });
            } catch {
                // Skip malformed reports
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
                await this.extractReportFilesToTarget(reportPath, wsPath);
            } else {
                const targetPaths = this.collectTargetPathsForReport(reportPath, wsPath);
                const touchedDirs = new Set<string>();
                let removedCount = 0;

                for (const targetFile of targetPaths) {
                    const resolved = path.resolve(targetFile);
                    if (!resolved.startsWith(wsPath + path.sep)) continue;
                    if (fs.existsSync(resolved)) {
                        await fs.promises.rm(resolved, { force: true });
                        removedCount++;
                        touchedDirs.add(path.dirname(resolved));
                    }
                }

                const sortedDirs = Array.from(touchedDirs).sort((a, b) => b.length - a.length);
                for (const dir of sortedDirs) {
                    let curr = dir;
                    while (curr.startsWith(wsPath + path.sep) && curr !== wsPath) {
                        try {
                            const remaining = await fs.promises.readdir(curr);
                            if (remaining.length === 0) {
                                await fs.promises.rmdir(curr);
                                curr = path.dirname(curr);
                            } else {
                                break;
                            }
                        } catch {
                            break;
                        }
                    }
                }

                vscode.window.showInformationMessage(`🗑️ Removed ${removedCount} file(s) from workspace.`);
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
        } catch {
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

    private async handleListExportReports(message: any) {
        const wsPath = this.configService.getWorkspaceRootPath();
        let targetDir = (message.destDir || '').trim() || this.configService.getDefaultExportDirPath();
        if (!path.isAbsolute(targetDir)) {
            targetDir = path.join(wsPath, targetDir);
        }

        const reports: Array<{ fileName: string; filePath: string; sizeBytes: number; modifiedAt: string; mtimeMs: number; tsKey: string; reportIcon: string }> = [];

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
                            reportIcon: this.readReportIcon(fullPath)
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

        this.panel.webview.postMessage({
            command: 'exportReportsListResult',
            destDir: targetDir,
            reports
        });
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
                error: `Report file not found: ${reportPath}`
            });
            return;
        }

        try {
            const raw = fs.readFileSync(reportPath, 'utf8');
            const parsed = JSON.parse(raw);

            let treeRoot = parsed?.results?.tree_manifest?.root || null;
            if (!treeRoot) {
                const companionTreePath = reportPath.replace(/-report\.json$/, '-tree.json');
                if (fs.existsSync(companionTreePath)) {
                    try {
                        const treeRaw = fs.readFileSync(companionTreePath, 'utf8');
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

            this.panel.webview.postMessage({
                command: 'exportReportDetailResult',
                reportPath,
                fileName: path.basename(reportPath),
                report: lightReport,
                hasTree: Boolean(treeRoot),
                viewMode,
                rootNode
            });
        } catch (err: any) {
            this.panel.webview.postMessage({
                command: 'exportReportDetailResult',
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

    private parseExportedArchiveEntries(filePath: string): Array<{ filename: string; extension: string; folder: string; content: string; partIndex: number }> {
        const ext = path.extname(filePath).toLowerCase();
        const raw = fs.readFileSync(filePath, 'utf8');
        const entries: Array<{ filename: string; extension: string; folder: string; content: string; partIndex: number }> = [];

        if (ext === '.json') {
            const parsed = JSON.parse(raw);
            const files = Array.isArray(parsed?.files) ? parsed.files : [];
            for (const f of files) {
                entries.push({
                    filename: String(f.filename || ''),
                    extension: String(f.extension || ''),
                    folder: String(f.path || ''),
                    content: String(f.content ?? ''),
                    partIndex: Number(f.part_index || 1)
                });
            }
        } else if (ext === '.xml') {
            const fileRegex = /<file>([\s\S]*?)<\/file>/g;
            let match: RegExpExecArray | null;
            while ((match = fileRegex.exec(raw)) !== null) {
                const block = match[1];
                const fname = (block.match(/<filename>([\s\S]*?)<\/filename>/) || [])[1]?.trim() || '';
                const fext = (block.match(/<extension>([\s\S]*?)<\/extension>/) || [])[1]?.trim() || '';
                const fpath = (block.match(/<path>([\s\S]*?)<\/path>/) || [])[1]?.trim() || '';
                const pIdx = Number((block.match(/<part_index>(\d+)<\/part_index>/) || [])[1] || 1);
                const cdata = (block.match(/<content><!\[CDATA\[([\s\S]*?)\]\]><\/content>/) || [])[1] || '';
                entries.push({
                    filename: fname,
                    extension: fext,
                    folder: fpath,
                    content: cdata.replace(/\]\]\]\]><!\[CDATA\[>/g, ']]>'),
                    partIndex: pIdx
                });
            }
        } else if (ext === '.yaml' || ext === '.yml') {
            const lines = raw.split(/\r?\n/);
            let current: { filename: string; extension: string; folder: string; partIndex: number; contentLines: string[] } | null = null;
            let inContent = false;
            const flush = () => {
                if (current) {
                    entries.push({
                        filename: current.filename,
                        extension: current.extension,
                        folder: current.folder,
                        content: current.contentLines.join('\n'),
                        partIndex: current.partIndex
                    });
                    current = null;
                }
            };
            const unquote = (v: string) => {
                const t = v.trim();
                if (t.startsWith('"') && t.endsWith('"')) {
                    try { return JSON.parse(t); } catch { return t.slice(1, -1); }
                }
                return t;
            };
            for (const line of lines) {
                if (line.startsWith('  - filename:')) {
                    flush();
                    inContent = false;
                    current = { filename: unquote(line.slice('  - filename:'.length)), extension: '', folder: '', partIndex: 1, contentLines: [] };
                } else if (current && !inContent && line.startsWith('    extension:')) {
                    current.extension = unquote(line.slice('    extension:'.length));
                } else if (current && !inContent && line.startsWith('    path:')) {
                    current.folder = unquote(line.slice('    path:'.length));
                } else if (current && !inContent && line.startsWith('    part_index:')) {
                    current.partIndex = Number(line.slice('    part_index:'.length).trim()) || 1;
                } else if (current && !inContent && line.startsWith('    content:')) {
                    inContent = true;
                } else if (current && inContent) {
                    if (line.startsWith('      ')) {
                        current.contentLines.push(line.slice(6));
                    } else if (line === '') {
                        current.contentLines.push('');
                    }
                }
            }
            flush();
        }

        return entries;
    }

    private async extractReportFilesToTarget(reportPath: string, targetBaseDir: string): Promise<number> {
        const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
        const exportFiles: string[] = report?.results?.generated_files?.exports || [];
        const sourceDirs: string[] = report?.configuration?.source_dirs || [];
        const workspaceFolderName: string = String(report?.configuration?.workspace_folder_name || '').trim();

        if (exportFiles.length === 0) {
            vscode.window.showWarningMessage('No exported archive files found in this report.');
            return 0;
        }

        const normalizedSources = sourceDirs.map((s) => path.resolve(s));
        const reassembled = new Map<string, Array<{ partIndex: number; content: string }>>();

        for (const archivePath of exportFiles) {
            if (!fs.existsSync(archivePath)) continue;
            const entries = this.parseExportedArchiveEntries(archivePath);

            for (const entry of entries) {
                const fullName = entry.extension ? `${entry.filename}.${entry.extension}` : entry.filename;
                if (!fullName) continue;

                const relDir = this.resolveEntryRelativeDir(entry.folder, workspaceFolderName, normalizedSources);
                const outPath = path.join(targetBaseDir, relDir, fullName);
                if (!reassembled.has(outPath)) {
                    reassembled.set(outPath, []);
                }
                reassembled.get(outPath)!.push({ partIndex: entry.partIndex, content: entry.content });
            }
        }

        let extractedCount = 0;
        for (const [outPath, parts] of reassembled.entries()) {
            parts.sort((a, b) => a.partIndex - b.partIndex);
            const fullContent = parts.map((p) => p.content).join('');
            await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
            await fs.promises.writeFile(outPath, fullContent, 'utf8');
            extractedCount++;
        }

        vscode.window.showInformationMessage(`✅ Extracted ${extractedCount} file(s) into ${targetBaseDir}`);
        return extractedCount;
    }

    private async handleExtractExportReport(message: any) {
        const reportPath: string = message.reportPath || '';
        const mode: 'workspace' | 'custom' = message.mode === 'custom' ? 'custom' : 'workspace';
        const wsPath = this.configService.getWorkspaceRootPath();

        if (!reportPath || !fs.existsSync(reportPath)) {
            vscode.window.showErrorMessage(`Cannot extract: report not found at ${reportPath}`);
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
                return;
            }
            targetBaseDir = picked[0].fsPath;
        }

        try {
            await this.extractReportFilesToTarget(reportPath, targetBaseDir);
        } catch (err: any) {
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
                let clean = (rawPath || '').replace(/^['"]|['"]$/g, '').trim();
                if (!clean) continue;
                if (!path.isAbsolute(clean)) {
                    clean = path.join(wsPath, clean);
                }
                clean = path.resolve(clean);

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
                this.panel.webview.postMessage({ command: 'terminalLog', text: `\n🛑 Error log scanning process killed manually via interface selection parameters.\n` });
                vscode.window.showWarningMessage("Error Analysis Process Terminated Successfully.");
            }
        }
    }

    private async handleAnalyzeErrorStack(message: any) {
        const { stackType, content, includeOutWorkspace } = message;
        const wsPath = this.configService.getWorkspaceRootPath();

        this.panel.webview.postMessage({ command: 'terminalLog', text: `\n⏳ [Backend Analysis] Starting extraction for stack type: ${stackType} (Include out workspace: ${includeOutWorkspace ? 'Yes' : 'No'})\n` });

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
                this.panel.webview.postMessage({ command: 'terminalLog', text: `\x1b[94m${err}\x1b[0m` });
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

            this.panel.webview.postMessage({ command: 'terminalLog', text: `✨ [Backend Analysis] Service completed. Found ${paths.length} matching file path(s).\n` });
        } catch (e: any) {
            this.panel.webview.postMessage({ command: 'terminalLog', text: `\x1b[91m❌ [Backend Analysis] Error: ${e.message}\x1b[0m\n` });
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
        let cleanPath = rawPath.replace(/^['"]|['"]$/g, '').trim();
        if (!cleanPath) return;

        if (!path.isAbsolute(cleanPath)) {
            cleanPath = path.join(wsPath, cleanPath);
        }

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
            const invalidPaths = this.fileSystemService.getInvalidPaths(message.paths || [], wsPath);
            this.panel.webview.postMessage({ command: 'checkPathsResult', invalidPaths });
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
            this.panel.webview.postMessage({ command: 'terminalLog', text: `\x1b[93m${result.message}\x1b[0m\n` });
            return;
        }

        if (result.files.length === 0 && result.message) {
            this.panel.webview.postMessage({ command: 'terminalLog', text: `\n✨ [Git Diff Sync]: ${result.message}\n` });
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
        this.panel.webview.postMessage({ command: 'terminalLog', text: `\n🌿 [Git Diff Sync Complete]: Injected ${additionsCount} remote delta file(s) into Source Manifest layout.\n` });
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
            if (pyOut) this.panel.webview.postMessage({ command: 'terminalLog', text: `\n🐍 [Python Clipboard]:\n${pyOut}\n` });
            this.panel.webview.postMessage({ command: 'terminalLog', text: `\n📋 Copied and verified ${latestFiles.length} file(s) to OS clipboard.\n` });
            vscode.window.showInformationMessage(`Copied and verified ${latestFiles.length} file(s) to clipboard.`);
        } catch (err: any) {
            vscode.window.showErrorMessage(`Failed to copy files: ${err.message}`);
        }
    }

    private async handleClearDestDirectory(message: any) {
        try {
            const destDir = message.path;
            if (!destDir || !this.fileSystemService.exists(destDir)) {
                vscode.window.showWarningMessage('Destination directory does not exist or is empty.');
                return;
            }
            const choice = await vscode.window.showWarningMessage(
                `Are you sure you want to permanently delete all contents inside: ${destDir}?`,
                { modal: true }, 'Clean Directory'
            );
            if (choice === 'Clean Directory') {
                await this.fileSystemService.clearDirectory(destDir);
                vscode.window.showInformationMessage('Destination directory content successfully cleaned.');
                this.panel.webview.postMessage({ command: 'terminalLog', text: `\n🧹 Destination directory cleared: ${destDir}\n` });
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
        } catch (err: any) { this.panel.webview.postMessage({ command: 'terminalLog', text: `Filter Error: ${err.message}\n` }); }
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