import * as http from 'http';
import * as https from 'https';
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
import { ProviderSecretsService } from '../provider-secrets.service';

interface OpenAiModelItem {
    id: string;
    owned_by?: string;
    context_length?: number;
    max_context_length?: number;
    max_model_len?: number;
}

interface OpenAiStreamChunk {
    model?: string;
    choices?: Array<{
        delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
        };
        message?: {
            content?: string | null;
        };
        finish_reason?: string | null;
    }>;
    usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
    };
    error?: {
        message?: string;
    };
}

export class OpenAiCompatibleProvider implements IAiChatProvider {
    public readonly transport = 'openai-compatible' as const;
    public readonly category = 'local' as const;
    private activeAbort?: () => void;

    constructor(private readonly secretsService?: ProviderSecretsService) {}

    private getApiBaseUrl(target: AiChatTargetConfig): string {
        const raw = String(target.baseUrl || 'http://localhost:1234/v1').trim().replace(/\/+$/, '');
        if (!raw) return 'http://localhost:1234/v1';
        if (/\/v\d+(?:[a-z0-9_-]*)?$/i.test(raw)) {
            return raw;
        }
        return `${raw}/v1`;
    }

    private async buildHeaders(target: AiChatTargetConfig, extra?: Record<string, string>): Promise<Record<string, string>> {
        const headers: Record<string, string> = {
            Accept: 'application/json',
            ...(extra || {})
        };
        if (target.secretRef && this.secretsService) {
            const token = await this.secretsService.getSecret(target.secretRef);
            if (token) {
                headers.Authorization = `Bearer ${token}`;
            }
        }
        return headers;
    }

    private requestJson<T>(
        fullUrl: string,
        method: 'GET' | 'POST',
        headers: Record<string, string>,
        payload?: unknown,
        timeoutMs = 3000
    ): Promise<{ status: number; data: T }> {
        return new Promise((resolve, reject) => {
            let parsedUrl: URL;
            try {
                parsedUrl = new URL(fullUrl);
            } catch (err) {
                reject(err);
                return;
            }
            const isHttps = parsedUrl.protocol === 'https:';
            const client = isHttps ? https : http;
            const bodyStr = payload !== undefined ? JSON.stringify(payload) : undefined;

            const req = client.request({
                protocol: parsedUrl.protocol,
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: `${parsedUrl.pathname}${parsedUrl.search}`,
                method,
                headers: {
                    ...headers,
                    ...(bodyStr !== undefined ? {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(bodyStr, 'utf8')
                    } : {})
                }
            }, (res) => {
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => {
                    const raw = Buffer.concat(chunks).toString('utf8');
                    const status = res.statusCode || 0;
                    if (status < 200 || status >= 300) {
                        const err = new Error(
                            `OpenAI-compatible HTTP ${status}: ${raw.slice(0, 240) || res.statusMessage || 'request failed'}`
                        ) as Error & { statusCode?: number };
                        err.statusCode = status;
                        reject(err);
                        return;
                    }
                    try {
                        resolve({ status, data: raw.trim() ? JSON.parse(raw) as T : ({} as T) });
                    } catch (err) {
                        reject(new Error(`Invalid JSON from ${fullUrl}: ${err instanceof Error ? err.message : String(err)}`));
                    }
                });
            });

            req.setTimeout(timeoutMs, () => {
                req.destroy(new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s (${fullUrl})`));
            });
            req.on('error', (err) => reject(err));
            if (bodyStr !== undefined) {
                req.write(bodyStr);
            }
            req.end();
        });
    }

    public getCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities {
        const rawName = String(target.name || 'Local API').trim();
        const shortName = rawName.length <= 16 ? rawName : 'Local API';
        return {
            category: target.category || 'local',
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
            sendButtonLabel: `Send (${shortName})`
        };
    }

    public async getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const apiBase = this.getApiBaseUrl(target);
        const hasKey = target.secretRef && this.secretsService
            ? await this.secretsService.hasSecret(target.secretRef)
            : false;
        try {
            const headers = await this.buildHeaders(target);
            const { data } = await this.requestJson<{ data?: OpenAiModelItem[] }>(`${apiBase}/models`, 'GET', headers, undefined, 1800);
            const models = Array.isArray(data?.data) ? data.data : [];
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'ready',
                label: `${target.name}: Ready (${models.length})`,
                detail: `${apiBase} • ${models.length} model(s)${target.secretRef ? (hasKey ? ' • API key set' : ' • No API key stored') : ''}`,
                canDisconnect: false
            };
        } catch (err: unknown) {
            const statusCode = (err as { statusCode?: number } | null)?.statusCode;
            if (statusCode === 401 || statusCode === 403) {
                return {
                    targetId: target.id,
                    transport: this.transport,
                    state: 'error',
                    label: `${target.name}: Auth Required`,
                    detail: target.secretRef
                        ? `HTTP ${statusCode} from ${apiBase}. Click the key button to configure secret "${target.secretRef}".`
                        : `HTTP ${statusCode} from ${apiBase}. Add a "secretRef" in targets.yaml and store your API key.`,
                    canDisconnect: false
                };
            }
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'offline',
                label: `${target.name}: Offline`,
                detail: `Cannot reach OpenAI-compatible server at ${apiBase}. Start LM Studio / vLLM / llama.cpp or update baseUrl in targets.yaml.`,
                canDisconnect: false
            };
        }
    }

    public async discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult> {
        const apiBase = this.getApiBaseUrl(target);
        ctx.onProgress?.({ step: 1, total: 3, label: 'Connect API', detail: apiBase, state: 'running' });
        ctx.onLog?.(`[1/3] Querying OpenAI-compatible models at ${apiBase}/models...`, 'info');

        const headers = await this.buildHeaders(target);
        const { data } = await this.requestJson<{ data?: OpenAiModelItem[] }>(`${apiBase}/models`, 'GET', headers, undefined, 6000);
        const rawModels = Array.isArray(data?.data) ? data.data : [];
        if (rawModels.length === 0) {
            throw new Error(`No models returned by ${apiBase}/models. Load a model in your local server and retry.`);
        }

        ctx.onProgress?.({ step: 2, total: 3, label: 'Normalize models', detail: `${rawModels.length} model(s)`, state: 'running' });
        const sorted = [...rawModels].sort((a, b) =>
            String(a.id || '').localeCompare(String(b.id || ''), undefined, { numeric: true, sensitivity: 'base' })
        );
        const existingById = new Map((existingModels?.options || []).map((o) => [o.id, o]));
        const defaultCtx = target.defaultContextLength || 32768;

        const options: AiChatModelOption[] = sorted
            .filter((item) => Boolean(String(item?.id || '').trim()))
            .map((item) => {
                const id = String(item.id).trim();
                const reportedCtx = Number(item.context_length || item.max_context_length || item.max_model_len);
                const maxInputTokens = Number.isFinite(reportedCtx) && reportedCtx > 0 ? Math.floor(reportedCtx) : defaultCtx;
                const ctxLabel = `${Math.round(maxInputTokens / 1000)}K ctx`;
                const existing = existingById.get(id);
                return {
                    id,
                    label: existing?.label && !existing.label.includes('Fetch to discover') ? existing.label : `${id} (${ctxLabel})`,
                    model: id,
                    level: '',
                    modelMatchTexts: [],
                    levelMatchTexts: [],
                    maxInputTokens,
                    ...(item.owned_by ? { family: String(item.owned_by).trim() } : {})
                };
            });

        if (options.length === 0) {
            throw new Error(`No valid model IDs found at ${apiBase}/models.`);
        }

        const preferredDefault = existingModels?.defaultOptionId;
        const defaultOptionId = preferredDefault && options.some((o) => o.id === preferredDefault)
            ? preferredDefault
            : options[0].id;

        ctx.onLog?.(`[3/3] Discovered ${options.length} OpenAI-compatible model(s).`, 'success');
        ctx.onProgress?.({ step: 3, total: 3, label: 'Models discovered', detail: `${options.length} option(s)`, state: 'done' });

        return {
            targetModelsConfig: {
                targetId: target.id,
                defaultOptionId,
                pickerSelectors: [],
                levelMenuTexts: [],
                options
            },
            detectedModels: options.map((o) => o.id),
            detectedLevels: [],
            sourceUrl: `${apiBase}/models`
        };
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult> {
        const startedAt = Date.now();
        const apiBase = this.getApiBaseUrl(target);
        const headers = await this.buildHeaders(target, { Accept: 'text/event-stream, application/json' });

        let modelName = String(
            prepared.selectedModelOption !== undefined
                ? (prepared.selectedModelOption.model || '')
                : (request.modelId || '')
        ).trim();
        if (modelName === 'local-default') {
            modelName = '';
        }
        if (!modelName) {
            const { data } = await this.requestJson<{ data?: OpenAiModelItem[] }>(`${apiBase}/models`, 'GET', headers, undefined, 3000);
            modelName = String(data?.data?.[0]?.id || '').trim();
        }
        if (!modelName) {
            throw new Error(`No model selected or loaded at ${apiBase}. Click Fetch Models first.`);
        }

        const messages: Array<{ role: string; content: string }> = [];
        if (prepared.systemInstructions.trim()) {
            messages.push({ role: 'system', content: prepared.systemInstructions });
        }
        for (const msg of prepared.priorTranscript) {
            messages.push({ role: msg.role, content: msg.content });
        }
        messages.push({ role: 'user', content: prepared.userTurnContent });

        const payload = {
            model: modelName,
            messages,
            stream: true
        };

        ctx.onProgress?.({ step: 2, total: 5, label: 'Connect API', detail: modelName, state: 'running' });
        ctx.onStatus?.(`Sending prompt to ${target.name} (${modelName})...`);
        ctx.onLog?.(`[2/5] POST ${apiBase}/chat/completions (model=${modelName}, history=${prepared.priorTranscript.length} msgs)`, 'info');

        const { rawResponse, promptTokens, completionTokens, totalTokens } = await new Promise<{
            rawResponse: string;
            promptTokens?: number;
            completionTokens?: number;
            totalTokens?: number;
        }>((resolve, reject) => {
            const parsedUrl = new URL(`${apiBase}/chat/completions`);
            const isHttps = parsedUrl.protocol === 'https:';
            const client = isHttps ? https : http;
            const bodyStr = JSON.stringify(payload);
            let settled = false;
            let aborted = false;
            let sseBuffer = '';
            let rawBody = '';
            let content = '';
            let reasoningChars = 0;
            let lastEmitAt = 0;
            let pTokens: number | undefined;
            let cTokens: number | undefined;
            let tTokens: number | undefined;

            const finishErr = (err: Error) => {
                if (settled) return;
                settled = true;
                this.activeAbort = undefined;
                reject(err);
            };
            const finishOk = () => {
                if (settled) return;
                settled = true;
                this.activeAbort = undefined;
                resolve({
                    rawResponse: content,
                    promptTokens: pTokens,
                    completionTokens: cTokens,
                    totalTokens: tTokens
                });
            };

            const req = client.request({
                protocol: parsedUrl.protocol,
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: `${parsedUrl.pathname}${parsedUrl.search}`,
                method: 'POST',
                headers: {
                    ...headers,
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(bodyStr, 'utf8')
                }
            }, (res) => {
                const status = res.statusCode || 0;
                if (status < 200 || status >= 300) {
                    const errChunks: Buffer[] = [];
                    res.on('data', (c: Buffer) => errChunks.push(c));
                    res.on('end', () => {
                        const detail = Buffer.concat(errChunks).toString('utf8').slice(0, 300);
                        finishErr(new Error(`OpenAI-compatible HTTP ${status}: ${detail || res.statusMessage || 'chat request failed'}`));
                    });
                    return;
                }

                const contentType = String(res.headers['content-type'] || '').toLowerCase();
                const isJsonResponse = contentType.includes('application/json') && !contentType.includes('text/event-stream');
                ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: modelName, state: 'running' });
                res.setEncoding('utf8');

                res.on('data', (chunkStr: string) => {
                    if (isJsonResponse) {
                        rawBody += chunkStr;
                        return;
                    }
                    sseBuffer += chunkStr;
                    let nlIdx = sseBuffer.indexOf('\n');
                    while (nlIdx >= 0) {
                        const line = sseBuffer.slice(0, nlIdx).trim();
                        sseBuffer = sseBuffer.slice(nlIdx + 1);
                        if (line.startsWith('data:')) {
                            const dataStr = line.slice(5).trim();
                            if (dataStr && dataStr !== '[DONE]') {
                                try {
                                    const parsed = JSON.parse(dataStr) as OpenAiStreamChunk;
                                    if (parsed.error?.message) {
                                        req.destroy();
                                        finishErr(new Error(`API error: ${parsed.error.message}`));
                                        return;
                                    }
                                    const delta = parsed.choices?.[0]?.delta;
                                    const reasoningPiece = delta?.reasoning_content || delta?.reasoning;
                                    if (reasoningPiece) {
                                        reasoningChars += reasoningPiece.length;
                                    }
                                    if (delta?.content) {
                                        content += delta.content;
                                    }
                                    if (parsed.usage) {
                                        pTokens = parsed.usage.prompt_tokens ?? pTokens;
                                        cTokens = parsed.usage.completion_tokens ?? cTokens;
                                        tTokens = parsed.usage.total_tokens ?? tTokens;
                                    }
                                    const now = Date.now();
                                    if (now - lastEmitAt >= 90) {
                                        lastEmitAt = now;
                                        const elapsedSec = Math.round((now - startedAt) / 1000);
                                        if (content) {
                                            ctx.onStreamChunk?.(content);
                                            ctx.onStatus?.(`Streaming ${modelName} (${content.length} chars, ${elapsedSec}s)...`);
                                            ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${content.length} chars (${elapsedSec}s)`, state: 'running' });
                                        } else if (reasoningChars > 0) {
                                            ctx.onStatus?.(`${modelName} is reasoning (${reasoningChars} chars, ${elapsedSec}s)...`);
                                            ctx.onProgress?.({ step: 4, total: 5, label: 'Reasoning', detail: `${reasoningChars} chars (${elapsedSec}s)`, state: 'running' });
                                        }
                                    }
                                } catch {
                                    // ignore partial/non-JSON SSE lines
                                }
                            }
                        }
                        nlIdx = sseBuffer.indexOf('\n');
                    }
                });

                res.on('end', () => {
                    if (aborted) {
                        finishErr(new Error('Stopped by user.'));
                        return;
                    }
                    if (isJsonResponse && rawBody.trim()) {
                        try {
                            const parsed = JSON.parse(rawBody) as OpenAiStreamChunk;
                            content = String(parsed.choices?.[0]?.message?.content || '');
                            if (parsed.usage) {
                                pTokens = parsed.usage.prompt_tokens;
                                cTokens = parsed.usage.completion_tokens;
                                tTokens = parsed.usage.total_tokens;
                            }
                        } catch (err) {
                            finishErr(new Error(`Invalid JSON chat response: ${err instanceof Error ? err.message : String(err)}`));
                            return;
                        }
                    }
                    if (content) {
                        ctx.onStreamChunk?.(content);
                    }
                    finishOk();
                });
                res.on('error', (err) => finishErr(aborted ? new Error('Stopped by user.') : err));
            });

            const timeoutTimer = setTimeout(() => {
                req.destroy(new Error(`${target.name} response timed out after ${Math.round(prepared.responseTimeoutMs / 1000)}s.`));
            }, Math.max(5000, prepared.responseTimeoutMs));
            req.on('close', () => clearTimeout(timeoutTimer));
            req.on('error', (err) => finishErr(aborted ? new Error('Stopped by user.') : err));

            const cancel = () => {
                aborted = true;
                clearTimeout(timeoutTimer);
                req.destroy();
                finishErr(new Error('Stopped by user.'));
            };
            this.activeAbort = cancel;
            ctx.signal?.addEventListener('abort', cancel, { once: true });

            req.write(bodyStr);
            req.end();
        });

        if (!rawResponse.trim()) {
            throw new Error(`${target.name} (${modelName}) returned an empty response.`);
        }

        ctx.onProgress?.({ step: 5, total: 5, label: 'Completed', detail: `${((Date.now() - startedAt) / 1000).toFixed(1)}s`, state: 'done' });
        const parsed = parseAiChatResponse(rawResponse);
        const effectiveTotal = totalTokens || ((promptTokens || 0) + (completionTokens || 0));

        return {
            targetId: target.id,
            targetName: target.name,
            transport: this.transport,
            modelId: prepared.selectedModelOption?.id || modelName,
            modelLabel: prepared.selectedModelOption?.label || modelName,
            sessionUrl: prepared.sessionId,
            sessionName: request.sessionName?.trim() || `${target.name} — ${modelName}`,
            turnCount: Math.floor(prepared.priorTranscript.length / 2) + 1,
            rawResponse,
            parsed,
            durationMs: Date.now() - startedAt,
            ...(effectiveTotal > 0 ? {
                usage: {
                    promptTokens,
                    completionTokens,
                    totalTokens: effectiveTotal
                }
            } : {})
        };
    }

    public abort(): void {
        this.activeAbort?.();
    }
}
