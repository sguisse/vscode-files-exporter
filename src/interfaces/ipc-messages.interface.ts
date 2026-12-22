export type WebviewInboundMessage =
  | { command: 'webviewReady' }
  | { command: 'checkPaths'; paths?: string[] }
  | { command: 'checkOverrideStatus'; data?: Record<string, unknown> }
  | { command: 'resolveIconPreview'; rawIcon?: string }
  | { command: 'exportStandaloneBundle'; mode?: 'zip' | 'folder'; rawCommand?: string }
  | { command: 'exportStandaloneImportBundle'; mode?: 'zip' | 'folder'; rawCommand?: string; reportPath?: string }
  | { command: 'listWorkspaceToggles' }
  | { command: 'toggleWorkspaceConfig'; reportPath?: string; enable?: boolean }
  | { command: 'loadPluginSettings' }
  | { command: 'savePluginSettings'; scope?: 'workspace' | 'global'; updates?: Record<string, unknown>; silent?: boolean }
  | { command: 'openExtensionSettings' }
  | { command: 'loadGitignorePatterns'; paths?: string[] }
  | { command: 'listExportReports'; destDir?: string }
  | { command: 'removeExportReport'; reportPath: string }
  | { command: 'loadExportReport'; reportPath?: string; pageSize?: number; viewMode?: 'standard' | 'extension' }
  | { command: 'loadImportTreeChildren'; nodePath?: string[]; offset?: number; limit?: number; viewMode?: 'standard' | 'extension' }
  | { command: 'extractExportReport'; reportPath?: string; mode?: 'workspace' | 'custom'; reverseAnonymize?: boolean }
  | { command: 'syncPaths'; paths?: string[] }
  | { command: 'updateHistoryViewMode'; mode: string }
  | { command: 'updateBlocLayout'; id?: string; blocLayout?: Record<string, 'Expanded' | 'Collapsed'> }
  | { command: 'copySourceFilesToClipboard'; paths?: string[] }
  | { command: 'copySourceFilesAsYaml'; paths?: string[] }
  | { command: 'runExport'; currentHistoryId?: string; data: Record<string, unknown> }
  | { command: 'killExport' }
  | { command: 'openPathAtCursor'; path?: string; lineNum?: number }
  | { command: 'revealSourcePathAtCursor'; path?: string; lineNum?: number }
  | { command: 'duplicateHistory'; id?: string }
  | { command: 'addNewConfigProfile'; duplicateConfig?: Record<string, unknown>; customName?: string }
  | { command: 'toggleFreezeHistory'; id?: string; frozen: boolean }
  | { command: 'openHistoryInVSCode' }
  | { command: 'revealHistoryInOS' }
  | { command: 'applyFileFilter'; data: { fileNameRegex?: string; fileContentRegex?: string; destDir?: string; files: string[] } }
  | { command: 'editHistoryName'; id: string; newName?: string }
  | { command: 'clearHistory'; selectedId?: string }
  | { command: 'clearPaths' }
  | { command: 'addOpenFiles'; currentPaths?: string[] }
  | { command: 'addGitDiffFiles'; currentPaths?: string[] }
  | { command: 'copyLatestExportedFiles'; path?: string }
  | { command: 'clearDestDirectory'; path?: string }
  | { command: 'openFile'; path: string }
  | { command: 'openFinder'; path?: string }
  | { command: 'openBrowserTab'; url: string; openInVSCode?: boolean }
  | { command: 'openNotebook'; data: Record<string, unknown> }
  | { command: 'clearNotebookChromeSession' }
  | { command: 'showNotification'; type: 'info' | 'warn' | 'error'; text: string }
  | { command: 'richNotificationCallback'; actionCommand: string; data?: Record<string, unknown> }
  | { command: 'simulateFilters'; input: string; incPaths?: string; excPaths?: string; incExts?: string; excExts?: string }
  | { command: 'revealInExplorer'; path?: string }
  | { command: 'revealInWorkspaceOrFinder'; path: string }
  | { command: 'analyzeErrorStack'; stackType: string; content: string; includeOutWorkspace?: boolean }
  | { command: 'killErrorAnalysis' };

export interface WebviewOutboundMessage {
  command: string;
  [key: string]: unknown;
}