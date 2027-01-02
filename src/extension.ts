import * as vscode from 'vscode';
import * as path from 'path';
import { ConfigService } from './services/config.service';
import { HistoryService } from './services/history.service';
import { ProcessRunnerService } from './services/process-runner.service';
import { WorkspaceToggleService, WorkspaceToggleStatus } from './services/workspace-toggle.service';
import { DiffPreviewProvider } from './services/diff-preview.provider';
import { ExporterWebviewPanel } from './webview/webview.panel';
import { ExtensionState } from './interfaces/export.interface';
import { registerCommands } from './commands/extension-commands';
import { registerRag } from './handlers/rag.handler';
import { WorkspaceKitsTreeProvider } from './views/workspace-kits-tree.provider';
import { StatusBarManager } from './views/status-bar.manager';
import { getOutputChannel } from './services/output-log.service';
import { BrowserDaemonService } from './services/browser-daemon.service';

let activeBrowserDaemon: BrowserDaemonService | undefined;

export function activate(context: vscode.ExtensionContext) {
    const configService = new ConfigService();
    configService.ensureWorkspaceStorage(context.extensionPath);
    configService.ensureTargetFolderInGitignore();

    const historyService = new HistoryService(configService.getHistoryFilePath());
    const processRunner = new ProcessRunnerService();
    const toggleService = new WorkspaceToggleService();
    const statusBarManager = new StatusBarManager();
    const diffPreviewProvider = new DiffPreviewProvider();
    const browserDaemon = new BrowserDaemonService((message) => {
        getOutputChannel().appendLine(message);
    });
    activeBrowserDaemon = browserDaemon;

    const state: ExtensionState = { selectedPaths: [] };

    const webviewPanelManager = new ExporterWebviewPanel(
        context,
        configService,
        historyService,
        processRunner,
        state,
        browserDaemon
    );

    registerCommands(context, webviewPanelManager, state, configService, processRunner);
    registerRag(context, () => webviewPanelManager.showRagTab());

    const kitsTreeProvider = new WorkspaceKitsTreeProvider(
        context.extensionPath,
        configService,
        processRunner,
        toggleService,
        (kits) => statusBarManager.update(kits)
    );

    const diffProviderRegistration = vscode.workspace.registerTextDocumentContentProvider(
        DiffPreviewProvider.SCHEME,
        diffPreviewProvider
    );

    const refreshKitsCmd = vscode.commands.registerCommand('files-exporter.refreshWorkspaceKits', () => {
        kitsTreeProvider.refresh();
    });

    const toggleKitCmd = vscode.commands.registerCommand('files-exporter.toggleKitFromView', async (kit?: WorkspaceToggleStatus) => {
        if (kit) {
            await kitsTreeProvider.toggleKit(kit);
        }
    });

    const quickPickKitCmd = vscode.commands.registerCommand('files-exporter.quickPickWorkspaceKit', async () => {
        const kits = kitsTreeProvider.getLatestKits();
        if (kits.length === 0) {
            await kitsTreeProvider.getChildren();
        }
        const current = kitsTreeProvider.getLatestKits();
        if (current.length === 0) {
            vscode.window.showInformationMessage('No toggled workspace kits found in configured search paths.');
            return;
        }
        const picked = await vscode.window.showQuickPick(
            current.map((k) => ({
                label: `${k.isActive ? '$(check)' : '$(circle-outline)'} ${k.name}`,
                description: `${k.correspondencePercent}% (${k.existingFiles}/${k.totalFiles})`,
                detail: k.isActive ? 'Click to safely remove kit files from workspace' : 'Click to reintegrate kit files into workspace',
                kit: k
            })),
            { placeHolder: 'Select a workspace kit to toggle ON or OFF' }
        );
        if (picked) {
            await kitsTreeProvider.toggleKit(picked.kit);
        }
    });

    const restoreSnapshotCmd = vscode.commands.registerCommand('files-exporter.restoreRecoverySnapshot', async () => {
        const wsPath = configService.getWorkspaceRootPath();
        if (!wsPath) {
            vscode.window.showWarningMessage('🛑 No open workspace folder detected.');
            return;
        }

        const searchRoots = [...configService.getToggledConfigSearchPaths(), path.join(wsPath, '.file-exporter')];
        const snapshots = await diffPreviewProvider.discoverRecoverySnapshots(searchRoots);
        if (snapshots.length === 0) {
            vscode.window.showInformationMessage('No recovery ZIP snapshots found in workspace storage or configured search paths.');
            return;
        }

        const picked = await vscode.window.showQuickPick(
            snapshots.map((s) => ({
                label: `$(history) ${s.fileName}`,
                description: `${(s.sizeBytes / 1024).toFixed(1)} KB • ${s.reportFolder}`,
                detail: s.zipPath,
                snapshot: s
            })),
            { placeHolder: 'Select a pre-removal / pre-overwrite recovery snapshot to restore into workspace' }
        );
        if (!picked) {
            return;
        }

        const confirm = await vscode.window.showWarningMessage(
            `Restore snapshot "${picked.snapshot.fileName}" into "${wsPath}"? Matching files will be overwritten.`,
            { modal: true },
            'Restore Snapshot'
        );
        if (confirm !== 'Restore Snapshot') {
            return;
        }

        try {
            const count = await diffPreviewProvider.restoreRecoverySnapshot(picked.snapshot.zipPath, wsPath);
            vscode.window.showInformationMessage(`⏪ Restored ${count} file(s) from ${picked.snapshot.fileName}.`);
            kitsTreeProvider.refresh();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Snapshot restoration failed: ${msg}`);
        }
    });

    context.subscriptions.push(
        getOutputChannel(),
        toggleService,
        statusBarManager,
        diffPreviewProvider,
        diffProviderRegistration,
        refreshKitsCmd,
        toggleKitCmd,
        quickPickKitCmd,
        restoreSnapshotCmd,
        { dispose: () => { void browserDaemon.dispose(); } }
    );

    // Kick off background discovery so the Status Bar pill populates automatically
    void kitsTreeProvider.getChildren();

    // ✨ Return public Extension Export API for cross-extension interoperability
    return {
        appendExternalPaths(paths: string[]): void {
            webviewPanelManager.addExternalPaths(paths);
        }
    };
}

export async function deactivate(): Promise<void> {
    const daemon = activeBrowserDaemon;
    activeBrowserDaemon = undefined;
    await daemon?.dispose();
}
