import {
    AiChatModelOption,
    AiChatNotebookItem,
    AiChatPromptRequest,
    AiChatProviderCapabilities,
    AiChatProviderCategory,
    AiChatRunResult,
    AiChatRuntimeStatus,
    AiChatSkillDefinition,
    AiChatTargetConfig,
    AiChatTargetModelsConfig,
    AiChatTransport
} from '../../../interfaces/ai-chat.interface';
import { AiChatProgressEvent } from '../ai-chat-playwright.service';

export type AiChatLogLevel = 'std' | 'debug' | 'info' | 'warn' | 'error' | 'success';

export interface AiChatTranscriptMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
    timestamp?: number;
}

export interface AiChatInjectedReferences {
    systemInstructions: string;
    inlineContextEnvelope: string;
    filesToUpload: string[];
    notebooksToAttach: AiChatNotebookItem[];
    skippedFiles: Array<{ path: string; reason: string }>;
    estimatedTokens: number;
}

export interface AiChatPreparedTurn {
    sessionId: string;
    assembledPrompt: string;
    userTurnContent: string;
    systemInstructions: string;
    priorTranscript: AiChatTranscriptMessage[];
    injectedReferences: AiChatInjectedReferences;
    clipboardImages?: Uint8Array[];
    targetModelsConfig?: AiChatTargetModelsConfig;
    selectedModelOption?: AiChatModelOption;
    responseTimeoutMs: number;
}

export interface AiChatProviderContext {
    profileDir: string;
    headless: boolean;
    idleTimeoutMs: number;
    debugDir: string;
    workspaceRoot?: string;
    onStatus?: (message: string) => void;
    onProgress?: (event: AiChatProgressEvent) => void;
    onLog?: (line: string, level?: AiChatLogLevel) => void;
    onStreamChunk?: (rawText: string) => void;
    signal?: AbortSignal;
}

export interface AiChatModelDiscoveryResult {
    targetModelsConfig: AiChatTargetModelsConfig;
    detectedModels: string[];
    detectedLevels: string[];
    sourceUrl?: string;
    runtimeDetail?: string;
}

export interface IAiChatProvider {
    readonly transport: AiChatTransport;
    readonly category: AiChatProviderCategory;
    getCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities;
    getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus>;
    discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult>;
    sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult>;
    abort(): void;
    disconnect?(target: AiChatTargetConfig): Promise<void>;
    discoverNotebooks?(
        target: AiChatTargetConfig,
        ctx: AiChatProviderContext
    ): Promise<{ notebooks: AiChatNotebookItem[]; sourceUrl: string }>;
    syncSkill?(
        target: AiChatTargetConfig,
        skill: AiChatSkillDefinition,
        ctx: AiChatProviderContext
    ): Promise<{ name: string; description: string; instructions: string; sourceUrl: string }>;
}
