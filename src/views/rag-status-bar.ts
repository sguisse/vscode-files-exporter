import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/** Shown once a dedicated instance exists on this machine. */
export function createRagStatusBar(
    onChange: (listener: () => void) => { dispose(): void }
): vscode.Disposable {
    const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 94);
    item.command = 'files-exporter.rag.openDashboard';

    const refresh = (): void => {
        const configured = vscode.workspace.getConfiguration('filesExporter.rag').get<string>('dataDir', '').trim();
        const dataDir = (configured || '~/.vfe-rag/pg19/data').replace(/^~(?=$|\/)/, process.env.HOME ?? '~');
        if (!fs.existsSync(path.join(dataDir, '.vfe-rag-dedicated.json'))) {
            item.hide();
            return;
        }
        // ponytail: the PID file says "running"; a crash leaves it behind until the next start
        const running = fs.existsSync(path.join(dataDir, 'postmaster.pid'));
        item.text = running ? '$(database) RAG' : '$(database) RAG stopped';
        item.tooltip = `Files Exporter RAG instance is ${running ? 'running' : 'stopped'}. Click to open the dashboard.`;
        item.show();
    };

    refresh();
    const subscription = onChange(refresh);
    // Another window or a terminal can start or stop the instance
    const timer = setInterval(refresh, 30000);
    return new vscode.Disposable(() => {
        clearInterval(timer);
        subscription.dispose();
        item.dispose();
    });
}
