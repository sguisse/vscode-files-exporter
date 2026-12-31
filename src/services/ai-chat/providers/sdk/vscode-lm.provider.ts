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
import { parseAiChatResponse } from '../../ai-chat-response-parser.util';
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
    User(content: string | Array<vscode.LanguageModelTextPart | vscode.LanguageModelDataPart>): unknown;
    Assistant(content: string): unknown;
}

interface VscodeWithLm {
    lm?: VscodeLmApiLike;
    LanguageModelChatMessage?: VscodeLmMessageFactory;
}

const TOKEN_COUNT_TIMEOUT_MS = 1000;

async function awaitWithCancellation<T>(
    operation: PromiseLike<T>,
    token: vscode.CancellationToken,
    cancellationError: () => Error
): Promise<T> {
    if (token.isCancellationRequested) throw cancellationError();
    let subscription: vscode.Disposable | undefined;
    try {
        return await Promise.race([
            operation,
            new Promise<never>((_resolve, reject) => {
                subscription = token.onCancellationRequested(() => reject(cancellationError()));
                if (token.isCancellationRequested) reject(cancellationError());
            })
        ]);
    } catch (error) {
        if (token.isCancellationRequested) throw cancellationError();
        throw error;
    } finally {
        subscription?.dispose();
    }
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

    private async queryModels(target: AiChatTargetConfig, modelId?: string, token?: vscode.CancellationToken): Promise<VscodeLmModelLike[]> {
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
            if (token?.isCancellationRequested) throw new Error('Stopped by user.');
            if (exact.length > 0) {
                return exact;
            }
        }
        const selector: { vendor?: string; family?: string } = {};
        if (target.vendor) selector.vendor = target.vendor;
        if (target.family) selector.family = target.family;
        const matched = await api.lm.selectChatModels(selector);
        if (token?.isCancellationRequested) throw new Error('Stopped by user.');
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

        const cts = new vscode.CancellationTokenSource();
        this.activeCancellation = cts;
        let timedOut = false;
        const cancellationError = () => new Error(timedOut ? 'VS Code Language Model request timed out.' : 'Stopped by user.');
        const timeoutTimer = setTimeout(() => {
            timedOut = true;
            cts.cancel();
        }, Math.max(5000, prepared.responseTimeoutMs));
        const onAbort = () => cts.cancel();
        ctx.signal?.addEventListener('abort', onAbort, { once: true });
        if (ctx.signal?.aborted) cts.cancel();

        const elapsed = () => `+${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
        const log = (text: string, level: 'info' | 'warn' | 'error' = 'info') => ctx.onLog?.(`${text} (${elapsed()})`, level);
        let stage = '[2/5] model lookup';
        let chunks = 0;
        let rawResponse = '';
        const heartbeat = setInterval(() => {
            log(`Still waiting at ${stage}: ${chunks} chunk(s), ${rawResponse.length} chars received`, 'warn');
        }, 5000);

        try {
            if (cts.token.isCancellationRequested) throw cancellationError();
            const requestedModel = String(prepared.selectedModelOption?.model || request.modelId || '').trim();
            ctx.onProgress?.({ step: 2, total: 5, label: 'Select LM model', detail: requestedModel || target.name, state: 'running' });
            log(`[2/5] Looking up model "${requestedModel || 'any'}" (vendor=${target.vendor || 'any'}, family=${target.family || 'any'})`);
            const candidates = await awaitWithCancellation(this.queryModels(target, requestedModel, cts.token), cts.token, cancellationError);
            const model = candidates[0];
            if (!model) {
                throw new Error(
                    `No available VS Code Language Model for "${target.name}". Sign in to GitHub Copilot Chat and click Fetch Models.`
                );
            }

            log(`[2/5] Found ${candidates.length} model(s), using id=${model.id}, vendor=${model.vendor}, family=${model.family}, max=${model.maxInputTokens || '?'} tokens`);

            const messages: unknown[] = [];
            for (const msg of prepared.priorTranscript) {
                messages.push(msg.role === 'assistant' ? api.Message.Assistant(msg.content) : api.Message.User(msg.content));
            }
            const fullTurnText = prepared.systemInstructions.trim()
                ? `${prepared.systemInstructions}\n\n${prepared.userTurnContent}`
                : prepared.userTurnContent;
            if (prepared.clipboardImages?.length) {
                if (!vscode.LanguageModelTextPart || !vscode.LanguageModelDataPart?.image) {
                    throw new Error('This VS Code version does not support image inputs for language models.');
                }
                messages.push(api.Message.User([
                    new vscode.LanguageModelTextPart(fullTurnText),
                    ...prepared.clipboardImages.map((image) => vscode.LanguageModelDataPart.image(image, 'image/png'))
                ]));
            } else {
                messages.push(api.Message.User(fullTurnText));
            }

            const countTokens = async (text: string, label: string): Promise<number | undefined> => {
                if (!model.countTokens) return undefined;
                const countCts = new vscode.CancellationTokenSource();
                const subscription = cts.token.onCancellationRequested(() => countCts.cancel());
                if (cts.token.isCancellationRequested) countCts.cancel();
                let countTimedOut = false;
                const timer = setTimeout(() => {
                    countTimedOut = true;
                    countCts.cancel();
                }, TOKEN_COUNT_TIMEOUT_MS);
                try {
                    if (cts.token.isCancellationRequested) throw cancellationError();
                    return await awaitWithCancellation(
                        model.countTokens(text, countCts.token),
                        countCts.token,
                        () => new Error(countTimedOut ? 'token counting timed out' : 'Stopped by user.')
                    );
                } catch (error: unknown) {
                    if (cts.token.isCancellationRequested) throw cancellationError();
                    const detail = countTimedOut ? 'token counting timed out' : (error instanceof Error ? error.message : String(error));
                    log(`Could not count ${label} tokens: ${detail}; using estimates.`, 'warn');
                    return undefined;
                } finally {
                    clearTimeout(timer);
                    subscription.dispose();
                    countCts.dispose();
                }
            };
            stage = '[2/5] local token count';
            const promptTokens = await countTokens(fullTurnText, 'prompt');
            log(promptTokens === undefined
                ? `[2/5] Selected ${model.name || model.id} (${model.vendor})`
                : `[2/5] Selected ${model.name || model.id} (${model.vendor}, ~${promptTokens} prompt tokens / ${model.maxInputTokens || '?'} max)`);

            stage = '[3/5] sendRequest';
            ctx.onProgress?.({ step: 3, total: 5, label: 'Send request', detail: model.name || model.id, state: 'running' });
            ctx.onStatus?.(`Streaming response from ${model.name || model.id}...`);
            log(`[3/5] Sending ${messages.length} message(s), ${fullTurnText.length} chars in this turn, ${prepared.clipboardImages?.length || 0} image(s), timeout ${prepared.responseTimeoutMs / 1000}s`);
            const response = await awaitWithCancellation(model.sendRequest(messages, {}, cts.token), cts.token, cancellationError);
            stage = '[4/5] first response chunk';
            ctx.onProgress?.({ step: 4, total: 5, label: 'Wait for first chunk', detail: model.name || model.id, state: 'running' });
            log('[4/5] VS Code accepted the request, waiting for the first chunk (this does not prove Copilot sent it to the model)');
            let lastEmitAt = 0;
            const iterator = response.text[Symbol.asyncIterator]();
            let streamDone = false;
            try {
                while (true) {
                    const next = await awaitWithCancellation(iterator.next(), cts.token, cancellationError);
                    if (next.done) {
                        streamDone = true;
                        break;
                    }
                    rawResponse += next.value;
                    if (++chunks === 1) {
                        stage = '[4/5] response stream';
                        log(`[4/5] First chunk received (${rawResponse.length} chars)`);
                    }
                    const now = Date.now();
                    if (now - lastEmitAt >= 80) {
                        lastEmitAt = now;
                        const elapsedSec = Math.round((now - startedAt) / 1000);
                        ctx.onStreamChunk?.(rawResponse);
                        ctx.onStatus?.(`Streaming ${model.name || model.id} (${rawResponse.length} chars, ${elapsedSec}s)...`);
                        ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${rawResponse.length} chars (${elapsedSec}s)`, state: 'running' });
                    }
                }
            } finally {
                const closeStream = iterator.return;
                if (!streamDone && closeStream) {
                    void Promise.resolve().then(() => closeStream.call(iterator)).catch((err: unknown) => {
                        ctx.onLog?.(`Failed to close language model stream: ${err instanceof Error ? err.message : String(err)}`, 'warn');
                    });
                }
            }
            if (rawResponse) {
                ctx.onStreamChunk?.(rawResponse);
            }

            if (!rawResponse.trim()) {
                throw new Error(`${model.name || model.id} returned an empty response.`);
            }

            stage = '[5/5] completion token count';
            log(`[5/5] Stream finished: ${chunks} chunk(s), ${rawResponse.length} chars`);
            const completionTokens = await countTokens(rawResponse, 'completion');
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
        } catch (error: unknown) {
            const failure = error as { name?: string; code?: string; message?: string; cause?: unknown };
            log(`Failed at ${stage}: ${failure.name || 'Error'}${failure.code ? ` [${failure.code}]` : ''}: ${failure.message || String(error)}${failure.cause ? ` | cause: ${String(failure.cause)}` : ''}`, 'error');
            throw error;
        } finally {
            clearInterval(heartbeat);
            clearTimeout(timeoutTimer);
            ctx.signal?.removeEventListener('abort', onAbort);
            if (this.activeCancellation === cts) {
                this.activeCancellation = undefined;
            }
            cts.dispose();
        }
    }

    public abort(): void {
        this.activeCancellation?.cancel();
    }
}
