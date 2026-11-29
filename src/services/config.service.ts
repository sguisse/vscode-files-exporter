import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';

export class ConfigService {
    private static readonly PREFIX = 'filesExporter';
    private static readonly DEFAULT_TARGET_FOLDER = '.exported-files';
    private static readonly DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS = [
        '${workspaceFolder}/${targetWorkspaceFolderName}',
        '~/.exported-files/save'
    ];

    public getConfiguration() {
        return vscode.workspace.getConfiguration(ConfigService.PREFIX);
    }

    public shouldPinWebview(): boolean {
        return this.getConfiguration().get<boolean>('pinFilesExporter') ?? true;
    }

    public shouldPinBrowserTab(): boolean {
        return this.getConfiguration().get<boolean>('pinBrowserTab') ?? true;
    }

    public getTargetWorkspaceFolderName(): string {
        const rawName = (this.getConfiguration().get<string>('targetWorkspaceFolderName') || '').trim();
        const normalized = rawName.replace(/^[\\/]+|[\\/]+$/g, '');
        return normalized || ConfigService.DEFAULT_TARGET_FOLDER;
    }

    public getDefaultExportDirPath(): string {
        return path.join(this.getWorkspaceRootPath(), this.getTargetWorkspaceFolderName());
    }

    public getDefaultToggledConfigSearchPaths(): string[] {
        return [...ConfigService.DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS];
    }

    public getToggledConfigSearchPaths(): string[] {
        const configured = this.getConfiguration().get<string[]>('toggledConfigSearchPaths');
        const rawPaths = Array.isArray(configured) && configured.length > 0
            ? configured
            : ConfigService.DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS;

        const wsRoot = this.getWorkspaceRootPath();
        const targetFolderName = this.getTargetWorkspaceFolderName();
        const homeDir = os.homedir();

        const resolvedPaths: string[] = [];
        for (const entry of rawPaths) {
            const trimmed = String(entry || '').trim();
            if (!trimmed) {
                continue;
            }

            let resolved = trimmed
                .replace(/\$\{workspaceFolder\}/g, wsRoot)
                .replace(/\$\{targetWorkspaceFolderName\}/g, targetFolderName);

            if (resolved === '~') {
                resolved = homeDir;
            } else if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
                resolved = path.join(homeDir, resolved.slice(2));
            }

            if (!path.isAbsolute(resolved)) {
                resolved = path.resolve(wsRoot, resolved);
            } else {
                resolved = path.normalize(resolved);
            }

            resolvedPaths.push(resolved);
        }

        return Array.from(new Set(resolvedPaths));
    }

    public isGitignoreAutoUpdateDisabled(): boolean {
        return this.getConfiguration().get<boolean>('disableGitignoreAutoUpdate') ?? false;
    }

    public ensureTargetFolderInGitignore(): void {
        if (this.isGitignoreAutoUpdateDisabled()) {
            return;
        }

        if (!vscode.workspace.workspaceFolders || vscode.workspace.workspaceFolders.length === 0) {
            return;
        }

        const workspaceRoot = vscode.workspace.workspaceFolders[0].uri.fsPath;
        const gitignorePath = path.join(workspaceRoot, '.gitignore');

        if (!fs.existsSync(gitignorePath)) {
            return;
        }

        const targetFolderName = this.getTargetWorkspaceFolderName();
        try {
            const content = fs.readFileSync(gitignorePath, 'utf8');
            const lines = content.split(/\r?\n/);

            const alreadyIgnored = lines.some((rawLine) => {
                const trimmed = rawLine.trim();
                if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('!')) {
                    return false;
                }
                const normalizedEntry = trimmed
                    .replace(/^\.\//, '')
                    .replace(/^\/+/, '')
                    .replace(/\/+\*{0,2}$/, '')
                    .replace(/\/+$/, '');
                return normalizedEntry === targetFolderName;
            });

            if (!alreadyIgnored) {
                const needsLeadingNewline = content.length > 0 && !content.endsWith('\n');
                const entryToAppend = `${needsLeadingNewline ? '\n' : ''}${targetFolderName}/\n`;
                fs.appendFileSync(gitignorePath, entryToAppend, 'utf8');
            }
        } catch (err) {
            console.error(`Failed to verify or update .gitignore at ${gitignorePath}:`, err);
        }
    }

    public getPythonScriptPath(extensionPath: string): string {
        const customPath = this.getConfiguration().get<string>('scriptPythonPath');
        return customPath || path.join(extensionPath, 'scripts', 'files-exporter.py');
    }

    public getHistoryFilePath(): string {
        const rawPath = this.getConfiguration().get<string>('historyYamlPath') || '~/.files-exporter-history.yaml';
        if (rawPath.startsWith('~')) {
            return path.join(os.homedir(), rawPath.slice(1));
        }
        return rawPath;
    }

    public getWorkspaceRootPath(): string {
        if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
            return vscode.workspace.workspaceFolders[0].uri.fsPath;
        }
        return os.homedir();
    }

    public getRepoName(): string {
        const wsPath = this.getWorkspaceRootPath();
        try {
            const gitRoot = execSync('git rev-parse --show-toplevel', { cwd: wsPath, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
            return path.basename(gitRoot);
        } catch {
            return path.basename(wsPath);
        }
    }

    public getFileExtsCategoryGroups(): any[] {
        const config = this.getConfiguration();
        return config.get<any[]>('fileExtsCategoryGroups') ||
               config.get<any[]>('fileextscategorygroups') || [];
    }
}