export type AiChatSkillId = 'git-patch-manifest-builder' | 'missing-files-list-builder';

export type AiChatProviderCategory = 'web-chat' | 'sdk' | 'local';

export type AiChatTransport =
    | 'playwright-web'
    | 'vscode-lm'
    | 'copilot-sdk'
    | 'claude-agent-sdk'
    | 'ollama'
    | 'openai-compatible';

export type AiChatReferenceInjectionMode = 'dom-upload' | 'inline-envelope' | 'workspace-manifest';
export type AiChatSessionMemoryMode = 'remote-tab' | 'sdk-managed' | 'client-replay';

export interface AiChatProviderCapabilities {
    category: AiChatProviderCategory;
    transport: AiChatTransport;
    referenceInjection: AiChatReferenceInjectionMode;
    sessionMemory: AiChatSessionMemoryMode;
    supportsNotebooks: boolean;
    supportsFileAttachments: boolean;
    supportsHeadlessToggle: boolean;
    supportsSessionUrl: boolean;
    supportsSkillSync: boolean;
    supportsModelDiscovery: boolean;
    supportsRuntimeDisconnect: boolean;
    supportsContextWindowControl: boolean;
    supportsThinkingToggle: boolean;
    sendButtonLabel: string;
    disconnectTooltip?: string;
}

export interface AiChatRuntimeStatus {
    targetId?: string;
    transport: AiChatTransport;
    state: 'idle' | 'ready' | 'warm' | 'offline' | 'error';
    label: string;
    detail?: string;
    canDisconnect: boolean;
}

export interface AiChatTargetSelectors {
    input: string[];
    sendButton: string[];
    stopButton: string[];
    newChatButton: string[];
    responseContainer: string[];
    copyResponseButton: string[];
    sessionTitle: string[];
    attachmentMenuButton?: string[];
    attachmentFilesItem?: string[];
    attachmentNotebooksItem?: string[];
    notebookModalContainer?: string[];
    notebookModalItem?: string[];
    notebookModalAddButton?: string[];
    notebookModalCancelButton?: string[];
    skillListItem: string[];
    skillNameField: string[];
    skillDescriptionField: string[];
    skillInstructionsField: string[];
}

export interface AiChatTargetTiming {
    stabilityMs: number;
    responseTimeoutMs: number;
    signInTimeoutMs: number;
}

export interface AiChatTargetConfig {
    id: string;
    name: string;
    category: AiChatProviderCategory;
    transport: AiChatTransport;
    description?: string;
    baseUrl: string;
    newChatUrl: string;
    skillsUrl?: string;
    vendor?: string;
    family?: string;
    defaultContextLength?: number;
    keepAlive?: string;
    secretRef?: string;
    executionMode?: 'patch-only' | 'agent-direct';
    timing: AiChatTargetTiming;
    selectors: AiChatTargetSelectors;
}

export interface AiChatTargetsDocument {
    defaultTargetId: string;
    targets: AiChatTargetConfig[];
}

export interface AiChatPromptPreset {
    id: string;
    label: string;
    content: string;
}

export interface AiChatPresetsDocument {
    defaultId: string;
    items: AiChatPromptPreset[];
}

export interface AiChatSkillDefinition {
    id: AiChatSkillId;
    filePath: string;
    isOverridden: boolean;
    name: string;
    description: string;
    instructions: string;
    isExtra?: boolean;
    createdAt?: string;
    modifiedAt?: string;
}

export interface AiChatValidatorRule {
    id: string;
    label: string;
    enabled: boolean;
    extensions: string[];
    detectFiles?: string[];
    requirePackageScript?: string;
    optionalTool?: boolean;
    command: string;
    args: string[];
    timeoutMs: number;
}

export interface AiChatValidatorsDocument {
    validators: AiChatValidatorRule[];
}

export interface AiChatModelOption {
    id: string;
    label: string;
    model: string;
    level: string;
    modelMatchTexts: string[];
    levelMatchTexts: string[];
    maxInputTokens?: number;
    supportsThinking?: boolean;
    family?: string;
    sizeLabel?: string;
}

export interface AiChatTargetModelsConfig {
    targetId: string;
    defaultOptionId: string;
    pickerSelectors: string[];
    levelMenuTexts: string[];
    options: AiChatModelOption[];
}

export interface AiChatModelsDocument {
    targets: AiChatTargetModelsConfig[];
}

export type AiChatYamlSyncKind = 'models' | 'notebooks';

export type AiChatNotebookSortMode =
    | 'alpha-asc'
    | 'alpha-desc'
    | 'created-desc'
    | 'created-asc'
    | 'modified-desc'
    | 'modified-asc';

export type AiChatSkillSortMode = AiChatNotebookSortMode;

export interface AiChatNotebookItem {
    id: string;
    title: string;
    sourcesCount?: number;
    createdLabel?: string;
    updatedLabel?: string;
    lastModifiedAt?: string;
    recentOrder?: number;
    matchTexts: string[];
    alias?: string;
    tags?: string[];
}

export interface AiChatTargetNotebooksConfig {
    targetId: string;
    notebooks: AiChatNotebookItem[];
}

export interface AiChatNotebooksDocument {
    targets: AiChatTargetNotebooksConfig[];
}

export interface AiChatNotebooksDiffSummary {
    added: number;
    removed: number;
    countsChanged: number;
    total: number;
    hasStructuralChanges: boolean;
    ignoreCountsOnly: boolean;
}

export type AiChatAttachPolicy = 'new-session-or-changed' | 'always';

export interface AiChatExternalFileRef {
    path: string;
    label?: string;
    source: 'latest-export' | 'disk' | 'active-editor' | 'open-tabs' | 'git-diff' | 'missing-files' | 'rag-mcp' | 'clipboard';
}

export interface AiChatExternalFileInspection {
    path: string;
    label: string;
    displayPath: string;
    source: AiChatExternalFileRef['source'];
    exists: boolean;
    isFile: boolean;
    sizeBytes: number;
    mtimeMs?: number;
    isEmpty: boolean;
}

export interface AiChatLatestExportInfo {
    destDir: string;
    files: AiChatExternalFileInspection[];
    totalSizeBytes: number;
    latestMtimeMs: number | null;
    isStale: boolean;
    staleReason?: string;
    modifiedWorkspaceFilesCount: number;
    hasNewerCommit: boolean;
    refreshConfigId?: string;
    refreshConfigName?: string;
}

export interface AiChatReferencesSelection {
    notebookIds: string[];
    includeLatestExport: boolean;
    externalFiles: AiChatExternalFileRef[];
    extraSkillIds: string[];
    attachPolicy: AiChatAttachPolicy;
}

export interface AiChatReferenceKit {
    id: string;
    label: string;
    notebookIds: string[];
    includeLatestExport: boolean;
    externalFiles: AiChatExternalFileRef[];
    extraSkillIds: string[];
    attachPolicy: AiChatAttachPolicy;
}

export interface AiChatReferenceKitsDocument {
    defaultId: string;
    items: AiChatReferenceKit[];
}

export type AiChatPromptKind = 'contexts' | 'expecteds' | 'outputs';

export interface AiChatPromptHistoryEntry {
    at: string;
    content: string;
}

export type AiChatPromptHistory = Record<AiChatPromptKind, AiChatPromptHistoryEntry[]>;

export interface AiChatConfigBundle {
    promptHistory: AiChatPromptHistory;
    targetsDoc: AiChatTargetsDocument;
    modelsDoc: AiChatModelsDocument;
    notebooksDoc: AiChatNotebooksDocument;
    referenceKitsDoc: AiChatReferenceKitsDocument;
    contextsDoc: AiChatPresetsDocument;
    expectedsDoc: AiChatPresetsDocument;
    outputsDoc: AiChatPresetsDocument;
    skills: Record<AiChatSkillId, AiChatSkillDefinition>;
    extraSkills: AiChatSkillDefinition[];
    validatorsDoc: AiChatValidatorsDocument;
    paths: {
        targetsConfigPath: string;
        modelsConfigPath: string;
        notebooksConfigPath: string;
        referenceKitsConfigPath: string;
        contextsConfigPath: string;
        expectedsConfigPath: string;
        outputsConfigPath: string;
        skillsConfigDir: string;
        validatorsConfigPath: string;
        historyPath: string;
    };
    headless: boolean;
    chromeIdleTimeoutMinutes: number;
    responseTimeoutSeconds: number;
}

export interface AiChatPhaseMarker {
    current: number;
    total: number;
    hasNext: boolean;
}

export interface AiChatParsedResponse {
    rawResponse: string;
    patchText: string;
    commitMessage: string;
    missingFiles: string[];
    affectedFiles: string[];
    phaseMarker?: AiChatPhaseMarker;
    responseKind: 'patch' | 'missing-files' | 'text';
}

export type AiChatExchangeContextMode = 'compact' | 'full';

export type AiChatResponseRating = 'like' | 'dislike' | null;

export interface AiChatTokenUsageBreakdown {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    estimatedPromptTokens?: number;
    estimatedResponseTokens?: number;
    estimatedBasePromptTokens?: number;
    estimatedSkillsTokens?: number;
    estimatedExchangeContextTokens?: number;
    estimatedFilesTokens?: number;
    isEstimated?: boolean;
}

export interface AiChatPromptRequest {
    targetId: string;
    modelId?: string;
    responseTimeoutSeconds?: number;
    contextPresetId: string;
    contextText: string;
    expectedPresetId?: string;
    expectedText: string;
    outputPresetId: string;
    outputText: string;
    newSession: boolean;
    sessionName?: string;
    sessionUrl?: string;
    headless?: boolean;
    injectSkills?: AiChatSkillId[];
    linkedExportDir?: string;
    linkedNotebookId?: string;
    references?: AiChatReferencesSelection;
    reattachedFilePaths?: string[];
    reattachedSkillIds?: string[];
    requiredFixFiles?: string[];
    includeExchangeContext?: boolean;
    exchangeContextMode?: AiChatExchangeContextMode;
    exchangeContextXml?: string;
    isForkedSession?: boolean;
}

export interface AiChatPlaywrightRunResult {
    targetId: string;
    targetName: string;
    transport?: AiChatTransport;
    modelId?: string;
    modelLabel?: string;
    sessionUrl: string;
    sessionName: string;
    turnCount: number;
    rawResponse: string;
    parsed: AiChatParsedResponse;
    durationMs: number;
    usage?: {
        promptTokens?: number;
        completionTokens?: number;
        totalTokens?: number;
    };
}

export type AiChatRunResult = AiChatPlaywrightRunResult;

export interface AiChatValidatorExecutionResult {
    id: string;
    label: string;
    status: 'passed' | 'failed' | 'skipped';
    commandDisplay: string;
    exitCode: number;
    durationMs: number;
    output: string;
    reason?: string;
}

export interface AiChatValidationScriptResult extends AiChatValidatorExecutionResult {
    scriptPath: string;
}

export interface AiChatPatchApplyResult {
    applied: boolean;
    committed: boolean;
    commitSha?: string;
    affectedFiles: string[];
    snapshotPath?: string;
    tempPatchPath?: string;
    validators: AiChatValidatorExecutionResult[];
    allValidatorsPassed: boolean;
    error?: string;
    errorContextForChat?: string;
}

export type AiChatErrorCategory =
    | 'provider-timeout'
    | 'provider-runtime'
    | 'provider-empty'
    | 'provider-cancelled'
    | 'patch-parse'
    | 'patch-apply'
    | 'validator-failed'
    | 'unknown';

export interface AiChatErrorInfo {
    id: string;
    incidentId?: string;
    category: AiChatErrorCategory;
    stage?: 'send' | 'stream' | 'parse' | 'apply' | 'validate' | 'commit';
    message: string;
    detail?: string;
    screenshotPath?: string;
    retryable?: boolean;
    timestamp?: string;
}

export type AiChatHistoryStatus = 'copied' | 'sent' | 'received' | 'validated' | 'committed' | 'cancelled' | 'error';

export interface AiChatHistoryEntry {
    id: string;
    timestamp: string;
    dateKey: string;
    timeKey: string;
    repo: string;
    targetId: string;
    targetName: string;
    transport?: AiChatTransport;
    modelId?: string;
    modelLabel?: string;
    sessionName: string;
    sessionUrl: string;
    isNewSession: boolean;
    executionMode: 'clipboard' | 'playwright' | 'manual-paste' | 'sdk' | 'local';
    contextPresetId: string;
    contextText: string;
    expectedPresetId?: string;
    expectedText: string;
    outputPresetId: string;
    outputText: string;
    assembledPrompt: string;
    rawResponse: string;
    patchText: string;
    commitMessage: string;
    patchApplied?: boolean;
    references?: AiChatReferencesSelection;
    status: AiChatHistoryStatus;
    validationSummary?: string;
    validationScripts?: AiChatValidationScriptResult[];
    commitSha?: string;
    errorMessage?: string;
    error?: AiChatErrorInfo;
    errors?: AiChatErrorInfo[];
    turnNumber?: number;
    durationMs?: number;
    usage?: AiChatTokenUsageBreakdown;
    attachedFileCount?: number;
    uploadedDeltaFileCount?: number;
    attachedNotebookCount?: number;
    attachedSkillCount?: number;
    skillAttachments?: Record<string, { fingerprint: string; turn: number; modifiedAt?: string }>;
    includedExchangeCount?: number;
    rating?: AiChatResponseRating;
    isForked?: boolean;
    parentSessionKey?: string;
    forkPointTurn?: number;
    originEntryId?: string;
}

export interface AiChatSessionSummary {
    sessionKey: string;
    sessionName: string;
    targetId: string;
    targetName: string;
    category?: AiChatProviderCategory;
    transport?: AiChatTransport;
    repo: string;
    sessionUrl: string;
    turnCount: number;
    lastTimestamp: string;
    lastTimestampMs: number;
    dateKey: string;
    timeKey: string;
    latestEntryId: string;
    latestStatus: AiChatHistoryStatus;
    modelId?: string;
    modelLabel?: string;
    isForked?: boolean;
    parentSessionKey?: string;
    forkPointTurn?: number;
}

export interface AiChatHistorySearchFilter {
    query?: string;
    date?: string;
    timeFrom?: string;
    timeTo?: string;
    sessionName?: string;
    repo?: string;
    targetId?: string;
    rating?: 'all' | 'like' | 'dislike' | 'unrated';
    forkedOnly?: boolean;
    limit?: number;
}
