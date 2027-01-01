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
  | { command: 'killErrorAnalysis' }
  | { command: 'aiChatLoadConfig' }
  | { command: 'aiChatReloadConfig' }
  | { command: 'aiChatOpenConfigFile'; kind: string; skillId?: string }
  | { command: 'aiChatSavePresets'; kind: 'contexts' | 'expecteds' | 'outputs'; doc: Record<string, unknown> }
  | { command: 'aiChatAddPreset'; kind: 'contexts' | 'expecteds' | 'outputs'; id?: string; label: string; content: string; setDefault?: boolean }
  | { command: 'aiChatDeletePreset'; kind: 'contexts' | 'expecteds' | 'outputs'; id: string }
  | { command: 'aiChatCopyText'; text: string; label?: string }
  | { command: 'aiChatDownloadText'; text: string; filename: string; label?: string }
  | { command: 'aiChatOpenModelsConfig' }
  | { command: 'aiChatFetchModelsFromTarget'; targetId?: string; headless?: boolean }
  | { command: 'aiChatSaveModelsYaml'; yamlContent?: string }
  | { command: 'aiChatOpenModelsDiff' }
  | { command: 'aiChatResetModelsProposal' }
  | { command: 'aiChatDiscardModelsSync' }
  | { command: 'aiChatCopyModelsDiff' }
  | { command: 'aiChatDownloadModelsDiff' }
  | { command: 'aiChatCopyModelsProposed' }
  | { command: 'aiChatDownloadModelsProposed' }
  | { command: 'aiChatOpenNotebooksConfig' }
  | { command: 'aiChatFetchNotebooksFromTarget'; targetId?: string; headless?: boolean }
  | { command: 'aiChatOpenReferenceKitsConfig' }
  | { command: 'aiChatSaveYamlDiff'; kind?: 'models' | 'notebooks'; yamlContent?: string }
  | { command: 'aiChatOpenYamlDiff'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatResetYamlProposal'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatDiscardYamlSync'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatCopyYamlDiff'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatDownloadYamlDiff'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatCopyYamlProposed'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatDownloadYamlProposed'; kind?: 'models' | 'notebooks' }
  | { command: 'aiChatToggleNotebooksIgnoreCounts'; ignoreCountsOnly: boolean }
  | { command: 'aiChatResolveLatestExport'; destDir?: string }
  | { command: 'aiChatRefreshLatestExport'; destDir?: string }
  | { command: 'aiChatPickExternalFiles' }
  | { command: 'aiChatReplaceExternalFile'; oldPath: string }
  | { command: 'aiChatAddWorkspaceExternalFiles'; mode: 'active-editor' | 'open-tabs' | 'git-diff' | 'drop' | 'clipboard' | 'rag'; rawItems?: string[]; fileNames?: string[]; prompt?: string; promptPaste?: boolean; repoKey?: string; sessionGeneration?: number }
  | { command: 'aiChatInspectExternalFiles'; files: Array<{ path: string; label?: string; source?: string }> }
  | { command: 'aiChatAttachMissingFilesToRefs'; paths: string[]; autoResend?: boolean; attachAsManifest?: boolean }
  | { command: 'aiChatPrepareFix'; patchText: string }
  | { command: 'aiChatOpenExternalFile'; path: string }
  | { command: 'aiChatSaveReferenceKit'; id?: string; label: string; selection: Record<string, unknown>; setDefault?: boolean }
  | { command: 'aiChatPromptSaveReferenceKit'; selectedKitId?: string; selection: Record<string, unknown> }
  | { command: 'aiChatDeleteReferenceKit'; id: string }
  | { command: 'aiChatCreateExtraSkill'; id?: string; name: string; description?: string; instructions?: string }
  | { command: 'aiChatPromptCreateExtraSkill' }
  | { command: 'aiChatDeleteExtraSkill'; skillId: string }
  | { command: 'aiChatResetSessionLedger' }
  | { command: 'aiChatOpenSkillsDir' }
  | { command: 'aiChatSaveSkill'; skillId: string; name: string; description: string; instructions: string }
  | { command: 'aiChatCopySkill'; skillId: string }
  | { command: 'aiChatSyncSkillFromTarget'; targetId?: string; skillId: string; headless?: boolean }
  | { command: 'aiChatCopyPrompt'; request: Record<string, unknown> }
  | { command: 'aiChatRunPrompt'; request: Record<string, unknown> }
  | { command: 'aiChatStopRun' }
  | { command: 'aiChatParseResponse'; rawResponse: string; saveToHistory?: boolean; historyId?: string; request?: Record<string, unknown> }
  | { command: 'aiChatPreviewDiff'; patchText: string }
  | { command: 'aiChatApplyPatch'; patchText: string; commitMessage: string; commitAfterValidation?: boolean; historyId?: string }
  | { command: 'aiChatRunValidationScript'; historyId: string; scriptPath: string }
  | { command: 'aiChatUpdateCommitMessage'; historyId: string; commitMessage: string }
  | { command: 'aiChatRevertLastPatch'; historyId: string }
  | { command: 'aiChatSearchHistory'; filter?: Record<string, unknown> }
  | { command: 'aiChatDeleteHistoryEntry'; id: string; filter?: Record<string, unknown> }
  | { command: 'aiChatRateHistoryEntry'; id: string; rating: 'like' | 'dislike' | null; filter?: Record<string, unknown> }
  | { command: 'aiChatForkSession'; sessionKey?: string; upToEntryId: string; forkName?: string }
  | { command: 'aiChatClearHistory' }
  | { command: 'aiChatCloseBrowser' }
  | { command: 'aiChatOpenSessionUrl'; url?: string }
  | { command: 'aiChatOpenDebugScreenshot'; path: string }
  | { command: 'aiChatOpenLink'; target: string; line?: number }
  | { command: 'aiChatReadClipboardMultiPaste'; targetBlock: 'context' | 'expected' | 'output'; targetId: string; selectionStart?: number; selectionEnd?: number }
  | { command: 'aiChatAddMissingFilesToExport'; paths: string[]; autoRunExport?: boolean };

export interface WebviewOutboundMessage {
  command: string;
  [key: string]: unknown;
}