import { loopbackUrl, requestJson } from './loopback.util.ts';

export interface ModelEndpoint {
    readonly transport: 'ollama' | 'openai-compatible';
    readonly baseUrl: string;
    readonly model: string;
}

export interface ToolCall {
    readonly id: string;
    readonly name: string;
    readonly args: Record<string, unknown>;
}

export type Message = Record<string, unknown>;

export interface Reply {
    /** The assistant message to append to the conversation. */
    readonly message: Message;
    readonly calls: readonly ToolCall[];
}

export interface ModelSession {
    chat(messages: readonly Message[], tools: readonly object[], signal: AbortSignal): Promise<Reply>;
    toolResult(call: ToolCall, content: string): Message;
    /** Unloads the model, but only if this session loaded it. */
    release(): Promise<void>;
}

interface RawCall {
    readonly id?: string;
    readonly function?: { readonly name?: string; readonly arguments?: unknown };
}

function parseArgs(value: unknown): Record<string, unknown> {
    try {
        const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
        return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    } catch {
        return {};
    }
}

function toReply(message: Message | undefined): Reply {
    if (!message) {
        throw new Error('The model returned no message.');
    }
    const calls = (message.tool_calls as RawCall[] | undefined) ?? [];
    return {
        message,
        calls: calls.map((call, index) => ({
            id: call.id ?? `call_${index}`,
            name: call.function?.name ?? '',
            args: parseArgs(call.function?.arguments)
        }))
    };
}

interface LoadedModel {
    readonly name?: string;
    readonly expires_at?: string;
    readonly context_length?: number;
}

const DEFAULT_CONTEXT = 16384;

/** A model already in memory keeps its context size and expiry, so that AI Chat is not disturbed. */
function keepLoaded(loaded: LoadedModel | undefined): { keep_alive: string | number; num_ctx: number; owned: boolean } {
    if (!loaded) {
        return { keep_alive: '5m', num_ctx: DEFAULT_CONTEXT, owned: true };
    }
    const remaining = Math.round((Date.parse(loaded.expires_at ?? '') - Date.now()) / 1000);
    // A model kept forever reports an expiry years away
    const keepAlive = !Number.isFinite(remaining) || remaining > 86400 ? -1 : Math.max(remaining, 60);
    return { keep_alive: keepAlive, num_ctx: loaded.context_length ?? DEFAULT_CONTEXT, owned: false };
}

/** Ollama forwards "cloud" models to a remote server, even from localhost: refuse before sending anything. */
export async function assertLocalModel(baseUrl: string, model: string, signal: AbortSignal): Promise<void> {
    const show = await requestJson<{ remote_host?: string; remote_model?: string }>(
        loopbackUrl(baseUrl, '/api/show'), { model }, signal);
    if (show.remote_host || show.remote_model || /[:-]cloud$/i.test(model)) {
        throw new Error(`"${model}" runs on a remote server. Only local models are used.`);
    }
}

async function openOllama(endpoint: ModelEndpoint, signal: AbortSignal): Promise<ModelSession> {
    const { baseUrl, model } = endpoint;
    await assertLocalModel(baseUrl, model, signal);
    const running = await requestJson<{ models?: LoadedModel[] }>(loopbackUrl(baseUrl, '/api/ps'), null, signal);
    const wanted = model.includes(':') ? model : `${model}:latest`;
    const { keep_alive, num_ctx, owned } = keepLoaded(running.models?.find((item) => item.name === wanted));
    const options = { num_ctx };
    // Loading is not counted against the retrieval budget, so it happens before the first turn
    await requestJson(loopbackUrl(baseUrl, '/api/generate'), { model, keep_alive, options, stream: false }, signal);
    return {
        chat: async (messages, tools, turnSignal): Promise<Reply> => {
            const response = await requestJson<{ message?: Message }>(loopbackUrl(baseUrl, '/api/chat'),
                { model, messages, tools, keep_alive, options, stream: false, think: false }, turnSignal);
            return toReply(response.message);
        },
        toolResult: (call, content): Message => ({ role: 'tool', tool_name: call.name, content }),
        release: async (): Promise<void> => {
            if (owned) {
                await requestJson(loopbackUrl(baseUrl, '/api/generate'), { model, keep_alive: 0 }, AbortSignal.timeout(5000));
            }
        }
    };
}

/** LM Studio, llama.cpp, vLLM. Their server owns model loading, so nothing is unloaded. */
function openCompatible(endpoint: ModelEndpoint): ModelSession {
    const base = /\/v\d+\/?$/.test(endpoint.baseUrl) ? endpoint.baseUrl : `${endpoint.baseUrl.replace(/\/+$/, '')}/v1`;
    return {
        chat: async (messages, tools, signal): Promise<Reply> => {
            const response = await requestJson<{ choices?: Array<{ message?: Message }> }>(
                loopbackUrl(base, '/chat/completions'), { model: endpoint.model, messages, tools, stream: false }, signal);
            return toReply(response.choices?.[0]?.message);
        },
        toolResult: (call, content): Message => ({ role: 'tool', tool_call_id: call.id, content }),
        release: (): Promise<void> => Promise.resolve()
    };
}

export async function openModel(endpoint: ModelEndpoint, signal: AbortSignal): Promise<ModelSession> {
    // Refuse a remote endpoint before anything is sent to it
    loopbackUrl(endpoint.baseUrl, '/');
    return endpoint.transport === 'ollama' ? openOllama(endpoint, signal) : openCompatible(endpoint);
}
