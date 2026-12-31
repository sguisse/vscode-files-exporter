import { ErrorFilesModalComponent } from '../../components/error-files-modal.component.js';
import { NotebookSyncModalComponent } from '../../components/notebook-sync-modal.component.js';
import { bridge } from '../vscode.bridge.js';
import { state, normalizeBlocLayout } from '../state.manager.js';
import { ValidatorService } from '../../services/validator.service.js';
import { UIController } from '../ui.controller.js';
import { HistoryManager } from '../../services/history-manager.js';
import { SourcePathsManager } from '../../services/source-paths-manager.js';
import { DestinationManager } from '../../services/destination-manager.js';
import { ExportManager } from '../../services/export-manager.js';
import { HandlerManager } from '../../services/handler-manager.js';
import { AnonymizationManager } from '../../services/anonymization-manager.js';
import {
  getHomeSaveDir,
  getWorkspaceDefaultDestDir,
  getWorkspaceName,
  updateBaseFilenameIconPreview,
  updateScopeToggleButton
} from './workspace-ui.js';
import { setActiveTabBlocksCollapsed, expandExportSections } from './collapsible-layout.js';
import { syncGitignoreBoxVisibility } from './filters-ui.js';

export function bindWorkspaceHeaderEvents(tabs) {
  document.getElementById('btn-refresh-workspace-toggles')?.addEventListener('click', () => {
    const refreshIcon = document.querySelector('#btn-refresh-workspace-toggles .codicon');
    if (refreshIcon) {
      refreshIcon.classList.add('spin-anim');
    }
    bridge.postMessage('listWorkspaceToggles');
  });

  document.getElementById('btn-collapse-tab-blocks')?.addEventListener('click', () => setActiveTabBlocksCollapsed(true, tabs.ragTab, tabs.aiChatTab));
  document.getElementById('btn-expand-tab-blocks')?.addEventListener('click', () => setActiveTabBlocksCollapsed(false, tabs.ragTab, tabs.aiChatTab));

  document.getElementById('tab-main-import')?.addEventListener('click', () => {
    tabs.importTab?.onTabActivated();
  });

  document.getElementById('tab-main-config')?.addEventListener('click', () => {
    tabs.configTab?.onTabActivated();
  });

  const importToggleBtn = document.getElementById('btn-import-toggle-dir');
  importToggleBtn?.addEventListener('click', () => {
    const importDirEl = document.getElementById('importDestDir');
    if (!importDirEl) return;
    const homeDir = getHomeSaveDir();
    const wsDir = getWorkspaceDefaultDestDir();
    const isCurrentlyHome = importDirEl.value.trim() === homeDir;
    const nextScope = isCurrentlyHome ? 'workspace' : 'home';
    const nextDir = nextScope === 'home' ? homeDir : wsDir;
    importDirEl.value = nextDir;
    updateScopeToggleButton(importToggleBtn, nextScope);
    tabs.importTab?.requestReportsList(nextDir);
  });
}

export function bindHistoryEvents() {
  document.getElementById('btn-toggle-history-view')?.addEventListener('click', () => {
    state.historyViewMode = state.historyViewMode === 'scope-current-repo' ? 'scope-all-repo' : 'scope-current-repo';
    HistoryManager.updateHistoryViewToggleButton();
    HistoryManager.updateHistoryCombo(state.currentSelectedId);
    bridge.postMessage('updateHistoryViewMode', { mode: state.historyViewMode });
  });

  document.getElementById('historyCombo')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (!val || state.isInitializing) return;
    state.currentSelectedId = val;
    HistoryManager.applyHistorySelection(val);
    UIController.syncButtonsState(val);
    ValidatorService.clearAllValidationStyles();
    UIController.checkSyncStatus();
    setTimeout(window.forceGlobalSummariesUpdate, 60);
  });

  document.getElementById('btn-freeze-history')?.addEventListener('click', () => {
    if (state.currentSelectedId && state.currentSelectedId !== 'default') {
      const entry = state.historyList.find(h => h.id === state.currentSelectedId);
      if (entry) bridge.postMessage('toggleFreezeHistory', { id: state.currentSelectedId, frozen: !entry.frozen });
    }
  });

  document.getElementById('btn-reset-config')?.addEventListener('click', () => {
    HistoryManager.resetCurrentConfigFields();
    setTimeout(window.forceGlobalSummariesUpdate, 20);
  });

  document.getElementById('btn-edit-history')?.addEventListener('click', HistoryManager.enterInlineRenameMode);

  document.getElementById('historyRenameInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const val = e.target.value.trim();
      if (val && state.currentSelectedId && state.currentSelectedId !== 'default') {
        bridge.postMessage('editHistoryName', { id: state.currentSelectedId, newName: val });
      }
      HistoryManager.cancelInlineHistoryRename();
    } else if (e.key === 'Escape') {
      HistoryManager.cancelInlineHistoryRename();
    }
  });

  document.getElementById('historyRenameInput')?.addEventListener('blur', () => {
    setTimeout(() => { HistoryManager.cancelInlineHistoryRename(); }, 180);
  });

  document.getElementById('btn-duplicate-history')?.addEventListener('click', () => {
    const getVal = (id) => document.getElementById(id)?.value || '';
    const getCheck = (id) => !!document.getElementById(id)?.checked;
    const pathsStr = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p).join(', ');

    const screenConfig = {
      src: pathsStr, dest: getVal('destDir'), base_filename: getVal('baseFilename'),
      base_filename_icon: getVal('baseFilenameIcon'),
      enableToggledConfigInWorkspace: getCheck('enableToggledConfigInWorkspace'),
      format: getVal('format'),
      max_file: getVal('maxFile'), max_chunk: getVal('maxChunk'),
      groupByExt: getCheck('splitChunkByFileExtension'),
      copyGeneratedFilesToClipboard: getCheck('copyGeneratedFilesToClipboard'),
      generateTreeView: getCheck('generateTreeView'),
      logConsole: getCheck('generateLogConsole'), logFile: getCheck('generateLogFile'),
      inc_paths: getVal('incPaths'), exc_paths: getVal('excPaths'),
      inc_ext: getVal('incExts'), exc_ext: getVal('excExts'),
      useGitignore: getCheck('useGitignore'),
      minify: getCheck('minify'),
      lineNumbers: getCheck('lineNumbers'),
      asciiTree: getCheck('asciiTree'),
      compressContent: getCheck('compressContent'),
      headerText: getVal('headerText'),
      instructionFile: getVal('instructionFile'),
      stdoutMode: getCheck('stdoutMode'),
      overrideExistingExport: getCheck('overrideExistingExport'),
      notebook: getCheck('notebook'),
      notebookId: getVal('notebookId'),
      notebookAutoSync: getCheck('notebookAutoSync'),
      notebookAutoSyncHeadless: getCheck('notebookHeadlessSync'),
      includeTimestampInFilename: getCheck('includeTimestampInFilename'),
      anonymizeRules: AnonymizationManager.getRules(),
      splitFileMaxLines: getVal('splitFileMaxLines'),
      splitFileMaxKb: getVal('splitFileMaxKb'),
      splitFilePattern: getVal('splitFilePattern'),
      BlocLayout: normalizeBlocLayout(state.blocLayout)
    };

    let customDisplayName = null;
    if (state.currentSelectedId && state.currentSelectedId !== 'default') {
      const selectedEntry = state.historyList.find(h => h.id === state.currentSelectedId);
      if (selectedEntry) customDisplayName = `${selectedEntry.display} - copy`;
    }

    bridge.postMessage('addNewConfigProfile', { duplicateConfig: screenConfig, customName: customDisplayName });
  });

  document.getElementById('btn-add-history')?.addEventListener('click', () => bridge.postMessage('addNewConfigProfile'));
  document.getElementById('btn-open-history-file')?.addEventListener('click', () => bridge.postMessage('openHistoryInVSCode'));
  document.getElementById('btn-reveal-history-folder')?.addEventListener('click', () => bridge.postMessage('revealHistoryInOS'));
  document.getElementById('btn-clear-history')?.addEventListener('click', () => bridge.postMessage('clearHistory', { selectedId: state.currentSelectedId }));
}

export function bindSourcePathsEvents() {
  document.getElementById('btn-sort-source-paths')?.addEventListener('click', SourcePathsManager.sortPaths);
  document.getElementById('btn-copy-source-files')?.addEventListener('click', SourcePathsManager.copySourceFilesToClipboard);
  document.getElementById('btn-copy-source-files-yaml')?.addEventListener('click', SourcePathsManager.copySourceFilesAsYaml);
  document.getElementById('btn-clear-paths')?.addEventListener('click', () => {
    SourcePathsManager.clearPaths();
    setTimeout(window.forceGlobalSummariesUpdate, 20);
  });
  document.getElementById('btn-add-open-files')?.addEventListener('click', SourcePathsManager.addOpenFiles);
  document.getElementById('btn-add-git-diff')?.addEventListener('click', SourcePathsManager.addGitDiffFiles);
  document.getElementById('btn-add-error-files')?.addEventListener('click', () => ErrorFilesModalComponent.render());

  const pathListTextArea = document.getElementById('pathList');
  if (pathListTextArea) {
    const targetTextarea = pathListTextArea.shadowRoot?.querySelector('textarea') || pathListTextArea;
    targetTextarea.addEventListener('blur', SourcePathsManager.saveActiveTextareaCursorIndex);
    targetTextarea.addEventListener('keyup', SourcePathsManager.saveActiveTextareaCursorIndex);
    targetTextarea.addEventListener('click', SourcePathsManager.saveActiveTextareaCursorIndex);
  }

  document.getElementById('btn-reveal-cursor-line')?.addEventListener('click', SourcePathsManager.revealPathAtCursor);
  document.getElementById('btn-open-cursor-line')?.addEventListener('click', SourcePathsManager.openPathAtCursor);
}

export function bindDestinationAndNotebookEvents() {
  const iconInputEl = document.getElementById('baseFilenameIcon');
  if (iconInputEl) {
    iconInputEl.addEventListener('input', (e) => {
      updateBaseFilenameIconPreview(e.target.value);
    });
    iconInputEl.addEventListener('change', (e) => {
      updateBaseFilenameIconPreview(e.target.value);
    });
    updateBaseFilenameIconPreview(iconInputEl.value || '');
  }

  document.getElementById('btn-set-base-filename-workspace')?.addEventListener('click', () => {
    const baseFilenameEl = document.getElementById('baseFilename');
    const workspaceName = getWorkspaceName();
    if (!baseFilenameEl || !workspaceName) return;

    baseFilenameEl.value = workspaceName;
    baseFilenameEl.dispatchEvent(new Event('input', { bubbles: true }));
    baseFilenameEl.dispatchEvent(new Event('change', { bubbles: true }));
    ValidatorService.executeFieldValidation('baseFilename');
    UIController.checkSyncStatus();
    if (typeof window.forceGlobalSummariesUpdate === 'function') {
      window.forceGlobalSummariesUpdate();
    }
  });

  const destToggleBtn = document.getElementById('btn-toggle-dest-scope');
  destToggleBtn?.addEventListener('click', () => {
    const destEl = document.getElementById('destDir');
    if (!destEl) return;
    const homeDir = getHomeSaveDir();
    const wsDir = getWorkspaceDefaultDestDir();
    const isCurrentlyHome = destEl.value.trim() === homeDir;
    const nextScope = isCurrentlyHome ? 'workspace' : 'home';
    destEl.value = nextScope === 'home' ? homeDir : wsDir;
    updateScopeToggleButton(destToggleBtn, nextScope);
    destEl.dispatchEvent(new Event('input', { bubbles: true }));
    destEl.dispatchEvent(new Event('change', { bubbles: true }));
    ValidatorService.executeFieldValidation('destDir');
    UIController.checkSyncStatus();
    window.forceGlobalSummariesUpdate();
  });

  document.getElementById('btn-copy-latest-files')?.addEventListener('click', DestinationManager.copyLatestExportedFiles);
  document.getElementById('openNotebook')?.addEventListener('click', (event) => {
    event.preventDefault();
    if (document.getElementById('openNotebook')?.classList.contains('is-disabled')) return;
    UIController.openNotebook();
  });
  document.getElementById('notebookId')?.addEventListener('input', () => UIController.syncOpenNotebookLink());
  document.getElementById('btn-reveal-dest')?.addEventListener('click', DestinationManager.revealInExplorer);
  document.getElementById('btn-open-finder-dest')?.addEventListener('click', DestinationManager.openFinder);
  document.getElementById('btn-clear-dest')?.addEventListener('click', DestinationManager.clearDestDirectory);

  document.getElementById('notebookAutoSync')?.addEventListener('change', () => UIController.syncNotebookFields());
  document.getElementById('notebookHeadlessSync')?.addEventListener('change', () => UIController.checkSyncStatus());
  document.getElementById('btn-notebook-export-script')?.addEventListener('click', () => {
    bridge.postMessage('exportNotebookAutonomousScript', { data: UIController.getExportFormData() });
  });
  document.getElementById('btn-notebook-interactive')?.addEventListener('click', () => {
    const runBtn = document.getElementById('btn-run');
    if (runBtn?.classList.contains('loading')) return;
    expandExportSections();
    const data = UIController.getExportFormData();
    if (!NotebookSyncModalComponent.open(data.notebookId)) return;
    if (window.terminalTab) window.terminalTab.clear();
    ExportManager.setRunButtonLoading();
    bridge.postMessage('simulateNotebookSync', { currentHistoryId: state.currentSelectedId, data });
  });
  document.getElementById('notebook')?.addEventListener('change', () => {
    const notebook = document.getElementById('notebook');
    if (notebook?.checked) {
      const autoSync = document.getElementById('notebookAutoSync');
      const headlessSync = document.getElementById('notebookHeadlessSync');
      if (autoSync) autoSync.checked = true;
      if (headlessSync) headlessSync.checked = true;
    }
    UIController.syncNotebookFields();
    HandlerManager.buildExchangeButtons();
    UIController.checkSyncStatus();
    window.forceGlobalSummariesUpdate();
  });
}

export function bindRunAndResultsEvents(tabs) {
  document.getElementById('btn-run')?.addEventListener('click', () => {
    expandExportSections();
    ExportManager.runExport();
  });

  document.getElementById('btn-copy-cmd')?.addEventListener('click', () => tabs.terminalTab?.copyCommand());
  document.getElementById('btn-download-cmd-zip')?.addEventListener('click', () => {
    const rawCommand = document.getElementById('terminal-cmd')?.innerText || '';
    bridge.postMessage('exportStandaloneBundle', { mode: 'zip', rawCommand });
  });
  document.getElementById('btn-export-cmd-folder')?.addEventListener('click', () => {
    const rawCommand = document.getElementById('terminal-cmd')?.innerText || '';
    bridge.postMessage('exportStandaloneBundle', { mode: 'folder', rawCommand });
  });
  document.getElementById('btn-copy-terminal-logs')?.addEventListener('click', () => {
    const term = document.getElementById('terminal');
    if (term && term.innerText) {
      navigator.clipboard.writeText(term.innerText).then(() => {
        bridge.postMessage('showNotification', { type: 'info', text: 'Terminal content successfully copied to clipboard.' });
      });
    }
  });
  document.getElementById('btn-clear-terminal-logs')?.addEventListener('click', () => {
    const term = document.getElementById('terminal');
    if (term) term.innerText = '';
  });

  document.getElementById('btn-filter-files')?.addEventListener('click', () => {
    if (!state.lastGeneratedFilesPayload) return;
    bridge.postMessage('applyFileFilter', {
      data: {
        fileNameRegex: document.getElementById('filterFileName').value,
        fileContentRegex: document.getElementById('filterFileContent').value,
        destDir: document.getElementById('destDir').value,
        files: state.lastGeneratedFilesPayload.exports || []
      }
    });
  });

  document.getElementById('btn-reset-filter')?.addEventListener('click', () => {
    if (document.getElementById('filterFileName')) document.getElementById('filterFileName').value = '';
    if (document.getElementById('filterFileContent')) document.getElementById('filterFileContent').value = '';
    if (state.lastGeneratedFilesPayload && tabs.filesTab) {
      tabs.filesTab.render(
        state.lastGeneratedFilesPayload,
        document.getElementById('destDir').value,
        (p) => bridge.postMessage('openFile', { path: p }),
        (p) => bridge.postMessage('openFinder', { path: p }),
        document.getElementById('splitChunkByFileExtension').checked,
        state.totalExportedSourceFiles,
        document.getElementById('baseFilenameIcon')?.value || ''
      );
    }
    if (state.lastReportPayload && tabs.treeViewTab) {
      tabs.treeViewTab.render(
        state.lastReportPayload,
        (p) => bridge.postMessage('openFile', { path: p }),
        (p) => bridge.postMessage('openFinder', { path: p })
      );
    }
  });
}

export function bindObservedFormFields() {
  document.getElementById('useGitignore')?.addEventListener('change', () => {
    syncGitignoreBoxVisibility();
    UIController.checkSyncStatus();
    SourcePathsManager.refreshExcludedWarning();
    window.forceGlobalSummariesUpdate();
  });

  const observedFields = [
    'pathList', 'destDir', 'baseFilename', 'baseFilenameIcon', 'enableToggledConfigInWorkspace',
    'maxFile', 'maxChunk', 'incPaths', 'excPaths', 'incExts', 'excExts', 'format',
    'splitChunkByFileExtension', 'copyGeneratedFilesToClipboard',
    'generateTreeView', 'generateLogConsole', 'generateLogFile',
    'useGitignore', 'minify', 'lineNumbers', 'asciiTree', 'compressContent',
    'headerText', 'instructionFile', 'stdoutMode',
    'overrideExistingExport', 'includeTimestampInFilename', 'notebook', 'notebookId', 'notebookAutoSync', 'notebookHeadlessSync',
    'splitFileMaxLines', 'splitFileMaxKb', 'splitFilePattern'
  ];
  observedFields.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('blur', () => {
        ValidatorService.executeFieldValidation(id);
        UIController.checkSyncStatus();
        SourcePathsManager.refreshExcludedWarning();
        window.forceGlobalSummariesUpdate();
      });
      el.addEventListener('input', () => {
        ValidatorService.executeFieldValidation(id);
        UIController.checkSyncStatus();
        SourcePathsManager.refreshExcludedWarning();
        window.forceGlobalSummariesUpdate();
      });
      el.addEventListener('change', () => {
        UIController.checkSyncStatus();
        SourcePathsManager.refreshExcludedWarning();
        window.forceGlobalSummariesUpdate();
      });
    }
  });

  document.getElementById('pathList')?.addEventListener('input', (e) => {
    const currentLines = e.target.value.split(/[\n,;]/).map(p => p.trim()).filter(p => p);
    bridge.postMessage('syncPaths', { paths: currentLines });
    if (document.getElementById('useGitignore')?.checked) {
      bridge.postMessage('loadGitignorePatterns', { paths: currentLines });
    }
  });
}
