import { ChildProcess, execFile, spawn } from 'child_process';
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

const DEFAULT_CLAUDE_MODELS: AiChatModelOption[] = [
    {
        id: 'sonnet',
        label: 'Claude Sonnet (Recommended • 200K ctx)',
        model: 'sonnet',
        level: '',
        modelMatchTexts: [],
        levelMatchTexts: [],
        maxInputTokens: 200000,
        family: 'claude-sonnet'
    },
    {
        id: 'opus',
        label: 'Claude Opus (Deep Reasoning • 200K ctx)',
        model: 'opus',
        level: '',
        modelMatchTexts: [],
        levelMatchTexts: [],
        maxInputTokens: 200000,
        family: 'claude-opus'
    },
    {
        id: 'haiku',
        label: 'Claude Haiku (Fast • 200K ctx)',
        model: 'haiku',
        level: '',
        modelMatchTexts: [],
        levelMatchTexts: [],
        maxInputTokens: 200000,
        family: 'claude-haiku'
    }
];

export class ClaudeAgentProvider implements IAiChatProvider {
    public readonly transport = 'claude-agent-sdk' as const;
    public readonly category = 'sdk' as const;
    private activeChild?: ChildProcess;
    private activeAbort?: () => void;
    private readonly providerSessionIds = new Map<string, string>();
    private readonly sessionTurns = new Map<string, number>();

    constructor(private readonly secretsService?: ProviderSecretsService) {}

    private getCliBinary(target: AiChatTargetConfig): string {
        const configured = String(target.baseUrl || '').trim();
        if (configured && !/^https?:\/\//i.test(configured)) {
            return configured;
        }
        return 'claude';
    }

    private probeCliVersion(bin: string): Promise<string | null> {
        return new Promise((resolve) => {
            execFile(bin, ['--version'], { timeout: 2000 }, (err, stdout) => {
                if (err) {
                    resolve(null);
                    return;
                }
                const version = String(stdout || '').trim().split(/\r?\n/)[0] || 'installed';
                resolve(version);
            });
        });
    }

    public getCapabilities(target: AiChatTargetConfig): AiChatProviderCapabilities {
        const modeLabel = target.executionMode === 'agent-direct' ? 'Agent' : 'Patch Only';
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
            supportsThinkingToggle: false,
            sendButtonLabel: 'Send (Claude Agent)',
            disconnectTooltip: `Reset Claude Agent session & stop subprocess (${modeLabel})`
        };
    }

    public async getRuntimeStatus(target: AiChatTargetConfig): Promise<AiChatRuntimeStatus> {
        const bin = this.getCliBinary(target);
        const version = await this.probeCliVersion(bin);
        if (!version) {
            return {
                targetId: target.id,
                transport: this.transport,
                state: 'offline',
                label: 'Claude Agent: CLI missing',
                detail: `Executable "${bin}" not found in PATH. Install Claude CLI or set baseUrl to its binary path in targets.yaml.`,
                canDisconnect: false
            };
        }
        const modeLabel = target.executionMode === 'agent-direct' ? 'Agent Direct' : 'Patch Only (read-only tools)';
        const hasSession = this.providerSessionIds.size > 0;
        return {
            targetId: target.id,
            transport: this.transport,
            state: hasSession ? 'warm' : 'ready',
            label: hasSession ? 'Claude Agent: Active' : 'Claude Agent: Ready',
            detail: `${version} • Mode: ${modeLabel}`,
            canDisconnect: hasSession || Boolean(this.activeChild)
        };
    }

    public async discoverModels(
        target: AiChatTargetConfig,
        existingModels: AiChatTargetModelsConfig | undefined,
        ctx: AiChatProviderContext
    ): Promise<AiChatModelDiscoveryResult> {
        const bin = this.getCliBinary(target);
        ctx.onProgress?.({ step: 1, total: 3, label: 'Probe Claude CLI', detail: bin, state: 'running' });
        const version = await this.probeCliVersion(bin);
        if (!version) {
            throw new Error(`Claude CLI ("${bin}") was not found in PATH. Install it first before syncing Claude Agent models.`);
        }
        ctx.onLog?.(`[1/3] Detected Claude CLI: ${version}`, 'info');

        const existingOptions = existingModels?.options || [];
        const mergedById = new Map<string, AiChatModelOption>();
        for (const opt of DEFAULT_CLAUDE_MODELS) {
            mergedById.set(opt.id, { ...opt });
        }
        for (const opt of existingOptions) {
            if (opt.id && !mergedById.has(opt.id)) {
                mergedById.set(opt.id, { ...opt });
            }
        }
        const options = Array.from(mergedById.values());
        const preferredDefault = existingModels?.defaultOptionId;
        const defaultOptionId = preferredDefault && options.some((o) => o.id === preferredDefault)
            ? preferredDefault
            : options[0].id;

        ctx.onLog?.(`[3/3] Prepared ${options.length} Claude Agent model option(s).`, 'success');
        ctx.onProgress?.({ step: 3, total: 3, label: 'Models ready', detail: `${options.length} option(s)`, state: 'done' });

        return {
            targetModelsConfig: {
                targetId: target.id,
                defaultOptionId,
                pickerSelectors: [],
                levelMenuTexts: [],
                options
            },
            detectedModels: options.map((o) => o.model || o.id),
            detectedLevels: [],
            sourceUrl: `cli://${bin}`
        };
    }

    public async sendPrompt(
        target: AiChatTargetConfig,
        request: AiChatPromptRequest,
        prepared: AiChatPreparedTurn,
        ctx: AiChatProviderContext
    ): Promise<AiChatRunResult> {
        const startedAt = Date.now();
        const bin = this.getCliBinary(target);
        const modelName = String(prepared.selectedModelOption?.model || request.modelId || 'sonnet').trim();
        const isAgentDirect = target.executionMode === 'agent-direct';

        const args: string[] = ['-p', '--output-format', 'stream-json', '--verbose'];
        if (modelName) {
            args.push('--model', modelName);
        }
        if (!isAgentDirect) {
            args.push('--allowedTools', 'Read,Glob,Grep', '--disallowedTools', 'Edit,Write,Bash,NotebookEdit');
        }
        if (prepared.systemInstructions.trim()) {
            args.push('--append-system-prompt', prepared.systemInstructions);
        }
        const existingClaudeSession = !request.newSession
            ? this.providerSessionIds.get(prepared.sessionId)
            : undefined;
        if (existingClaudeSession) {
            args.push('--resume', existingClaudeSession);
        }

        const env: NodeJS.ProcessEnv = { ...process.env };
        if (target.secretRef && this.secretsService) {
            const apiKey = await this.secretsService.getSecret(target.secretRef);
            if (apiKey) {
                env.ANTHROPIC_API_KEY = apiKey;
            }
        }

        ctx.onProgress?.({ step: 2, total: 5, label: 'Spawn Claude Agent', detail: `${modelName} (${isAgentDirect ? 'Agent' : 'Patch Only'})`, state: 'running' });
        ctx.onStatus?.(`Running Claude Agent (${modelName})...`);
        ctx.onLog?.(`[2/5] Spawning ${bin} (${isAgentDirect ? 'agent-direct' : 'patch-only'}, model=${modelName}${existingClaudeSession ? `, resume=${existingClaudeSession.slice(0, 8)}` : ''})`, 'info');

        const runResult = await new Promise<{
            rawResponse: string;
            claudeSessionId?: string;
            promptTokens?: number;
            completionTokens?: number;
        }>((resolve, reject) => {
            const child = spawn(bin, args, {
                cwd: ctx.workspaceRoot || process.cwd(),
                env,
                stdio: ['pipe', 'pipe', 'pipe']
            });
            this.activeChild = child;

            let settled = false;
            let aborted = false;
            let stdoutBuffer = '';
            let stderrText = '';
            let streamedText = '';
            let finalResultText = '';
            let claudeSessionId = existingClaudeSession;
            let promptTokens: number | undefined;
            let completionTokens: number | undefined;
            let lastEmitAt = 0;

            const cleanup = () => {
                clearTimeout(timeoutTimer);
                ctx.signal?.removeEventListener('abort', cancel);
                if (this.activeChild === child) this.activeChild = undefined;
                if (this.activeAbort === cancel) this.activeAbort = undefined;
            };
            const finishErr = (err: Error) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(err);
            };
            const finishOk = () => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve({
                    rawResponse: finalResultText || streamedText,
                    claudeSessionId,
                    promptTokens,
                    completionTokens
                });
            };
            const cancel = () => {
                aborted = true;
                try {
                    child.kill('SIGTERM');
                } catch {
                    // ignore
                }
                finishErr(new Error('Stopped by user.'));
            };
            this.activeAbort = cancel;
            ctx.signal?.addEventListener('abort', cancel, { once: true });

            const timeoutTimer = setTimeout(() => {
                try {
                    child.kill('SIGTERM');
                } catch {
                    // ignore
                }
                finishErr(new Error(`Claude Agent timed out after ${Math.round(prepared.responseTimeoutMs / 1000)}s.`));
            }, Math.max(5000, prepared.responseTimeoutMs));

            const handleEvent = (ev: any) => {
                if (!ev || typeof ev !== 'object') return;
                if (typeof ev.session_id === 'string' && ev.session_id.trim()) {
                    claudeSessionId = ev.session_id.trim();
                }
                if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
                    const textParts: string[] = [];
                    for (const block of ev.message.content) {
                        if (block?.type === 'text' && typeof block.text === 'string') {
                            textParts.push(block.text);
                        } else if (block?.type === 'tool_use' && block.name) {
                            ctx.onLog?.(`[tool] ${block.name}`, 'debug');
                        }
                    }
                    if (textParts.length > 0) {
                        streamedText = textParts.join('\n');
                        const now = Date.now();
                        if (now - lastEmitAt >= 90) {
                            lastEmitAt = now;
                            const elapsedSec = Math.round((now - startedAt) / 1000);
                            ctx.onStreamChunk?.(streamedText);
                            ctx.onStatus?.(`Streaming Claude Agent (${streamedText.length} chars, ${elapsedSec}s)...`);
                            ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: `${streamedText.length} chars (${elapsedSec}s)`, state: 'running' });
                        }
                    }
                } else if (ev.type === 'result') {
                    if (typeof ev.result === 'string' && ev.result.trim()) {
                        finalResultText = ev.result;
                    }
                    if (ev.usage) {
                        promptTokens = Number(ev.usage.input_tokens) || promptTokens;
                        completionTokens = Number(ev.usage.output_tokens) || completionTokens;
                    }
                }
            };

            ctx.onProgress?.({ step: 4, total: 5, label: 'Stream response', detail: modelName, state: 'running' });
            child.stdout?.setEncoding('utf8');
            child.stdout?.on('data', (chunk: string) => {
                stdoutBuffer += chunk;
                let nlIdx = stdoutBuffer.indexOf('\n');
                while (nlIdx >= 0) {
                    const line = stdoutBuffer.slice(0, nlIdx).trim();
                    stdoutBuffer = stdoutBuffer.slice(nlIdx + 1);
                    if (line) {
                        try {
                            handleEvent(JSON.parse(line));
                        } catch {
                            ctx.onLog?.(`[claude] ${line}`, 'debug');
                        }
                    }
                    nlIdx = stdoutBuffer.indexOf('\n');
                }
            });
            child.stderr?.setEncoding('utf8');
            child.stderr?.on('data', (chunk: string) => {
                stderrText += chunk;
            });
            child.on('error', (err) => {
                finishErr(new Error(`Failed to launch Claude CLI ("${bin}"): ${err.message}`));
            });
            child.on('close', (code) => {
                if (aborted) {
                    finishErr(new Error('Stopped by user.'));
                    return;
                }
                if (stdoutBuffer.trim()) {
                    try {
                        handleEvent(JSON.parse(stdoutBuffer.trim()));
                    } catch {
                        // ignore trailing non-JSON line
                    }
                }
                const text = finalResultText || streamedText;
                if (code !== 0 && !text.trim()) {
                    finishErr(new Error(`Claude Agent exited with code ${code}: ${stderrText.trim().slice(0, 300) || 'no output'}`));
                    return;
                }
                if (text) {
                    ctx.onStreamChunk?.(text);
                }
                finishOk();
            });

            child.stdin?.write(prepared.userTurnContent);
            child.stdin?.end();
        });

        if (!runResult.rawResponse.trim()) {
            throw new Error(`Claude Agent (${modelName}) returned an empty response.`);
        }

        if (runResult.claudeSessionId) {
            this.providerSessionIds.set(prepared.sessionId, runResult.claudeSessionId);
        }
        const nextTurn = (request.newSession ? 0 : (this.sessionTurns.get(prepared.sessionId) || 0)) + 1;
        this.sessionTurns.set(prepared.sessionId, nextTurn);

        ctx.onProgress?.({ step: 5, total: 5, label: 'Completed', detail: `${((Date.now() - startedAt) / 1000).toFixed(1)}s`, state: 'done' });
        const parsed = parseAiChatResponse(runResult.rawResponse);
        const totalTokens = (runResult.promptTokens || 0) + (runResult.completionTokens || 0);

        return {
            targetId: target.id,
            targetName: target.name,
            transport: this.transport,
            modelId: prepared.selectedModelOption?.id || modelName,
            modelLabel: prepared.selectedModelOption?.label || modelName,
            sessionUrl: prepared.sessionId,
            sessionName: request.sessionName?.trim() || `${target.name} — ${modelName}`,
            turnCount: nextTurn,
            rawResponse: runResult.rawResponse,
            parsed,
            durationMs: Date.now() - startedAt,
            ...(totalTokens > 0 ? {
                usage: {
                    promptTokens: runResult.promptTokens,
                    completionTokens: runResult.completionTokens,
                    totalTokens
                }
            } : {})
        };
    }

    public abort(): void {
        this.activeAbort?.();
    }

    public async disconnect(_target: AiChatTargetConfig): Promise<void> {
        this.activeAbort?.();
        this.providerSessionIds.clear();
        this.sessionTurns.clear();
    }
}
