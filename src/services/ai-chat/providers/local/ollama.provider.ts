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
import { parseAiChatResponse } from '../../ai-chat-response-parser.util';
import {
    AiChatModelDiscoveryResult,
    AiChatPreparedTurn,
    AiChatProviderContext,
    IAiChatProvider
} from '../ai-chat-provider.interface';

interface OllamaTagModel {
    name: string;
    model?: string;
    size?: number;
    details?: {
        family?: string;
        parameter_size?: string;
        quantization_level?: string;
    };
}

interface OllamaPsModel {
    name: string;
    model?: string;
    size_vram?: number;
}

interface OllamaShowResponse {
    capabilities?: string[];
    details?: {
        family?: string;
        parameter_size?: string;
    };
    model_info?: Record<string, unknown>;
}

interface OllamaChatChunk {
    model?: string;
    message?: {
        role?: string;
        content?: string;
        thinking?: string;
    };
    done?: boolean;
    error?: string;
    prompt_eval_count?: number;
    eval_count?: number;
}

export class OllamaProvider implements IAiChatProvider {
    public readonly transport = 'ollama' as const;
    public readonly category = 'local' as const;
    private activeAbort?: () => void;

    private getBaseUrl(target: AiChatTargetConfig): string {
        const raw = String(target.baseUrl || 'http://localhost:11434').trim();
        return raw.replace(/\/+$/, '') || 'http://localhost:11434';
    }

    private formatBytesCompact(bytes?: number): string {
        const n = Number(bytes) || 0;
        if (n <= 0) return '';
        if (n >= 1024 * 1024 * 1024) {
            return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
        }
        return `${Math.round(n / (1024 * 1024))} MB`;
    }

    private extractContextLength(show: OllamaShowResponse | null): number | undefined {
        const info = show?.model_info;
        if (!info || typeof info !== 'object') return undefined;
        for (const [key, value] of Object.entries(info)) {
            if (key.endsWith('.context_length') || key === 'context_length') {
                const parsed = Number(value);
                if (Number.isFinite(parsed) && parsed > 0) {
                    return Math.floor(parsed);
                }
            }
        }
        return undefined;
    }

    private requestJson<T>(
        fullUrl: string,
        method: 'GET' | 'POST',
        payload?: unknown,
        timeoutMs = 3000
    ): Promise<T> {
        return new Promise<T>((resolve, reject) => {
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
                    Accept: 'application/json',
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
                        reject(new Error(`Ollama HTTP ${status}: ${raw.slice(0, 240) || res.statusMessage || 'request failed'}`));
                        return;
                    }
                    try {
                        resolve(raw.trim() ? JSON.parse(raw) as T : ({} as T));
                    } catch (err) {
                        reject(new Error(`Invalid JSON from Ollama (${fullUrl}): ${err instanceof Error ? err.message : String(err)}`));
                    }
                });
            });

            req.setTimeout(timeoutMs, () => {
                req.destroy(new Error(`Ollama request timed out after ${Math.round(timeoutMs / 1000)}s (${fullUrl})`));
            });
            req.on('error', (err) => reject(err));
            if (bodyStr !== undefined) {
                req.write(bodyStr);
            }
            req.end();
        });
    }

    public getCapabilities(_target: AiChatTargetConfig): AiChatProviderCapabilities {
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
            disconnectTooltip: 'Unload active Ollama models from memory (keep_alive: 0)'
        };
    }

    public async getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const baseUrl = this.getBaseUrl(target);
        try {
            const [tagsRes, psRes] = await Promise.all([
                this.requestJson<{ models?: OllamaTagModel[] }>(`${baseUrl}/api/tags`, 'GET', undefined, 1500),
                this.requestJson<{ models?: OllamaPsModel[] }>(`${baseUrl}/api/ps`, 'GET', undefined, 1500).catch(() => ({ models: [] }))
            ]);
            const installed = Array.isArray(tagsRes?.models) ? tagsRes.models : [];
            const running = Array.isArray(psRes?.models) ? psRes.models : [];
            if (running.length > 0) {
                const names = running.map((m) => m.name || m.model || '').filter(Boolean).join(', ');
                return {
                    targetId: target.id,
                    transport: this.transport,
                    state: 'warm',
                    label: `Ollama: ${running.length} loaded`,
                    detail: `${baseUrl} • Loaded: ${names} • ${installed.length} installed`,
                    canDisconnect: true
                };
            }
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'ready',
                label: `Ollama: Ready (${installed.length})`,
                detail: `${baseUrl} • ${installed.length} installed model(s)`,
                canDisconnect: false
            };
        } catch {
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'offline',
                label: 'Ollama: Offline',
                detail: `Cannot reach Ollama at ${baseUrl}. Start Ollama ("ollama serve") or update baseUrl in targets.yaml.`,
                canDisconnect: false
            };
        }
    }

    public async discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult> {
        const baseUrl = this.getBaseUrl(target);
        ctx.onProgress?.({ step: 1, total: 3, label: 'Connect to Ollama', detail: baseUrl, state: 'running' });
        ctx.onLog?.(`[1/3] Querying installed Ollama models at ${baseUrl}/api/tags...`, 'info');

        const tagsRes = await this.requestJson<{ models?: OllamaTagModel[] }>(`${baseUrl}/api/tags`, 'GET', undefined, 5000);
        const rawModels = Array.isArray(tagsRes?.models) ? tagsRes.models : [];
        if (rawModels.length === 0) {
            throw new Error(`No models installed in Ollama at ${baseUrl}. Pull one first (e.g., "ollama pull qwen2.5-coder").`);
        }

        ctx.onProgress?.({ step: 2, total: 3, label: 'Inspect metadata', detail: `${rawModels.length} model(s)`, state: 'running' });
        const sorted = [...rawModels].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true, sensitivity: 'base' }));
        const existingById = new Map((existingModels?.options || []).map((o) => [o.id, o]));
        const defaultCtx = target.defaultContextLength || 32768;
        const options: AiChatModelOption[] = [];
        const detectedModels: string[] = [];
        const detectedLevels = new Set<string>();

        for (const item of sorted) {
            const name = String(item.name || item.model || '').trim();
            if (!name) continue;
            detectedModels.push(name);

            let show: OllamaShowResponse | null = null;
            try {
                show = await this.requestJson<OllamaShowResponse>(`${baseUrl}/api/show`, 'POST', { model: name }, 2000);
            } catch {
                show = null;
            }

            const modelCtx = this.extractContextLength(show);
            const effectiveCtx = modelCtx ? Math.min(modelCtx, 131072) : defaultCtx;
            const capabilities = Array.isArray(show?.capabilities) ? show!.capabilities : [];
            const supportsThinking = capabilities.includes('thinking') || /deepseek-r1|qwq|qwen3|gpt-oss/i.test(name);
            const family = String(show?.details?.family || item.details?.family || '').trim();
            const paramSize = String(show?.details?.parameter_size || item.details?.parameter_size || '').trim();
            const sizeLabel = paramSize || this.formatBytesCompact(item.size);
            const ctxLabel = `${Math.round(effectiveCtx / 1000)}K ctx`;
            const metaParts = [sizeLabel, ctxLabel].filter(Boolean);
            const baseLabel = metaParts.length > 0 ? `${name} (${metaParts.join(' • ')})` : name;
            const existingBase = existingById.get(name);

            options.push({
                id: name,
                label: existingBase?.label && !existingBase.label.includes('Fetch to discover') ? existingBase.label : baseLabel,
                model: name,
                level: '',
                modelMatchTexts: [],
                levelMatchTexts: [],
                maxInputTokens: effectiveCtx,
                supportsThinking,
                ...(family ? { family } : {}),
                ...(sizeLabel ? { sizeLabel } : {})
            });

            if (supportsThinking) {
                detectedLevels.add('Thinking');
                const thinkId = `${name}::thinking`;
                const existingThink = existingById.get(thinkId);
                options.push({
                    id: thinkId,
                    label: existingThink?.label || `${name} — Thinking (${metaParts.join(' • ')})`,
                    model: name,
                    level: 'Thinking',
                    modelMatchTexts: [],
                    levelMatchTexts: [],
                    maxInputTokens: effectiveCtx,
                    supportsThinking: true,
                    ...(family ? { family } : {}),
                    ...(sizeLabel ? { sizeLabel } : {})
                });
            }
        }

        const preferredDefault = existingModels?.defaultOptionId;
        const defaultOptionId = preferredDefault && options.some((o) => o.id === preferredDefault)
            ? preferredDefault
            : options[0].id;

        ctx.onLog?.(`[3/3] Discovered ${detectedModels.length} Ollama model(s) -> ${options.length} option(s).`, 'success');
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
            detectedLevels: Array.from(detectedLevels),
            sourceUrl: `${baseUrl}/api/tags`
        };
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult> {
        const startedAt = Date.now();
        const baseUrl = this.getBaseUrl(target);
        let modelName = String(prepared.selectedModelOption?.model || request.modelId || '').trim();
        if (modelName.endsWith('::thinking')) {
            modelName = modelName.slice(0, -'::thinking'.length);
        }
        if (!modelName) {
            const tagsRes = await this.requestJson<{ models?: OllamaTagModel[] }>(`${baseUrl}/api/tags`, 'GET', undefined, 3000);
            modelName = String(tagsRes?.models?.[0]?.name || '').trim();
        }
        if (!modelName) {
            throw new Error(`No Ollama model selected or installed at ${baseUrl}. Run "ollama pull <model>" and click Fetch Models.`);
        }

        const numCtx = Math.max(
            4096,
            Number(prepared.selectedModelOption?.maxInputTokens || target.defaultContextLength || 32768)
        );
        const enableThinking = prepared.selectedModelOption?.level?.toLowerCase() === 'thinking';
        const messages: Array<{ role: string; content: string; images?: string[] }> = [];
        if (prepared.systemInstructions.trim()) {
            messages.push({ role: 'system', content: prepared.systemInstructions });
        }
        for (const msg of prepared.priorTranscript) {
            messages.push({ role: msg.role, content: msg.content });
        }
        const images = (prepared.clipboardImages || []).map((image) => Buffer.from(image).toString('base64'));
        if (images.length) {
            const show = await this.requestJson<OllamaShowResponse>(`${baseUrl}/api/show`, 'POST', { model: modelName }, 5000)
                .catch(() => undefined);
            if (show?.capabilities?.length && !show.capabilities.includes('vision')) {
                throw new Error(`Ollama model "${modelName}" does not support images. Select a model with vision capability (see "ollama show <model>") or remove the image references.`);
            }
        }
        messages.push({ role: 'user', content: prepared.userTurnContent, ...(images.length ? { images } : {}) });

        const body: Record<string, unknown> = {
            model: modelName,
            messages,
            stream: true,
            options: { num_ctx: numCtx },
            ...(target.keepAlive ? { keep_alive: target.keepAlive } : {}),
            ...(prepared.selectedModelOption?.supportsThinking ? { think: enableThinking } : {})
        };

        ctx.onProgress?.({ step: 2, total: 5, label: 'Connect Ollama', detail: `${modelName} (${Math.round(numCtx / 1000)}K ctx)`, state: 'running' });
        ctx.onStatus?.(`Sending prompt to Ollama (${modelName})...`);
        ctx.onLog?.(`[2/5] POST ${baseUrl}/api/chat (model=${modelName}, num_ctx=${numCtx}, history=${prepared.priorTranscript.length} msgs)`, 'info');

        const { rawResponse, promptTokens, completionTokens } = await new Promise<{
            rawResponse: string;
            promptTokens?: number;
            completionTokens?: number;
        }>((resolve, reject) => {
            const parsedUrl = new URL(`${baseUrl}/api/chat`);
            const isHttps = parsedUrl.protocol === 'https:';
            const client = isHttps ? https : http;
            const bodyStr = JSON.stringify(body);
            let settled = false;
            let aborted = false;
            let buffer = '';
            let content = '';
            let thinkingChars = 0;
            let lastEmitAt = 0;
            let pTokens: number | undefined;
            let cTokens: number | undefined;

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
                resolve({ rawResponse: content, promptTokens: pTokens, completionTokens: cTokens });
            };

            const req = client.request({
                protocol: parsedUrl.protocol,
                hostname: parsedUrl.hostname,
                port: parsedUrl.port || (isHttps ? 443 : 80),
                path: `${parsedUrl.pathname}${parsedUrl.search}`,
                method: 'POST',
                headers: {
                    Accept: 'application/x-ndjson, application/json',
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
                        finishErr(new Error(`Ollama HTTP ${status}: ${detail || res.statusMessage || 'chat request failed'}`));
                    });
                    return;
                }

                ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: modelName, state: 'running' });
                res.setEncoding('utf8');
                res.on('data', (chunkStr: string) => {
                    buffer += chunkStr;
                    let nlIdx = buffer.indexOf('\n');
                    while (nlIdx >= 0) {
                        const line = buffer.slice(0, nlIdx).trim();
                        buffer = buffer.slice(nlIdx + 1);
                        if (line) {
                            try {
                                const parsed = JSON.parse(line) as OllamaChatChunk;
                                if (parsed.error) {
                                    req.destroy();
                                    finishErr(new Error(`Ollama error: ${parsed.error}`));
                                    return;
                                }
                                if (parsed.message?.thinking) {
                                    thinkingChars += parsed.message.thinking.length;
                                }
                                if (parsed.message?.content) {
                                    content += parsed.message.content;
                                }
                                const now = Date.now();
                                if (now - lastEmitAt >= 90) {
                                    lastEmitAt = now;
                                    const elapsedSec = Math.round((now - startedAt) / 1000);
                                    if (content) {
                                        ctx.onStreamChunk?.(content);
                                        ctx.onStatus?.(`Streaming ${modelName} (${content.length} chars, ${elapsedSec}s)...`);
                                        ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${content.length} chars (${elapsedSec}s)`, state: 'running' });
                                    } else if (thinkingChars > 0) {
                                        ctx.onStatus?.(`${modelName} is thinking (${thinkingChars} chars, ${elapsedSec}s)...`);
                                        ctx.onProgress?.({ step: 4, total: 5, label: 'Thinking', detail: `${thinkingChars} chars (${elapsedSec}s)`, state: 'running' });
                                    }
                                }
                                if (parsed.done) {
                                    pTokens = parsed.prompt_eval_count;
                                    cTokens = parsed.eval_count;
                                }
                            } catch {
                                // ignore malformed partial lines
                            }
                        }
                        nlIdx = buffer.indexOf('\n');
                    }
                });
                res.on('end', () => {
                    if (aborted) {
                        finishErr(new Error('Stopped by user.'));
                        return;
                    }
                    if (content) {
                        ctx.onStreamChunk?.(content);
                    }
                    finishOk();
                });
                res.on('error', (err) => finishErr(aborted ? new Error('Stopped by user.') : err));
            });

            const timeoutTimer = setTimeout(() => {
                req.destroy(new Error(`Ollama response timed out after ${Math.round(prepared.responseTimeoutMs / 1000)}s.`));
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
            throw new Error(`Ollama (${modelName}) returned an empty response.`);
        }

        ctx.onProgress?.({ step: 5, total: 5, label: 'Completed', detail: `${((Date.now() - startedAt) / 1000).toFixed(1)}s`, state: 'done' });
        const parsed = parseAiChatResponse(rawResponse);
        const totalTokens = (promptTokens || 0) + (completionTokens || 0);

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
        this.activeAbort?.();
    }

    public async disconnect(target: AiChatTargetConfig): Promise<void> {
        const baseUrl = this.getBaseUrl(target);
        const psRes = await this.requestJson<{ models?: OllamaPsModel[] }>(`${baseUrl}/api/ps`, 'GET', undefined, 2500).catch(() => ({ models: [] }));
        const running = Array.isArray(psRes?.models) ? psRes.models : [];
        for (const item of running) {
            const name = String(item.name || item.model || '').trim();
            if (!name) continue;
            await this.requestJson(`${baseUrl}/api/chat`, 'POST', {
                model: name,
                messages: [],
                keep_alive: 0
            }, 3000).catch(() => {});
        }
    }
}
