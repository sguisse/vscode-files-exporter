import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '../services/config.service';
import { ProcessRunnerService } from '../services/process-runner.service';
import { PathResolverService } from '../services/path-resolver.service';
import { WorkspaceToggleService, WorkspaceToggleStatus } from '../services/workspace-toggle.service';

type KitTreeChangeEvent = WorkspaceKitTreeItem | undefined | void;

export class WorkspaceKitTreeItem extends vscode.TreeItem {
    constructor(public readonly kit: WorkspaceToggleStatus) {
        super(kit.name, vscode.TreeItemCollapsibleState.None);
        this.description = `${kit.correspondencePercent}% (${kit.existingFiles}/${kit.totalFiles})`;
        this.tooltip = new vscode.MarkdownString(
            `**${kit.name}**\n\n` +
            `- Status: ${kit.isActive ? 'Active in workspace' : 'Inactive'}\n` +
            `- Match: ${kit.correspondencePercent}% (${kit.existingFiles}/${kit.totalFiles} files)\n` +
            `- Report: \`${kit.reportPath}\``
        );
        this.iconPath = new vscode.ThemeIcon(
            kit.isActive ? 'check' : 'circle-outline',
            kit.isActive ? new vscode.ThemeColor('testing.iconPassed') : undefined
        );
        this.contextValue = kit.isActive ? 'workspaceKitActive' : 'workspaceKitInactive';
        this.command = {
            command: 'files-exporter.toggleKitFromView',
            title: kit.isActive ? 'Remove Kit from Workspace' : 'Reintegrate Kit into Workspace',
            arguments: [kit]
        };
    }
}

export class WorkspaceKitsTreeProvider implements vscode.TreeDataProvider<WorkspaceKitTreeItem> {
    private readonly _onDidChangeTreeData = new vscode.EventEmitter<KitTreeChangeEvent>();
    public readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    private latestKits: WorkspaceToggleStatus[] = [];

    constructor(
        private readonly extensionPath: string,
        private readonly configService: ConfigService,
        private readonly processRunner: ProcessRunnerService,
        private readonly toggleService: WorkspaceToggleService,
        private readonly onKitsUpdated?: (kits: WorkspaceToggleStatus[]) => void
    ) {}

    public refresh(): void {
        this.toggleService.invalidate();
        this._onDidChangeTreeData.fire();
    }

    public getLatestKits(): WorkspaceToggleStatus[] {
        return [...this.latestKits];
    }

    public getTreeItem(element: WorkspaceKitTreeItem): vscode.TreeItem {
        return element;
    }

    public async getChildren(): Promise<WorkspaceKitTreeItem[]> {
        const wsPath = this.configService.getWorkspaceRootPath();
        if (!wsPath) {
            this.latestKits = [];
            this.onKitsUpdated?.([]);
            return [];
        }

        const scanRoots = this.configService.getToggledConfigSearchPaths();
        const reportFiles = await this.toggleService.scanReportFiles(scanRoots);
        const importerPath = path.join(
            path.dirname(this.configService.getPythonScriptPath(this.extensionPath)),
            'files-importer.py'
        );

        const byKey = new Map<string, WorkspaceToggleStatus>();
        const pendingMeta: Array<{
            reportPath: string;
            name: string;
            icon: string;
            dedupeKey: string;
            mtimeMs: number;
        }> = [];

        for (const reportPath of reportFiles) {
            try {
                const stat = await fs.promises.stat(reportPath);
                const cached = this.toggleService.getCached(reportPath, stat.mtimeMs);
                if (cached) {
                    const existing = byKey.get(cached.name);
                    if (!existing || existing.mtimeMs < cached.mtimeMs) {
                        byKey.set(cached.name, cached);
                    }
                    continue;
                }

                const raw = await fs.promises.readFile(reportPath, 'utf8');
                const parsed = JSON.parse(raw);
                if (!parsed?.configuration?.enable_toggled_config_in_workspace) {
                    continue;
                }

                const name = parsed.configuration.base_filename || path.basename(reportPath, '-report.json');
                const icon = String(parsed.configuration.base_filename_icon || parsed.results?.reportIcon || '').trim();
                const dedupeKey = parsed.configuration.config_md5 || name;

                pendingMeta.push({ reportPath, name, icon, dedupeKey, mtimeMs: stat.mtimeMs });
            } catch {
                // Skip malformed or unreadable reports
            }
        }

        if (pendingMeta.length > 0 && fs.existsSync(importerPath)) {
            try {
                const { code, stdout } = await this.processRunner.executePython(
                    importerPath,
                    ['--mode', 'batch-status', '--reports-stdin', '--target-dir', wsPath],
                    () => {},
                    () => {},
                    'kit-batch-status',
                    JSON.stringify(pendingMeta.map((m) => m.reportPath))
                );

                if (code === 0) {
                    const batchPayload = JSON.parse((stdout || '{}').trim() || '{}');
                    const resultsMap = batchPayload.results || {};
                    for (const meta of pendingMeta) {
                        const statusRes = resultsMap[meta.reportPath];
                        if (!statusRes || statusRes.status !== 'ok') {
                            continue;
                        }
                        const status: WorkspaceToggleStatus = {
                            reportPath: meta.reportPath,
                            name: meta.name,
                            icon: meta.icon,
                            isActive: Boolean(statusRes.is_active),
                            correspondencePercent: Number(statusRes.correspondence_percent || 0),
                            existingFiles: Number(statusRes.existing_files || 0),
                            totalFiles: Number(statusRes.total_files || 0),
                            mtimeMs: meta.mtimeMs
                        };
                        this.toggleService.setCached(status);
                        const existing = byKey.get(meta.dedupeKey);
                        if (!existing || existing.mtimeMs < status.mtimeMs) {
                            byKey.set(meta.dedupeKey, status);
                        }
                    }
                }
            } catch {
                // Ignore batch evaluation errors
            }
        }

        this.latestKits = Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
        this.onKitsUpdated?.(this.latestKits);
        return this.latestKits.map((kit) => new WorkspaceKitTreeItem(kit));
    }

    public async toggleKit(kit: WorkspaceToggleStatus): Promise<void> {
        const wsPath = this.configService.getWorkspaceRootPath();
        if (!wsPath) {
            vscode.window.showWarningMessage('🛑 No open workspace folder detected.');
            return;
        }

        const importerPath = path.join(
            path.dirname(this.configService.getPythonScriptPath(this.extensionPath)),
            'files-importer.py'
        );
        if (!fs.existsSync(importerPath)) {
            vscode.window.showErrorMessage(`Python importer script not found at: ${importerPath}`);
            return;
        }

        const enable = !kit.isActive;
        if (!enable) {
            const validation = PathResolverService.validateSafeRemoval(wsPath, wsPath);
            if (!validation.allowed) {
                vscode.window.showWarningMessage(`🛑 ${validation.reason}`);
                return;
            }
        }

        const args = enable
            ? ['--mode', 'extract', '--report', kit.reportPath, '--target-dir', wsPath, '--check-git-clean']
            : [
                '--mode', 'remove',
                '--report', kit.reportPath,
                '--target-dir', wsPath,
                '--workspace-root', wsPath,
                '--require-git',
                '--require-toggle-flag',
                '--backup-before-remove',
                '--check-git-clean'
            ];

        const runOp = async (extraArgs: string[] = []): Promise<void> => {
            const { code, stdout, stderr } = await this.processRunner.executePython(
                importerPath,
                [...args, ...extraArgs],
                () => {},
                () => {},
                `kit-toggle-${kit.name}`
            );

            if (code === 4) {
                const choice = await vscode.window.showWarningMessage(
                    `⚠️ Uncommitted or untracked Git changes detected in "${kit.name}" target files. Snapshot and proceed anyway?`,
                    { modal: true },
                    'Snapshot & Proceed'
                );
                if (choice === 'Snapshot & Proceed') {
                    await runOp(['--force']);
                }
                return;
            }

            if (code !== 0) {
                let errMsg = stderr.trim() || `Exited with code ${code}`;
                try {
                    const parsed = JSON.parse(errMsg);
                    if (parsed?.error) {
                        errMsg = parsed.error;
                    }
                } catch {
                    // Keep raw stderr
                }
                vscode.window.showErrorMessage(`Kit toggle failed: ${errMsg}`);
                return;
            }

            const payload = JSON.parse((stdout || '{}').trim() || '{}');
            if (enable) {
                vscode.window.showInformationMessage(`✅ Reintegrated "${kit.name}" (${payload.extracted_count ?? 0} file(s)).`);
            } else {
                const snap = payload.recovery_snapshot ? ` Snapshot: ${path.basename(payload.recovery_snapshot)}.` : '';
                vscode.window.showInformationMessage(`🗑️ Removed "${kit.name}" (${payload.removed_count ?? 0} file(s)).${snap}`);
            }
            this.refresh();
        };

        await runOp();
    }
}