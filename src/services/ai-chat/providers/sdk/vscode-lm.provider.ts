import * as vscode from 'vscode';
import {
    AiChatModelOption,
    AiChatPromptRequest,
    AiChatProviderCapabilities,
    AiChatRunResult,
    AiChatRuntimeStatus,
    AiChatTargetConfig,
    AiChatTargetModelsConfig
} from '../../../../interfaces/ai-chat.interface';
import { parseAiChatResponse } from '../../../ai-chat-response-parser.util';
import {
    AiChatModelDiscoveryResult,
    AiChatPreparedTurn,
    AiChatProviderContext,
    IAiChatProvider
} from '../ai-chat-provider.interface';

interface VscodeLmModelLike {
    id: string;
    name: string;
    vendor: string;
    family: string;
    version?: string;
    maxInputTokens?: number;
    sendRequest(
        messages: unknown[],
        options?: Record<string, unknown>,
        token?: vscode.CancellationToken
    ): Promise<{ text: AsyncIterable<string> }>;
    countTokens?(text: string | unknown, token?: vscode.CancellationToken): Promise<number>;
}

interface VscodeLmApiLike {
    selectChatModels(selector?: {
        id?: string;
        vendor?: string;
        family?: string;
        version?: string;
    }): Promise<VscodeLmModelLike[]>;
}

interface VscodeLmMessageFactory {
    User(content: string): unknown;
    Assistant(content: string): unknown;
}

interface VscodeWithLm {
    lm?: VscodeLmApiLike;
    LanguageModelChatMessage?: VscodeLmMessageFactory;
}

export class VscodeLmProvider implements IAiChatProvider {
    public readonly transport = 'vscode-lm' as const;
    public readonly category = 'sdk' as const;
    private activeCancellation?: vscode.CancellationTokenSource;

    private getLmApi(): { lm: VscodeLmApiLike; Message: VscodeLmMessageFactory } | null {
        const api = vscode as unknown as VscodeWithLm;
        if (!api.lm || typeof api.lm.selectChatModels !== 'function' || !api.LanguageModelChatMessage) {
            return null;
        }
        return { lm: api.lm, Message: api.LanguageModelChatMessage };
    }

    public getCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities {
        const labelName = target.name?.trim() || 'Copilot';
        const shortLabel = /copilot/i.test(labelName) ? 'Copilot' : labelName;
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
            sendButtonLabel: `Send (${shortLabel})`
        };
    }

    public async getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const api = this.getLmApi();
        if (!api) {
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'offline',
                label: `${target.name}: Unavailable`,
                detail: 'VS Code Language Model API (vscode.lm) requires VS Code 1.90+.',
                canDisconnect: false
            };
        }
        if (target.vendor === 'copilot') {
            const copilotExt = vscode.extensions.getExtension('github.copilot-chat');
            if (!copilotExt) {
                return {
                    targetId: target.id,
                    transport: this.transport,
                    state: 'offline',
                    label: 'Copilot: Not installed',
                    detail: 'Install & sign in to GitHub Copilot Chat (or clear vendor in targets.yaml to use any VS Code LM provider).',
                    canDisconnect: false
                };
            }
        }
        return {
            targetId: target.id,
            transport: this.transport,
            state: 'ready',
            label: `${target.name}: Ready`,
            detail: 'Uses native VS Code Language Model API (click Fetch Models to discover models).',
            canDisconnect: false
        };
    }

    private async queryModels(target: AiChatTargetConfig, modelId?: string): Promise<VscodeLmModelLike[]> {
        const api = this.getLmApi();
        if (!api) {
            throw new Error('VS Code Language Model API (vscode.lm) is not available in this VS Code version (requires 1.90+).');
        }
        const cleanModelId = String(modelId || '').trim();
        if (cleanModelId && cleanModelId !== 'copilot-auto') {
            const exact = await api.lm.selectChatModels({
                id: cleanModelId,
                ...(target.vendor ? { vendor: target.vendor } : {})
            });
            if (exact.length > 0) {
                return exact;
            }
        }
        const selector: { vendor?: string; family?: string } = {};
        if (target.vendor) selector.vendor = target.vendor;
        if (target.family) selector.family = target.family;
        const matched = await api.lm.selectChatModels(selector);
        if (matched.length > 0) {
            return matched;
        }
        if (target.vendor || target.family) {
            return api.lm.selectChatModels({});
        }
        return [];
    }

    public async discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult> {
        ctx.onProgress?.({ step: 1, total: 3, label: 'VS Code LM API', detail: `Querying ${target.name} models`, state: 'running' });
        ctx.onLog?.(`[1/3] Calling vscode.lm.selectChatModels() for ${target.name}...`, 'info');

        const models = await this.queryModels(target);
        if (models.length === 0) {
            throw new Error(
                `No VS Code Language Models returned for "${target.name}". Ensure GitHub Copilot Chat (or another LM extension) is installed, signed in, and access is granted.`
            );
        }

        ctx.onProgress?.({ step: 2, total: 3, label: 'Normalize models', detail: `${models.length} model(s)`, state: 'running' });
        const sorted = [...models].sort((a, b) =>
            String(a.name || a.id).localeCompare(String(b.name || b.id), undefined, { numeric: true, sensitivity: 'base' })
        );
        const options: AiChatModelOption[] = sorted.map((m) => {
            const ctxLabel = m.maxInputTokens ? `${Math.round(m.maxInputTokens / 1000)}K ctx` : '';
            const meta = [m.vendor, ctxLabel].filter(Boolean).join(' • ');
            return {
                id: m.id,
                label: meta ? `${m.name || m.id} (${meta})` : (m.name || m.id),
                model: m.id,
                level: '',
                modelMatchTexts: [],
                levelMatchTexts: [],
                ...(m.maxInputTokens ? { maxInputTokens: m.maxInputTokens } : {}),
                ...(m.family ? { family: m.family } : {})
            };
        });

        const preferredDefault = existingModels?.defaultOptionId;
        const defaultOptionId = preferredDefault && options.some((o) => o.id === preferredDefault)
            ? preferredDefault
            : options[0].id;
        const detectedModels = options.map((o) => o.id);

        ctx.onLog?.(`[3/3] Discovered ${options.length} VS Code LM model(s).`, 'success');
        ctx.onProgress?.({ step: 3, total: 3, label: 'Models discovered', detail: `${options.length} option(s)`, state: 'done' });

        return {
            targetModelsConfig: {
                targetId: target.id,
                defaultOptionId,
                pickerSelectors: [],
                levelMenuTexts: [],
                options
            },
            detectedModels,
            detectedLevels: [],
            sourceUrl: 'vscode://lm'
        };
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult> {
        const startedAt = Date.now();
        const api = this.getLmApi();
        if (!api) {
            throw new Error('VS Code Language Model API (vscode.lm) requires VS Code 1.90+.');
        }

        const requestedModel = String(prepared.selectedModelOption?.model || request.modelId || '').trim();
        ctx.onProgress?.({ step: 2, total: 5, label: 'Select LM model', detail: requestedModel || target.name, state: 'running' });
        const candidates = await this.queryModels(target, requestedModel);
        const model = candidates[0];
        if (!model) {
            throw new Error(
                `No available VS Code Language Model for "${target.name}". Sign in to GitHub Copilot Chat and click Fetch Models.`
            );
        }

        const messages: unknown[] = [];
        for (const msg of prepared.priorTranscript) {
            messages.push(msg.role === 'assistant' ? api.Message.Assistant(msg.content) : api.Message.User(msg.content));
        }
        const fullTurnText = prepared.systemInstructions.trim()
            ? `${prepared.systemInstructions}\n\n${prepared.userTurnContent}`
            : prepared.userTurnContent;
        messages.push(api.Message.User(fullTurnText));

        let promptTokens: number | undefined;
        if (typeof model.countTokens === 'function') {
            try {
                promptTokens = await model.countTokens(fullTurnText);
                ctx.onLog?.(`[2/5] Selected ${model.name || model.id} (${model.vendor}, ~${promptTokens} prompt tokens / ${model.maxInputTokens || '?'} max)`, 'info');
            } catch {
                ctx.onLog?.(`[2/5] Selected ${model.name || model.id} (${model.vendor})`, 'info');
            }
        } else {
            ctx.onLog?.(`[2/5] Selected ${model.name || model.id} (${model.vendor})`, 'info');
        }

        const cts = new vscode.CancellationTokenSource();
        this.activeCancellation = cts;
        const timeoutTimer = setTimeout(() => cts.cancel(), Math.max(5000, prepared.responseTimeoutMs));
        const onAbort = () => cts.cancel();
        ctx.signal?.addEventListener('abort', onAbort, { once: true });

        let rawResponse = '';
        try {
            ctx.onProgress?.({ step: 3, total: 5, label: 'Send request', detail: model.name || model.id, state: 'running' });
            ctx.onStatus?.(`Streaming response from ${model.name || model.id}...`);
            const response = await model.sendRequest(messages, {}, cts.token);
            ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: model.name || model.id, state: 'running' });
            let lastEmitAt = 0;
            for await (const fragment of response.text) {
                if (cts.token.isCancellationRequested) {
                    throw new Error('Stopped by user.');
                }
                rawResponse += fragment;
                const now = Date.now();
                if (now - lastEmitAt >= 80) {
                    lastEmitAt = now;
                    const elapsedSec = Math.round((now - startedAt) / 1000);
                    ctx.onStreamChunk?.(rawResponse);
                    ctx.onStatus?.(`Streaming ${model.name || model.id} (${rawResponse.length} chars, ${elapsedSec}s)...`);
                    ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${rawResponse.length} chars (${elapsedSec}s)`, state: 'running' });
                }
            }
            if (rawResponse) {
                ctx.onStreamChunk?.(rawResponse);
            }
        } finally {
            clearTimeout(timeoutTimer);
            ctx.signal?.removeEventListener('abort', onAbort);
            if (this.activeCancellation === cts) {
                this.activeCancellation = undefined;
            }
            cts.dispose();
        }

        if (!rawResponse.trim()) {
            throw new Error(`${model.name || model.id} returned an empty response.`);
        }

        let completionTokens: number | undefined;
        if (typeof model.countTokens === 'function') {
            try {
                completionTokens = await model.countTokens(rawResponse);
            } catch {
                // ignore countTokens errors on output
            }
        }
        const totalTokens = (promptTokens || 0) + (completionTokens || 0);
        const parsed = parseAiChatResponse(rawResponse);
        ctx.onProgress?.({ step: 5, total: 5, label: 'Completed', detail: `${((Date.now() - startedAt) / 1000).toFixed(1)}s`, state: 'done' });

        return {
            targetId: target.id,
            targetName: target.name,
            transport: this.transport,
            modelId: model.id,
            modelLabel: model.name || model.id,
            sessionUrl: prepared.sessionId,
            sessionName: request.sessionName?.trim() || `${target.name} — ${model.name || model.id}`,
            turnCount: Math.floor(prepared.priorTranscript.length / 2) + 1,
            rawResponse,
            parsed,
            durationMs: Date.now() - startedAt,
            ...(totalTokens > 0 ? {
                usage: {
                    promptTokens,
                    completionTokens,
                    totalTokens
                }
            } : {})
        };
    }

    public abort(): void {
        this.activeCancellation?.cancel();
    }
}
