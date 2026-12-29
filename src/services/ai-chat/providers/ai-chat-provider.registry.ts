import {
    AiChatProviderCapabilities,
    AiChatRuntimeStatus,
    AiChatTargetConfig,
    AiChatTransport
} from '../../../interfaces/ai-chat.interface';
import { IAiChatProvider } from './ai-chat-provider.interface';

function buildDefaultCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities {
    switch (target.transport) {
        case 'vscode-lm':
            return {
                category: 'sdk',
                transport: 'vscode-lm',
                referenceInjection: 'inline-envelope',
                sessionMemory: 'client-replay',
                supportsNotebooks: false,
                supportsFileAttachments: true,
                supportsHeadlessToggle: false,
                supportsSessionUrl: false,
                supportsSkillSync: false,
                supportsModelDiscovery: true,
                supportsRuntimeDisconnect: false,
                supportsContextWindowControl: false,
                supportsThinkingToggle: false,
                sendButtonLabel: 'Send (Copilot)'
            };
        case 'copilot-sdk':
            return {
                category: 'sdk',
                transport: 'copilot-sdk',
                referenceInjection: 'workspace-manifest',
                sessionMemory: 'sdk-managed',
                supportsNotebooks: false,
                supportsFileAttachments: true,
                supportsHeadlessToggle: false,
                supportsSessionUrl: false,
                supportsSkillSync: false,
                supportsModelDiscovery: true,
                supportsRuntimeDisconnect: true,
                supportsContextWindowControl: false,
                supportsThinkingToggle: false,
                sendButtonLabel: 'Send (Copilot SDK)',
                disconnectTooltip: 'Stop local Copilot SDK runtime'
            };
        case 'claude-agent-sdk':
            return {
                category: 'sdk',
                transport: 'claude-agent-sdk',
                referenceInjection: 'workspace-manifest',
                sessionMemory: 'sdk-managed',
                supportsNotebooks: false,
                supportsFileAttachments: true,
                supportsHeadlessToggle: false,
                supportsSessionUrl: false,
                supportsSkillSync: false,
                supportsModelDiscovery: true,
                supportsRuntimeDisconnect: true,
                supportsContextWindowControl: false,
                supportsThinkingToggle: true,
                sendButtonLabel: 'Send (Claude Agent)',
                disconnectTooltip: 'Stop local Claude Agent runtime'
            };
        case 'ollama':
            return {
                category: 'local',
                transport: 'ollama',
                referenceInjection: 'inline-envelope',
                sessionMemory: 'client-replay',
                supportsNotebooks: false,
                supportsFileAttachments: true,
                supportsHeadlessToggle: false,
                supportsSessionUrl: false,
                supportsSkillSync: false,
                supportsModelDiscovery: true,
                supportsRuntimeDisconnect: true,
                supportsContextWindowControl: true,
                supportsThinkingToggle: true,
                sendButtonLabel: 'Send (Ollama)',
                disconnectTooltip: 'Unload active Ollama models from memory'
            };
        case 'openai-compatible':
            return {
                category: 'local',
                transport: 'openai-compatible',
                referenceInjection: 'inline-envelope',
                sessionMemory: 'client-replay',
                supportsNotebooks: false,
                supportsFileAttachments: true,
                supportsHeadlessToggle: false,
                supportsSessionUrl: false,
                supportsSkillSync: false,
                supportsModelDiscovery: true,
                supportsRuntimeDisconnect: false,
                supportsContextWindowControl: true,
                supportsThinkingToggle: false,
                sendButtonLabel: 'Send (Local API)'
            };
        default:
            return {
                category: 'web-chat',
                transport: 'playwright-web',
                referenceInjection: 'dom-upload',
                sessionMemory: 'remote-tab',
                supportsNotebooks: true,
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
}

export class AiChatProviderRegistry {
    private readonly providers = new Map<AiChatTransport, IAiChatProvider>();

    public register(provider: IAiChatProvider): void {
        this.providers.set(provider.transport, provider);
    }

    public has(transport: AiChatTransport): boolean {
        return this.providers.has(transport);
    }

    public get(transport: AiChatTransport): IAiChatProvider | undefined {
        return this.providers.get(transport);
    }

    public getForTarget(target: AiChatTargetConfig): IAiChatProvider {
        const provider = this.providers.get(target.transport);
        if (!provider) {
            throw new Error(
                `Provider transport "${target.transport}" for target "${target.name}" is not registered yet.`
            );
        }
        return provider;
    }

    public getCapabilitiesForTarget(target: AiChatTargetConfig): AiChatProviderCapabilities {
        const provider = this.providers.get(target.transport);
        return provider ? provider.getCapabilities(target) : buildDefaultCapabilities(target);
    }

    public getCapabilitiesByTarget(targets: AiChatTargetConfig[]): Record<string, AiChatProviderCapabilities> {
        const out: Record<string, AiChatProviderCapabilities> = {};
        for (const target of targets || []) {
            out[target.id] = this.getCapabilitiesForTarget(target);
        }
        return out;
    }

    public async getRuntimeStatusSafe(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const provider = this.providers.get(target.transport);
        if (!provider) {
            return {
                targetId: target.id,
                transport: target.transport,
                state: 'offline',
                label: `${target.name}: Unavailable`,
                detail: `Transport "${target.transport}" adapter is not enabled in this build.`,
                canDisconnect: false
            };
        }
        try {
            return await provider.getRuntimeStatus(target);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return {
                targetId: target.id,
                transport: target.transport,
                state: 'error',
                label: `${target.name}: Error`,
                detail: msg,
                canDisconnect: false
            };
        }
    }

    public abortAll(): void {
        for (const provider of this.providers.values()) {
            try {
                provider.abort();
            } catch {
                // ignore abort errors during shutdown
            }
        }
    }
}
