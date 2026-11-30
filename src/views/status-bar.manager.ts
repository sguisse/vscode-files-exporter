import * as vscode from 'vscode';
import { WorkspaceToggleStatus } from '../services/workspace-toggle.service';

/**
 * Displays a compact VS Code Status Bar pill (`$(package) Kits: X/Y Active`)
 * for instant visibility and 1-click QuickPick toggling of workspace kits.
 */
export class StatusBarManager implements vscode.Disposable {
    private readonly item: vscode.StatusBarItem;

    constructor() {
        this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 95);
        this.item.command = 'files-exporter.quickPickWorkspaceKit';
        this.item.tooltip = 'Files Exporter: Click to toggle active workspace kits';
        this.update([]);
    }

    public update(kits: WorkspaceToggleStatus[]): void {
        if (!kits || kits.length === 0) {
            this.item.hide();
            return;
        }
        const activeCount = kits.filter((k) => k.isActive).length;
        this.item.text = `$(package) Kits: ${activeCount}/${kits.length}`;
        this.item.tooltip = `Files Exporter Workspace Kits (${activeCount} of ${kits.length} active) — Click to toggle`;
        this.item.show();
    }

    public dispose(): void {
        this.item.dispose();
    }
}