export type AiChatSkillId = 'git-patch-manifest-builder' | 'missing-files-list-builder';

export interface AiChatTargetSelectors {
    input: string[];
    sendButton: string[];
    stopButton: string[];
    newChatButton: string[];
    responseContainer: string[];
    copyResponseButton: string[];
    sessionTitle: string[];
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
    baseUrl: string;
    newChatUrl: string;
    skillsUrl?: string;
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

export interface AiChatConfigBundle {
    targetsDoc: AiChatTargetsDocument;
    modelsDoc: AiChatModelsDocument;
    contextsDoc: AiChatPresetsDocument;
    outputsDoc: AiChatPresetsDocument;
    skills: Record<AiChatSkillId, AiChatSkillDefinition>;
    validatorsDoc: AiChatValidatorsDocument;
    paths: {
        targetsConfigPath: string;
        modelsConfigPath: string;
        contextsConfigPath: string;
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

export interface AiChatPromptRequest {
    targetId: string;
    modelId?: string;
    responseTimeoutSeconds?: number;
    contextPresetId: string;
    contextText: string;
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
}

export interface AiChatPlaywrightRunResult {
    targetId: string;
    targetName: string;
    sessionUrl: string;
    sessionName: string;
    turnCount: number;
    rawResponse: string;
    parsed: AiChatParsedResponse;
    durationMs: number;
}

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

export type AiChatHistoryStatus = 'copied' | 'sent' | 'received' | 'validated' | 'committed' | 'error';

export interface AiChatHistoryEntry {
    id: string;
    timestamp: string;
    dateKey: string;
    timeKey: string;
    repo: string;
    targetId: string;
    targetName: string;
    modelId?: string;
    modelLabel?: string;
    sessionName: string;
    sessionUrl: string;
    isNewSession: boolean;
    executionMode: 'clipboard' | 'playwright' | 'manual-paste';
    contextPresetId: string;
    contextText: string;
    expectedText: string;
    outputPresetId: string;
    outputText: string;
    assembledPrompt: string;
    rawResponse: string;
    patchText: string;
    commitMessage: string;
    status: AiChatHistoryStatus;
    validationSummary?: string;
    commitSha?: string;
    errorMessage?: string;
}

export interface AiChatHistorySearchFilter {
    query?: string;
    date?: string;
    timeFrom?: string;
    timeTo?: string;
    sessionName?: string;
    repo?: string;
    targetId?: string;
    limit?: number;
}
