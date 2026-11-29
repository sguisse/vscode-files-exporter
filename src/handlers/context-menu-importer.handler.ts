import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigService } from '../services/config.service';
import { ProcessRunnerService } from '../services/process-runner.service';

const TARGET_IMPORT_PATH_STATE_KEY = 'filesExporter.savedTargetImportPath';

export class ContextMenuImporterHandler {
    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly configService: ConfigService,
        private readonly processRunner: ProcessRunnerService
    ) {}

    private getDefaultImportPath(): string {
        const wsRoot = this.configService.getWorkspaceRootPath();
        const configured = this.configService.getConfiguration().get<string>('defaultImportPath')?.trim();
        if (configured) {
            const resolved = configured.replace(/\$\{workspaceFolder\}/g, wsRoot);
            return path.isAbsolute(resolved) ? resolved : path.join(wsRoot, resolved);
        }
        return path.join(wsRoot, 'import');
    }

    public getSavedTargetImportPath(): string {
        const saved = this.context.workspaceState.get<string>(TARGET_IMPORT_PATH_STATE_KEY);
        return (saved || '').trim();
    }

    public async promptAndSaveTargetImportPath(initialDir?: string): Promise<string | undefined> {
        const defaultPath = initialDir || this.getSavedTargetImportPath() || this.getDefaultImportPath();
        const picked = await vscode.window.showOpenDialog({
            canSelectFolders: true,
            canSelectFiles: false,
            canSelectMany: false,
            defaultUri: vscode.Uri.file(fs.existsSync(defaultPath) ? defaultPath : this.configService.getWorkspaceRootPath()),
            openLabel: 'Set Target Import Path'
        });

        let chosenPath = picked && picked.length > 0 ? picked[0].fsPath : undefined;
        if (!chosenPath) {
            const typed = await vscode.window.showInputBox({
                prompt: 'Define target destination path for importing exported configurations',
                value: defaultPath,
                ignoreFocusOut: true
            });
            if (!typed || !typed.trim()) return undefined;
            const wsRoot = this.configService.getWorkspaceRootPath();
            chosenPath = path.isAbsolute(typed.trim()) ? typed.trim() : path.join(wsRoot, typed.trim());
        }

        await this.context.workspaceState.update(TARGET_IMPORT_PATH_STATE_KEY, chosenPath);
        await vscode.commands.executeCommand('setContext', 'filesExporter.targetImportPath', chosenPath);
        vscode.window.showInformationMessage(`📥 Target Import Path saved: ${chosenPath}`);
        return chosenPath;
    }

    /**
     * File Importer - 01 --> Save target Import path
     */
    public async handleSaveTargetImportPath(uri?: vscode.Uri): Promise<void> {
        if (uri && uri.fsPath && fs.existsSync(uri.fsPath) && fs.statSync(uri.fsPath).isDirectory()) {
            await this.context.workspaceState.update(TARGET_IMPORT_PATH_STATE_KEY, uri.fsPath);
            await vscode.commands.executeCommand('setContext', 'filesExporter.targetImportPath', uri.fsPath);
            vscode.window.showInformationMessage(`📥 Target Import Path saved: ${uri.fsPath}`);
            return;
        }
        await this.promptAndSaveTargetImportPath();
    }

    /**
     * File Importer - 02 --> Import configuration
     */
    public async handleImportConfiguration(uri?: vscode.Uri): Promise<void> {
        if (!uri || !uri.fsPath || !fs.existsSync(uri.fsPath)) {
            vscode.window.showErrorMessage('Please select a valid exported configuration folder or .zip archive.');
            return;
        }

        const sourcePath = uri.fsPath;
        const stat = fs.statSync(sourcePath);
        const isZip = stat.isFile() && sourcePath.toLowerCase().endsWith('.zip');
        const isDir = stat.isDirectory();

        if (!isZip && !isDir) {
            vscode.window.showWarningMessage('Selected item must be a folder or a .zip archive containing an exported configuration.');
            return;
        }

        let targetImportDir = this.getSavedTargetImportPath();
        if (!targetImportDir) {
            const prompted = await this.promptAndSaveTargetImportPath(this.getDefaultImportPath());
            if (!prompted) return;
            targetImportDir = prompted;
        }

        const exporterPath = this.configService.getPythonScriptPath(this.context.extensionPath);
        const importerPath = path.join(path.dirname(exporterPath), 'files-importer.py');
        if (!fs.existsSync(importerPath)) {
            vscode.window.showErrorMessage(`Python importer script not found at: ${importerPath}`);
            return;
        }

        try {
            const { code, stdout, stderr } = await this.processRunner.executePython(
                importerPath,
                ['--mode', 'extract', '--source', sourcePath, '--target-dir', targetImportDir],
                () => {},
                () => {}
            );

            if (code !== 0) {
                let errMsg = stderr?.trim() || `Import failed with exit code ${code}`;
                try {
                    const parsed = JSON.parse(errMsg);
                    if (parsed?.error) errMsg = parsed.error;
                } catch {
                    // keep raw stderr
                }
                vscode.window.showErrorMessage(`❌ Import configuration failed: ${errMsg}`);
                return;
            }

            const payload = JSON.parse((stdout || '{}').trim() || '{}');
            vscode.window.showInformationMessage(
                `✅ Imported ${payload.extracted_count ?? 0} file(s) into ${targetImportDir}`
            );
        } catch (err: any) {
            vscode.window.showErrorMessage(`❌ Import configuration error: ${err.message}`);
        }
    }
}