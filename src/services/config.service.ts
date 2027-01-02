import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { execSync } from 'child_process';

export class ConfigService {
    private static readonly PREFIX = 'filesExporter';
    private static readonly DEFAULT_FILE_EXPORTER_FOLDER = '.file-exporter';
    private static readonly DEFAULT_EXPORTED_FILES_FOLDER = '$targetWorkspaceFileExporterFolder/exported-files';
    private static readonly EXPORTED_FOLDER_PLACEHOLDER = /\$\{targetExportedFilesFolder\}/g;
    private static readonly GIT_PATCH_ASSETS = ['git-generated.patch', 'update-from-git-patch.sh'];
    private static readonly DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS = [
        '${workspaceFolder}/${targetExportedFilesFolder}',
        '~/.exported-files/save'
    ];

    public getConfiguration(scopeUri?: vscode.Uri) {
        return vscode.workspace.getConfiguration(ConfigService.PREFIX, scopeUri);
    }

    public shouldPinWebview(): boolean {
        return this.getConfiguration().get<boolean>('pinFilesExporter') ?? true;
    }

    public shouldPinBrowserTab(): boolean {
        return this.getConfiguration().get<boolean>('pinBrowserTab') ?? true;
    }

    public getTargetWorkspaceFileExporterFolder(): string {
        return this.normalizeRelativeFolder(this.getConfiguration().get<string>('targetWorkspaceFileExporterFolder'))
            || ConfigService.DEFAULT_FILE_EXPORTER_FOLDER;
    }

    /** Exported files folder relative to the workspace, with `$targetWorkspaceFileExporterFolder` expanded. */
    public getTargetExportedFilesFolder(): string {
        const raw = this.getConfiguration().get<string>('targetExportedFilesFolder') || ConfigService.DEFAULT_EXPORTED_FILES_FOLDER;
        const expanded = raw.replace(/\$\{?targetWorkspaceFileExporterFolder\}?/g, this.getTargetWorkspaceFileExporterFolder());
        return this.normalizeRelativeFolder(expanded) || `${this.getTargetWorkspaceFileExporterFolder()}/exported-files`;
    }

    private normalizeRelativeFolder(rawName: string | undefined): string {
        return String(rawName || '').trim().replace(/^[\\/]+|[\\/]+$/g, '');
    }

    /**
     * Returns true only when at least one real workspace folder is open in VS Code.
     */
    public hasOpenWorkspace(): boolean {
        return Boolean(vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0);
    }

    /**
     * Resolves the active workspace folder path in single-root or multi-root workspaces.
     * Returns undefined when no workspace folder is open (never falls back to os.homedir()).
     */
    public getActiveWorkspaceRootPath(resourceUri?: vscode.Uri): string | undefined {
        const folders = vscode.workspace.workspaceFolders;
        if (!folders || folders.length === 0) {
            return undefined;
        }

        if (resourceUri) {
            const matched = vscode.workspace.getWorkspaceFolder(resourceUri);
            if (matched) {
                return matched.uri.fsPath;
            }
        }

        const activeEditorUri = vscode.window.activeTextEditor?.document?.uri;
        if (activeEditorUri && activeEditorUri.scheme === 'file') {
            const matchedActive = vscode.workspace.getWorkspaceFolder(activeEditorUri);
            if (matchedActive) {
                return matchedActive.uri.fsPath;
            }
        }

        return folders[0].uri.fsPath;
    }

    /**
     * Returns the active workspace root path when a workspace is open,
     * or empty string '' when no workspace is open so destructive guardrails
     * never mistake os.homedir() for an open workspace boundary.
     */
    public getWorkspaceRootPath(resourceUri?: vscode.Uri): string {
        return this.getActiveWorkspaceRootPath(resourceUri) || '';
    }

    public getDefaultExportDirPath(resourceUri?: vscode.Uri): string {
        const activeWs = this.getActiveWorkspaceRootPath(resourceUri);
        if (activeWs) {
            return path.join(activeWs, this.getTargetExportedFilesFolder());
        }
        return path.join(os.homedir(), '.exported-files', 'save');
    }

    public getDefaultToggledConfigSearchPaths(): string[] {
        return [...ConfigService.DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS];
    }

    public getToggledConfigSearchPaths(resourceUri?: vscode.Uri): string[] {
        const configured = this.getConfiguration(resourceUri).get<string[]>('toggledConfigSearchPaths');
        const rawPaths = Array.isArray(configured) && configured.length > 0
            ? configured
            : ConfigService.DEFAULT_TOGGLED_CONFIG_SEARCH_PATHS;

        const activeWs = this.getActiveWorkspaceRootPath(resourceUri);
        const targetFolderName = this.getTargetExportedFilesFolder();
        const homeDir = os.homedir();

        const resolvedPaths: string[] = [];
        for (const entry of rawPaths) {
            const trimmed = String(entry || '').trim();
            if (!trimmed) {
                continue;
            }

            if (!activeWs && trimmed.includes('${workspaceFolder}')) {
                continue;
            }

            let resolved = trimmed
                .replace(/\$\{workspaceFolder\}/g, activeWs || '')
                .replace(ConfigService.EXPORTED_FOLDER_PLACEHOLDER, targetFolderName);

            if (resolved === '~') {
                resolved = homeDir;
            } else if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
                resolved = path.join(homeDir, resolved.slice(2));
            }

            if (!path.isAbsolute(resolved)) {
                if (!activeWs) {
                    continue;
                }
                resolved = path.resolve(activeWs, resolved);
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

    public ensureWorkspaceStorage(extensionPath?: string): void {
        for (const folder of vscode.workspace.workspaceFolders || []) {
            const storageDir = path.join(folder.uri.fsPath, this.getTargetWorkspaceFileExporterFolder());
            try {
                fs.mkdirSync(storageDir, { recursive: true });
                try {
                    fs.writeFileSync(path.join(storageDir, '.gitignore'), '*\n', { flag: 'wx' });
                } catch (error: unknown) {
                    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
                }
                if (extensionPath) {
                    this.copyMissingGitPatchAssets(extensionPath, path.join(storageDir, 'git-patch'));
                }
            } catch (error: unknown) {
                const detail = error instanceof Error ? error.message : String(error);
                console.error(`Failed to initialize workspace storage at ${storageDir}:`, error);
                void vscode.window.showErrorMessage(`Failed to initialize Files Exporter storage: ${detail}`);
            }
        }
    }

    /** Copies the git-patch tools into the workspace; an existing file is never overwritten (COPYFILE_EXCL). */
    private copyMissingGitPatchAssets(extensionPath: string, targetDir: string): void {
        const sourceDir = path.join(extensionPath, 'assets', 'ai-chat', 'git-patch');
        fs.mkdirSync(targetDir, { recursive: true });
        for (const fileName of ConfigService.GIT_PATCH_ASSETS) {
            try {
                fs.copyFileSync(path.join(sourceDir, fileName), path.join(targetDir, fileName), fs.constants.COPYFILE_EXCL);
            } catch (error: unknown) {
                if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
            }
        }
    }

    private ensureIgnoreEntries(ignoreFilePath: string, entries: string[]): void {
        if (!fs.existsSync(ignoreFilePath)) {
            return;
        }
        try {
            let content = fs.readFileSync(ignoreFilePath, 'utf8');
            const existingNormalized = new Set(
                content
                    .split(/\r?\n/)
                    .map((rawLine) => rawLine.trim())
                    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
                    .map((line) =>
                        line
                            .replace(/^\.\//, '')
                            .replace(/^\/+/, '')
                            .replace(/\/+\*{0,2}$/, '')
                            .replace(/\/+$/, '')
                    )
            );

            const missing = entries.filter((entry) => {
                const norm = entry.replace(/\/+$/, '');
                return !existingNormalized.has(norm);
            });

            if (missing.length > 0) {
                const needsLeadingNewline = content.length > 0 && !content.endsWith('\n');
                const block = `${needsLeadingNewline ? '\n' : ''}${missing.join('\n')}\n`;
                fs.appendFileSync(ignoreFilePath, block, 'utf8');
            }
        } catch (err) {
            console.error(`Failed to verify or update ignore file at ${ignoreFilePath}:`, err);
        }
    }

    /**
     * Ensures the target export folder and secret anonymization maps are excluded
     * from IDE AI indexing (.copilotignore / .aiexclude) when those files exist.
     */
    public ensureAiExcludeGovernance(resourceUri?: vscode.Uri): void {
        const workspaceRoot = this.getActiveWorkspaceRootPath(resourceUri);
        if (!workspaceRoot) {
            return;
        }

        const targetFolderName = this.getTargetExportedFilesFolder();
        const requiredEntries = [`${targetFolderName}/`, '*-anonymization-map.json'];
        for (const ignoreName of ['.copilotignore', '.aiexclude']) {
            this.ensureIgnoreEntries(path.join(workspaceRoot, ignoreName), requiredEntries);
        }
    }

    public ensureTargetFolderInGitignore(resourceUri?: vscode.Uri): void {
        if (this.isGitignoreAutoUpdateDisabled()) {
            return;
        }

        const workspaceRoot = this.getActiveWorkspaceRootPath(resourceUri);
        if (!workspaceRoot) {
            return;
        }

        const targetFolderName = this.getTargetExportedFilesFolder();
        this.ensureIgnoreEntries(path.join(workspaceRoot, '.gitignore'), [`${targetFolderName}/`]);
        this.ensureAiExcludeGovernance(resourceUri);
    }

    public getPythonScriptPath(extensionPath: string): string {
        const customPath = this.getConfiguration().get<string>('scriptPythonPath');
        return customPath || path.join(extensionPath, 'scripts', 'files-exporter.py');
    }

    public getHistoryFilePath(): string {
        const rawPath = this.getConfiguration().get<string>('historyYamlPath') || '~/files-exporter/.files-exporter-history.yaml';
        if (rawPath.startsWith('~')) {
            return path.join(os.homedir(), rawPath.slice(1));
        }
        return rawPath;
    }

    public getRepoName(resourceUri?: vscode.Uri): string {
        const wsPath = this.getActiveWorkspaceRootPath(resourceUri);
        if (!wsPath) {
            return 'no-workspace';
        }
        try {
            const gitRoot = execSync('git rev-parse --show-toplevel', { cwd: wsPath, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8' }).trim();
            return path.basename(gitRoot);
        } catch {
            return path.basename(wsPath);
        }
    }

    public resolveConfiguredPath(rawPath: string | undefined, fallbackPath: string, resourceUri?: vscode.Uri): string {
        const trimmed = String(rawPath || '').trim();
        if (!trimmed) {
            return fallbackPath;
        }
        const activeWs = this.getActiveWorkspaceRootPath(resourceUri);
        const targetFolderName = this.getTargetExportedFilesFolder();
        const homeDir = os.homedir();

        let resolved = trimmed
            .replace(/\$\{workspaceFolder\}/g, activeWs || homeDir)
            .replace(ConfigService.EXPORTED_FOLDER_PLACEHOLDER, targetFolderName);

        if (resolved === '~') {
            resolved = homeDir;
        } else if (resolved.startsWith('~/') || resolved.startsWith('~\\')) {
            resolved = path.join(homeDir, resolved.slice(2));
        }

        if (!path.isAbsolute(resolved)) {
            return path.resolve(activeWs || homeDir, resolved);
        }
        return path.normalize(resolved);
    }

    public getAiChatRawConfigSetting(key: string, resourceUri?: vscode.Uri): string {
        return (this.getConfiguration(resourceUri).get<string>(`aiChat.${key}`) || '').trim();
    }

    public getAiChatHistoryPath(resourceUri?: vscode.Uri): string {
        const raw = this.getConfiguration(resourceUri).get<string>('aiChat.historyPath')
            || '~/files-exporter/.files-exporter-ai-chat-history.jsonl';
        return this.resolveConfiguredPath(
            raw,
            path.join(os.homedir(), 'files-exporter', '.files-exporter-ai-chat-history.jsonl'),
            resourceUri
        );
    }

    public getAiChatChromeIdleTimeoutMs(resourceUri?: vscode.Uri): number {
        const minutes = this.getConfiguration(resourceUri).get<number>('aiChat.chromeIdleTimeoutMinutes') ?? 30;
        const clamped = Math.max(1, Math.min(480, Number.isFinite(minutes) ? minutes : 30));
        return clamped * 60 * 1000;
    }

    public getAiChatHeadless(resourceUri?: vscode.Uri): boolean {
        return this.getConfiguration(resourceUri).get<boolean>('aiChat.headless') ?? false;
    }

    public getAiChatResponseTimeoutSeconds(resourceUri?: vscode.Uri): number {
        const raw = this.getConfiguration(resourceUri).get<number>('aiChat.responseTimeoutSeconds') ?? 60;
        const num = Number.isFinite(raw) ? Math.round(raw) : 60;
        return Math.max(5, Math.min(600, num));
    }

    public getAiChatPatchTempFilePath(resourceUri?: vscode.Uri): string {
        const raw = this.getConfiguration(resourceUri).get<string>('aiChat.patchTempFilePath')
            || 'dev-tools/git-patch/git-generated.patch';
        const activeWs = this.getActiveWorkspaceRootPath(resourceUri);
        const fallback = activeWs
            ? path.join(activeWs, 'dev-tools', 'git-patch', 'git-generated.patch')
            : path.join(os.tmpdir(), 'files-exporter-git-generated.patch');
        return this.resolveConfiguredPath(raw, fallback, resourceUri);
    }

    public getChromeProfileDir(globalStoragePath: string, resourceUri?: vscode.Uri): string {
        const configured = this.getConfiguration(resourceUri).get<string>('notebookChromeProfileDir', '').trim();
        return configured || path.join(globalStoragePath, 'chrome-sso-profile');
    }

    public getFileExtsCategoryGroups(): any[] {
        const config = this.getConfiguration();
        return config.get<any[]>('fileExtsCategoryGroups') ||
               config.get<any[]>('fileextscategorygroups') || [];
    }
}