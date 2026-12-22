import { NotebookSyncModalComponent } from '../../components/notebook-sync-modal.component.js';
import { bridge } from '../vscode.bridge.js';
import { UIController } from '../ui.controller.js';
import { ExportManager } from '../../services/export-manager.js';
import { HandlerManager } from '../../services/handler-manager.js';
import {
  handleIconPreviewResolved,
  renderWorkspaceToggles,
  updateBaseFilenameIconPreview
} from './workspace-ui.js';

export function dispatchWebviewMessage(message, tabs, isModifierPressed) {
  switch (message.command) {
    case 'excludeExplorerPathSelection': HandlerManager.handleExcludeExplorerPathSelection(message, tabs); break;
    case 'checkPathsResult': HandlerManager.handleCheckPathsResult(message, tabs); break;
    case 'overrideStatusResult': UIController.applyOverrideStatus(message); break;
    case 'iconPreviewResolved': handleIconPreviewResolved(message); break;
    case 'workspaceTogglesResult': renderWorkspaceToggles(message.toggles); break;
    case 'pluginSettingsResult': tabs.configTab?.renderSettings(message); break;
    case 'gitignorePatternsResult': HandlerManager.handleGitignorePatternsResult(message); break;
    case 'exportReportsListResult': tabs.importTab?.renderReportsList(message); break;
    case 'exportReportRemovalResult': tabs.importTab?.handleReportRemovalResult(message); break;
    case 'exportReportDetailResult': tabs.importTab?.renderReportDetail(message); break;
    case 'importTreeChildrenResult': tabs.importTab?.appendTreeChildren(message); break;
    case 'updateImportCommand': tabs.importTab?.updateImportCommand(message.text); break;
    case 'importTerminalLog': tabs.importTab?.showAndAppendImportLog(message.text, false); break;
    case 'updatePaths': HandlerManager.handleUpdatePaths(message, tabs); break;
    case 'initSettings':
      HandlerManager.handleInitSettings(message, tabs, isModifierPressed);
      updateBaseFilenameIconPreview(document.getElementById('baseFilenameIcon')?.value || '');
      bridge.postMessage('listWorkspaceToggles');
      bridge.postMessage('loadPluginSettings');
      setTimeout(() => { if (typeof window.forceGlobalSummariesUpdate === 'function') window.forceGlobalSummariesUpdate(); }, 120);
      break;
    case 'updateFileExtsCategoryGroups': HandlerManager.handleUpdateFileExtsCategoryGroups(message, tabs, isModifierPressed); break;
    case 'updateHistory': HandlerManager.handleUpdateHistory(message, tabs); break;
    case 'exportFinished': ExportManager.resetRunButton(); break;
    case 'notebookSimulationResult': NotebookSyncModalComponent.handleResult(message); break;
    case 'notebookSyncEvent': NotebookSyncModalComponent.handleSyncEvent(message); break;
    case 'notebookChromeSessionCheckFinished': NotebookSyncModalComponent.handleChromeSessionCheckFinished(); break;
    case 'terminalLog': HandlerManager.handleTerminalLog(message, tabs); break;
    case 'updateCommand': HandlerManager.handleUpdateCommand(message, tabs); break;
    case 'updateExportReport':
      HandlerManager.handleUpdateExportReport(message, tabs);
      bridge.postMessage('listWorkspaceToggles');
      break;
    case 'filteredFilesResult': HandlerManager.handleFilteredFilesResult(message, tabs); break;
    case 'showRichNotification': HandlerManager.handleShowRichNotification(message); break;
    case 'analyzeErrorStackResult': if (typeof window.handleErrorAnalysisResponse === 'function') window.handleErrorAnalysisResponse(message.paths); break;
    case 'simulateFiltersResult':
      import('../../services/filters-simulator.js').then(module => {
        module.FiltersSimulator.updateEmojiResult(message.code);
      });
      break;
  }
}
