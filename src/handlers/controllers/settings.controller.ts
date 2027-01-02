import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '../../services/config.service';
import { PathResolverService } from '../../services/path-resolver.service';

/**
 * Async controller managing plugin settings persistence and upward .gitignore discovery.
 */
export class SettingsController {
    constructor(
        private readonly panel: vscode.WebviewPanel,
        private readonly configService: ConfigService,
        private readonly onTogglesConfigChanged?: () => Promise<void>
    ) {}

    public async handleLoadPluginSettings(saved: boolean): Promise<void> {
        const cfg = this.configService.getConfiguration();
        const settings = {
            defaultFormat: cfg.get<string>('defaultFormat', 'yaml'),
            maxFileSizeKb: cfg.get<number>('maxFileSizeKb', 50),
            tooltipDelay: cfg.get<number>('tooltipDelay', 400),
            defaultImportPath: cfg.get<string>('defaultImportPath', '${workspaceFolder}/import'),
            maxParentExclusionLevel: cfg.get<number>('maxParentExclusionLevel', 0),
            historyYamlPath: cfg.get<string>('historyYamlPath', ''),
            copyFilesToClipboardTimeout: cfg.get<number>('copyFilesToClipboardTimeout', 10000),
            includePathsRegex: cfg.get<string>('includePathsRegex', '.*'),
            excludePathsRegex: cfg.get<string>('excludePathsRegex', ''),
            includeExtensionsRegex: cfg.get<string>('includeExtensionsRegex', ''),
            excludeExtensionsRegex: cfg.get<string>('excludeExtensionsRegex', ''),
            toggledConfigSearchPaths: cfg.get<string[]>(
                'toggledConfigSearchPaths',
                this.configService.getDefaultToggledConfigSearchPaths()
            )
        };
        this.panel.webview.postMessage({ command: 'pluginSettingsResult', settings, saved });
    }

    public async handleSavePluginSettings(message: {
        scope?: 'workspace' | 'global';
        updates?: Record<string, unknown>;
        silent?: boolean;
    }): Promise<void> {
        const updates = message.updates || {};
        const target = message.scope === 'global'
            ? vscode.ConfigurationTarget.Global
            : vscode.ConfigurationTarget.Workspace;
        const cfg = this.configService.getConfiguration();

        try {
            for (const [key, value] of Object.entries(updates)) {
                await cfg.update(key, value, target);
            }
            if (!message.silent) {
                vscode.window.showInformationMessage('✅ Files Exporter settings saved.');
            }
            await this.handleLoadPluginSettings(!message.silent);
            if (
                this.onTogglesConfigChanged &&
                ('toggledConfigSearchPaths' in updates || 'targetExportedFilesFolder' in updates || 'targetWorkspaceFileExporterFolder' in updates)
            ) {
                await this.onTogglesConfigChanged();
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to save settings: ${msg}`);
        }
    }

    public async handleLoadGitignorePatterns(message: { paths?: string[] }): Promise<void> {
        try {
            const wsPath = this.configService.getWorkspaceRootPath();
            const rawPaths: string[] = Array.isArray(message.paths) && message.paths.length > 0
                ? message.paths
                : (wsPath ? [wsPath] : []);

            const seenGitignoreFiles = new Set<string>();
            const patterns: string[] = [];
            const seenPatterns = new Set<string>();

            const collectFromGitignoreFile = async (giPath: string): Promise<void> => {
                const resolvedGiPath = path.resolve(giPath);
                if (seenGitignoreFiles.has(resolvedGiPath)) {
                    return;
                }
                seenGitignoreFiles.add(resolvedGiPath);
                try {
                    const content = await fs.promises.readFile(resolvedGiPath, 'utf8');
                    for (const rawLine of content.split(/\r?\n/)) {
                        const line = rawLine.trim();
                        if (!line || line.startsWith('#') || line.startsWith('!')) {
                            continue;
                        }
                        if (!seenPatterns.has(line)) {
                            seenPatterns.add(line);
                            patterns.push(line);
                        }
                    }
                } catch {
                    // Ignore missing or unreadable .gitignore files
                }
            };

            const normalizedWsRoot = wsPath ? path.resolve(wsPath) : '';

            for (const rawPath of rawPaths) {
                const resolvedInfo = PathResolverService.resolvePath(rawPath, normalizedWsRoot);
                if (!resolvedInfo.rawPath) {
                    continue;
                }
                const clean = resolvedInfo.resolvedPath;

                let currentDir = clean;
                try {
                    const st = await fs.promises.stat(clean);
                    if (!st.isDirectory()) {
                        currentDir = path.dirname(clean);
                    }
                } catch {
                    currentDir = path.dirname(clean);
                }

                while (currentDir) {
                    await collectFromGitignoreFile(path.join(currentDir, '.gitignore'));

                    const hasGitDir = fs.existsSync(path.join(currentDir, '.git'));
                    if (hasGitDir || (normalizedWsRoot && currentDir === normalizedWsRoot)) {
                        break;
                    }

                    const parentDir = path.dirname(currentDir);
                    if (parentDir === currentDir) {
                        break;
                    }
                    currentDir = parentDir;
                }
            }

            if (normalizedWsRoot) {
                await collectFromGitignoreFile(path.join(normalizedWsRoot, '.gitignore'));
            }

            this.panel.webview.postMessage({ command: 'gitignorePatternsResult', patterns });
        } catch (err) {
            console.error('Failed to load .gitignore patterns:', err);
            this.panel.webview.postMessage({ command: 'gitignorePatternsResult', patterns: [] });
        }
    }
}