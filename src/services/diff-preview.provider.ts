import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { PathResolverService } from './path-resolver.service';

export interface RecoverySnapshotItem {
    zipPath: string;
    fileName: string;
    reportFolder: string;
    mtimeMs: number;
    sizeBytes: number;
}

/**
 * Virtual TextDocumentContentProvider (`files-exporter-preview://`) powering
 * native `vscode.diff` dry-run previews and recovery ZIP restoration.
 */
export class DiffPreviewProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
    public static readonly SCHEME = 'files-exporter-preview';

    private readonly contentStore = new Map<string, string>();
    private readonly _onDidChange = new vscode.EventEmitter<vscode.Uri>();
    public readonly onDidChange = this._onDidChange.event;

    public provideTextDocumentContent(uri: vscode.Uri): string {
        return this.contentStore.get(uri.toString()) ?? '';
    }

    public setVirtualContent(labelPath: string, content: string): vscode.Uri {
        const normalized = labelPath.replace(/\\/g, '/').replace(/^\/+/, '');
        const uri = vscode.Uri.parse(`${DiffPreviewProvider.SCHEME}:/${encodeURI(normalized)}`);
        this.contentStore.set(uri.toString(), content);
        this._onDidChange.fire(uri);
        return uri;
    }

    /**
     * Opens a native VS Code diff comparing an existing workspace file against
     * proposed archive/snapshot content (or empty content for removal previews).
     */
    public async openDryRunDiff(
        workspaceFilePath: string,
        proposedContent: string,
        title: string
    ): Promise<void> {
        const exists = fs.existsSync(workspaceFilePath);
        const leftUri = exists
            ? vscode.Uri.file(workspaceFilePath)
            : this.setVirtualContent(`empty/${path.basename(workspaceFilePath)}`, '');
        const rightUri = this.setVirtualContent(
            `proposed/${path.basename(workspaceFilePath)}`,
            proposedContent
        );

        await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title, {
            preview: true
        });
    }

    /**
     * Discovers pre-removal and pre-overwrite recovery ZIP snapshots across configured search roots.
     */
    public async discoverRecoverySnapshots(searchRoots: string[]): Promise<RecoverySnapshotItem[]> {
        const snapshots: RecoverySnapshotItem[] = [];
        const scanned = new Set<string>();

        const scanSnapshotsDir = async (dirPath: string): Promise<void> => {
            for (const name of ['recovery-snapshots', '.recovery-snapshots']) {
                const snapDir = path.join(dirPath, name);
                if (scanned.has(snapDir)) continue;
                scanned.add(snapDir);
                try {
                    const st = await fs.promises.stat(snapDir);
                    if (!st.isDirectory()) {
                        continue;
                    }
                    const entries = await fs.promises.readdir(snapDir, { withFileTypes: true });
                    for (const entry of entries) {
                        if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.zip')) {
                            continue;
                        }
                        const zipPath = path.join(snapDir, entry.name);
                        const fstat = await fs.promises.stat(zipPath);
                        snapshots.push({
                            zipPath,
                            fileName: entry.name,
                            reportFolder: path.basename(dirPath),
                            mtimeMs: fstat.mtimeMs,
                            sizeBytes: fstat.size
                        });
                    }
                } catch {
                    // Ignore folders without recovery snapshots.
                }
            }
        };

        for (const root of searchRoots) {
            try {
                const rootStat = await fs.promises.stat(root);
                if (!rootStat.isDirectory()) {
                    continue;
                }
                await scanSnapshotsDir(root);
                const entries = await fs.promises.readdir(root, { withFileTypes: true });
                for (const entry of entries) {
                    if (entry.isDirectory() && entry.name !== '.recovery-snapshots' && entry.name !== 'recovery-snapshots') {
                        await scanSnapshotsDir(path.join(root, entry.name));
                    }
                }
            } catch {
                // Ignore inaccessible roots
            }
        }

        return snapshots.sort((a, b) => b.mtimeMs - a.mtimeMs);
    }

    /**
     * Safely restores a `.recovery-snapshots/*.zip` archive into the active workspace
     * with Zip-Slip path traversal and symlink rejection.
     */
    public async restoreRecoverySnapshot(zipPath: string, workspaceRoot: string): Promise<number> {
        const validation = PathResolverService.validateSafeRemoval(workspaceRoot, workspaceRoot);
        if (!validation.allowed) {
            throw new Error(validation.reason || 'Restore blocked: active Git workspace is required.');
        }

        const pyCode = [
            'import json, os, re, shutil, stat, sys, zipfile',
            'zip_path = os.path.abspath(sys.argv[1])',
            'dest_root = os.path.realpath(sys.argv[2])',
            'restored = 0',
            'with zipfile.ZipFile(zip_path, "r") as zf:',
            '    for info in zf.infolist():',
            '        raw = info.filename',
            '        norm = raw.replace("\\\\", "/")',
            '        if norm.startswith("/") or re.match(r"^[a-zA-Z]:", norm) or ".." in norm.split("/"):',
            '            raise PermissionError(f"Unsafe snapshot entry: {raw}")',
            '        mode = (info.external_attr >> 16) & 0xFFFF',
            '        if mode and stat.S_ISLNK(mode):',
            '            raise PermissionError(f"Symlink entry forbidden: {raw}")',
            '        target = os.path.normpath(os.path.join(dest_root, *norm.split("/")))',
            '        if os.path.commonpath([dest_root, os.path.realpath(os.path.dirname(target))]) != dest_root:',
            '            raise PermissionError(f"Entry escapes workspace: {raw}")',
            '        if info.is_dir() or norm.endswith("/"):',
            '            os.makedirs(target, exist_ok=True)',
            '            continue',
            '        os.makedirs(os.path.dirname(target), exist_ok=True)',
            '        with zf.open(info, "r") as src, open(target, "wb") as dst:',
            '            shutil.copyfileobj(src, dst)',
            '        restored += 1',
            'print(json.dumps({"restored": restored}))'
        ].join('\n');

        const pythonCmd = process.platform === 'win32' ? 'python' : 'python3';
        const stdout = await new Promise<string>((resolve, reject) => {
            execFile(pythonCmd, ['-c', pyCode, zipPath, workspaceRoot], (err, out, stderr) => {
                if (err) {
                    reject(new Error(stderr?.trim() || err.message));
                } else {
                    resolve(out);
                }
            });
        });

        const parsed = JSON.parse((stdout || '{}').trim() || '{}');
        return Number(parsed.restored || 0);
    }

    public dispose(): void {
        this._onDidChange.dispose();
        this.contentStore.clear();
    }
}