import { postTerminalLog } from '../services/output-log.service';
import * as vscode from 'vscode';
import { ExportOrchestratorService } from '../services/export-orchestrator.service';
import { HistoryService } from '../services/history.service';
import { ConfigService } from '../services/config.service';

export class ExportHandler {
    constructor(
        private panel: vscode.WebviewPanel,
        private orchestrator: ExportOrchestratorService,
        private historyService: HistoryService,
        private configService: ConfigService
    ) {}

    public async handleRunExport(message: any, signal?: AbortSignal) {
        const repoRun = this.configService.getRepoName();
        const result = await this.historyService.saveHistory(message.data, message.currentHistoryId, repoRun);
        this.panel.webview.postMessage({ command: 'updateHistory', history: result.history, selectedId: result.selectedId, skipFieldSync: true });
        this.panel.webview.postMessage({ command: 'aiChatExportConfigUpdated' });
        if (signal?.aborted) throw new Error('Stopped by user.');
        return this.orchestrator.run(message.data);
    }

    public handleKillExport() {
        const killed = this.orchestrator.cancelActiveExport();
        if (killed) {
            postTerminalLog(this.panel, '\n🛑 Export stopped by user.\n');
            vscode.window.showWarningMessage("Export Process Terminated Successfully.");
        }
    }
}