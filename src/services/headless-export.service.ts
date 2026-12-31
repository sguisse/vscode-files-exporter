import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { ConfigService } from './config.service';
import { ProcessRunnerService } from './process-runner.service';
import { RichNotificationService } from './rich-notification.service';

export interface HeadlessExportOptions {
    scriptPath: string;
    primaryUri?: vscode.Uri;
    panel?: vscode.WebviewPanel;
    formatOverride?: string;
}

export class HeadlessExportService {
    constructor(
        private readonly configService: ConfigService,
        private readonly processRunner: ProcessRunnerService
    ) {}

    private async resolveHeadlessIndexedSubdir(baseDestDir: string, configMd5: string): Promise<string> {
        await fs.promises.mkdir(baseDestDir, { recursive: true });
        const entries = await fs.promises.readdir(baseDestDir, { withFileTypes: true });
        const folderPattern = /^(\d{3,})_([a-f0-9]{32})$/i;

        let maxIndex = 0;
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
        }

        const nextPrefix = String(maxIndex + 1).padStart(3, '0');
        const targetSubdir = path.join(baseDestDir, `${nextPrefix}_${configMd5}`);
        await fs.promises.mkdir(targetSubdir, { recursive: true });
        return targetSubdir;
    }

    public async exportPaths(paths: string[], options: HeadlessExportOptions): Promise<string[]> {
        if (paths.length === 0) return [];

        const primaryUri = options.primaryUri ?? vscode.Uri.file(paths[0]);
        let generatedFiles: string[] = [];

        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: "Exporting selected paths...",
            cancellable: false
        }, async () => {
            this.configService.ensureTargetFolderInGitignore(primaryUri);
            const extensionConfig = this.configService.getConfiguration(primaryUri);
            const script = options.scriptPath;
            const activeWs = this.configService.getActiveWorkspaceRootPath(primaryUri);
            const baseDestDir = this.configService.getDefaultExportDirPath(primaryUri);
            const baseFilename = activeWs ? path.basename(activeWs) : 'export';
            const format = options.formatOverride || extensionConfig.get<string>('defaultFormat') || 'yaml';
            const maxFile = extensionConfig.get<number>('maxFileSizeKb') ?? 50;
            const maxChunk = extensionConfig.get<number>('maxChunkSizeKb') ?? 0;
            const groupByExt = extensionConfig.get<boolean>('splitChunkByFileExtension') ?? false;

            const configMd5 = crypto
                .createHash('md5')
                .update(JSON.stringify({
                    mode: 'paths-export',
                    src: paths.map(p => path.resolve(p)),
                    dest: baseDestDir,
                    baseFilename,
                    format: format.toLowerCase(),
                    maxFile: String(maxFile),
                    maxChunk: String(maxChunk),
                    groupByExt
                }))
                .digest('hex');

            try {
                const destDir = await this.resolveHeadlessIndexedSubdir(baseDestDir, configMd5);

                const args: string[] = [
                    '--mode', 'paths-export',
                    '--dest', destDir,
                    '--base-filename', baseFilename,
                    '--format', format,
                    '--max-file', maxFile.toString(),
                    '--max-chunk', maxChunk.toString()
                ];

                if (groupByExt) args.push('--group-ext');
                args.push('--src', ...paths);

                const { code, stdout, stderr } = await this.processRunner.executePython(
                    script, args,
                    () => {},
                    () => {}
                );

                if (code === 0) {
                    const lines = stdout.split('\n');
                    let timestamp: string | undefined;

                    for (let i = lines.length - 1; i >= 0; i--) {
                        if (/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/.test(lines[i].trim())) {
                            timestamp = lines[i].trim();
                            break;
                        }
                    }

                    if (timestamp) {
                        const reportPath = path.join(destDir, `${baseFilename}-${timestamp}-report.json`);

                        if (fs.existsSync(reportPath)) {
                            const reportContent = fs.readFileSync(reportPath, 'utf8');
                            const reportData = JSON.parse(reportContent);

                            if (reportData.configuration) {
                                if (activeWs) {
                                    reportData.configuration.workspace_folder_name = path.basename(activeWs);
                                }
                                reportData.configuration.config_md5 = configMd5;
                                fs.writeFileSync(reportPath, JSON.stringify(reportData, null, 4), 'utf8');
                            }

                            const exportedCount = reportData.results?.summary?.total_exported || 0;
                            const createdCount = reportData.results?.summary?.chunks_generated || 0;
                            generatedFiles = reportData.results?.generated_files?.exports || [];

                            if (generatedFiles.length > 0) {
                                const timeoutMs = extensionConfig.get<number>('copyFilesToClipboardTimeout') ?? 10000;
                                await this.processRunner.copyFilesToClipboard(generatedFiles, timeoutMs).catch(err => {
                                    vscode.window.showErrorMessage(`Failed to copy generated files to clipboard: ${err.message}`);
                                });
                            }

                            const fallbackMessage = `✅ Export Pipeline Completed: Aggregated ${exportedCount} source file(s) into ${createdCount} output chunk(s). Generated files copied to clipboard!`;
                            const notificationService = new RichNotificationService(options.panel);
                            notificationService.show(
                                fallbackMessage,
                                {
                                    type: "success",
                                    position: "bottom-right",
                                    header: "Export Pipeline Completed",
                                    message: `
                                        Successfully aggregated <b>${exportedCount}</b> source file(s) into <b>${createdCount}</b> output chunk(s).<br/><br/>
                                        📋 <b>Generated files</b> have been successfully copied to your OS clipboard.<br/><br/>
                                        📄 <b>Exported report file saved at:</b><br/>
                                        <code>${reportPath}</code>
                                    `,
                                    actions: [
                                        { label: "📋 Copy Source Paths", command: "copy_source_paths", data: { pathsToCopy: paths } },
                                        { label: "📁 Open Report File", command: "open_report_file", data: { path: reportPath } },
                                        { label: "Dismiss", command: "close_notification" }
                                    ]
                                },
                                (command: string, payload: any) => {
                                    if (command === "open_report_file" && payload?.path) {
                                        vscode.workspace.openTextDocument(payload.path).then(
                                            doc => vscode.window.showTextDocument(doc, vscode.ViewColumn.Active),
                                            err => vscode.window.showErrorMessage(`Failed to open report file: ${err.message}`)
                                        );
                                    } else if (command === "copy_source_paths" && payload?.pathsToCopy) {
                                        vscode.env.clipboard.writeText(payload.pathsToCopy.join('\n')).then(() => {
                                            vscode.window.showInformationMessage("Source paths successfully copied to clipboard!");
                                        });
                                    }
                                }
                            );
                        }
                    } else {
                        vscode.window.showErrorMessage(`Files Exporter: Could not extract completion timestamp.`);
                    }
                } else {
                    vscode.window.showErrorMessage(`Files Exporter failed with code ${code}: ${stderr.trim()}`);
                }
            } catch (err: any) {
                vscode.window.showErrorMessage(`Files Exporter Error: ${err.message}`);
            }
        });
        return generatedFiles;
    }
}
