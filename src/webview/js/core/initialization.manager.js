import { bridge } from './vscode.bridge.js';
import { UIController } from './ui.controller.js';
import { HandlerManager } from '../services/handler-manager.js';
import { AnonymizationManager } from '../services/anonymization-manager.js';
import {
  getHomeSaveDir,
  getWorkspaceDefaultDestDir,
  getWorkspaceName,
  renderIconPreviewImage,
  updateBaseFilenameIconPreview,
  handleIconPreviewResolved,
  updateScopeToggleButton,
  renderWorkspaceToggles
} from './initialization/workspace-ui.js';
import {
  refreshBlockSummaryUI,
  applyBlockVisualState,
  applyBlocLayout,
  setBlockCollapsed,
  setActiveTabBlocksCollapsed,
  expandExportSections,
  initCollapsibleBlocks
} from './initialization/collapsible-layout.js';
import {
  setupFilterSimulator,
  syncGitignoreBoxVisibility,
  setupTextAreaSync,
  bindFilterControls
} from './initialization/filters-ui.js';
import {
  bindWorkspaceHeaderEvents,
  bindHistoryEvents,
  bindSourcePathsEvents,
  bindDestinationAndNotebookEvents,
  bindRunAndResultsEvents,
  bindObservedFormFields
} from './initialization/event-bindings.js';
import { dispatchWebviewMessage } from './initialization/message-dispatcher.js';

let isModifierPressed = false;

export const InitializationManager = {
  getHomeSaveDir,
  getWorkspaceDefaultDestDir,
  getWorkspaceName,
  renderIconPreviewImage,
  updateBaseFilenameIconPreview,
  handleIconPreviewResolved,
  updateScopeToggleButton,
  renderWorkspaceToggles,
  refreshBlockSummaryUI,
  applyBlockVisualState,
  applyBlocLayout,
  setBlockCollapsed,
  setActiveTabBlocksCollapsed,
  expandExportSections,
  setupFilterSimulator,
  syncGitignoreBoxVisibility,
  setupTextAreaSync,

  init(tabs) {
    window.reportTab = tabs.reportTab;
    window.filesTab = tabs.filesTab;
    window.treeViewTab = tabs.treeViewTab;
    window.terminalTab = tabs.terminalTab;
    window.importTab = tabs.importTab;
    window.configTab = tabs.configTab;
    window.aiChatTab = tabs.aiChatTab;
    window.updateBaseFilenameIconPreview = (val) => updateBaseFilenameIconPreview(val);
    window.updateExchangeButtons = () => HandlerManager.buildExchangeButtons();
    window.applyBlocLayout = (layout) => applyBlocLayout(layout);

    UIController.injectShadowDomStyles();
    UIController.initCursorTooltipTracker();

    if (tabs.helpTab) tabs.helpTab.render();
    if (tabs.importTab) tabs.importTab.init();
    if (tabs.configTab) tabs.configTab.init();
    if (tabs.aiChatTab) tabs.aiChatTab.init();
    AnonymizationManager.init();

    initCollapsibleBlocks();
    bindWorkspaceHeaderEvents(tabs);
    bindFilterControls(
      () => isModifierPressed,
      (nextValue) => { isModifierPressed = nextValue; }
    );
    bindHistoryEvents();
    bindSourcePathsEvents();
    bindDestinationAndNotebookEvents();
    bindRunAndResultsEvents(tabs);
    bindObservedFormFields();
    setupTextAreaSync();
    setupFilterSimulator();

    bridge.postMessage('webviewReady');
  },

  handleMessage(message, tabs) {
    if (tabs.aiChatTab && typeof message?.command === 'string' && message.command.startsWith('aiChat')) {
      tabs.aiChatTab.handleMessage(message);
      return;
    }
    dispatchWebviewMessage(message, tabs, isModifierPressed);
  }
};