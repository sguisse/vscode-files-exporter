import {
    AiChatNotebookItem,
    AiChatPromptRequest,
    AiChatProviderCapabilities,
    AiChatRunResult,
    AiChatRuntimeStatus,
    AiChatSkillDefinition,
    AiChatTargetConfig,
    AiChatTargetModelsConfig
} from '../../../../interfaces/ai-chat.interface';
import { BrowserDaemonService } from '../../../browser-daemon.service';
import { AiChatPlaywrightService } from '../../../ai-chat-playwright.service';
import {
    AiChatModelDiscoveryResult,
    AiChatPreparedTurn,
    AiChatProviderContext,
    IAiChatProvider
} from '../ai-chat-provider.interface';

export class PlaywrightWebProvider implements IAiChatProvider {
    public readonly transport = 'playwright-web' as const;
    public readonly category = 'web-chat' as const;

    constructor(
        private readonly browserDaemon: BrowserDaemonService,
        private readonly playwrightService: AiChatPlaywrightService
    ) {}

    private isGoogleGeminiWebTarget(target: AiChatTargetConfig): boolean {
        const category = String(target.category || 'web-chat').trim();
        if (category !== 'web-chat' || target.transport !== 'playwright-web') {
            return false;
        }
        const id = String(target.id || '').trim().toLowerCase();
        const name = String(target.name || '').trim().toLowerCase();
        const baseUrl = String(target.baseUrl || '').trim().toLowerCase();
        return id === 'google-gemini' || baseUrl.includes('gemini.google.com') || name === 'google gemini';
    }

    public getCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities {
        return {
            category: 'web-chat',
            transport: 'playwright-web',
            referenceInjection: 'dom-upload',
            sessionMemory: 'remote-tab',
            supportsNotebooks: this.isGoogleGeminiWebTarget(target),
            supportsFileAttachments: true,
            supportsHeadlessToggle: true,
            supportsSessionUrl: true,
            supportsSkillSync: true,
            supportsModelDiscovery: true,
            supportsRuntimeDisconnect: true,
            supportsContextWindowControl: false,
            supportsThinkingToggle: false,
            sendButtonLabel: 'Send (Playwright)',
            disconnectTooltip: 'Close warm persistent Chrome browser daemon'
        };
    }

    public async getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const status = this.browserDaemon.getStatus();
        if (status.running) {
            const tabs = status.openPages || 1;
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'warm',
                label: `Chrome: Warm (${tabs} tab${tabs === 1 ? '' : 's'})`,
                detail: `Persistent Chrome session active for ${target.name}`,
                canDisconnect: true
            };
        }
        return {
            targetId: target.id,
            transport: this.transport,
            state: 'idle',
            label: 'Chrome: Idle',
            detail: 'Warm Chrome daemon starts automatically on next run',
            canDisconnect: false
        };
    }

    public async discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult> {
        return this.playwrightService.fetchModelsFromTarget(target, existingModels, {
            profileDir: ctx.profileDir,
            headless: ctx.headless,
            idleTimeoutMs: ctx.idleTimeoutMs,
            debugDir: ctx.debugDir,
            onStatus: ctx.onStatus,
            onProgress: ctx.onProgress,
            onLog: ctx.onLog,
            signal: ctx.signal
        });
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult> {
        const result = await this.playwrightService.sendPrompt(target, request, prepared.assembledPrompt, {
            profileDir: ctx.profileDir,
            headless: ctx.headless,
            idleTimeoutMs: ctx.idleTimeoutMs,
            debugDir: ctx.debugDir,
            responseTimeoutMs: prepared.responseTimeoutMs,
            targetModelsConfig: prepared.targetModelsConfig,
            selectedModelOption: prepared.selectedModelOption,
            notebooksToAttach: prepared.injectedReferences.notebooksToAttach,
            filesToAttach: prepared.injectedReferences.filesToUpload,
            onStatus: ctx.onStatus,
            onProgress: ctx.onProgress,
            onLog: ctx.onLog,
            onStreamChunk: ctx.onStreamChunk,
            signal: ctx.signal
        });
        return {
            ...result,
            transport: this.transport,
            modelId: prepared.selectedModelOption?.id,
            modelLabel: prepared.selectedModelOption?.label
        };
    }

    public abort(): void {
        this.playwrightService.abort();
    }

    public async disconnect(_target: AiChatTargetConfig): Promise<void> {
        await this.browserDaemon.dispose();
    }

    public async discoverNotebooks(
        target: AiChatTargetConfig,
        ctx: AiChatProviderContext
    ): Promise<{ notebooks: AiChatNotebookItem[]; sourceUrl: string }> {
        if (!this.isGoogleGeminiWebTarget(target)) {
            throw new Error(`Notebooks are only supported when Google Gemini (Web Chat) is selected (active: ${target.name}).`);
        }
        return this.playwrightService.fetchNotebooksFromTarget(target, {
            profileDir: ctx.profileDir,
            headless: ctx.headless,
            idleTimeoutMs: ctx.idleTimeoutMs,
            debugDir: ctx.debugDir,
            onStatus: ctx.onStatus,
            onProgress: ctx.onProgress,
            onLog: ctx.onLog,
            signal: ctx.signal
        });
    }

    public async syncSkill(
        target: AiChatTargetConfig,
        skill: AiChatSkillDefinition,
        ctx: AiChatProviderContext
    ): Promise<{ name: string; description: string; instructions: string; sourceUrl: string }> {
        return this.playwrightService.syncSkillFromTarget(target, skill, {
            profileDir: ctx.profileDir,
            headless: ctx.headless,
            idleTimeoutMs: ctx.idleTimeoutMs,
            debugDir: ctx.debugDir,
            onStatus: ctx.onStatus,
            onProgress: ctx.onProgress,
            onLog: ctx.onLog,
            signal: ctx.signal
        });
    }
}
