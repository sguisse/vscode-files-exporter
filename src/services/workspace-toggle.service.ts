import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export interface WorkspaceToggleStatus {
    reportPath: string;
    name: string;
    icon: string;
    isActive: boolean;
    correspondencePercent: number;
    existingFiles: number;
    totalFiles: number;
    mtimeMs: number;
}

interface CachedStatusEntry {
    mtimeMs: number;
    status: WorkspaceToggleStatus;
}

/**
 * Caches evaluated workspace toggle statuses keyed by (reportPath, mtimeMs)
 * and automatically invalidates entries via a VS Code FileSystemWatcher.
 */
export class WorkspaceToggleService implements vscode.Disposable {
    private readonly cache = new Map<string, CachedStatusEntry>();
    private readonly watcher: vscode.FileSystemWatcher;

    constructor() {
        this.watcher = vscode.workspace.createFileSystemWatcher('**/*-report.json');
        this.watcher.onDidChange((uri) => this.invalidate(uri.fsPath));
        this.watcher.onDidCreate((uri) => this.invalidate(uri.fsPath));
        this.watcher.onDidDelete((uri) => this.invalidate(uri.fsPath));
    }

    public getCached(reportPath: string, mtimeMs: number): WorkspaceToggleStatus | undefined {
        const entry = this.cache.get(path.resolve(reportPath));
        if (entry && entry.mtimeMs === mtimeMs) {
            return entry.status;
        }
        return undefined;
    }

    public setCached(status: WorkspaceToggleStatus): void {
        this.cache.set(path.resolve(status.reportPath), {
            mtimeMs: status.mtimeMs,
            status
        });
    }

    public invalidate(reportPath?: string): void {
        if (!reportPath) {
            this.cache.clear();
            return;
        }
        this.cache.delete(path.resolve(reportPath));
    }

    public async scanReportFiles(scanRoots: string[]): Promise<string[]> {
        const reportFiles: string[] = [];

        const scanDir = async (dirPath: string, depth: number) => {
            try {
                const stat = await fs.promises.stat(dirPath);
                if (!stat.isDirectory()) {
                    return;
                }
                const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
                for (const entry of entries) {
                    const full = path.join(dirPath, entry.name);
                    if (entry.isFile() && entry.name.endsWith('-report.json')) {
                        reportFiles.push(full);
                    } else if (entry.isDirectory() && depth < 1) {
                        await scanDir(full, depth + 1);
                    }
                }
            } catch {
                // Ignore inaccessible search roots
            }
        };

        for (const root of scanRoots) {
            await scanDir(root, 0);
        }

        return Array.from(new Set(reportFiles));
    }

    public dispose(): void {
        this.watcher.dispose();
        this.cache.clear();
    }
}