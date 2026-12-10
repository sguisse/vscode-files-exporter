import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { ExporterWebviewPanel } from '../webview/webview.panel';
import { ExtensionState } from '../interfaces/export.interface';
import { ConfigService } from '../services/config.service';
import { ProcessRunnerService } from '../services/process-runner.service';
import { ContextMenuImporterHandler } from '../handlers/context-menu-importer.handler';
import { ExplorerNativeActionsHandler } from '../handlers/explorer-native-actions.handler';
import { HeadlessExportService } from '../services/headless-export.service';

export function registerCommands(
    context: vscode.ExtensionContext,
    webviewPanelManager: ExporterWebviewPanel,
    state: ExtensionState,
    configService: ConfigService,
    processRunner: ProcessRunnerService
) {
    const contextMenuImporter = new ContextMenuImporterHandler(context, configService, processRunner);
    const headlessExportService = new HeadlessExportService(configService, processRunner);

    const openCmd = vscode.commands.registerCommand('files-exporter.openTool', () => handleOpenTool(webviewPanelManager));
    const addCmd = vscode.commands.registerCommand('files-exporter.addFromExplorer', (uri: vscode.Uri, selectedUris: vscode.Uri[]) => handleAddFromExplorer(uri, selectedUris, state, webviewPanelManager));
    const excludeCmd = vscode.commands.registerCommand('files-exporter.ExcludeFromExplorer', (uri: vscode.Uri, selectedUris: vscode.Uri[]) => handleExcludeFromExplorer(uri, selectedUris, webviewPanelManager));

    // Command attached to the Explorer Context menu for Headless Exports
    const exportPathsCmd = vscode.commands.registerCommand('files-exporter.exportSelectedPaths', (uri: vscode.Uri, selectedUris: vscode.Uri[]) => {
        const uris = selectedUris || (uri ? [uri] : []);
        const paths = uris.map(u => u.fsPath).filter(Boolean);
        if (paths.length === 0) return;
        return headlessExportService.exportPaths(paths, {
            primaryUri: uris[0],
            scriptPath: configService.getPythonScriptPath(context.extensionPath),
            panel: webviewPanelManager.panel
        });
    });

    // Command to recursively copy selected file/folder entities straight to clipboard
    const copyFilesCmd = vscode.commands.registerCommand('files-exporter.copySelectedFilesToClipboard', (uri: vscode.Uri, selectedUris: vscode.Uri[]) =>
        handleCopySelectedFilesToClipboard(uri, selectedUris, configService, processRunner)
    );

    // Explorer Context menu commands for saving target import path and importing configurations
    const saveTargetImportPathCmd = vscode.commands.registerCommand('files-exporter.saveTargetImportPath', (uri?: vscode.Uri) =>
        contextMenuImporter.handleSaveTargetImportPath(uri)
    );
    const importConfigurationCmd = vscode.commands.registerCommand('files-exporter.importConfiguration', (uri?: vscode.Uri) =>
        contextMenuImporter.handleImportConfiguration(uri)
    );

    // Explorer Context menu entries delegating to native VS Code services
    const nativeActions = new ExplorerNativeActionsHandler();
    const copyRelativePathCmd = vscode.commands.registerCommand('files-exporter.copyRelativePathToClipboard', (uri?: vscode.Uri) =>
        nativeActions.handleCopyRelativePath(uri)
    );
    const compareSelectedCmd = vscode.commands.registerCommand('files-exporter.compareSelected', (uri?: vscode.Uri, selectedUris?: vscode.Uri[]) =>
        nativeActions.handleCompareSelected(uri, selectedUris)
    );

    context.subscriptions.push(
        openCmd,
        addCmd,
        excludeCmd,
        exportPathsCmd,
        copyFilesCmd,
        saveTargetImportPathCmd,
        importConfigurationCmd,
        copyRelativePathCmd,
        compareSelectedCmd
    );
}

function handleOpenTool(webviewPanelManager: ExporterWebviewPanel) {
    webviewPanelManager.show('open');
}

function handleAddFromExplorer(uri: vscode.Uri, selectedUris: vscode.Uri[], state: ExtensionState, webviewPanelManager: ExporterWebviewPanel) {
    const uris = selectedUris || (uri ? [uri] : []);
    uris.forEach(u => {
        if (u && !state.selectedPaths.includes(u.fsPath)) {
            state.selectedPaths.push(u.fsPath);
        }
    });
    webviewPanelManager.show('add');
}

function handleExcludeFromExplorer(uri: vscode.Uri, selectedUris: vscode.Uri[], webviewPanelManager: ExporterWebviewPanel) {
    const uris = selectedUris || (uri ? [uri] : []);
    uris.forEach(u => {
        if (u) {
            webviewPanelManager.excludePathFromExplorer(u.fsPath);
        }
    });
}

// Handler implementing recursive filesystem discovery, threshold guardrails, and clipboard sync
async function handleCopySelectedFilesToClipboard(
    uri: vscode.Uri,
    selectedUris: vscode.Uri[],
    configService: ConfigService,
    processRunner: ProcessRunnerService
) {
    const uris = selectedUris || (uri ? [uri] : []);
    const rootPaths = uris.map(u => u.fsPath).filter(Boolean);

    if (rootPaths.length === 0) {
        vscode.window.showWarningMessage("No files or directories selected.");
        return;
    }

    vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: "Scanning file paths...",
        cancellable: false
    }, async () => {
        try {
            const absoluteFilePaths: string[] = [];
            let totalSizeBytes = 0;

            // Local helper function to sweep through directory hierarchies recursively
            function resolveFilesRecursively(currentPath: string) {
                if (!fs.existsSync(currentPath)) return;

                const stat = fs.statSync(currentPath);
                if (stat.isFile()) {
                    absoluteFilePaths.push(currentPath);
                    totalSizeBytes += stat.size;
                } else if (stat.isDirectory()) {
                    const children = fs.readdirSync(currentPath);
                    for (const child of children) {
                        resolveFilesRecursively(path.join(currentPath, child));
                    }
                }
            }

            // Run processing loop on items chosen by user selection
            for (const rootPath of rootPaths) {
                resolveFilesRecursively(rootPath);
            }

            if (absoluteFilePaths.length === 0) {
                vscode.window.showWarningMessage("No files discovered within selected paths.");
                return;
            }

            // ✨ Threshold validation guardrail (File limit: 50 OR size limit: 5MB)
            const FIVE_MEGABYTES = 5 * 1024 * 1024;
            if (absoluteFilePaths.length > 50 || totalSizeBytes > FIVE_MEGABYTES) {
                // Human-readable size strings conversion formatter
                const formattedSize = totalSizeBytes >= 1024 * 1024
                    ? `${(totalSizeBytes / (1024 * 1024)).toFixed(2)} MB`
                    : `${(totalSizeBytes / 1024).toFixed(2)} KB`;

                const confirmation = await vscode.window.showWarningMessage(
                    `⚠️ Large Clipboard Payload Warning\n\nYou are attempting to copy ${absoluteFilePaths.length} files totaling ${formattedSize} directly into your OS clipboard. Large copy transfers can occasionally cause micro-stuttering. Do you want to continue?`,
                    { modal: true },
                    "Copy Anyway"
                );

                if (confirmation !== "Copy Anyway") {
                    return; // Gracefully halt execution pipeline
                }
            }

            // Retrieve tracking timeout value set in system preferences configurations
            const extensionConfig = configService.getConfiguration();
            const timeoutMs = extensionConfig.get<number>('copyFilesToClipboardTimeout') ?? 10000;

            // Hand over files arrays collection to the Python clipboard agent script execution runtime
            await processRunner.copyFilesToClipboard(absoluteFilePaths, timeoutMs);
            vscode.window.showInformationMessage(`📋 Successfully copied ${absoluteFilePaths.length} file(s) to the OS clipboard cache.`);

        } catch (err: any) {
            vscode.window.showErrorMessage(`Clipboard pipeline error: ${err.message}`);
        }
    });
}
