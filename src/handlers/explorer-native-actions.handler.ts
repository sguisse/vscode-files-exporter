import * as vscode from 'vscode';

const NATIVE_COPY_RELATIVE_PATH = 'copyRelativeFilePath';
const NATIVE_COMPARE_SELECTED_FILES = 'compareSelected';
const COMPARE_FOLDERS_EXTENSION_ID = 'moshfeu.compare-folders';
const COMPARE_FOLDERS_SELECTED = 'foldersCompare.compareSelectedFolders';

/**
 * Routes Files Exporter Explorer menu entries to the native VS Code services,
 * so the entries keep their custom labels while reusing the built-in behavior.
 */
export class ExplorerNativeActionsHandler {
    public async handleCopyRelativePath(uri?: vscode.Uri): Promise<void> {
        await vscode.commands.executeCommand(NATIVE_COPY_RELATIVE_PATH, uri);
    }

    public async handleCompareSelected(uri?: vscode.Uri, selectedUris?: vscode.Uri[]): Promise<void> {
        const uris = selectedUris?.length ? selectedUris : (uri ? [uri] : []);
        if (uris.length !== 2) {
            vscode.window.showWarningMessage('Select exactly two files or two folders to compare.');
            return;
        }

        const stats = await Promise.all(uris.map(u => vscode.workspace.fs.stat(u)));
        const folderCount = stats.filter(s => (s.type & vscode.FileType.Directory) !== 0).length;

        if (folderCount === 0) {
            await vscode.commands.executeCommand(NATIVE_COMPARE_SELECTED_FILES, uris[0]);
        } else if (folderCount === 2) {
            await this.compareFolders(uris);
        } else {
            vscode.window.showWarningMessage('Cannot compare a file with a folder. Select two files or two folders.');
        }
    }

    private async compareFolders(uris: vscode.Uri[]): Promise<void> {
        const commands = await vscode.commands.getCommands(true);
        if (!commands.includes(COMPARE_FOLDERS_SELECTED)) {
            const install = 'Install';
            const choice = await vscode.window.showWarningMessage(
                'Comparing folders requires the "Compare Folders" extension.',
                install
            );
            if (choice === install) {
                await vscode.commands.executeCommand('workbench.extensions.installExtension', COMPARE_FOLDERS_EXTENSION_ID);
            }
            return;
        }
        await vscode.commands.executeCommand(COMPARE_FOLDERS_SELECTED, uris[0], uris);
    }
}
