import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFileSync } from 'child_process';
import {
    AiChatExchangeContextMode,
    AiChatExternalFileInspection,
    AiChatExternalFileRef,
    AiChatHistoryEntry,
    AiChatHistorySearchFilter,
    AiChatLatestExportInfo,
    AiChatNotebookItem,
    AiChatPresetsDocument,
    AiChatPromptRequest,
    AiChatProviderCategory,
    AiChatResponseRating,
    AiChatSessionSummary,
    AiChatSkillDefinition,
    AiChatSkillId,
    AiChatTargetConfig,
    AiChatTokenUsageBreakdown,
    AiChatValidatorExecutionResult,
    AiChatYamlSyncKind
} from '../interfaces/ai-chat.interface';
import { ExtensionState } from '../interfaces/export.interface';
import { ConfigService } from '../services/config.service';
import { AiChatConfigService, AI_CHAT_SKILL_IDS } from '../services/ai-chat/ai-chat-config.service';
import { AiChatHistoryService, buildAiChatSessionKey } from '../services/ai-chat/ai-chat-history.service';
import { BrowserDaemonService } from '../services/browser-daemon.service';
import { AiChatPlaywrightService } from '../services/ai-chat/ai-chat-playwright.service';
import { AiChatPatchService } from '../services/ai-chat/ai-chat-patch.service';
import { AiChatYamlDiffService } from '../services/ai-chat/ai-chat-yaml-diff.service';
import { AiChatProviderContext, IAiChatProvider } from '../services/ai-chat/providers/ai-chat-provider.interface';
import { AiChatProviderRegistry } from '../services/ai-chat/providers/ai-chat-provider.registry';
import { ReferenceInjectionService } from '../services/ai-chat/providers/reference-injection.service';
import { buildRagContext, describeError, findRagReferences } from './rag.handler';
import type { ModelEndpoint } from '../services/rag/retriever/model.service';
import { SessionTranscriptService } from '../services/ai-chat/providers/session-transcript.service';
import { ProviderSecretsService } from '../services/ai-chat/providers/provider-secrets.service';
import { PlaywrightWebProvider } from '../services/ai-chat/providers/web/playwright-web.provider';
import { VscodeLmProvider } from '../services/ai-chat/providers/sdk/vscode-lm.provider';
import { ClaudeAgentProvider } from '../services/ai-chat/providers/sdk/claude-agent.provider';
import { OllamaProvider } from '../services/ai-chat/providers/local/ollama.provider';
import { OpenAiCompatibleProvider } from '../services/ai-chat/providers/local/openai-compatible.provider';
import {
    AttachableFileCandidate,
    computeSessionAttachmentDelta,
    serializeSessionAttachmentLedger,
    SessionAttachmentLedgerEntry
} from '../services/ai-chat/ai-chat-references.util';
import { assembleAiChatPrompt, buildExchangeContextXml, classifyAiChatError, extractAffectedFilesFromPatch, extractDebugScreenshotPath, parseAiChatResponse } from '../services/ai-chat/ai-chat-response-parser.util';
import { PathResolverService } from '../services/path-resolver.service';
import { ClipboardService } from '../services/clipboard/clipboard.service';
import { postTerminalLog } from '../services/output-log.service';
import { readClipboardImage, saveClipboardImage } from '../services/ai-chat/clipboard-image.service';

interface ActiveSessionInfo {
    targetId: string;
    sessionUrl: string;
    sessionName: string;
    turnCount: number;
    sessionKey?: string;
    isForked?: boolean;
    parentSessionKey?: string;
    forkPointTurn?: number;
}

export class AiChatHandler {
    private readonly aiConfigService: AiChatConfigService;
    private readonly aiHistoryService: AiChatHistoryService;
    private readonly playwrightService: AiChatPlaywrightService;
    private readonly patchService: AiChatPatchService;
    private readonly yamlDiffService: AiChatYamlDiffService;
    private readonly providerRegistry: AiChatProviderRegistry;
    private readonly referenceInjectionService: ReferenceInjectionService;
    private readonly sessionTranscriptService: SessionTranscriptService;
    private readonly secretsService: ProviderSecretsService;
    private activeProvider?: IAiChatProvider;
    private activeSession?: ActiveSessionInfo;
    private lastPatchHistoryId = '';
    private lastPatchRevertible = false;
    private sessionAttachmentLedger = new Map<string, SessionAttachmentLedgerEntry>();
    private busy = false;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly panel: vscode.WebviewPanel,
        private readonly configService: ConfigService,
        private readonly state: ExtensionState,
        private readonly browserDaemon: BrowserDaemonService,
        private readonly onRefreshExport?: () => Promise<string | void>,
        private readonly onResolveRefreshExportConfig?: () => Promise<{ configId: string; configName: string }>,
        private readonly onExportMissingFilesAsManifest?: (paths: string[]) => Promise<string[]>
    ) {
        this.aiConfigService = new AiChatConfigService(
            this.configService,
            this.context.extensionPath,
            this.context.globalStorageUri.fsPath
        );
        this.aiHistoryService = new AiChatHistoryService(() => this.configService.getAiChatHistoryPath());
        this.playwrightService = new AiChatPlaywrightService(this.browserDaemon);
        this.patchService = new AiChatPatchService();
        this.yamlDiffService = new AiChatYamlDiffService(this.context.globalStorageUri.fsPath);
        this.providerRegistry = new AiChatProviderRegistry();
        this.secretsService = new ProviderSecretsService(this.context.secrets);
        this.providerRegistry.register(new PlaywrightWebProvider(this.browserDaemon, this.playwrightService));
        this.providerRegistry.register(new VscodeLmProvider());
        this.providerRegistry.register(new ClaudeAgentProvider(this.secretsService));
        this.providerRegistry.register(new OllamaProvider());
        this.providerRegistry.register(new OpenAiCompatibleProvider(this.secretsService));
        this.referenceInjectionService = new ReferenceInjectionService();
        this.sessionTranscriptService = new SessionTranscriptService();
    }

    public async handleMessage(message: any): Promise<boolean> {
        switch (message.command) {
            case 'aiChatLoadConfig':
            case 'aiChatReloadConfig':
                await this.handleLoadConfig(message.command === 'aiChatReloadConfig');
                return true;
            case 'aiChatOpenConfigFile':
                await this.handleOpenConfigFile(message);
                return true;
            case 'aiChatRemovePromptHistory':
                if (['contexts', 'expecteds', 'outputs'].includes(message.kind)) {
                    this.aiConfigService.removePromptHistory(message.kind, String(message.at || ''));
                    this.postPromptHistory();
                }
                return true;
            case 'aiChatSavePresets':
                await this.handleSavePresets(message);
                return true;
            case 'aiChatAddPreset':
                await this.handleAddPreset(message);
                return true;
            case 'aiChatDeletePreset':
                await this.handleDeletePreset(message);
                return true;
            case 'aiChatCopyText':
                await this.handleCopyText(message);
                return true;
            case 'aiChatDownloadText':
                await this.handleDownloadText(message);
                return true;
            case 'aiChatOpenModelsConfig': {
                const modelsPath = await this.aiConfigService.ensureWritableConfigFile('models');
                const doc = await vscode.workspace.openTextDocument(modelsPath);
                await vscode.window.showTextDocument(doc, { preview: false });
                return true;
            }
            case 'aiChatOpenNotebooksConfig': {
                const notebooksPath = await this.aiConfigService.ensureWritableConfigFile('notebooks');
                const doc = await vscode.workspace.openTextDocument(notebooksPath);
                await vscode.window.showTextDocument(doc, { preview: false });
                return true;
            }
            case 'aiChatOpenReferenceKitsConfig': {
                const kitsPath = await this.aiConfigService.ensureWritableConfigFile('referenceKits');
                const doc = await vscode.workspace.openTextDocument(kitsPath);
                await vscode.window.showTextDocument(doc, { preview: false });
                return true;
            }
            case 'aiChatFetchModelsFromTarget':
                await this.handleFetchModelsFromTarget(message);
                return true;
            case 'aiChatFetchNotebooksFromTarget':
                await this.handleFetchNotebooksFromTarget(message);
                return true;
            case 'aiChatSaveModelsYaml':
                await this.handleSaveYamlDiff(message, 'models');
                return true;
            case 'aiChatSaveYamlDiff':
                await this.handleSaveYamlDiff(message);
                return true;
            case 'aiChatOpenModelsDiff':
                await this.handleOpenYamlDiff('models');
                return true;
            case 'aiChatOpenYamlDiff':
                await this.handleOpenYamlDiff(this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatResetModelsProposal':
                await this.handleResetYamlProposal('models');
                return true;
            case 'aiChatResetYamlProposal':
                await this.handleResetYamlProposal(this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatDiscardModelsSync':
                await this.handleDiscardYamlSync('models');
                return true;
            case 'aiChatDiscardYamlSync':
                await this.handleDiscardYamlSync(this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatCopyModelsDiff':
            case 'aiChatCopyYamlDiff':
                await this.handleYamlSyncArtifact('diff', 'copy', this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatDownloadModelsDiff':
            case 'aiChatDownloadYamlDiff':
                await this.handleYamlSyncArtifact('diff', 'download', this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatCopyModelsProposed':
            case 'aiChatCopyYamlProposed':
                await this.handleYamlSyncArtifact('proposed', 'copy', this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatDownloadModelsProposed':
            case 'aiChatDownloadYamlProposed':
                await this.handleYamlSyncArtifact('proposed', 'download', this.parseYamlSyncKind(message.kind));
                return true;
            case 'aiChatToggleNotebooksIgnoreCounts':
                await this.handleToggleNotebooksIgnoreCounts(message);
                return true;
            case 'aiChatResolveLatestExport':
                await this.handleResolveLatestExport(message);
                return true;
            case 'aiChatRefreshLatestExport':
                await this.handleRefreshLatestExport(message);
                return true;
            case 'aiChatPickExternalFiles':
                await this.handlePickExternalFiles();
                return true;
            case 'aiChatSaveClipboardImage':
                await this.handleSaveClipboardImage(message);
                return true;
            case 'aiChatReadClipboardImage':
                await this.handleReadClipboardImage(message);
                return true;
            case 'aiChatReplaceExternalFile':
                await this.handleReplaceExternalFile(message);
                return true;
            case 'aiChatAddWorkspaceExternalFiles':
                await this.handleAddWorkspaceExternalFiles(message);
                return true;
            case 'aiChatInspectExternalFiles':
                await this.handleInspectExternalFiles(message);
                return true;
            case 'aiChatAttachMissingFilesToRefs':
                await this.handleAttachMissingFilesToRefs(message);
                return true;
            case 'aiChatPrepareFix':
                await this.handlePrepareFix(message);
                return true;
            case 'aiChatOpenExternalFile':
                await this.handleOpenExternalFile(message);
                return true;
            case 'aiChatSaveReferenceKit':
                await this.handleSaveReferenceKit(message);
                return true;
            case 'aiChatPromptSaveReferenceKit':
                await this.handlePromptSaveReferenceKit(message);
                return true;
            case 'aiChatDeleteReferenceKit':
                await this.handleDeleteReferenceKit(message);
                return true;
            case 'aiChatCreateExtraSkill':
                await this.handleCreateExtraSkill(message);
                return true;
            case 'aiChatPromptCreateExtraSkill':
                await this.handlePromptCreateExtraSkill();
                return true;
            case 'aiChatDeleteExtraSkill':
                await this.handleDeleteExtraSkill(message);
                return true;
            case 'aiChatResetSessionLedger':
                await this.handleResetSessionLedger();
                return true;
            case 'aiChatOpenSkillsDir':
                await this.handleOpenSkillsDir();
                return true;
            case 'aiChatSaveSkill':
                await this.handleSaveSkill(message);
                return true;
            case 'aiChatCopySkill':
                await this.handleCopySkill(message);
                return true;
            case 'aiChatSyncSkillFromTarget':
                await this.handleSyncSkillFromTarget(message);
                return true;
            case 'aiChatCopyPrompt':
                await this.handleCopyPrompt(message);
                return true;
            case 'aiChatRunPrompt':
                await this.handleRunPrompt(message);
                return true;
            case 'aiChatProbeTarget':
                await this.handleProbeTarget(message);
                return true;
            case 'aiChatManageProviderSecret':
                await this.handleManageProviderSecret(message);
                return true;
            case 'aiChatSetDefaultModel':
                await this.handleSetDefaultModel(message);
                return true;
            case 'aiChatSetDefaultTarget':
                await this.handleSetDefaultTarget(message);
                return true;
            case 'aiChatStopRun':
                this.activeProvider?.abort();
                this.playwrightService.abort();
                this.postStatus('Stopping active AI Chat run...');
                this.postTerminal('Stop requested by user. Aborting active AI Chat task...', 'warn');
                this.postProgress(0, 0, 'Stopped', 'Aborted by user', 'error');
                return true;
            case 'aiChatParseResponse':
                await this.handleParseResponse(message);
                return true;
            case 'aiChatPreviewDiff':
                await this.handlePreviewDiff(message);
                return true;
            case 'aiChatApplyPatch':
                await this.handleApplyPatch(message);
                return true;
            case 'aiChatRunValidationScript':
                await this.handleRunValidationScript(message);
                return true;
            case 'aiChatUpdateCommitMessage':
                await this.handleUpdateCommitMessage(message);
                return true;
            case 'aiChatRevertLastPatch':
                await this.handleRevertLastPatch(message);
                return true;
            case 'aiChatSearchHistory':
                await this.handleSearchHistory(message);
                return true;
            case 'aiChatDeleteHistoryEntry':
                await this.handleDeleteHistoryEntry(message);
                return true;
            case 'aiChatRateHistoryEntry':
                await this.handleRateHistoryEntry(message);
                return true;
            case 'aiChatForkSession':
                await this.handleForkSession(message);
                return true;
            case 'aiChatClearHistory':
                await this.handleClearHistory();
                return true;
            case 'aiChatListSessions':
                await this.handleListSessions(message);
                return true;
            case 'aiChatLoadSession':
                await this.handleLoadSession(message);
                return true;
            case 'aiChatDeleteSession':
                await this.handleDeleteSession(message);
                return true;
            case 'aiChatResetActiveSession':
                this.activeSession = undefined;
                this.panel.webview.postMessage({
                    command: 'aiChatSessionLedgerUpdated',
                    sessionLedger: this.getSerializedActiveSessionLedger()
                });
                return true;
            case 'aiChatCloseBrowser':
            case 'aiChatDisconnectRuntime':
                await this.handleDisconnectRuntime(message);
                return true;
            case 'aiChatOpenSessionUrl':
                await this.handleOpenSessionUrl(message);
                return true;
            case 'aiChatOpenDebugScreenshot':
                await this.handleOpenDebugScreenshot(message);
                return true;
            case 'aiChatOpenLink':
                await this.handleOpenLink(message);
                return true;
            case 'aiChatReadClipboardMultiPaste':
                await this.handleReadClipboardMultiPaste(message);
                return true;
            case 'aiChatAddMissingFilesToExport':
                await this.handleAddMissingFilesToExport(message);
                return true;
            default:
                return false;
        }
    }

    private getProfileDir(): string {
        return this.configService.getChromeProfileDir(this.context.globalStorageUri.fsPath);
    }

    private getDebugDir(): string {
        return path.join(this.context.globalStorageUri.fsPath, 'ai-chat-debug');
    }

    private postStatus(text: string): void {
        this.panel.webview.postMessage({ command: 'aiChatRunStatus', text });
    }

    private postTerminal(text: string, level: 'std' | 'debug' | 'info' | 'warn' | 'error' | 'success' = 'std'): void {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const timestamp = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
        this.panel.webview.postMessage({
            command: 'aiChatTerminalLog',
            text,
            level,
            timestamp
        });
    }

    private postProgress(
        step: number,
        total: number,
        label: string,
        detail = '',
        state: 'running' | 'done' | 'error' = 'running',
        screenshotPath?: string
    ): void {
        const resolvedScreenshot = String(screenshotPath || '').trim() || extractDebugScreenshotPath(detail);
        this.panel.webview.postMessage({
            command: 'aiChatProgress',
            progress: {
                step,
                total,
                label,
                detail,
                state,
                ...(resolvedScreenshot ? { screenshotPath: resolvedScreenshot } : {})
            }
        });
    }

    private resolveSkillId(raw: unknown): string {
        const candidate = String(raw || '').trim();
        if (!candidate) {
            throw new Error('AI Chat skill id cannot be empty.');
        }
        if (candidate.includes('..') || /[\\/]/.test(candidate)) {
            throw new Error(`Invalid AI Chat skill id: ${candidate}`);
        }
        return candidate;
    }

    private loadRequestedSkills(request: AiChatPromptRequest): AiChatSkillDefinition[] {
        const requestedIds = new Set<string>();
        if (Array.isArray(request.injectSkills)) {
            request.injectSkills.forEach((id) => {
                const clean = String(id || '').trim();
                if (clean) requestedIds.add(clean);
            });
        }
        if (Array.isArray(request.references?.extraSkillIds)) {
            request.references.extraSkillIds.forEach((id) => {
                const clean = String(id || '').trim();
                if (clean) requestedIds.add(clean);
            });
        }
        const validIds: string[] = [];
        for (const id of requestedIds) {
            if (this.aiConfigService.hasSkillFile(id)) {
                validIds.push(id);
            } else {
                this.postTerminal(`Skipping missing skill YAML "${id}" during prompt assembly.`, 'warn');
            }
        }
        return validIds.map((id) => this.aiConfigService.loadSkill(id));
    }

    private buildAssembledPrompt(request: AiChatPromptRequest, exchangeContextXml?: string): string {
        const injected = this.loadRequestedSkills(request);
        return assembleAiChatPrompt({
            contextText: request.contextText || '',
            expectedText: request.expectedText || '',
            outputText: request.outputText || '',
            injectedSkills: injected,
            ...(exchangeContextXml ? { exchangeContextXml } : {})
        });
    }

    private estimateTokens(text: string): number {
        const len = String(text || '').length;
        return len > 0 ? Math.max(1, Math.ceil(len / 4)) : 0;
    }

    private createIncidentId(): string {
        return `err_${crypto.randomBytes(2).toString('hex')}`;
    }

    private countResolvedReferenceFiles(refs?: AiChatPromptRequest['references']): number {
        if (!refs) return 0;
        let count = 0;
        if (refs.includeLatestExport) {
            count += this.resolveLatestExportInfo().files.filter((f) => f.exists && f.isFile).length;
        }
        (refs.externalFiles || []).forEach((f) => {
            const inspected = this.inspectExternalFile(f.path, f.source, f.label);
            if (inspected.exists && inspected.isFile) {
                count += 1;
            }
        });
        return count;
    }

    private buildTranscriptFromEntries(
        entries: AiChatHistoryEntry[]
    ): Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }> {
        const messages: Array<{ role: 'user' | 'assistant'; content: string; timestamp: number }> = [];
        for (const entry of entries) {
            const ts = Date.parse(entry.timestamp || '') || Date.now();
            const userText = (entry.assembledPrompt || entry.expectedText || '').trim();
            const assistantText = (entry.rawResponse || entry.patchText || '').trim();
            if (userText && assistantText) {
                messages.push({ role: 'user', content: userText, timestamp: ts });
                messages.push({ role: 'assistant', content: assistantText, timestamp: ts });
            }
        }
        return messages;
    }

    private buildProviderContext(
        headless: boolean,
        onStreamChunk?: (rawText: string) => void
    ): AiChatProviderContext {
        return {
            profileDir: this.getProfileDir(),
            headless,
            idleTimeoutMs: this.configService.getAiChatChromeIdleTimeoutMs(),
            debugDir: this.getDebugDir(),
            workspaceRoot: this.configService.getActiveWorkspaceRootPath() || this.configService.getWorkspaceRootPath(),
            onStatus: (text) => this.postStatus(text),
            onProgress: (ev) => this.postProgress(ev.step, ev.total, ev.label, ev.detail || '', ev.state || 'running'),
            onLog: (line, level) => {
                console.log(`[AI Chat] ${level || 'info'}: ${line}`);
                this.postTerminal(line, level || 'info');
            },
            ...(onStreamChunk ? { onStreamChunk } : {})
        };
    }

    public getProviderRegistry(): AiChatProviderRegistry {
        return this.providerRegistry;
    }

    private getRepoGitFreshnessInfo(): { headTimestampMs: number | null; recentCommitTimestampsMs: number[] } {
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        if (!wsPath) {
            return { headTimestampMs: null, recentCommitTimestampsMs: [] };
        }
        try {
            const raw = execFileSync('git', ['log', '-n', '50', '--format=%ct'], {
                cwd: wsPath,
                encoding: 'utf8',
                timeout: 1500,
                stdio: ['ignore', 'pipe', 'ignore']
            });
            const timestamps = raw
                .split(/\r?\n/)
                .map((s) => Number(s.trim()) * 1000)
                .filter((n) => Number.isFinite(n) && n > 0);
            return {
                headTimestampMs: timestamps[0] ?? null,
                recentCommitTimestampsMs: timestamps
            };
        } catch {
            return { headTimestampMs: null, recentCommitTimestampsMs: [] };
        }
    }

    private getSerializedActiveSessionLedger() {
        const key = this.activeSession?.sessionUrl || '';
        const entry = key ? this.sessionAttachmentLedger.get(key) : undefined;
        return serializeSessionAttachmentLedger(key, entry);
    }

    private async handleLoadConfig(notifyReload: boolean): Promise<void> {
        try {
            const bundle = this.aiConfigService.loadBundle();
            const currentRepo = this.configService.getRepoName();
            const repoGitInfo = this.getRepoGitFreshnessInfo();
            const latestExport = await this.resolveLatestExportInfoWithConfig(undefined, repoGitInfo.headTimestampMs);
            const recentHistory = await this.aiHistoryService.search({ repo: currentRepo, limit: 100 });
            const sessions = await this.listEnrichedSessions('', currentRepo);
            const activeSessionEntries = this.activeSession?.sessionKey
                ? await this.aiHistoryService.getEntriesForSession(this.activeSession.sessionKey)
                : [];
            const providerCapabilitiesByTarget = this.providerRegistry.getCapabilitiesByTarget(bundle.targetsDoc.targets);
            const activeTarget = bundle.targetsDoc.targets.find((t) => t.id === (this.activeSession?.targetId || bundle.targetsDoc.defaultTargetId))
                || bundle.targetsDoc.targets[0];
            const runtimeStatus = activeTarget
                ? await this.providerRegistry.getRuntimeStatusSafe(activeTarget)
                : undefined;
            this.postTerminal(
                `Loaded ${bundle.targetsDoc.targets.length} target(s) [${bundle.targetsDoc.targets.map((t) => `${t.id}:${t.category}`).join(', ')}] from ${bundle.paths.targetsConfigPath}`,
                'debug'
            );
            this.panel.webview.postMessage({
                command: 'aiChatConfigLoaded',
                bundle,
                daemonStatus: this.browserDaemon.getStatus(),
                providerCapabilitiesByTarget,
                runtimeStatus,
                revertHistoryId: this.lastPatchRevertible ? this.lastPatchHistoryId : '',
                currentRepo,
                repoGitInfo,
                latestExport,
                activeSession: this.activeSession || null,
                activeSessionEntries,
                sessionLedger: this.getSerializedActiveSessionLedger(),
                history: recentHistory,
                sessions
            });
            if (notifyReload) {
                vscode.window.showInformationMessage('AI Chat YAML configurations reloaded.');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to load AI Chat configuration: ${msg}`);
        }
    }

    private async handleProbeTarget(message: any): Promise<void> {
        const target = this.aiConfigService.getTargetById(String(message?.targetId || ''));
        if (!target) return;
        const capabilities = this.providerRegistry.getCapabilitiesForTarget(target);
        const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
        this.panel.webview.postMessage({
            command: 'aiChatTargetProbed',
            targetId: target.id,
            capabilities,
            runtimeStatus
        });
    }

    private async handleManageProviderSecret(message: any): Promise<void> {
        const target = this.aiConfigService.getTargetById(String(message?.targetId || ''));
        if (!target) return;
        const secretRef = target.secretRef || `${target.id}-api-key`;
        const outcome = await this.secretsService.promptConfigureSecret(secretRef, target.name);
        if (outcome === 'saved') {
            this.postStatus(`Saved encrypted API key for ${target.name}.`);
            vscode.window.showInformationMessage(`Saved API key for ${target.name} in VS Code SecretStorage.`);
        } else if (outcome === 'deleted') {
            this.postStatus(`Cleared stored API key for ${target.name}.`);
            vscode.window.showInformationMessage(`Cleared stored API key for ${target.name}.`);
        }
        const capabilities = this.providerRegistry.getCapabilitiesForTarget(target);
        const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
        this.panel.webview.postMessage({
            command: 'aiChatTargetProbed',
            targetId: target.id,
            capabilities,
            runtimeStatus
        });
    }

    private async handleSetDefaultModel(message: any): Promise<void> {
        try {
            const targetId = String(message?.targetId || '').trim();
            const modelId = String(message?.modelId || '').trim();
            const saved = await this.aiConfigService.setDefaultModel(targetId, modelId);
            const target = this.aiConfigService.getTargetById(saved.targetId);
            const targetLabel = target?.name || saved.targetId;
            await this.handleLoadConfig(false);
            const text = `Set default model for ${targetLabel} to "${saved.optionLabel}".`;
            this.postStatus(text);
            this.postTerminal(`${text} (${saved.activePath})`, 'success');
            vscode.window.showInformationMessage(text);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to set default model: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to set default model: ${msg}`);
        }
    }

    private async handleSetDefaultTarget(message: any): Promise<void> {
        try {
            const targetId = String(message?.targetId || '').trim();
            const saved = await this.aiConfigService.setDefaultTarget(targetId);
            await this.handleLoadConfig(false);
            const text = `Set default LLM target to "${saved.targetName}".`;
            this.postStatus(text);
            this.postTerminal(`${text} (${saved.activePath})`, 'success');
            vscode.window.showInformationMessage(text);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to set default target: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to set default target: ${msg}`);
        }
    }

    private async handleOpenConfigFile(message: any): Promise<void> {
        try {
            const kind = String(message.kind || '');
            let targetPath = '';
            if (
                kind === 'targets'
                || kind === 'models'
                || kind === 'notebooks'
                || kind === 'referenceKits'
                || kind === 'contexts'
                || kind === 'expecteds'
                || kind === 'outputs'
                || kind === 'validators'
            ) {
                targetPath = await this.aiConfigService.ensureWritableConfigFile(kind);
            } else if (kind === 'skill') {
                const skillId = this.resolveSkillId(message.skillId);
                targetPath = await this.aiConfigService.ensureWritableSkillFile(skillId);
            } else if (kind === 'history') {
                targetPath = this.aiHistoryService.getHistoryFilePath();
                if (!fs.existsSync(targetPath)) {
                    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
                    await fs.promises.writeFile(targetPath, '', 'utf8');
                }
            } else {
                throw new Error(`Unknown configuration file kind: ${kind}`);
            }

            const doc = await vscode.workspace.openTextDocument(targetPath);
            await vscode.window.showTextDocument(doc);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to open AI Chat file: ${msg}`);
        }
    }

    private async handleSavePresets(message: any): Promise<void> {
        try {
            const kind = message.kind === 'outputs' || message.kind === 'expecteds' ? message.kind : 'contexts';
            const doc = message.doc as AiChatPresetsDocument;
            await this.aiConfigService.savePresets(kind, doc);
            await this.handleLoadConfig(false);
            this.postTerminal(`Saved ${kind} YAML presets.`, 'success');
            vscode.window.showInformationMessage(`Saved AI Chat ${kind} YAML presets.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to save ${message.kind || 'presets'}: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to save presets: ${msg}`);
        }
    }

    private slugifyPresetId(raw: string, fallbackPrefix: string): string {
        const slug = String(raw || '')
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return slug || `${fallbackPrefix}-${Date.now()}`;
    }

    private async handleAddPreset(message: any): Promise<void> {
        try {
            const kind: 'contexts' | 'expecteds' | 'outputs' = message.kind === 'outputs' || message.kind === 'expecteds' ? message.kind : 'contexts';
            const label = String(message.label || '').trim();
            const content = String(message.content ?? '');
            const setDefault = Boolean(message.setDefault);
            if (!label) {
                vscode.window.showWarningMessage('Preset label is required.');
                return;
            }

            const id = this.slugifyPresetId(String(message.id || label), kind);
            const { doc } = this.aiConfigService.loadPresets(kind);
            if (doc.items.some((item) => item.id === id)) {
                vscode.window.showWarningMessage(`A preset with id "${id}" already exists in ${kind}.yaml.`);
                return;
            }

            const updated: AiChatPresetsDocument = {
                defaultId: setDefault ? id : (doc.defaultId || id),
                items: [...doc.items, { id, label, content }]
            };
            await this.aiConfigService.savePresets(kind, updated);
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatPresetSelected', kind, id });
            this.postTerminal(`Added ${kind} preset "${label}" (${id}).`, 'success');
            vscode.window.showInformationMessage(`Added "${label}" to ${kind}.yaml.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to add preset: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to add preset: ${msg}`);
        }
    }

    private async handleDeletePreset(message: any): Promise<void> {
        try {
            const kind: 'contexts' | 'expecteds' | 'outputs' = message.kind === 'outputs' || message.kind === 'expecteds' ? message.kind : 'contexts';
            const id = String(message.id || '').trim();
            const { doc } = this.aiConfigService.loadPresets(kind);
            const target = doc.items.find((item) => item.id === id);
            if (!target) {
                vscode.window.showWarningMessage(`Preset "${id}" not found in ${kind}.yaml.`);
                return;
            }
            if (doc.items.length <= 1) {
                vscode.window.showWarningMessage(`Cannot delete "${target.label}": at least one preset must remain in ${kind}.yaml.`);
                return;
            }

            const kindLabel = kind === 'outputs' ? 'output' : kind === 'expecteds' ? 'expected' : 'context';
            const confirm = await vscode.window.showWarningMessage(
                `Remove ${kindLabel} preset "${target.label}" (${target.id}) from ${kind}.yaml?`,
                { modal: true },
                'Remove'
            );
            if (confirm !== 'Remove') {
                return;
            }

            const remaining = doc.items.filter((item) => item.id !== id);
            const nextDefaultId = doc.defaultId === id ? remaining[0].id : doc.defaultId;
            await this.aiConfigService.savePresets(kind, { defaultId: nextDefaultId, items: remaining });
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatPresetSelected', kind, id: remaining[0].id });
            this.postTerminal(`Removed ${kindLabel} preset "${target.label}" (${target.id}).`, 'warn');
            vscode.window.showInformationMessage(`Removed "${target.label}" from ${kind}.yaml.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to remove preset: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to remove preset: ${msg}`);
        }
    }

    private async handleCopyText(message: any): Promise<void> {
        const text = String(message.text || '');
        const label = String(message.label || 'Content');
        if (!text.trim()) {
            vscode.window.showWarningMessage(`${label} is empty.`);
            return;
        }
        await vscode.env.clipboard.writeText(text);
        vscode.window.showInformationMessage(`${label} copied to clipboard.`);
    }

    private async handleReadClipboardMultiPaste(message: any): Promise<void> {
        try {
            const text = await vscode.env.clipboard.readText();
            const rawBlock = String(message?.targetBlock || '').trim().toLowerCase();
            const targetBlock = rawBlock === 'context' || rawBlock === 'output' ? rawBlock : 'expected';
            this.panel.webview.postMessage({
                command: 'aiChatMultiBlockPasteContent',
                text: String(text ?? ''),
                targetBlock,
                targetId: String(message?.targetId || ''),
                ...(typeof message?.selectionStart === 'number' ? { selectionStart: message.selectionStart } : {}),
                ...(typeof message?.selectionEnd === 'number' ? { selectionEnd: message.selectionEnd } : {})
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to read clipboard for multi-block paste: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to read clipboard: ${msg}`);
        }
    }

    private async handleDownloadText(message: any): Promise<void> {
        try {
            const text = String(message.text ?? '');
            const label = String(message.label || 'File');
            if (!text.trim()) {
                vscode.window.showWarningMessage(`${label} is empty.`);
                return;
            }
            const rawName = path.basename(String(message.filename || 'download.txt').trim())
                .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-');
            const safeName = rawName && rawName !== '.' && rawName !== '..' ? rawName : 'download.txt';
            const downloadsDir = path.join(os.homedir(), 'Downloads');
            await fs.promises.mkdir(downloadsDir, { recursive: true });

            const parsed = path.parse(safeName);
            let destPath = path.join(downloadsDir, safeName);
            let suffix = 1;
            while (fs.existsSync(destPath)) {
                destPath = path.join(downloadsDir, `${parsed.name}-${suffix}${parsed.ext}`);
                suffix++;
            }

            await fs.promises.writeFile(destPath, text, 'utf8');
            this.postTerminal(`Downloaded ${label} to ${destPath}`, 'success');
            void vscode.window.showInformationMessage(
                `Saved ${label} to ${destPath}`,
                'Open File',
                'Reveal in Folder'
            ).then(async (action) => {
                if (action === 'Open File') {
                    const doc = await vscode.workspace.openTextDocument(destPath);
                    await vscode.window.showTextDocument(doc, { preview: false });
                } else if (action === 'Reveal in Folder') {
                    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(destPath));
                }
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to download file: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to download file: ${msg}`);
        }
    }

    private async handleSaveSkill(message: any): Promise<void> {
        try {
            const skillId = this.resolveSkillId(message.skillId);
            const saved = await this.aiConfigService.saveSkill(skillId, {
                name: String(message.name || ''),
                description: String(message.description || ''),
                instructions: String(message.instructions || '')
            });
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatSkillSaved', skill: saved });
            vscode.window.showInformationMessage(`Saved skill "${saved.name}" to ${path.basename(saved.filePath)}.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to save skill YAML: ${msg}`);
        }
    }

    private async handleCopySkill(message: any): Promise<void> {
        try {
            const skillId = this.resolveSkillId(message.skillId);
            const skill = this.aiConfigService.loadSkill(skillId);
            const text = [
                `## Name`,
                skill.name,
                '',
                `## Description`,
                skill.description,
                '',
                `## Instructions`,
                skill.instructions
            ].join('\n');
            await vscode.env.clipboard.writeText(text);
            vscode.window.showInformationMessage(`Copied skill "${skill.name}" (name, description, instructions) to clipboard.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to copy skill: ${msg}`);
        }
    }

    private async handleSyncSkillFromTarget(message: any): Promise<void> {
        if (this.busy) {
            vscode.window.showWarningMessage('An AI Chat operation is already running.');
            return;
        }
        this.busy = true;
        try {
            const skillId = this.resolveSkillId(message.skillId);
            const target = this.aiConfigService.getTargetById(String(message.targetId || ''));
            if (!target) {
                throw new Error('No AI Chat target configured.');
            }
            const provider = this.providerRegistry.getForTarget(target);
            if (!provider.syncSkill) {
                vscode.window.showWarningMessage(`Skill sync is only supported for Web Chat targets (active: ${target.name}).`);
                return;
            }
            this.activeProvider = provider;
            const currentSkill = this.aiConfigService.loadSkill(skillId);
            const headless = typeof message.headless === 'boolean' ? message.headless : this.configService.getAiChatHeadless();

            this.postTerminal(`--- Skill Sync: ${currentSkill.name} (${target.name}) ---`, 'info');
            this.postProgress(1, 4, 'Chrome session', `Syncing ${currentSkill.name}`, 'running');
            this.postStatus(`Pulling "${currentSkill.name}" from ${target.name} Skills...`);
            const pulled = await provider.syncSkill(target, currentSkill, this.buildProviderContext(headless));

            const saved = await this.aiConfigService.saveSkill(skillId, {
                name: pulled.name,
                description: pulled.description,
                instructions: pulled.instructions
            });
            postTerminalLog(this.panel, `\n🤖 [AI Chat] Synced local YAML skill "${saved.name}" from ${pulled.sourceUrl}\n`);
            this.postTerminal(`Saved synced skill "${saved.name}" to ${saved.filePath}`, 'success');
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({
                command: 'aiChatSkillSynced',
                skill: saved,
                sourceUrl: pulled.sourceUrl,
                daemonStatus: this.browserDaemon.getStatus(),
                runtimeStatus: await this.providerRegistry.getRuntimeStatusSafe(target)
            });
            vscode.window.showInformationMessage(`Updated local skill "${saved.name}" from ${target.name}.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Skill sync failed: ${msg}`, 'error');
            this.postProgress(0, 4, 'Skill sync failed', msg, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error: msg, daemonStatus: this.browserDaemon.getStatus() });
            vscode.window.showErrorMessage(`Skill sync failed: ${msg}`);
        } finally {
            this.activeProvider = undefined;
            this.busy = false;
        }
    }

    private async handleFetchModelsFromTarget(message: any): Promise<void> {
        if (this.busy) {
            vscode.window.showWarningMessage('An AI Chat operation is already running.');
            return;
        }
        this.busy = true;
        try {
            const target = this.aiConfigService.getTargetById(String(message.targetId || ''));
            if (!target) {
                throw new Error('No AI Chat target configured.');
            }
            const provider = this.providerRegistry.getForTarget(target);
            this.activeProvider = provider;
            const existingModelsConfig = this.aiConfigService.getTargetModelsConfig(target.id);
            const headless = typeof message.headless === 'boolean' ? message.headless : this.configService.getAiChatHeadless();

            this.postTerminal(`--- Fetch Models: ${target.name} ---`, 'info');
            this.postProgress(1, 3, 'Discovering models', target.name, 'running');
            this.postStatus(`Fetching available models from ${target.name}...`);

            const pulled = await provider.discoverModels(
                target,
                existingModelsConfig,
                this.buildProviderContext(headless)
            );

            const preview = this.aiConfigService.buildProposedModelsYaml(pulled.targetModelsConfig);
            const session = await this.yamlDiffService.openSession({
                kind: 'models',
                targetId: target.id,
                targetName: target.name,
                filePath: preview.activePath,
                currentYaml: preview.currentYaml,
                proposedYaml: preview.proposedYaml,
                meta: {
                    detectedModels: pulled.detectedModels,
                    detectedLevels: pulled.detectedLevels,
                    optionCount: pulled.targetModelsConfig.options.length,
                    sourceUrl: pulled.sourceUrl
                }
            });

            const hasChanges = session.currentYaml.trimEnd() !== session.proposedYaml.trimEnd();
            const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
            const payload = {
                kind: 'models' as AiChatYamlSyncKind,
                fileName: session.fileName,
                targetId: target.id,
                targetName: target.name,
                filePath: preview.activePath,
                detectedModels: pulled.detectedModels,
                detectedLevels: pulled.detectedLevels,
                optionCount: pulled.targetModelsConfig.options.length,
                hasChanges,
                sourceUrl: pulled.sourceUrl,
                daemonStatus: this.browserDaemon.getStatus(),
                runtimeStatus
            };
            this.panel.webview.postMessage({ command: 'aiChatModelsSyncPreview', ...payload });
            this.panel.webview.postMessage({ command: 'aiChatYamlSyncPreview', ...payload });
            this.postStatus(`Opened VS Code Diff for ${pulled.targetModelsConfig.options.length} model option(s) from ${target.name}.`);
            void vscode.window.showInformationMessage(
                `Fetched ${pulled.targetModelsConfig.options.length} model option(s) from ${target.name}. Review/edit the right pane in VS Code Diff, then validate to update models.yaml.`,
                'Validate & Update models.yaml',
                'Discard'
            ).then(async (action) => {
                if (action === 'Validate & Update models.yaml') {
                    await this.handleSaveYamlDiff({}, 'models');
                } else if (action === 'Discard') {
                    await this.handleDiscardYamlSync('models');
                }
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Fetch models failed: ${msg}`, 'error');
            this.postProgress(0, 3, 'Fetch models failed', msg, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error: msg, daemonStatus: this.browserDaemon.getStatus() });
            vscode.window.showErrorMessage(`Fetch models failed: ${msg}`);
        } finally {
            this.activeProvider = undefined;
            this.busy = false;
        }
    }

    private async handleFetchNotebooksFromTarget(message: any): Promise<void> {
        if (this.busy) {
            vscode.window.showWarningMessage('An AI Chat operation is already running.');
            return;
        }
        this.busy = true;
        try {
            const target = this.aiConfigService.getTargetById(String(message.targetId || ''));
            if (!target) {
                throw new Error('No AI Chat target configured.');
            }
            const provider = this.providerRegistry.getForTarget(target);
            const capabilities = provider.getCapabilities(target);
            if (!capabilities.supportsNotebooks || !provider.discoverNotebooks) {
                vscode.window.showWarningMessage(`Notebooks are only supported when Google Gemini (Web Chat) is selected (active: ${target.name}).`);
                return;
            }
            this.activeProvider = provider;
            const headless = typeof message.headless === 'boolean' ? message.headless : this.configService.getAiChatHeadless();

            this.postTerminal(`--- Fetch Notebooks: ${target.name} ---`, 'info');
            this.postProgress(1, 3, 'Chrome session', `Fetching notebooks from ${target.name}`, 'running');
            this.postStatus(`Fetching available notebooks from ${target.name}...`);

            const pulled = await provider.discoverNotebooks(target, this.buildProviderContext(headless));

            await this.openNotebooksDiffReview({
                targetId: target.id,
                targetName: target.name,
                scrapedNotebooks: pulled.notebooks,
                sourceUrl: pulled.sourceUrl,
                ignoreCountsOnly: false
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Fetch notebooks failed: ${msg}`, 'error');
            this.postProgress(0, 3, 'Fetch notebooks failed', msg, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error: msg, daemonStatus: this.browserDaemon.getStatus() });
            vscode.window.showErrorMessage(`Fetch notebooks failed: ${msg}`);
        } finally {
            this.activeProvider = undefined;
            this.busy = false;
        }
    }

    private parseYamlSyncKind(raw: unknown): AiChatYamlSyncKind | undefined {
        if (raw === 'models' || raw === 'notebooks') {
            return raw;
        }
        return undefined;
    }

    protected async openNotebooksDiffReview(params: {
        targetId: string;
        targetName: string;
        scrapedNotebooks: AiChatNotebookItem[];
        sourceUrl?: string;
        ignoreCountsOnly?: boolean;
    }): Promise<void> {
        const preview = this.aiConfigService.buildProposedNotebooksYaml(
            params.targetId,
            params.scrapedNotebooks,
            { ignoreCountsOnly: Boolean(params.ignoreCountsOnly) }
        );
        const session = await this.yamlDiffService.openSession({
            kind: 'notebooks',
            targetId: params.targetId,
            targetName: params.targetName,
            filePath: preview.activePath,
            currentYaml: preview.currentYaml,
            proposedYaml: preview.proposedYaml,
            meta: {
                scrapedNotebooks: params.scrapedNotebooks,
                notebooksSummary: preview.summary,
                sourceUrl: params.sourceUrl
            }
        });
        const hasChanges = session.currentYaml.trimEnd() !== session.proposedYaml.trimEnd();
        this.panel.webview.postMessage({
            command: 'aiChatYamlSyncPreview',
            kind: 'notebooks',
            fileName: session.fileName,
            targetId: params.targetId,
            targetName: params.targetName,
            filePath: preview.activePath,
            notebooksSummary: preview.summary,
            hasChanges,
            sourceUrl: params.sourceUrl,
            daemonStatus: this.browserDaemon.getStatus()
        });
        this.postStatus(`Opened VS Code Diff for ${preview.summary.total} notebook(s) from ${params.targetName}.`);
        void vscode.window.showInformationMessage(
            `Fetched ${preview.summary.total} notebook(s) from ${params.targetName} (+${preview.summary.added} / -${preview.summary.removed} / ~${preview.summary.countsChanged} counts). Review/edit in VS Code Diff, then validate to update notebooks.yaml.`,
            'Validate & Update notebooks.yaml',
            'Discard'
        ).then(async (action) => {
            if (action === 'Validate & Update notebooks.yaml') {
                await this.handleSaveYamlDiff({}, 'notebooks');
            } else if (action === 'Discard') {
                await this.handleDiscardYamlSync('notebooks');
            }
        });
    }

    private async handleSaveYamlDiff(message: any, forcedKind?: AiChatYamlSyncKind): Promise<void> {
        const active = this.yamlDiffService.getActiveSession(forcedKind);
        const kind: AiChatYamlSyncKind = forcedKind || this.parseYamlSyncKind(message?.kind) || active?.kind || 'models';
        const fileName = this.yamlDiffService.getFileNameForKind(kind);
        try {
            const explicitYaml = typeof message?.yamlContent === 'string' ? message.yamlContent : '';
            const yamlContent = explicitYaml.trim()
                ? explicitYaml
                : await this.yamlDiffService.readLiveProposedYaml(kind);
            const saved = kind === 'notebooks'
                ? await this.aiConfigService.saveNotebooksYamlRaw(yamlContent)
                : await this.aiConfigService.saveModelsYamlRaw(yamlContent);
            await this.yamlDiffService.clearSession(kind);
            await this.handleLoadConfig(false);
            this.postTerminal(`Updated ${fileName} (${saved.activePath}).`, 'success');
            if (kind === 'models') {
                this.panel.webview.postMessage({
                    command: 'aiChatModelsSaved',
                    filePath: saved.activePath
                });
            }
            this.panel.webview.postMessage({
                command: 'aiChatYamlSyncSaved',
                kind,
                fileName,
                filePath: saved.activePath
            });
            vscode.window.showInformationMessage(`Updated AI Chat ${kind} configuration (${path.basename(saved.activePath)}).`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to update ${fileName}: ${msg}`, 'error');
            if (kind === 'models') {
                this.panel.webview.postMessage({ command: 'aiChatModelsSaveError', error: msg });
            }
            this.panel.webview.postMessage({ command: 'aiChatYamlSyncSaveError', kind, error: msg });
            vscode.window.showErrorMessage(`Failed to update ${fileName}: ${msg}`);
        }
    }

    private async handleOpenYamlDiff(kind?: AiChatYamlSyncKind): Promise<void> {
        const opened = await this.yamlDiffService.openDiffEditor(kind);
        if (!opened) {
            vscode.window.showWarningMessage(`No pending ${kind ? this.yamlDiffService.getFileNameForKind(kind) : 'YAML'} diff to open.`);
        }
    }

    private async handleResetYamlProposal(kind?: AiChatYamlSyncKind): Promise<void> {
        try {
            const session = await this.yamlDiffService.resetProposal(kind);
            this.postStatus(`Reset Proposed ${session.fileName} in VS Code Diff.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showWarningMessage(msg);
        }
    }

    private async handleDiscardYamlSync(kind?: AiChatYamlSyncKind): Promise<void> {
        const cleared = await this.yamlDiffService.clearSession(kind);
        const resolvedKind = cleared?.kind || kind || 'models';
        const fileName = cleared?.fileName || this.yamlDiffService.getFileNameForKind(resolvedKind);
        if (resolvedKind === 'models') {
            this.panel.webview.postMessage({ command: 'aiChatModelsDiscarded' });
        }
        this.panel.webview.postMessage({ command: 'aiChatYamlSyncDiscarded', kind: resolvedKind, fileName });
        this.postStatus(`Discarded pending ${fileName} update.`);
    }

    private async handleToggleNotebooksIgnoreCounts(message: any): Promise<void> {
        try {
            const session = this.yamlDiffService.getActiveSession('notebooks');
            if (!session || !session.meta?.scrapedNotebooks) {
                vscode.window.showWarningMessage('No pending notebooks.yaml sync session.');
                return;
            }
            const ignoreCountsOnly = Boolean(message?.ignoreCountsOnly);
            const rebuilt = this.aiConfigService.buildProposedNotebooksYaml(
                session.targetId,
                session.meta.scrapedNotebooks,
                { ignoreCountsOnly }
            );
            const updated = await this.yamlDiffService.updateProposedYaml(
                rebuilt.proposedYaml,
                { notebooksSummary: rebuilt.summary },
                'notebooks'
            );
            const hasChanges = updated.currentYaml.trimEnd() !== updated.proposedYaml.trimEnd();
            this.panel.webview.postMessage({
                command: 'aiChatYamlSyncPreview',
                kind: 'notebooks',
                fileName: updated.fileName,
                targetId: updated.targetId,
                targetName: updated.targetName,
                filePath: updated.filePath,
                notebooksSummary: rebuilt.summary,
                hasChanges,
                sourceUrl: updated.meta?.sourceUrl,
                daemonStatus: this.browserDaemon.getStatus()
            });
            this.postStatus(ignoreCountsOnly
                ? 'Updated notebooks.yaml diff (ignoring count-only changes).'
                : 'Updated notebooks.yaml diff (including source counts).'
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to update notebooks.yaml diff: ${msg}`);
        }
    }

    private async handleYamlSyncArtifact(
        artifactKind: 'diff' | 'proposed',
        mode: 'copy' | 'download',
        syncKind?: AiChatYamlSyncKind
    ): Promise<void> {
        try {
            const artifact = await this.yamlDiffService.buildArtifact(artifactKind, syncKind);
            if (mode === 'copy') {
                await this.handleCopyText({ text: artifact.text, label: artifact.label });
            } else {
                await this.handleDownloadText({ text: artifact.text, filename: artifact.filename, label: artifact.label });
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to export YAML ${artifactKind}: ${msg}`);
        }
    }

    private postPromptHistory(): void {
        this.panel.webview.postMessage({ command: 'aiChatPromptHistory', promptHistory: this.aiConfigService.loadPromptHistories() });
    }

    // History is a convenience: failing to write it must never block a send.
    private recordPromptHistory(request: AiChatPromptRequest): void {
        try {
            this.aiConfigService.addPromptHistory('contexts', request.contextText);
            this.aiConfigService.addPromptHistory('expecteds', request.expectedText);
            this.aiConfigService.addPromptHistory('outputs', request.outputText);
            this.postPromptHistory();
        } catch (err: unknown) {
            this.postTerminal(`Prompt history not saved: ${err instanceof Error ? err.message : String(err)}`, 'warn');
        }
    }

    private async handleCopyPrompt(message: any): Promise<void> {
        try {
            const request = (message.request || {}) as AiChatPromptRequest;
            const target = this.aiConfigService.getTargetById(request.targetId);
            const targetModelsConfig = target ? this.aiConfigService.getTargetModelsConfig(target.id) : undefined;
            const selectedModelOption = targetModelsConfig?.options.find((o) => o.id === request.modelId)
                || targetModelsConfig?.options.find((o) => o.id === targetModelsConfig.defaultOptionId);
            const effectiveSessionUrl = request.sessionUrl?.trim() || this.activeSession?.sessionUrl || target?.baseUrl || '';
            const effectiveSessionName = request.sessionName?.trim() || this.activeSession?.sessionName || 'Clipboard Prompt';
            const reqSessionKey = (!request.newSession || this.activeSession?.isForked)
                ? (this.activeSession?.sessionKey || buildAiChatSessionKey(target?.id || request.targetId || 'google-gemini', effectiveSessionUrl, effectiveSessionName))
                : '';
            const priorEntries = reqSessionKey
                ? await this.aiHistoryService.getEntriesForSession(reqSessionKey)
                : [];
            const exchangeMode: AiChatExchangeContextMode = request.exchangeContextMode === 'full' ? 'full' : 'compact';
            const exchangeBuild = (request.includeExchangeContext && priorEntries.length > 0)
                ? buildExchangeContextXml(priorEntries, {
                    mode: exchangeMode,
                    sourceSession: effectiveSessionName,
                    forkedFromTurn: this.activeSession?.forkPointTurn,
                    excludeDisliked: true
                })
                : { xml: '', includedCount: 0, excludedDislikedCount: 0 };

            const injectedSkills = this.loadRequestedSkills(request);
            const coreOnlyPrompt = assembleAiChatPrompt({
                contextText: request.contextText || '',
                expectedText: request.expectedText || '',
                outputText: request.outputText || ''
            });
            const assembledPrompt = assembleAiChatPrompt({
                contextText: request.contextText || '',
                expectedText: request.expectedText || '',
                outputText: request.outputText || '',
                injectedSkills,
                ...(exchangeBuild.xml ? { exchangeContextXml: exchangeBuild.xml } : {})
            });
            if (!assembledPrompt.trim()) {
                vscode.window.showWarningMessage('Prompt is empty. Fill at least one block before copying.');
                return;
            }
            await vscode.env.clipboard.writeText(assembledPrompt);
            this.recordPromptHistory(request);

            const estimatedPromptTokens = this.estimateTokens(assembledPrompt);
            const estimatedBasePromptTokens = this.estimateTokens(coreOnlyPrompt);
            const estimatedExchangeContextTokens = this.estimateTokens(exchangeBuild.xml);
            const estimatedSkillsTokens = Math.max(0, estimatedPromptTokens - estimatedBasePromptTokens - estimatedExchangeContextTokens);
            const capabilities = target ? this.providerRegistry.getCapabilitiesForTarget(target) : undefined;
            const attachedNotebookCount = capabilities?.supportsNotebooks && Array.isArray(request.references?.notebookIds)
                ? request.references!.notebookIds.length
                : 0;
            const attachedFileCount = this.countResolvedReferenceFiles(request.references);
            const repo = this.configService.getRepoName();
            const entry = await this.aiHistoryService.append({
                repo,
                targetId: target?.id || request.targetId || 'google-gemini',
                targetName: target?.name || 'Google Gemini',
                transport: target?.transport,
                modelId: selectedModelOption?.id,
                modelLabel: selectedModelOption?.label,
                sessionName: effectiveSessionName,
                sessionUrl: effectiveSessionUrl,
                isNewSession: Boolean(request.newSession),
                executionMode: 'clipboard',
                contextPresetId: request.contextPresetId || '',
                contextText: request.contextText || '',
                expectedPresetId: request.expectedPresetId || '',
                expectedText: request.expectedText || '',
                outputPresetId: request.outputPresetId || '',
                outputText: request.outputText || '',
                assembledPrompt,
                rawResponse: '',
                patchText: '',
                commitMessage: '',
                references: request.references,
                status: 'copied',
                turnNumber: priorEntries.length + 1,
                attachedFileCount,
                attachedNotebookCount,
                attachedSkillCount: injectedSkills.length,
                includedExchangeCount: exchangeBuild.includedCount,
                usage: {
                    estimatedPromptTokens,
                    estimatedBasePromptTokens,
                    estimatedSkillsTokens,
                    estimatedExchangeContextTokens,
                    estimatedFilesTokens: 0,
                    isEstimated: true
                },
                ...(this.activeSession?.isForked ? { isForked: true } : {}),
                ...(this.activeSession?.parentSessionKey ? { parentSessionKey: this.activeSession.parentSessionKey } : {}),
                ...(typeof this.activeSession?.forkPointTurn === 'number' ? { forkPointTurn: this.activeSession.forkPointTurn } : {})
            });

            this.panel.webview.postMessage({
                command: 'aiChatPromptCopied',
                historyEntry: entry,
                assembledPrompt,
                includedExchangeCount: exchangeBuild.includedCount,
                excludedDislikedCount: exchangeBuild.excludedDislikedCount
            });
            this.panel.webview.postMessage({
                command: 'aiChatSessionsUpdated',
                sessions: await this.listEnrichedSessions()
            });
            vscode.window.showInformationMessage('Prompt copied to clipboard and saved to AI Chat history.');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to copy prompt: ${msg}`);
        }
    }

    private async handleRunPrompt(message: any): Promise<void> {
        if (this.busy) {
            vscode.window.showWarningMessage('An AI Chat operation is already running.');
            return;
        }
        this.busy = true;
        const request = (message.request || {}) as AiChatPromptRequest;

        const target = this.aiConfigService.getTargetById(request.targetId);
        if (!target) {
            this.busy = false;
            const error = 'No AI Chat target configured in targets.yaml.';
            this.panel.webview.postMessage({ command: 'aiChatRunError', error });
            vscode.window.showErrorMessage(error);
            return;
        }

        let provider: IAiChatProvider;
        try {
            provider = this.providerRegistry.getForTarget(target);
        } catch (err: unknown) {
            this.busy = false;
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(msg);
            this.panel.webview.postMessage({ command: 'aiChatRunError', error: msg, daemonStatus: this.browserDaemon.getStatus() });
            return;
        }
        const capabilities = provider.getCapabilities(target);
        const targetModelsConfig = this.aiConfigService.getTargetModelsConfig(target.id);
        const selectedModelOption = targetModelsConfig?.options.find((o) => o.id === request.modelId)
            || targetModelsConfig?.options.find((o) => o.id === targetModelsConfig.defaultOptionId);
        const executionMode = capabilities.category === 'sdk' ? 'sdk' : (capabilities.category === 'local' ? 'local' : 'playwright');

        const headless = typeof request.headless === 'boolean' ? request.headless : this.configService.getAiChatHeadless();
        const isNewSession = Boolean(request.newSession);
        const reuseActive = !isNewSession && this.activeSession?.targetId === target.id && Boolean(this.activeSession?.sessionUrl);
        const candidateUrl = String(request.sessionUrl || (reuseActive ? this.activeSession!.sessionUrl : '')).trim();
        const isForkPlaceholder = !isNewSession && /^fork:\/\//i.test(candidateUrl);
        const oldForkUrl = isForkPlaceholder ? candidateUrl : '';
        const needsFreshRemoteOrSdk = isNewSession || (isForkPlaceholder && capabilities.sessionMemory !== 'client-replay');

        let sessionKey = '';
        if (capabilities.sessionMemory === 'remote-tab') {
            sessionKey = needsFreshRemoteOrSdk ? `${target.id}:new:${Date.now()}` : (candidateUrl || `${target.id}:active`);
        } else if (capabilities.sessionMemory === 'sdk-managed') {
            sessionKey = needsFreshRemoteOrSdk ? `${target.id}:sdk:${Date.now()}` : (reuseActive ? this.activeSession!.sessionUrl : `${target.id}:${Date.now()}`);
        } else {
            sessionKey = reuseActive ? this.activeSession!.sessionUrl : `${target.id}:${Date.now()}`;
            if (isNewSession && this.activeSession?.targetId === target.id && this.activeSession.sessionUrl) {
                this.sessionTranscriptService.clearSession(this.activeSession.sessionUrl);
            }
        }

        const lookupSessionKey = !isNewSession
            ? (reuseActive && this.activeSession?.sessionKey
                ? this.activeSession.sessionKey
                : buildAiChatSessionKey(target.id, candidateUrl, request.sessionName))
            : '';
        const priorEntries = lookupSessionKey
            ? await this.aiHistoryService.getEntriesForSession(lookupSessionKey)
            : [];
        const shouldAutoInjectExchange = Boolean(oldForkUrl) && capabilities.sessionMemory !== 'client-replay';
        const shouldInjectExchange = (
            shouldAutoInjectExchange
            || (Boolean(request.includeExchangeContext) && capabilities.sessionMemory !== 'client-replay')
        ) && priorEntries.length > 0;
        const exchangeMode: AiChatExchangeContextMode = request.exchangeContextMode === 'full' ? 'full' : 'compact';
        const exchangeBuild = shouldInjectExchange
            ? buildExchangeContextXml(priorEntries, {
                mode: exchangeMode,
                sourceSession: request.sessionName?.trim() || this.activeSession?.sessionName,
                forkedFromTurn: this.activeSession?.forkPointTurn,
                excludeDisliked: true
            })
            : { xml: '', includedCount: 0, excludedDislikedCount: 0 };

        const effectiveRequest: AiChatPromptRequest = {
            ...request,
            newSession: needsFreshRemoteOrSdk,
            sessionUrl: capabilities.sessionMemory === 'remote-tab'
                ? (needsFreshRemoteOrSdk ? undefined : (candidateUrl || undefined))
                : sessionKey
        };

        const reqTimeoutSec = Number(request.responseTimeoutSeconds);
        const effectiveTimeoutSec = Number.isFinite(reqTimeoutSec) && reqTimeoutSec >= 5
            ? Math.min(600, Math.round(reqTimeoutSec))
            : this.configService.getAiChatResponseTimeoutSeconds();

        const refs = request.references;
        const attachPolicy = refs?.attachPolicy || 'new-session-or-changed';
        const prevLedger = needsFreshRemoteOrSdk ? undefined : this.sessionAttachmentLedger.get(sessionKey);

        const targetNotebooksCfg = this.aiConfigService.getTargetNotebooksConfig(target.id);
        const notebookById = new Map((targetNotebooksCfg?.notebooks || []).map((nb) => [nb.id, nb]));
        const selectedNotebookIds = capabilities.supportsNotebooks && Array.isArray(refs?.notebookIds) ? refs.notebookIds : [];
        if (!capabilities.supportsNotebooks && Array.isArray(refs?.notebookIds) && refs.notebookIds.length > 0) {
            this.postTerminal(
                `Ignoring ${refs.notebookIds.length} Notebook reference(s) for ${target.name} (Notebooks are only enabled for Google Gemini in Web Chat; attach External Files or Latest Export instead).`,
                'warn'
            );
        }
        const candidateFiles: AttachableFileCandidate[] = [];
        if (refs?.includeLatestExport) {
            const exportInfo = this.resolveLatestExportInfo();
            exportInfo.files.forEach((f) => {
                if (f.exists && f.isFile) {
                    candidateFiles.push({ path: f.path, sizeBytes: f.sizeBytes, mtimeMs: f.mtimeMs });
                }
            });
        }
        (refs?.externalFiles || []).forEach((f) => {
            // rag-mcp references are sent as redacted index text, never uploaded or read from disk
            if (f.source === 'rag-mcp') {
                return;
            }
            const inspected = this.inspectExternalFile(f.path, f.source, f.label);
            if (inspected.exists && inspected.isFile) {
                candidateFiles.push({
                    path: inspected.path,
                    sizeBytes: inspected.sizeBytes,
                    mtimeMs: inspected.mtimeMs
                });
            }
        });

        const delta = computeSessionAttachmentDelta({
            isNewSession: needsFreshRemoteOrSdk,
            attachPolicy,
            previousLedger: prevLedger,
            selectedNotebookIds,
            candidateFiles,
            reattachedFilePaths: Array.isArray(request.reattachedFilePaths)
                ? request.reattachedFilePaths.filter((p): p is string => typeof p === 'string')
                : []
        });
        const notebooksToAttach: AiChatNotebookItem[] = delta.notebooksToAttach
            .map((nbId) => notebookById.get(nbId))
            .filter((nb): nb is AiChatNotebookItem => Boolean(nb));
        const clipboardImagePaths = target.transport === 'vscode-lm' || target.transport === 'ollama'
            ? [...new Set((refs?.externalFiles || []).filter((file) => file.source === 'clipboard').map((file) => file.path))]
            : [];
        const clipboardImagePathSet = new Set(clipboardImagePaths);
        const filesToAttach = delta.filesToAttach.filter((filePath) => !clipboardImagePathSet.has(filePath));

        const requestedSkills = this.loadRequestedSkills(request);
        const reattachedSkillIds = new Set([...(request.reattachedSkillIds || []), ...(request.injectSkills || [])]);
        const selectedSkillIds = new Set([...(refs?.extraSkillIds || []), ...(request.injectSkills || [])]);
        const unavailableSkills = [...reattachedSkillIds].filter((id) =>
            selectedSkillIds.has(id) && !requestedSkills.some((skill) => skill.id === id));
        if (unavailableSkills.length) {
            const error = `Cannot re-attach missing skill YAML: ${unavailableSkills.join(', ')}`;
            this.busy = false;
            this.postTerminal(error, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error });
            void vscode.window.showErrorMessage(error);
            return;
        }
        const skillFingerprints = new Map(requestedSkills.map((skill) => [
            skill.id,
            crypto.createHash('sha256').update(JSON.stringify([skill.name, skill.description, skill.instructions])).digest('hex')
        ]));
        const injectedSkills = requestedSkills.filter((skill) =>
            needsFreshRemoteOrSdk || attachPolicy === 'always' || reattachedSkillIds.has(skill.id)
            || prevLedger?.skills?.get(skill.id)?.fingerprint !== skillFingerprints.get(skill.id));
        const ragEnvelope = await this.buildRagEnvelope(refs);
        const requiredFixFiles = Array.isArray(request.requiredFixFiles) ? request.requiredFixFiles.filter((p): p is string => typeof p === 'string') : [];
        const reattachedPaths = new Set(Array.isArray(request.reattachedFilePaths) ? request.reattachedFilePaths : []);
        const requiredReattachments = (refs?.externalFiles || [])
            .filter((file) => reattachedPaths.has(file.path) && file.source !== 'rag-mcp' && !clipboardImagePathSet.has(file.path))
            .map((file) => file.path);
        const hasReattachments = (refs?.externalFiles || []).some((file) => reattachedPaths.has(file.path));
        const workspaceRoot = this.configService.getActiveWorkspaceRootPath() || this.configService.getWorkspaceRootPath();
        const injection = this.referenceInjectionService.prepare({
            mode: capabilities.referenceInjection,
            contextText: [request.contextText || '', hasReattachments
                ? 'For files provided again in this turn, use the latest content instead of earlier copies of the same files.'
                : '', injectedSkills.some((skill) => prevLedger?.skills?.has(skill.id))
                    ? 'For skills provided again in this turn, use the latest instructions instead of earlier versions of the same skills.'
                    : ''].filter(Boolean).join('\n\n'),
            expectedText: request.expectedText || '',
            outputText: request.outputText || '',
            injectedSkills,
            filesToAttach,
            requiredFiles: [...requiredFixFiles, ...requiredReattachments],
            notebooksToAttach,
            workspaceRoot,
            maxContextTokens: selectedModelOption?.maxInputTokens || target.defaultContextLength,
            exchangeContextXml: [exchangeBuild.xml, ragEnvelope].filter(Boolean).join('\n')
        });
        const assembledPrompt = injection.assembledPrompt;
        if (!assembledPrompt.trim()) {
            this.busy = false;
            const error = 'Prompt is empty. Fill at least one block before sending.';
            this.panel.webview.postMessage({ command: 'aiChatRunError', error });
            vscode.window.showWarningMessage(error);
            return;
        }
        for (const skipped of injection.injectedReferences.skippedFiles) {
            this.postTerminal(`Skipped reference "${skipped.path}": ${skipped.reason}`, 'warn');
        }
        const unavailableFixFiles = requiredFixFiles.filter((filePath) =>
            !filesToAttach.includes(filePath) || injection.injectedReferences.skippedFiles.some((skipped) =>
                path.resolve(workspaceRoot, skipped.path) === path.resolve(filePath)));
        if (unavailableFixFiles.length) {
            const error = `Fix in Chat cannot send all required files. Check file access and model context limits: ${unavailableFixFiles.join(', ')}`;
            this.busy = false;
            this.postTerminal(error, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error });
            void vscode.window.showErrorMessage(error);
            return;
        }
        const unavailableReattachments = requiredReattachments.filter((filePath) =>
            !filesToAttach.includes(filePath) || injection.injectedReferences.skippedFiles.some((skipped) =>
                path.resolve(workspaceRoot, skipped.path) === path.resolve(filePath)));
        if (unavailableReattachments.length) {
            const error = `Cannot reattach all requested files. Check file access and model context limits: ${unavailableReattachments.join(', ')}`;
            this.busy = false;
            this.postTerminal(error, 'error');
            this.panel.webview.postMessage({ command: 'aiChatRunError', error });
            void vscode.window.showErrorMessage(error);
            return;
        }

        const initialTurnNumber = isNewSession ? 1 : (priorEntries.length + 1);
        const isForkedFlag = Boolean(oldForkUrl || this.activeSession?.isForked || request.isForkedSession);
        const initialUsage: AiChatTokenUsageBreakdown = {
            estimatedPromptTokens: injection.tokenBreakdown?.estimatedPromptTokens ?? injection.injectedReferences.estimatedTokens,
            estimatedBasePromptTokens: injection.tokenBreakdown?.estimatedBasePromptTokens,
            estimatedSkillsTokens: injection.tokenBreakdown?.estimatedSkillsTokens,
            estimatedExchangeContextTokens: injection.tokenBreakdown?.estimatedExchangeContextTokens,
            estimatedFilesTokens: injection.tokenBreakdown?.estimatedFilesTokens,
            isEstimated: true
        };

        this.recordPromptHistory(request);
        const repo = this.configService.getRepoName();
        const historyEntry = await this.aiHistoryService.append({
            repo,
            targetId: target.id,
            targetName: target.name,
            transport: target.transport,
            modelId: selectedModelOption?.id,
            modelLabel: selectedModelOption?.label,
            sessionName: request.sessionName?.trim() || (request.newSession ? 'New Session' : (this.activeSession?.sessionName || target.name)),
            sessionUrl: oldForkUrl || (isNewSession ? (target.newChatUrl || target.baseUrl) : (request.sessionUrl || this.activeSession?.sessionUrl || target.baseUrl)),
            isNewSession: Boolean(request.newSession),
            executionMode,
            contextPresetId: request.contextPresetId || '',
            contextText: request.contextText || '',
            expectedPresetId: request.expectedPresetId || '',
            expectedText: request.expectedText || '',
            outputPresetId: request.outputPresetId || '',
            outputText: request.outputText || '',
            assembledPrompt,
            rawResponse: '',
            patchText: '',
            commitMessage: '',
            references: request.references,
            status: 'sent',
            turnNumber: initialTurnNumber,
            attachedFileCount: candidateFiles.length,
            uploadedDeltaFileCount: filesToAttach.length,
            attachedNotebookCount: selectedNotebookIds.length,
            attachedSkillCount: injectedSkills.length,
            includedExchangeCount: exchangeBuild.includedCount,
            usage: initialUsage,
            ...(isForkedFlag ? { isForked: true } : {}),
            ...(this.activeSession?.parentSessionKey ? { parentSessionKey: this.activeSession.parentSessionKey } : {}),
            ...(typeof this.activeSession?.forkPointTurn === 'number' ? { forkPointTurn: this.activeSession.forkPointTurn } : {})
        });

        this.panel.webview.postMessage({
            command: 'aiChatRunStarted',
            historyEntry
        });

        const runStartedAt = Date.now();
        try {
            this.activeProvider = provider;
            const priorTranscript = capabilities.sessionMemory === 'client-replay' && !isNewSession
                ? this.sessionTranscriptService.getMessages(sessionKey)
                : [];

            const modelInfo = selectedModelOption ? `, model=${selectedModelOption.label}` : '';
            const exchangeNote = exchangeBuild.includedCount > 0 ? `, exchange-context=${exchangeBuild.includedCount}` : '';
            this.postTerminal(`--- Prompt Run: ${target.name} [${target.transport}] (${needsFreshRemoteOrSdk ? (oldForkUrl ? 'Fork Boot' : 'New Session') : 'Reuse Session'}${modelInfo}${exchangeNote}, timeout=${effectiveTimeoutSec}s) ---`, 'info');
            this.postProgress(1, 5, 'Preparing request', target.name, 'running');

            const result = await this.sessionTranscriptService.withSessionLock(sessionKey, async () =>
                provider.sendPrompt(target, effectiveRequest, {
                    sessionId: sessionKey,
                    assembledPrompt: injection.assembledPrompt,
                    userTurnContent: injection.userTurnContent,
                    systemInstructions: injection.systemInstructions,
                    priorTranscript,
                    injectedReferences: injection.injectedReferences,
                    clipboardImages: await Promise.all(clipboardImagePaths.map(async (filePath) => {
                        const dataUrl = await readClipboardImage(this.context.globalStorageUri.fsPath, filePath);
                        return Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64');
                    })),
                    targetModelsConfig,
                    selectedModelOption,
                    responseTimeoutMs: effectiveTimeoutSec * 1000
                }, this.buildProviderContext(headless, (rawText) => {
                    this.panel.webview.postMessage({
                        command: 'aiChatStreamChunk',
                        rawText
                    });
                }))
            );

            let finalTurnCount = result.turnCount;
            if (capabilities.sessionMemory === 'client-replay') {
                finalTurnCount =                 this.sessionTranscriptService.appendTurn(
                    result.sessionUrl || sessionKey,
                    [injection.systemInstructions, injection.userTurnContent].filter(Boolean).join('\n\n'),
                    result.rawResponse
                );
            } else if (oldForkUrl) {
                finalTurnCount = Math.max(result.turnCount, priorEntries.length + 1);
            } else {
                finalTurnCount = Math.max(result.turnCount, initialTurnNumber);
            }

            const activeKey = result.sessionUrl || sessionKey;
            const reboundFromUrl = oldForkUrl && activeKey && activeKey !== oldForkUrl ? oldForkUrl : '';
            if (reboundFromUrl) {
                await this.aiHistoryService.rebindSessionUrl(reboundFromUrl, activeKey, result.targetId);
                this.sessionTranscriptService.clearSession(reboundFromUrl);
                this.sessionAttachmentLedger.delete(reboundFromUrl);
            }
            const preservedParentKey = this.activeSession?.parentSessionKey;
            const preservedForkPoint = this.activeSession?.forkPointTurn;
            this.activeSession = {
                targetId: result.targetId,
                sessionUrl: activeKey,
                sessionName: result.sessionName,
                turnCount: finalTurnCount,
                sessionKey: buildAiChatSessionKey(result.targetId, activeKey, result.sessionName),
                ...(isForkedFlag ? { isForked: true } : {}),
                ...(preservedParentKey ? { parentSessionKey: preservedParentKey } : {}),
                ...(typeof preservedForkPoint === 'number' ? { forkPointTurn: preservedForkPoint } : {})
            };

            const nextNotebooks = new Map<string, number>(prevLedger?.notebooks || []);
            notebooksToAttach.forEach((nb) => nextNotebooks.set(nb.id, finalTurnCount));
            const nextFiles = new Map<string, { fingerprint: string; turn: number }>(prevLedger?.files || []);
            filesToAttach.forEach((p) => {
                nextFiles.set(p, { fingerprint: delta.fileFingerprints.get(p) || p, turn: finalTurnCount });
            });
            const nextSkills = new Map(prevLedger?.skills || []);
            const skillAttachments: NonNullable<AiChatHistoryEntry['skillAttachments']> = Object.create(null);
            injectedSkills.forEach((skill) => {
                const info = { fingerprint: skillFingerprints.get(skill.id)!, turn: finalTurnCount, modifiedAt: skill.modifiedAt };
                nextSkills.set(skill.id, info);
                skillAttachments[skill.id] = info;
            });
            const nextLedgerEntry: SessionAttachmentLedgerEntry = {
                notebooks: nextNotebooks,
                files: nextFiles,
                skills: nextSkills
            };
            this.sessionAttachmentLedger.set(activeKey, nextLedgerEntry);

            const estimatedResponseTokens = this.estimateTokens(result.rawResponse);
            const hasExactPrompt = typeof result.usage?.promptTokens === 'number' && result.usage.promptTokens > 0;
            const hasExactCompletion = typeof result.usage?.completionTokens === 'number' && result.usage.completionTokens > 0;
            const finalUsage: AiChatTokenUsageBreakdown = {
                ...initialUsage,
                ...(hasExactPrompt ? { promptTokens: result.usage!.promptTokens } : {}),
                ...(hasExactCompletion ? { completionTokens: result.usage!.completionTokens } : {}),
                ...(typeof result.usage?.totalTokens === 'number' && result.usage.totalTokens > 0 ? { totalTokens: result.usage.totalTokens } : {}),
                estimatedResponseTokens,
                isEstimated: !(hasExactPrompt || hasExactCompletion)
            };
            const updated = await this.aiHistoryService.update(historyEntry.id, {
                sessionName: result.sessionName,
                sessionUrl: activeKey,
                modelId: result.modelId || selectedModelOption?.id,
                modelLabel: result.modelLabel || selectedModelOption?.label,
                rawResponse: result.rawResponse,
                patchText: result.parsed.patchText,
                commitMessage: result.parsed.commitMessage,
                status: 'received',
                turnNumber: finalTurnCount,
                durationMs: result.durationMs,
                skillAttachments,
                usage: finalUsage
            });

            postTerminalLog(
                this.panel,
                `\n🤖 [AI Chat] Response received from ${result.targetName} (${(result.durationMs / 1000).toFixed(1)}s, turn ${finalTurnCount}, kind=${result.parsed.responseKind}).\n`
            );
            const usageInfo = result.usage?.totalTokens ? `, tokens=${result.usage.totalTokens}` : '';
            this.postTerminal(
                `Completed in ${(result.durationMs / 1000).toFixed(1)}s (turn ${finalTurnCount}, kind=${result.parsed.responseKind}, files=${result.parsed.affectedFiles.length}${usageInfo}).`,
                'success'
            );

            const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
            this.panel.webview.postMessage({
                command: 'aiChatRunResult',
                result: { ...result, turnCount: finalTurnCount },
                historyEntry: updated || historyEntry,
                activeSession: this.activeSession,
                ...(reboundFromUrl ? { reboundFromUrl } : {}),
                sessionLedger: serializeSessionAttachmentLedger(activeKey, nextLedgerEntry),
                daemonStatus: this.browserDaemon.getStatus(),
                runtimeStatus
            });
            this.panel.webview.postMessage({
                command: 'aiChatSessionsUpdated',
                sessions: await this.listEnrichedSessions()
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const elapsedMs = Math.max(0, Date.now() - runStartedAt);
            const errorInfo = classifyAiChatError({
                message: msg,
                detail: err instanceof Error ? (err.stack || err.message) : msg,
                stage: 'send',
                incidentId: this.createIncidentId()
            });
            const isCancelled = errorInfo.category === 'provider-cancelled';
            const nextStatus = isCancelled ? 'cancelled' : 'error';
            if (!isCancelled) {
                await vscode.env.clipboard.writeText(assembledPrompt).then(undefined, () => {});
            }
            const updatedErr = await this.aiHistoryService.appendError(historyEntry.id, errorInfo, {
                status: nextStatus,
                durationMs: elapsedMs
            });
            const logPrefix = isCancelled ? 'cancelled' : 'failed';
            postTerminalLog(this.panel, `\n${isCancelled ? '⚠️' : '❌'} [AI Chat] ${target.name} execution ${logPrefix} [${errorInfo.id} | ${errorInfo.incidentId}]: ${errorInfo.message}\n`);
            this.postTerminal(`${target.name} execution ${logPrefix} [${errorInfo.id} | ${errorInfo.incidentId}]: ${errorInfo.message}`, isCancelled ? 'warn' : 'error');
            this.postProgress(0, 5, isCancelled ? `${target.name} cancelled` : `${target.name} failed`, errorInfo.message, 'error', errorInfo.screenshotPath);
            if (errorInfo.screenshotPath) {
                const shotPath = errorInfo.screenshotPath;
                const notify = isCancelled ? vscode.window.showWarningMessage : vscode.window.showErrorMessage;
                void notify(
                    `${target.name} ${logPrefix} [${errorInfo.id}]: ${errorInfo.message}`,
                    'Open Screenshot'
                ).then(async (action) => {
                    if (action === 'Open Screenshot') {
                        await this.handleOpenDebugScreenshot({ path: shotPath });
                    }
                });
            }
            const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
            this.panel.webview.postMessage({
                command: 'aiChatRunError',
                error: isCancelled ? errorInfo.message : `${errorInfo.message} (Prompt copied to clipboard as fallback.)`,
                errorInfo,
                ...(errorInfo.screenshotPath ? { screenshotPath: errorInfo.screenshotPath } : {}),
                cancelled: isCancelled,
                historyId: historyEntry.id,
                historyEntry: updatedErr || {
                    ...historyEntry,
                    status: nextStatus,
                    error: errorInfo,
                    errors: [...(historyEntry.errors || []), errorInfo],
                    errorMessage: errorInfo.message,
                    durationMs: elapsedMs
                },
                daemonStatus: this.browserDaemon.getStatus(),
                runtimeStatus
            });
        } finally {
            this.activeProvider = undefined;
            this.busy = false;
        }
    }

    private async handleParseResponse(message: any): Promise<void> {
        const rawResponse = message.fromClipboard
            ? await vscode.env.clipboard.readText()
            : String(message.rawResponse || '');
        if (message.fromClipboard && !rawResponse.trim()) {
            vscode.window.showWarningMessage('The clipboard has no text. Copy the LLM reply, then use Paste Reply again.');
            return;
        }
        const parsed = parseAiChatResponse(rawResponse);
        let historyEntry = undefined;

        if (message.saveToHistory && rawResponse.trim()) {
            const historyId = typeof message.historyId === 'string' ? message.historyId.trim() : '';
            if (historyId) {
                historyEntry = await this.aiHistoryService.update(historyId, {
                    rawResponse,
                    patchText: parsed.patchText,
                    commitMessage: parsed.commitMessage,
                    status: 'received'
                });
            } else if (message.request) {
                const req = message.request as AiChatPromptRequest;
                const target = this.aiConfigService.getTargetById(req.targetId);
                const assembled = this.buildAssembledPrompt(req);
                historyEntry = await this.aiHistoryService.append({
                    repo: this.configService.getRepoName(),
                    targetId: target?.id || req.targetId || 'google-gemini',
                    targetName: target?.name || 'Google Gemini',
                    sessionName: req.sessionName?.trim() || this.activeSession?.sessionName || 'Manual Paste',
                    sessionUrl: req.sessionUrl?.trim() || this.activeSession?.sessionUrl || target?.baseUrl || '',
                    isNewSession: Boolean(req.newSession),
                    executionMode: 'manual-paste',
                    contextPresetId: req.contextPresetId || '',
                    contextText: req.contextText || '',
                    expectedPresetId: req.expectedPresetId || '',
                    expectedText: req.expectedText || '',
                    outputPresetId: req.outputPresetId || '',
                    outputText: req.outputText || '',
                    assembledPrompt: assembled,
                    rawResponse,
                    patchText: parsed.patchText,
                    commitMessage: parsed.commitMessage,
                    status: 'received',
                    turnNumber: 1,
                    usage: {
                        estimatedPromptTokens: this.estimateTokens(assembled),
                        estimatedResponseTokens: this.estimateTokens(rawResponse),
                        isEstimated: true
                    }
                });
            }
        }

        this.panel.webview.postMessage({
            command: 'aiChatResponseParsed',
            parsed,
            historyEntry
        });
    }

    private async handlePreviewDiff(message: any): Promise<void> {
        try {
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            this.postTerminal('--- Preview Diff ---', 'info');
            this.postProgress(1, 2, 'Preview diff', 'Dry-run applying patch...', 'running');
            const files = await this.patchService.previewDiff(String(message.patchText || ''), workspaceRoot);
            this.postProgress(2, 2, 'Preview opened', `${files.length} file(s)`, 'done');
            this.postTerminal(`Opened VS Code Diff preview for ${files.length} file(s): ${files.join(', ')}`, 'success');
            vscode.window.showInformationMessage(`Opened diff preview for ${files.length} file(s).`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postProgress(1, 2, 'Preview failed', msg, 'error');
            this.postTerminal(`Diff preview failed: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Diff preview failed: ${msg}`);
        }
    }

    private async handleApplyPatch(message: any): Promise<void> {
        const historyId = typeof message.historyId === 'string' ? message.historyId.trim() : '';
        let patchApplied = false;
        try {
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            const { doc: validatorsDoc } = this.aiConfigService.loadValidators();
            const tempPatchPath = this.configService.getAiChatPatchTempFilePath();
            const commitAfterValidation = message.commitAfterValidation !== false;
            const patchText = String(message.patchText || '');
            const commitMessage = String(message.commitMessage || '');

            const totalSteps = commitAfterValidation ? 4 : 3;
            this.postTerminal(`--- ${commitAfterValidation ? 'Apply, Validate & Commit' : 'Apply & Validate'} ---`, 'info');
            this.postStatus(commitAfterValidation ? 'Applying patch, validating & committing...' : 'Applying patch & running validators...');
            this.postProgress(1, totalSteps, 'Snapshot & apply', 'update-from-git-patch.sh', 'running');
            const result = await this.patchService.applyAndCommit({
                patchText,
                commitMessage,
                commitAfterValidation,
                workspaceRoot,
                gitPatchToolsDir: path.join(workspaceRoot, this.configService.getTargetWorkspaceFileExporterFolder(), 'git-patch'),
                tempPatchPath,
                validators: validatorsDoc.validators,
                onSnapshotCreated: () => {
                    this.lastPatchHistoryId = historyId;
                    this.lastPatchRevertible = false;
                },
                onApplied: () => { patchApplied = true; },
                onLog: (line) => {
                    postTerminalLog(this.panel, `${line}\n`);
                    this.postStatus(line);
                    this.postTerminal(line, 'std');
                    if (line.includes('Patch applied')) {
                        this.postProgress(2, totalSteps, 'Running validators', line, 'running');
                    } else if (line.includes('Running validator')) {
                        this.postProgress(3, totalSteps, 'Validating', line, 'running');
                    } else if (line.includes('Committed successfully')) {
                        this.postProgress(totalSteps, totalSteps, 'Committed', line, 'done');
                    }
                }
            });
            patchApplied = result.applied;
            if (result.snapshotPath) {
                this.lastPatchHistoryId = historyId;
                this.lastPatchRevertible = Boolean(historyId && result.applied && result.allValidatorsPassed && !result.error);
            }

            for (const v of result.validators) {
                if (v.status === 'failed') {
                    this.postTerminal(`[FAIL] ${v.label} (exit ${v.exitCode}): ${v.commandDisplay}\n${v.output}`, 'error');
                } else if (v.status === 'passed') {
                    this.postTerminal(`[PASS] ${v.label} (${(v.durationMs / 1000).toFixed(1)}s)`, 'success');
                } else {
                    this.postTerminal(`[SKIP] ${v.label}: ${v.reason || 'skipped'}`, 'warn');
                }
            }

            const validationSummary = result.validators
                .map((v) => `${v.label}:${v.status}`)
                .join(', ');
            const isFailure = Boolean(result.error) || !result.applied || !result.allValidatorsPassed;

            let updatedHistoryEntry: AiChatHistoryEntry | undefined;
            if (historyId) {
                if (isFailure) {
                    const stage = !result.applied ? 'apply' : (!result.allValidatorsPassed ? 'validate' : 'commit');
                    const explicitCategory = result.applied && !result.allValidatorsPassed ? 'validator-failed' : 'patch-apply';
                    const errorInfo = classifyAiChatError({
                        message: result.error || (result.applied ? 'Patch validation failed.' : 'Patch apply failed.'),
                        detail: result.errorContextForChat || result.error || '',
                        stage,
                        explicitCategory,
                        incidentId: this.createIncidentId()
                    });
                    updatedHistoryEntry = await this.aiHistoryService.appendError(historyId, errorInfo, {
                        patchText,
                        commitMessage,
                        patchApplied: result.applied,
                        validationSummary,
                        commitSha: result.commitSha,
                        status: 'error'
                    });
                } else {
                    updatedHistoryEntry = await this.aiHistoryService.update(historyId, {
                        patchText,
                        commitMessage,
                        patchApplied: result.applied,
                        validationSummary,
                        commitSha: result.commitSha,
                        status: result.committed ? 'committed' : 'validated',
                        error: undefined,
                        errorMessage: undefined
                    });
                }
            }

            this.panel.webview.postMessage({
                command: 'aiChatPatchResult',
                result,
                historyEntry: updatedHistoryEntry,
                revertHistoryId: this.lastPatchRevertible ? this.lastPatchHistoryId : ''
            });

            if (result.committed) {
                this.postProgress(totalSteps, totalSteps, 'Committed', result.commitSha || 'HEAD', 'done');
                this.postTerminal(`Committed successfully${result.commitSha ? ` (${result.commitSha})` : ''}.`, 'success');
                if (result.commitSha) {
                    void vscode.window.showInformationMessage(`Patch applied, validated, and committed (${result.commitSha}).`);
                } else {
                    this.postTerminal('Commit succeeded, but its ID could not be retrieved.', 'warn');
                    void vscode.window.showWarningMessage('Patch committed, but its commit ID could not be retrieved.');
                }
            } else if (result.applied && result.allValidatorsPassed) {
                this.postProgress(totalSteps, totalSteps, 'Validated', `${result.affectedFiles.length} file(s)`, 'done');
                this.postTerminal(`Applied & validated ${result.affectedFiles.length} file(s) (uncommitted).`, 'success');
                vscode.window.showInformationMessage(`Patch applied and validated (${result.affectedFiles.length} file(s), uncommitted).`);
            } else if (result.error) {
                this.postProgress(result.applied ? 3 : 1, totalSteps, 'Validation failed', result.error, 'error');
                this.postTerminal(result.error, 'error');
                vscode.window.showWarningMessage(result.error);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            const errorInfo = classifyAiChatError({
                message: msg,
                detail: err instanceof Error ? (err.stack || err.message) : msg,
                stage: 'apply',
                explicitCategory: 'patch-apply',
                incidentId: this.createIncidentId()
            });
            let updatedHistoryEntry: AiChatHistoryEntry | undefined;
            if (historyId) {
                try {
                    updatedHistoryEntry = await this.aiHistoryService.appendError(historyId, errorInfo, {
                        status: 'error',
                        ...(patchApplied ? { patchApplied: true } : {})
                    });
                } catch (historyError: unknown) {
                    const detail = historyError instanceof Error ? historyError.message : String(historyError);
                    void vscode.window.showErrorMessage(`Failed to update patch history: ${detail}`);
                }
            }
            this.postProgress(1, 4, 'Patch failed', errorInfo.message, 'error');
            this.postTerminal(`Patch action failed [${errorInfo.id} | ${errorInfo.incidentId}]: ${errorInfo.message}`, 'error');
            this.panel.webview.postMessage({
                command: 'aiChatPatchResult',
                result: {
                    applied: patchApplied,
                    committed: false,
                    affectedFiles: [],
                    validators: [],
                    allValidatorsPassed: false,
                    error: errorInfo.message
                },
                historyEntry: updatedHistoryEntry,
                revertHistoryId: this.lastPatchRevertible ? this.lastPatchHistoryId : ''
            });
            vscode.window.showErrorMessage(`Patch action failed [${errorInfo.id}]: ${errorInfo.message}`);
        }
    }

    private async handleRunValidationScript(message: { historyId?: string; scriptPath?: string }): Promise<void> {
        const historyId = String(message.historyId || '');
        const scriptPath = String(message.scriptPath || '').replace(/\\/g, '/');
        let claimedBusy = false;
        try {
            if (this.busy) throw new Error('Another AI Chat operation is running.');
            this.busy = true;
            claimedBusy = true;
            const entry = await this.aiHistoryService.findById(historyId);
            if (!entry?.patchApplied) throw new Error('Apply the patch before running its validation script.');
            if (!scriptPath || path.posix.extname(scriptPath).toLowerCase() !== '.sh'
                || path.posix.isAbsolute(scriptPath) || scriptPath.split('/').includes('..')) {
                throw new Error('Invalid validation script path.');
            }
            const changedFiles = extractAffectedFilesFromPatch(entry.patchText || '').map((file) => file.replace(/\\/g, '/'));
            if (!changedFiles.includes(scriptPath)) throw new Error('The script is not part of this patch.');
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            if (!workspaceRoot) throw new Error('No workspace is open.');
            const absolutePath = path.resolve(workspaceRoot, scriptPath);
            const realRoot = fs.realpathSync(workspaceRoot);
            const realPath = fs.realpathSync(absolutePath);
            if (!PathResolverService.isPathInsideWorkspace(realPath, realRoot)
                || !fs.statSync(realPath).isFile() || path.extname(realPath).toLowerCase() !== '.sh') {
                throw new Error('Validation script must be a .sh file inside the workspace.');
            }
            const validator = await this.patchService.runValidationScript(realRoot, path.relative(realRoot, realPath));
            const previous = (entry.validationScripts || []).filter((item) => item.scriptPath !== scriptPath);
            const validationScripts = [...previous, { ...validator, scriptPath }];
            const historyEntry = await this.aiHistoryService.update(historyId, { validationScripts });
            this.panel.webview.postMessage({ command: 'aiChatValidationScriptResult', historyId, historyEntry, scriptPath, result: validator });
            this.postTerminal(`${validator.label} ${validator.status}: ${validator.commandDisplay}${validator.output ? `\n${validator.output}` : ''}`, validator.status === 'passed' ? 'success' : 'error');
        } catch (err: unknown) {
            const error = err instanceof Error ? err.message : String(err);
            this.panel.webview.postMessage({ command: 'aiChatValidationScriptError', historyId, scriptPath, error });
            void vscode.window.showErrorMessage(`Validation script failed: ${error}`);
        } finally {
            if (claimedBusy) this.busy = false;
        }
    }

    private async handleUpdateCommitMessage(message: any): Promise<void> {
        const historyId = typeof message?.historyId === 'string' ? message.historyId.trim() : '';
        if (!historyId || typeof message?.commitMessage !== 'string') {
            void vscode.window.showErrorMessage('Cannot save the commit message: invalid history entry.');
            return;
        }
        try {
            const updated = await this.aiHistoryService.update(historyId, { commitMessage: message.commitMessage });
            if (!updated) void vscode.window.showErrorMessage('Cannot save the commit message: history entry not found.');
        } catch (error: unknown) {
            const detail = error instanceof Error ? error.message : String(error);
            void vscode.window.showErrorMessage(`Failed to save the commit message: ${detail}`);
        }
    }

    private async handleRevertLastPatch(message: any): Promise<void> {
        try {
            const historyId = typeof message?.historyId === 'string' ? message.historyId : '';
            if (!historyId || historyId !== this.lastPatchHistoryId || !this.lastPatchRevertible || !this.patchService.getLastSnapshotDir()) {
                throw new Error('Only the latest validated or committed patch can be reverted.');
            }
            const confirm = await vscode.window.showWarningMessage(
                'Revert the last AI Chat patch using its recovery snapshot? Existing files will be restored and newly added files removed. Any Git commit remains in history.',
                { modal: true },
                'Revert Patch'
            );
            if (confirm !== 'Revert Patch') {
                return;
            }
            if (historyId !== this.lastPatchHistoryId || !this.lastPatchRevertible) {
                throw new Error('The latest patch changed while awaiting confirmation.');
            }
            this.panel.webview.postMessage({ command: 'aiChatPatchRevertStarted' });
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            const res = await this.patchService.revertLastPatch(workspaceRoot);
            this.lastPatchRevertible = false;
            this.postTerminal(`Reverted last patch: restored ${res.restoredCount} file(s), removed ${res.removedNewCount} new file(s).`, 'warn');
            let historyEntry: AiChatHistoryEntry | undefined;
            if (historyId) {
                try {
                    historyEntry = await this.aiHistoryService.update(historyId, { patchApplied: false, validationSummary: '' });
                    if (!historyEntry) void vscode.window.showWarningMessage('Patch reverted, but its history entry was not found.');
                } catch (error: unknown) {
                    const detail = error instanceof Error ? error.message : String(error);
                    void vscode.window.showWarningMessage(`Patch reverted, but its history could not be updated: ${detail}`);
                }
            }
            let validators: AiChatValidatorExecutionResult[] = [];
            let validationError = '';
            try {
                this.postStatus('Patch reverted; validating restored files...');
                this.postProgress(2, 2, 'Validating restored files', '', 'running');
                const { doc } = this.aiConfigService.loadValidators();
                validators = await this.patchService.runValidators(workspaceRoot, res.restoredFiles, doc.validators, (line) => {
                    postTerminalLog(this.panel, `${line}\n`);
                    this.postTerminal(line, 'std');
                });
                const failed = validators.filter((validator) => validator.status === 'failed');
                for (const validator of validators) {
                    const summary = `[${validator.status.toUpperCase()}] ${validator.label}: ${validator.reason || validator.output || validator.commandDisplay}`;
                    this.postTerminal(summary, validator.status === 'failed' ? 'error' : (validator.status === 'skipped' ? 'warn' : 'success'));
                }
                if (failed.length) validationError = `Patch reverted, but validation failed: ${failed.map((v) => v.label).join(', ')}.`;
            } catch (error: unknown) {
                const detail = error instanceof Error ? error.message : String(error);
                validationError = `Patch reverted, but validation could not run: ${detail}`;
            }
            const validationSummary = validators.length
                ? `Validation: ${validators.filter((v) => v.status === 'passed').length} passed, ${validators.filter((v) => v.status === 'skipped').length} skipped.`
                : 'No validators matched restored files.';
            if (validationError) {
                this.postTerminal(validationError, 'error');
                this.postProgress(2, 2, 'Revert validation failed', validationError, 'error');
                void vscode.window.showWarningMessage(validationError);
            } else {
                this.postProgress(2, 2, 'Reverted', validationSummary, 'done');
                void vscode.window.showInformationMessage(`Patch reverted. ${validationSummary}`);
            }
            this.panel.webview.postMessage({ command: 'aiChatPatchReverted', result: res, historyId, historyEntry, validators, validationError, validationSummary });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Revert failed: ${msg}`, 'error');
            this.panel.webview.postMessage({ command: 'aiChatPatchRevertFailed', error: msg });
            vscode.window.showErrorMessage(`Revert failed: ${msg}`);
        }
    }

    private async handleSearchHistory(message: any): Promise<void> {
        const filter = (message.filter || {}) as AiChatHistorySearchFilter;
        const entries = await this.aiHistoryService.search(filter);
        this.panel.webview.postMessage({ command: 'aiChatHistoryResults', entries });
    }

    private async handleDeleteHistoryEntry(message: any): Promise<void> {
        const id = String(message.id || '');
        if (id) {
            await this.aiHistoryService.deleteEntry(id);
        }
        const entries = await this.aiHistoryService.search((message.filter || {}) as AiChatHistorySearchFilter);
        this.panel.webview.postMessage({ command: 'aiChatHistoryResults', entries });
        this.panel.webview.postMessage({
            command: 'aiChatSessionsUpdated',
            sessions: await this.listEnrichedSessions()
        });
    }

    private async handleRateHistoryEntry(message: any): Promise<void> {
        try {
            const id = String(message?.id || '').trim();
            if (!id) {
                return;
            }
            const rawRating = message?.rating;
            const rating: AiChatResponseRating = rawRating === 'like' || rawRating === 'dislike' ? rawRating : null;
            const updated = await this.aiHistoryService.rateEntry(id, rating);
            if (!updated) {
                vscode.window.showWarningMessage('History entry not found for rating update.');
                return;
            }
            this.panel.webview.postMessage({
                command: 'aiChatHistoryEntryRated',
                entry: updated
            });
            if (message?.filter) {
                const entries = await this.aiHistoryService.search(message.filter as AiChatHistorySearchFilter);
                this.panel.webview.postMessage({ command: 'aiChatHistoryResults', entries });
            }
            const label = rating === 'like'
                ? 'Liked response.'
                : (rating === 'dislike' ? 'Disliked response (excluded from future exchange-context).' : 'Cleared response rating.');
            this.postStatus(label);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to update rating: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to update response rating: ${msg}`);
        }
    }

    private async handleForkSession(message: any): Promise<void> {
        try {
            const upToEntryId = String(message?.upToEntryId || '').trim();
            if (!upToEntryId) {
                return;
            }
            const fork = await this.aiHistoryService.forkSessionUpTo({
                sourceSessionKey: typeof message?.sessionKey === 'string' ? message.sessionKey : undefined,
                upToEntryId,
                forkName: typeof message?.forkName === 'string' ? message.forkName : undefined
            });
            if (!fork || fork.forkedEntries.length === 0) {
                vscode.window.showWarningMessage('Could not fork session: selected entry was not found in history.');
                return;
            }
            const target = this.aiConfigService.getTargetById(fork.targetId);
            const capabilities = target ? this.providerRegistry.getCapabilitiesForTarget(target) : undefined;
            const latestEntry = fork.forkedEntries[fork.forkedEntries.length - 1];
            if (capabilities?.sessionMemory === 'client-replay') {
                const messages = this.buildTranscriptFromEntries(fork.forkedEntries);
                this.sessionTranscriptService.replaceSession(fork.sessionUrl, messages, fork.forkPointTurn);
            }
            this.sessionAttachmentLedger.delete(fork.sessionUrl);
            this.activeSession = {
                targetId: fork.targetId,
                sessionUrl: fork.sessionUrl,
                sessionName: fork.sessionName,
                turnCount: fork.forkPointTurn,
                sessionKey: fork.sessionKey,
                isForked: true,
                parentSessionKey: fork.parentSessionKey,
                forkPointTurn: fork.forkPointTurn
            };
            const runtimeStatus = target
                ? await this.providerRegistry.getRuntimeStatusSafe(target)
                : undefined;
            this.panel.webview.postMessage({
                command: 'aiChatSessionForked',
                session: this.activeSession,
                entries: fork.forkedEntries,
                latestEntry,
                targetExists: Boolean(target),
                runtimeStatus,
                sessionLedger: this.getSerializedActiveSessionLedger()
            });
            this.panel.webview.postMessage({
                command: 'aiChatSessionsUpdated',
                sessions: await this.listEnrichedSessions()
            });
            const text = `Forked "${fork.sessionName}" from turn ${fork.forkPointTurn}.`;
            this.postStatus(text);
            this.postTerminal(`${text} (parent=${fork.parentSessionKey}, url=${fork.sessionUrl})`, 'info');
            vscode.window.showInformationMessage(text);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to fork session: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to fork session: ${msg}`);
        }
    }

    private async handleClearHistory(): Promise<void> {
        const confirm = await vscode.window.showWarningMessage(
            'Clear all AI Chat execution history entries?',
            { modal: true },
            'Clear History'
        );
        if (confirm !== 'Clear History') {
            return;
        }
        await this.aiHistoryService.clearAll();
        this.activeSession = undefined;
        this.sessionAttachmentLedger.clear();
        this.panel.webview.postMessage({ command: 'aiChatHistoryResults', entries: [] });
        this.panel.webview.postMessage({ command: 'aiChatSessionsUpdated', sessions: [] });
    }

    private inferTargetCategoryForSession(targetId: string, transport?: string): AiChatProviderCategory {
        const target = this.aiConfigService.getTargetById(targetId);
        if (target?.category) {
            return target.category;
        }
        const effectiveTransport = String(transport || target?.transport || '').trim();
        if (effectiveTransport === 'vscode-lm' || effectiveTransport === 'copilot-sdk' || effectiveTransport === 'claude-agent-sdk') {
            return 'sdk';
        }
        if (effectiveTransport === 'ollama' || effectiveTransport === 'openai-compatible') {
            return 'local';
        }
        return 'web-chat';
    }

    private async listEnrichedSessions(query = '', repo = 'all'): Promise<AiChatSessionSummary[]> {
        const summaries = await this.aiHistoryService.listSessions({ query, repo });
        return summaries.map((s) => ({
            ...s,
            category: this.inferTargetCategoryForSession(s.targetId, s.transport)
        }));
    }

    private async handleListSessions(message: any): Promise<void> {
        const query = typeof message?.query === 'string' ? message.query : '';
        const repo = typeof message?.repo === 'string' ? message.repo : 'all';
        const sessions = await this.listEnrichedSessions(query, repo);
        this.panel.webview.postMessage({
            command: 'aiChatSessionsUpdated',
            sessions,
            query
        });
    }

    private async handleLoadSession(message: any): Promise<void> {
        try {
            const sessionKey = String(message?.sessionKey || '').trim();
            if (!sessionKey) {
                return;
            }
            const entries = await this.aiHistoryService.getEntriesForSession(sessionKey);
            if (entries.length === 0) {
                vscode.window.showWarningMessage('Selected session was not found in local history.');
                this.panel.webview.postMessage({
                    command: 'aiChatSessionsUpdated',
                    sessions: await this.listEnrichedSessions()
                });
                return;
            }
            const latestEntry = entries[entries.length - 1];
            const targetId = latestEntry.targetId || 'google-gemini';
            const target = this.aiConfigService.getTargetById(targetId);
            const capabilities = target ? this.providerRegistry.getCapabilitiesForTarget(target) : undefined;
            const effectiveSessionUrl = latestEntry.sessionUrl || sessionKey;
            if (!this.sessionAttachmentLedger.has(effectiveSessionUrl)) {
                const skills: NonNullable<SessionAttachmentLedgerEntry['skills']> = new Map();
                for (const entry of entries) {
                    for (const [id, info] of Object.entries(entry.skillAttachments || {})) {
                        skills.set(id, info);
                    }
                }
                this.sessionAttachmentLedger.set(effectiveSessionUrl, { notebooks: new Map(), files: new Map(), skills });
            }

            let hydratedTurnCount = entries.length;
            let loadedExchangeCount = 0;
            if (capabilities?.sessionMemory === 'client-replay') {
                const messages = this.buildTranscriptFromEntries(entries);
                loadedExchangeCount = Math.floor(messages.length / 2);
                hydratedTurnCount = this.sessionTranscriptService.replaceSession(
                    effectiveSessionUrl,
                    messages,
                    entries.length
                );
            }

            this.activeSession = {
                targetId,
                sessionUrl: effectiveSessionUrl,
                sessionName: latestEntry.sessionName || latestEntry.targetName || 'Session',
                turnCount: hydratedTurnCount,
                sessionKey,
                ...(latestEntry.isForked ? { isForked: true } : {}),
                ...(latestEntry.parentSessionKey ? { parentSessionKey: latestEntry.parentSessionKey } : {}),
                ...(typeof latestEntry.forkPointTurn === 'number' ? { forkPointTurn: latestEntry.forkPointTurn } : {})
            };

            const runtimeStatus = target
                ? await this.providerRegistry.getRuntimeStatusSafe(target)
                : undefined;

            this.panel.webview.postMessage({
                command: 'aiChatSessionLoaded',
                session: this.activeSession,
                entries,
                latestEntry,
                targetExists: Boolean(target),
                loadedExchangeCount,
                runtimeStatus,
                sessionLedger: this.getSerializedActiveSessionLedger()
            });
            const label = this.activeSession.sessionName || sessionKey;
            this.postStatus(`Loaded session "${label}" (${hydratedTurnCount} turn${hydratedTurnCount === 1 ? '' : 's'}).`);
            this.postTerminal(
                `Loaded session "${label}" [target=${target?.name || targetId}, turns=${hydratedTurnCount}${capabilities?.sessionMemory === 'client-replay' ? `, ${loadedExchangeCount} exchange item(s) loaded as context (no replay)` : ''}].`,
                'info'
            );
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to load session: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to load session: ${msg}`);
        }
    }

    private async handleDeleteSession(message: any): Promise<void> {
        try {
            const sessionKey = String(message?.sessionKey || '').trim();
            if (!sessionKey) {
                return;
            }
            const entries = await this.aiHistoryService.getEntriesForSession(sessionKey);
            const latest = entries[entries.length - 1];
            const sessionName = latest?.sessionName || String(message?.sessionName || sessionKey);
            const targetLabel = latest?.targetName || latest?.targetId || '';
            const turnCount = entries.length;

            if (turnCount > 0) {
                const detail = targetLabel
                    ? ` (${targetLabel}, ${turnCount} turn${turnCount === 1 ? '' : 's'})`
                    : ` (${turnCount} turn${turnCount === 1 ? '' : 's'})`;
                const confirm = await vscode.window.showWarningMessage(
                    `Delete session "${sessionName}"${detail} and all its history entries? This will also clear all AI Chat fields.`,
                    { modal: true },
                    'Delete Session'
                );
                if (confirm !== 'Delete Session') {
                    return;
                }
            }

            const deleted = await this.aiHistoryService.deleteSession(sessionKey);
            const affectedUrls = new Set(entries.map((e) => e.sessionUrl).filter(Boolean));
            affectedUrls.forEach((url) => {
                this.sessionTranscriptService.clearSession(url);
                this.sessionAttachmentLedger.delete(url);
            });
            if (this.activeSession?.sessionUrl) {
                this.sessionTranscriptService.clearSession(this.activeSession.sessionUrl);
                this.sessionAttachmentLedger.delete(this.activeSession.sessionUrl);
            }
            if (!this.activeSession || this.activeSession.sessionKey === sessionKey || affectedUrls.has(this.activeSession.sessionUrl)) {
                this.activeSession = undefined;
            }

            this.panel.webview.postMessage({
                command: 'aiChatSessionsUpdated',
                sessions: await this.listEnrichedSessions()
            });
            this.panel.webview.postMessage({
                command: 'aiChatSessionDeleted',
                sessionKey,
                sessionName,
                deletedCount: deleted.deletedCount,
                sessionLedger: this.getSerializedActiveSessionLedger()
            });
            const text = deleted.deletedCount > 0
                ? `Deleted session "${sessionName}" (${deleted.deletedCount} history entr${deleted.deletedCount === 1 ? 'y' : 'ies'}).`
                : `Cleared session "${sessionName}".`;
            this.postStatus(text);
            this.postTerminal(text, 'warn');
            vscode.window.showInformationMessage(text);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to delete session: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to delete session: ${msg}`);
        }
    }

    private async handleDisconnectRuntime(message?: any): Promise<void> {
        const requestedTargetId = String(message?.targetId || '').trim();
        const target: AiChatTargetConfig | undefined = requestedTargetId
            ? this.aiConfigService.getTargetById(requestedTargetId)
            : undefined;
        if (target && this.providerRegistry.has(target.transport)) {
            const provider = this.providerRegistry.getForTarget(target);
            if (provider.disconnect) {
                await provider.disconnect(target);
            } else {
                await this.browserDaemon.dispose();
            }
            const runtimeStatus = await this.providerRegistry.getRuntimeStatusSafe(target);
            this.panel.webview.postMessage({
                command: 'aiChatRuntimeStatus',
                targetId: target.id,
                runtimeStatus
            });
            this.panel.webview.postMessage({
                command: 'aiChatBrowserStatus',
                daemonStatus: this.browserDaemon.getStatus()
            });
            const disconnectedMsg = target.transport === 'ollama'
                ? `Unloaded active models for ${target.name}.`
                : `Disconnected runtime for ${target.name}.`;
            this.postStatus(disconnectedMsg);
            vscode.window.showInformationMessage(disconnectedMsg);
            return;
        }
        await this.browserDaemon.dispose();
        this.panel.webview.postMessage({
            command: 'aiChatBrowserStatus',
            daemonStatus: this.browserDaemon.getStatus()
        });
        vscode.window.showInformationMessage('Warm AI Chat Chrome session closed.');
    }

    private async handleOpenSessionUrl(message: any): Promise<void> {
        const rawUrl = String(message.url || this.activeSession?.sessionUrl || '').trim();
        if (!rawUrl) {
            vscode.window.showWarningMessage('No session URL available to open.');
            return;
        }
        try {
            await vscode.env.openExternal(vscode.Uri.parse(rawUrl));
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to open session URL: ${msg}`);
        }
    }

    private async handleOpenDebugScreenshot(message: any): Promise<void> {
        const rawPath = String(message?.path || '').trim();
        if (!rawPath) {
            vscode.window.showWarningMessage('No debug screenshot path available.');
            return;
        }
        const resolvedInput = path.resolve(rawPath);
        const ext = path.extname(resolvedInput).toLowerCase();
        if (!['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) {
            vscode.window.showWarningMessage('Debug screenshot must be an image file (.png, .jpg, .jpeg, .webp, .gif).');
            return;
        }
        if (!fs.existsSync(resolvedInput)) {
            vscode.window.showWarningMessage(`Debug screenshot not found on disk: ${resolvedInput}`);
            return;
        }
        try {
            const stat = fs.statSync(resolvedInput);
            if (!stat.isFile()) {
                vscode.window.showWarningMessage(`Debug screenshot path is not a file: ${resolvedInput}`);
                return;
            }
            const debugDir = path.resolve(this.getDebugDir());
            const realDebugDir = fs.existsSync(debugDir) ? fs.realpathSync(debugDir) : debugDir;
            const realFilePath = fs.realpathSync(resolvedInput);
            const rel = path.relative(realDebugDir, realFilePath);
            if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
                vscode.window.showWarningMessage('Refused to open screenshot outside the AI Chat debug directory.');
                return;
            }
            await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(realFilePath));
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to open debug screenshot: ${msg}`);
        }
    }

    private async handleOpenLink(message: any): Promise<void> {
        const rawTarget = String(message?.target || '').trim();
        if (!rawTarget || rawTarget.includes('\0')) {
            return;
        }
        if (/^https?:\/\//i.test(rawTarget)) {
            let parsedUrl: URL;
            try {
                parsedUrl = new URL(rawTarget);
            } catch {
                vscode.window.showWarningMessage(`Invalid URL: ${rawTarget}`);
                return;
            }
            if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
                vscode.window.showWarningMessage(`Unsupported URL protocol: ${parsedUrl.protocol}`);
                return;
            }
            const urlText = parsedUrl.toString();
            try {
                await vscode.commands.executeCommand('simpleBrowser.show', urlText);
            } catch {
                await vscode.env.openExternal(vscode.Uri.parse(urlText));
            }
            return;
        }

        let cleanPath = rawTarget;
        let lineNum = Number(message?.line) || 0;
        if (/^file:\/\//i.test(cleanPath)) {
            try {
                cleanPath = vscode.Uri.parse(cleanPath).fsPath;
            } catch {
                vscode.window.showWarningMessage(`Invalid file URI: ${rawTarget}`);
                return;
            }
        }
        const lineSuffixMatch = cleanPath.match(/^(.*?):(\d+)(?::(\d+))?$/);
        if (lineSuffixMatch && lineSuffixMatch[1] && !/^[A-Za-z]$/.test(lineSuffixMatch[1]) && !fs.existsSync(cleanPath)) {
            cleanPath = lineSuffixMatch[1];
            if (!lineNum) {
                lineNum = Number(lineSuffixMatch[2]) || 0;
            }
        }
        if (cleanPath.startsWith('~/')) {
            cleanPath = path.join(os.homedir(), cleanPath.slice(2));
        }

        const wsPath = this.configService.getActiveWorkspaceRootPath() || this.configService.getWorkspaceRootPath();
        const resolved = path.isAbsolute(cleanPath)
            ? path.resolve(cleanPath)
            : PathResolverService.resolvePath(cleanPath, wsPath || '').resolvedPath;
        if (!resolved || !fs.existsSync(resolved)) {
            vscode.window.showWarningMessage(`File does not exist on disk: ${cleanPath}`);
            return;
        }
        try {
            const stat = fs.statSync(resolved);
            if (!stat.isFile()) {
                vscode.window.showWarningMessage(`Path is not a file: ${resolved}`);
                return;
            }
            const ext = path.extname(resolved).toLowerCase();
            const isBinaryOrImage = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico', '.pdf', '.zip', '.vsix'].includes(ext);
            if (!isBinaryOrImage && lineNum > 0) {
                const doc = await vscode.workspace.openTextDocument(resolved);
                const targetLine = Math.max(0, Math.min(doc.lineCount - 1, Math.floor(lineNum) - 1));
                const pos = new vscode.Position(targetLine, 0);
                await vscode.window.showTextDocument(doc, {
                    preview: false,
                    selection: new vscode.Range(pos, pos)
                });
                return;
            }
            await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(resolved));
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to open path: ${msg}`);
        }
    }

    private formatDisplayPath(absPath: string): string {
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        if (wsPath) {
            const rel = path.relative(wsPath, absPath);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
                return rel.replace(/\\/g, '/');
            }
        }
        const homeDir = os.homedir();
        if (absPath.startsWith(homeDir + path.sep)) {
            return `~/${absPath.slice(homeDir.length + 1).replace(/\\/g, '/')}`;
        }
        return absPath;
    }

    private normalizeExternalSource(raw: unknown, fallback: AiChatExternalFileRef['source'] = 'disk'): AiChatExternalFileRef['source'] {
        const allowed: AiChatExternalFileRef['source'][] = [
            'latest-export',
            'disk',
            'active-editor',
            'open-tabs',
            'git-diff',
            'missing-files',
            'rag-mcp',
            'clipboard'
        ];
        return allowed.includes(raw as AiChatExternalFileRef['source'])
            ? (raw as AiChatExternalFileRef['source'])
            : fallback;
    }

    private inspectExternalFile(
        rawPath: string,
        source: AiChatExternalFileRef['source'] = 'disk',
        explicitLabel?: string
    ): AiChatExternalFileInspection {
        const wsPath = this.configService.getWorkspaceRootPath();
        const info = PathResolverService.resolvePath(rawPath, wsPath);
        const resolvedPath = info.resolvedPath || rawPath;
        let exists = false;
        let isFile = false;
        let sizeBytes = 0;
        let mtimeMs: number | undefined;
        try {
            if (resolvedPath && fs.existsSync(resolvedPath)) {
                const stat = fs.statSync(resolvedPath);
                exists = true;
                isFile = stat.isFile();
                if (isFile) {
                    sizeBytes = stat.size;
                    mtimeMs = stat.mtimeMs;
                }
            }
        } catch {
            exists = false;
            isFile = false;
        }
        return {
            path: resolvedPath,
            label: explicitLabel?.trim() || path.basename(resolvedPath || rawPath),
            displayPath: this.formatDisplayPath(resolvedPath || rawPath),
            source,
            exists,
            isFile,
            sizeBytes,
            ...(mtimeMs !== undefined ? { mtimeMs } : {}),
            isEmpty: exists && isFile && sizeBytes === 0
        };
    }

    private isIgnoredExportArtifact(fileName: string): boolean {
        const lower = fileName.toLowerCase();
        if (lower === '.ds_store' || lower === 'thumbs.db') return true;
        if (lower.endsWith('-anonymization-map.json')) return true;
        if (lower.endsWith('.log') || lower.endsWith('.zip') || lower.endsWith('.tar') || lower.endsWith('.gz')) return true;
        if (lower.endsWith('-report.json') || lower.endsWith('_report.json') || lower === 'export-report.json') return true;
        if (lower.endsWith('-tree.json')) return true;
        if (lower.endsWith('-tree.txt') || lower.endsWith('-tree.md') || lower.endsWith('-treeview.txt')) return true;
        return false;
    }

    private scanExportFiles(rootDir: string, maxDepth = 3): Array<{ absPath: string; dir: string; mtimeMs: number; sizeBytes: number }> {
        const results: Array<{ absPath: string; dir: string; mtimeMs: number; sizeBytes: number }> = [];
        const walk = (currentDir: string, depth: number): void => {
            if (depth > maxDepth) return;
            let entries: fs.Dirent[];
            try {
                entries = fs.readdirSync(currentDir, { withFileTypes: true });
            } catch {
                return;
            }
            for (const entry of entries) {
                if (entry.name.startsWith('.') && entry.name !== '.exported-files' && entry.name !== '.file-exporter') continue;
                if (entry.name === 'recovery-snapshots') continue;
                if (entry.name === 'node_modules' || entry.name === '.git') continue;
                const fullPath = path.join(currentDir, entry.name);
                if (entry.isDirectory()) {
                    walk(fullPath, depth + 1);
                } else if (entry.isFile() && !this.isIgnoredExportArtifact(entry.name)) {
                    try {
                        const stat = fs.statSync(fullPath);
                        results.push({
                            absPath: fullPath,
                            dir: currentDir,
                            mtimeMs: stat.mtimeMs,
                            sizeBytes: stat.size
                        });
                    } catch {
                        // skip unreadable file
                    }
                }
            }
        };
        if (rootDir && fs.existsSync(rootDir)) {
            walk(rootDir, 0);
        }
        return results;
    }

    private countModifiedWorkspaceFilesSince(sinceMs: number, exportDir: string): number {
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        if (!wsPath) return 0;
        try {
            const raw = execFileSync('git', ['status', '--porcelain'], {
                cwd: wsPath,
                encoding: 'utf8',
                timeout: 1500,
                stdio: ['ignore', 'pipe', 'ignore']
            });
            const normExportDir = path.normalize(exportDir).toLowerCase();
            const lines = raw.split(/\r?\n/).filter(Boolean).slice(0, 80);
            let count = 0;
            for (const line of lines) {
                const rawRel = line.slice(3).trim();
                if (!rawRel) continue;
                const candidate = rawRel.includes(' -> ') ? rawRel.split(' -> ').pop()!.trim() : rawRel;
                const unquoted = candidate.replace(/^"(.*)"$/, '$1');
                const abs = path.resolve(wsPath, unquoted);
                if (path.normalize(abs).toLowerCase().startsWith(normExportDir)) {
                    continue;
                }
                try {
                    const stat = fs.statSync(abs);
                    if (stat.isFile() && stat.mtimeMs > sinceMs + 1000) {
                        count++;
                    }
                } catch {
                    // file deleted or inaccessible
                }
            }
            return count;
        } catch {
            return 0;
        }
    }

    private resolveLatestExportInfo(overrideDestDir?: string, headTimestampMs?: number | null): AiChatLatestExportInfo {
        const fallbackDir = this.configService.getDefaultExportDirPath();
        const destDir = overrideDestDir?.trim()
            ? this.configService.resolveConfiguredPath(overrideDestDir, fallbackDir)
            : fallbackDir;
        const candidates = this.scanExportFiles(destDir, 3);
        if (candidates.length === 0) {
            return {
                destDir,
                files: [],
                totalSizeBytes: 0,
                latestMtimeMs: null,
                isStale: false,
                modifiedWorkspaceFilesCount: 0,
                hasNewerCommit: false
            };
        }

        candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        const newest = candidates[0];
        const batch = candidates
            .filter((item) => item.dir === newest.dir && item.mtimeMs >= newest.mtimeMs - 15000)
            .sort((a, b) => path.basename(a.absPath).localeCompare(path.basename(b.absPath)));
        const files = batch.map((item) => this.inspectExternalFile(item.absPath, 'latest-export'));
        const totalSizeBytes = files.reduce((sum, f) => sum + (f.sizeBytes || 0), 0);
        const effectiveHeadMs = headTimestampMs !== undefined ? headTimestampMs : this.getRepoGitFreshnessInfo().headTimestampMs;
        const hasNewerCommit = Boolean(effectiveHeadMs && effectiveHeadMs > newest.mtimeMs + 2000);
        const modifiedWorkspaceFilesCount = this.countModifiedWorkspaceFilesSince(newest.mtimeMs, destDir);
        const isStale = modifiedWorkspaceFilesCount > 0 || hasNewerCommit;
        const staleParts: string[] = [];
        if (modifiedWorkspaceFilesCount > 0) {
            staleParts.push(`${modifiedWorkspaceFilesCount} modified file${modifiedWorkspaceFilesCount === 1 ? '' : 's'} since export`);
        }
        if (hasNewerCommit) {
            staleParts.push('newer Git commit');
        }

        return {
            destDir,
            files,
            totalSizeBytes,
            latestMtimeMs: newest.mtimeMs,
            isStale,
            ...(staleParts.length > 0 ? { staleReason: staleParts.join(' & ') } : {}),
            modifiedWorkspaceFilesCount,
            hasNewerCommit
        };
    }

    private async resolveLatestExportInfoWithConfig(
        overrideDestDir?: string,
        headTimestampMs?: number | null
    ): Promise<AiChatLatestExportInfo> {
        const info = this.resolveLatestExportInfo(overrideDestDir, headTimestampMs);
        if (!this.onResolveRefreshExportConfig) {
            return info;
        }
        try {
            const cfgInfo = await this.onResolveRefreshExportConfig();
            if (cfgInfo?.configName) {
                return {
                    ...info,
                    refreshConfigId: cfgInfo.configId,
                    refreshConfigName: cfgInfo.configName
                };
            }
        } catch {
            // Keep base export info when config lookup fails
        }
        return info;
    }

    private async handleResolveLatestExport(message: any): Promise<void> {
        const info = await this.resolveLatestExportInfoWithConfig(typeof message?.destDir === 'string' ? message.destDir : undefined);
        this.panel.webview.postMessage({
            command: 'aiChatLatestExportResolved',
            latestExport: info
        });
    }

    private async handleRefreshLatestExport(message: any): Promise<void> {
        if (!this.onRefreshExport) {
            vscode.window.showWarningMessage('Export refresh handler is not available.');
            return;
        }
        try {
            this.postTerminal('--- Refresh Latest Export ---', 'info');
            this.postStatus('Refreshing Latest Export...');
            const destDir = await this.onRefreshExport();
            const effectiveDest = typeof destDir === 'string' && destDir.trim()
                ? destDir
                : (typeof message?.destDir === 'string' ? message.destDir : undefined);
            const info = await this.resolveLatestExportInfoWithConfig(effectiveDest);
            this.panel.webview.postMessage({
                command: 'aiChatLatestExportResolved',
                latestExport: info,
                refreshed: true
            });
            this.postTerminal(`Latest Export refreshed (${info.files.length} file(s)).`, 'success');
            this.postStatus(`Latest Export refreshed (${info.files.length} file(s)).`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Refresh Latest Export failed: ${msg}`, 'error');
            this.panel.webview.postMessage({ command: 'aiChatLatestExportRefreshError', error: msg });
            vscode.window.showErrorMessage(`Refresh Latest Export failed: ${msg}`);
        }
    }

    private async handleSaveClipboardImage(message: any): Promise<void> {
        try {
            const filePath = await saveClipboardImage(this.context.globalStorageUri.fsPath, message?.dataUrl);
            const file = this.inspectExternalFile(filePath, 'clipboard');
            await this.panel.webview.postMessage({ command: 'aiChatClipboardImageSaved', file, repoKey: message?.repoKey, sessionGeneration: message?.sessionGeneration });
        } catch (error: unknown) {
            const detail = error instanceof Error ? error.message : String(error);
            await this.panel.webview.postMessage({ command: 'aiChatClipboardImageSaved', error: detail, repoKey: message?.repoKey, sessionGeneration: message?.sessionGeneration });
            void vscode.window.showErrorMessage(`Failed to save pasted image: ${detail}`);
        }
    }

    private async handleReadClipboardImage(message: any): Promise<void> {
        const filePath = typeof message?.path === 'string' ? message.path : '';
        try {
            const dataUrl = await readClipboardImage(this.context.globalStorageUri.fsPath, filePath);
            await this.panel.webview.postMessage({ command: 'aiChatClipboardImagePreview', path: filePath, dataUrl });
        } catch (error: unknown) {
            const detail = error instanceof Error ? error.message : String(error);
            await this.panel.webview.postMessage({ command: 'aiChatClipboardImagePreview', path: filePath, error: detail });
        }
    }

    private async handlePickExternalFiles(): Promise<void> {
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        const uris = await vscode.window.showOpenDialog({
            canSelectMany: true,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: 'Attach to References',
            ...(wsPath ? { defaultUri: vscode.Uri.file(wsPath) } : {})
        });
        if (!uris || uris.length === 0) {
            return;
        }
        const files = uris.map((u) => this.inspectExternalFile(u.fsPath, 'disk'));
        this.panel.webview.postMessage({
            command: 'aiChatExternalFilesAdded',
            files,
            source: 'disk'
        });
    }

    private async handleReplaceExternalFile(message: any): Promise<void> {
        const oldPath = String(message?.oldPath || '').trim();
        if (!oldPath) return;
        const defaultDir = path.dirname(oldPath);
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        const uris = await vscode.window.showOpenDialog({
            canSelectMany: false,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: 'Replace Reference File',
            ...(fs.existsSync(defaultDir)
                ? { defaultUri: vscode.Uri.file(defaultDir) }
                : (wsPath ? { defaultUri: vscode.Uri.file(wsPath) } : {}))
        });
        if (!uris || uris.length === 0) {
            return;
        }
        const replacement = this.inspectExternalFile(uris[0].fsPath, 'disk');
        this.panel.webview.postMessage({
            command: 'aiChatExternalFileReplaced',
            oldPath,
            file: replacement
        });
    }

    private async handleAddWorkspaceExternalFiles(message: any): Promise<void> {
        const mode = String(message?.mode || '');
        const wsPath = this.configService.getActiveWorkspaceRootPath();
        const candidatePaths: string[] = [];
        let source: AiChatExternalFileRef['source'] = 'disk';

        if (mode === 'rag') {
            await this.addRagExternalFiles(String(message?.prompt || ''));
            return;
        }
        if (mode === 'active-editor') {
            source = 'active-editor';
            const uri = vscode.window.activeTextEditor?.document?.uri;
            if (uri && uri.scheme === 'file') {
                candidatePaths.push(uri.fsPath);
            } else {
                vscode.window.showInformationMessage('No active file editor to attach.');
                return;
            }
        } else if (mode === 'open-tabs') {
            source = 'open-tabs';
            const tabGroupsApi = (vscode.window as unknown as {
                tabGroups?: { all: ReadonlyArray<{ tabs: ReadonlyArray<{ input?: unknown }> }> };
            }).tabGroups;
            if (tabGroupsApi) {
                for (const group of tabGroupsApi.all) {
                    for (const tab of group.tabs) {
                        const input = tab.input as { uri?: vscode.Uri; modified?: vscode.Uri } | undefined;
                        const uri = input?.uri || input?.modified;
                        if (uri && uri.scheme === 'file') {
                            candidatePaths.push(uri.fsPath);
                        }
                    }
                }
            }
            if (candidatePaths.length === 0) {
                for (const doc of vscode.workspace.textDocuments) {
                    if (doc.uri.scheme === 'file') {
                        candidatePaths.push(doc.uri.fsPath);
                    }
                }
            }
            if (candidatePaths.length === 0) {
                vscode.window.showInformationMessage('No open file tabs found.');
                return;
            }
        } else if (mode === 'git-diff') {
            source = 'git-diff';
            if (!wsPath) {
                vscode.window.showWarningMessage('No open workspace for Git Diff lookup.');
                return;
            }
            try {
                const raw = execFileSync('git', ['status', '--porcelain'], {
                    cwd: wsPath,
                    encoding: 'utf8',
                    timeout: 2500,
                    stdio: ['ignore', 'pipe', 'ignore']
                });
                for (const line of raw.split(/\r?\n/)) {
                    if (!line.trim()) continue;
                    const statusCode = line.slice(0, 2);
                    if (statusCode.includes('D')) continue;
                    const rawRel = line.slice(3).trim();
                    const target = rawRel.includes(' -> ') ? rawRel.split(' -> ').pop()!.trim() : rawRel;
                    const unquoted = target.replace(/^"(.*)"$/, '$1');
                    const abs = path.resolve(wsPath, unquoted);
                    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
                        candidatePaths.push(abs);
                    }
                }
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err);
                vscode.window.showWarningMessage(`Failed to read Git diff files: ${msg}`);
                return;
            }
            if (candidatePaths.length === 0) {
                vscode.window.showInformationMessage('No modified or untracked Git files found.');
                return;
            }
        } else if (mode === 'clipboard') {
            try {
                const copied = await new ClipboardService().readFilesFromClipboard();
                candidatePaths.push(...copied.filter((p) => fs.existsSync(p) && fs.statSync(p).isFile()));
                if (message?.promptPaste) {
                    this.panel.webview.postMessage({
                        command: 'aiChatPromptClipboardFiles',
                        repoKey: message.repoKey,
                        sessionGeneration: message.sessionGeneration,
                        files: Array.from(new Set(candidatePaths)).map((p) => this.inspectExternalFile(p, source))
                    });
                    return;
                }
            } catch (err: unknown) {
                const error = describeError(err);
                if (message?.promptPaste) {
                    this.panel.webview.postMessage({ command: 'aiChatPromptClipboardFiles', error });
                } else {
                    void vscode.window.showErrorMessage(`Could not read clipboard files: ${error}`);
                }
                return;
            }
            if (candidatePaths.length === 0) {
                vscode.window.showInformationMessage('No files found in the clipboard. Copy a file in Finder, or paste an image.');
                return;
            }
        } else if (mode === 'drop') {
            source = 'disk';
            const rawItems: string[] = Array.isArray(message?.rawItems) ? message.rawItems.map(String) : [];
            for (const item of rawItems) {
                const trimmed = item.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                let fsPath = '';
                if (/^file:\/\//i.test(trimmed)) {
                    try {
                        fsPath = vscode.Uri.parse(trimmed).fsPath;
                    } catch {
                        fsPath = '';
                    }
                } else {
                    fsPath = PathResolverService.resolvePath(trimmed, wsPath || '').resolvedPath;
                }
                if (fsPath && fs.existsSync(fsPath) && fs.statSync(fsPath).isFile()) {
                    candidatePaths.push(fsPath);
                }
            }
            const droppedNames = new Set((Array.isArray(message?.fileNames) ? message.fileNames : [])
                .map((name: unknown) => String(name).normalize('NFC')));
            if (candidatePaths.length === 0 && droppedNames.size > 0) {
                // The webview gets no path for a Finder drop, so match the names against the macOS drag pasteboard.
                const dragged = await new ClipboardService().readFilesFromDrag().catch(() => [] as string[]);
                candidatePaths.push(...dragged.filter((p) =>
                    droppedNames.has(path.basename(p).normalize('NFC')) && fs.existsSync(p) && fs.statSync(p).isFile()));
            }
            if (candidatePaths.length === 0) {
                vscode.window.showWarningMessage('No file could be attached from this drop (folders are not supported). Use "Add from disk" instead.');
                return;
            }
        }

        const uniquePaths = Array.from(new Set(candidatePaths));
        const files = uniquePaths.map((p) => this.inspectExternalFile(p, source));
        this.panel.webview.postMessage({
            command: 'aiChatExternalFilesAdded',
            files,
            source
        });
    }

    /** The local retriever's endpoint, or undefined when no model is configured. */
    private ragModelEndpoint(): ModelEndpoint | undefined {
        const config = vscode.workspace.getConfiguration('filesExporter.rag');
        const model = config.get<string>('retrieverModel', '').trim();
        if (!model) {
            return undefined;
        }
        const target = this.aiConfigService.getTargetById(config.get<string>('retrieverTarget', 'ollama-local'));
        if (target?.transport !== 'ollama' && target?.transport !== 'openai-compatible') {
            this.postTerminal('RAG: filesExporter.rag.retrieverTarget is not a local model target.', 'warn');
            return undefined;
        }
        return { transport: target.transport, baseUrl: target.baseUrl, model };
    }

    private async addRagExternalFiles(prompt: string): Promise<void> {
        try {
            const { files, note } = await findRagReferences(prompt, this.ragModelEndpoint());
            if (note) {
                this.postTerminal(`RAG: ${note}`, 'warn');
            }
            if (files.length === 0) {
                vscode.window.showInformationMessage('RAG found no file for this prompt. Name a symbol or file, and run "RAG: Sync".');
                return;
            }
            this.panel.webview.postMessage({
                command: 'aiChatExternalFilesAdded',
                files: files.map((item) => this.inspectExternalFile(item.path, 'rag-mcp', item.label)),
                source: 'rag-mcp'
            });
        } catch (err: unknown) {
            vscode.window.showWarningMessage(`RAG search failed: ${describeError(err)}`);
        }
    }

    /** Redacted index text for `rag-mcp` references. On failure nothing is attached, never the raw file. */
    private async buildRagEnvelope(refs: AiChatPromptRequest['references']): Promise<string> {
        const paths = (refs?.externalFiles || []).filter((f) => f.source === 'rag-mcp').map((f) => f.path);
        if (paths.length === 0) {
            return '';
        }
        try {
            const context = await buildRagContext(paths);
            for (const skipped of context.skipped) {
                this.postTerminal(`Skipped RAG reference "${skipped.path}": ${skipped.reason}`, 'warn');
            }
            return context.text;
        } catch (err: unknown) {
            this.postTerminal(`RAG references not attached: ${err instanceof Error ? err.message : String(err)}`, 'warn');
            return '';
        }
    }

    private async handleInspectExternalFiles(message: any): Promise<void> {
        const rawFiles = Array.isArray(message?.files) ? message.files : [];
        const inspected: AiChatExternalFileInspection[] = rawFiles
            .map((f: any) => {
                const p = String(f?.path || '').trim();
                if (!p) return null;
                const source = this.normalizeExternalSource(f?.source, 'disk');
                return this.inspectExternalFile(p, source, typeof f?.label === 'string' ? f.label : undefined);
            })
            .filter((item: AiChatExternalFileInspection | null): item is AiChatExternalFileInspection => Boolean(item));
        this.panel.webview.postMessage({
            command: 'aiChatExternalFilesInspected',
            files: inspected
        });
    }

    private async handlePrepareFix(message: { patchText?: string }): Promise<void> {
        try {
            const root = this.configService.getWorkspaceRootPath();
            const paths = extractAffectedFilesFromPatch(String(message.patchText || ''));
            if (paths.length && !root) throw new Error('No workspace is open.');
            const realRoot = paths.length ? fs.realpathSync(root) : '';
            const existing: string[] = [];
            const missing: string[] = [];
            for (const relativePath of paths) {
                const resolvedPath = path.resolve(root, relativePath);
                if (path.isAbsolute(relativePath) || resolvedPath === path.resolve(root)
                    || !PathResolverService.isPathInsideWorkspace(resolvedPath, root)) {
                    throw new Error(`Patch target is outside the workspace: ${relativePath}`);
                }
                if (!fs.existsSync(resolvedPath)) {
                    missing.push(relativePath);
                    continue;
                }
                const realPath = fs.realpathSync(resolvedPath);
                if (!PathResolverService.isPathInsideWorkspace(realPath, realRoot)) {
                    throw new Error(`Patch target resolves outside the workspace: ${relativePath}`);
                }
                if (!fs.statSync(realPath).isFile()) throw new Error(`Patch target is not a file: ${relativePath}`);
                if (!existing.includes(resolvedPath)) existing.push(resolvedPath);
            }
            let attachmentPaths = existing;
            if (paths.length >= 10 && existing.length) {
                const decoder = new TextDecoder('utf-8', { fatal: true });
                const entries = await Promise.all(existing.map(async (filePath) => {
                    const relativePath = path.relative(root, filePath).split(path.sep).join('/');
                    const bytes = await fs.promises.readFile(filePath);
                    let content: string;
                    try {
                        content = decoder.decode(bytes);
                    } catch {
                        throw new Error(`Cannot include non-UTF-8 patch file in YAML manifest: ${relativePath}`);
                    }
                    return { filename: path.basename(relativePath), extension: path.extname(relativePath), path: path.posix.dirname(relativePath), content };
                }));
                const dir = path.join(this.context.globalStorageUri.fsPath, 'ai-chat', 'fix-manifests');
                await fs.promises.mkdir(dir, { recursive: true });
                const manifestPath = path.join(dir, `fix-${crypto.randomUUID()}.yaml`);
                await fs.promises.writeFile(manifestPath, JSON.stringify({ files: entries }, null, 2), { flag: 'wx', mode: 0o600 });
                attachmentPaths = [manifestPath];
            }
            const files = attachmentPaths.map((filePath) => this.inspectExternalFile(filePath, 'missing-files'));
            if (files.some((file) => !file.exists || !file.isFile)) throw new Error('A fix attachment could not be read.');
            this.panel.webview.postMessage({ command: 'aiChatFixPrepared', files, missing });
        } catch (err: unknown) {
            const error = err instanceof Error ? err.message : String(err);
            this.panel.webview.postMessage({ command: 'aiChatFixPrepared', error });
            void vscode.window.showErrorMessage(`Failed to prepare Fix in Chat: ${error}`);
        }
    }

    private async handleAttachMissingFilesToRefs(message: any): Promise<void> {
        const rawPaths: string[] = Array.isArray(message?.paths) ? message.paths.map(String) : [];
        const wsPath = this.configService.getWorkspaceRootPath();
        const uniqueResolved: string[] = [];
        for (const p of rawPaths) {
            const info = PathResolverService.resolvePath(p, wsPath);
            if (info.resolvedPath && !uniqueResolved.includes(info.resolvedPath)) {
                uniqueResolved.push(info.resolvedPath);
            }
        }
        let files = uniqueResolved.map((p) => this.inspectExternalFile(p, 'missing-files'));
        if (message?.attachAsManifest === true) {
            const existingPaths = uniqueResolved.filter((p) => fs.existsSync(p) && fs.statSync(p).isFile());
            if (existingPaths.length > 0) {
                const manifestFiles = await this.onExportMissingFilesAsManifest?.(existingPaths) ?? [];
                if (manifestFiles.length > 0) {
                    files = manifestFiles.map((p) => this.inspectExternalFile(p, 'missing-files'));
                }
            }
        }
        const existingCount = files.filter((f) => f.exists && f.isFile).length;
        this.panel.webview.postMessage({
            command: 'aiChatMissingFilesAttachedToRefs',
            files,
            autoResend: Boolean(message?.autoResend)
        });
        vscode.window.showInformationMessage(
            `Attached ${existingCount}/${files.length} missing file(s) to AI Chat References.`
        );
    }

    private async handleOpenExternalFile(message: any): Promise<void> {
        const filePath = String(message?.path || '').trim();
        if (!filePath || !fs.existsSync(filePath)) {
            vscode.window.showWarningMessage(`File does not exist on disk: ${filePath}`);
            return;
        }
        try {
            if (path.extname(filePath).toLowerCase() === '.png') {
                await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(filePath), { preview: false });
            } else {
                const doc = await vscode.workspace.openTextDocument(filePath);
                await vscode.window.showTextDocument(doc, { preview: false });
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to open file: ${msg}`);
        }
    }

    private async handleSaveReferenceKit(message: any): Promise<void> {
        try {
            const label = String(message?.label || '').trim();
            if (!label) {
                vscode.window.showWarningMessage('Reference kit label is required.');
                return;
            }
            const id = this.slugifyPresetId(String(message?.id || label), 'kit');
            const sel = (message?.selection || {}) as Record<string, any>;
            const { doc } = this.aiConfigService.loadReferenceKits();
            const existingIdx = doc.items.findIndex((item) => item.id === id);
            const kit = {
                id,
                label,
                notebookIds: Array.isArray(sel.notebookIds) ? sel.notebookIds.map(String) : [],
                includeLatestExport: Boolean(sel.includeLatestExport),
                externalFiles: Array.isArray(sel.externalFiles)
                    ? sel.externalFiles.map((f: any) => ({
                        path: String(f?.path || '').trim(),
                        ...(f?.label ? { label: String(f.label).trim() } : {}),
                        source: this.normalizeExternalSource(f?.source, 'disk')
                    })).filter((f) => f.path.length > 0)
                    : [],
                extraSkillIds: Array.isArray(sel.extraSkillIds) ? sel.extraSkillIds.map(String) : [],
                attachPolicy: sel.attachPolicy === 'always' ? 'always' as const : 'new-session-or-changed' as const
            };
            const items = existingIdx >= 0
                ? doc.items.map((item, idx) => (idx === existingIdx ? kit : item))
                : [...doc.items, kit];
            const defaultId = message?.setDefault ? id : (doc.defaultId || '');
            await this.aiConfigService.saveReferenceKits({ defaultId, items });
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatReferenceKitSaved', kit });
            vscode.window.showInformationMessage(`Saved Reference Kit "${kit.label}" to reference-kits.yaml.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to save Reference Kit: ${msg}`);
        }
    }

    private async handleDeleteReferenceKit(message: any): Promise<void> {
        try {
            const id = String(message?.id || '').trim();
            const { doc } = this.aiConfigService.loadReferenceKits();
            const target = doc.items.find((item) => item.id === id);
            if (!target) {
                return;
            }
            const confirm = await vscode.window.showWarningMessage(
                `Delete Reference Kit "${target.label}" from reference-kits.yaml?`,
                { modal: true },
                'Delete'
            );
            if (confirm !== 'Delete') {
                return;
            }
            const items = doc.items.filter((item) => item.id !== id);
            const defaultId = doc.defaultId === id ? '' : doc.defaultId;
            await this.aiConfigService.saveReferenceKits({ defaultId, items });
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatReferenceKitDeleted', id });
            vscode.window.showInformationMessage(`Deleted Reference Kit "${target.label}".`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to delete Reference Kit: ${msg}`);
        }
    }

    private async handleCreateExtraSkill(message: any): Promise<void> {
        try {
            const name = String(message?.name || '').trim();
            if (!name) {
                vscode.window.showWarningMessage('Skill name is required.');
                return;
            }
            const id = this.slugifyPresetId(String(message?.id || name), 'skill');
            const saved = await this.aiConfigService.saveSkill(id, {
                name,
                description: String(message?.description || '').trim(),
                instructions: String(message?.instructions || '')
            });
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatExtraSkillCreated', skill: saved });
            vscode.window.showInformationMessage(`Created Extra Skill "${saved.name}" (${path.basename(saved.filePath)}).`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to create Extra Skill: ${msg}`);
        }
    }

    private async handleDeleteExtraSkill(message: any): Promise<void> {
        try {
            const skillId = this.resolveSkillId(message?.skillId);
            if (AI_CHAT_SKILL_IDS.includes(skillId as AiChatSkillId)) {
                vscode.window.showWarningMessage(`Built-in skill "${skillId}" cannot be deleted.`);
                return;
            }
            const existing = this.aiConfigService.hasSkillFile(skillId)
                ? this.aiConfigService.loadSkill(skillId)
                : null;
            const displayName = existing?.name || skillId;
            const fileLabel = existing?.filePath ? path.basename(existing.filePath) : `${skillId}.yaml`;
            const confirm = await vscode.window.showWarningMessage(
                `Delete Extra Skill "${displayName}" (${fileLabel})? This removes the local YAML file from disk.`,
                { modal: true },
                'Delete'
            );
            if (confirm !== 'Delete') {
                return;
            }
            const deleted = await this.aiConfigService.deleteExtraSkill(skillId);
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({ command: 'aiChatExtraSkillDeleted', skillId });
            this.postTerminal(`Deleted Extra Skill "${displayName}" (${deleted.deletedPath}).`, 'warn');
            vscode.window.showInformationMessage(`Deleted Extra Skill "${displayName}".`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.postTerminal(`Failed to delete Extra Skill: ${msg}`, 'error');
            vscode.window.showErrorMessage(`Failed to delete Extra Skill: ${msg}`);
        }
    }

    private async handleOpenSkillsDir(): Promise<void> {
        const bundle = this.aiConfigService.loadBundle();
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(bundle.paths.skillsConfigDir));
    }

    private async handlePromptSaveReferenceKit(message: any): Promise<void> {
        const { doc } = this.aiConfigService.loadReferenceKits();
        const selectedId = String(message?.selectedKitId || '').trim();
        const existing = doc.items.find((k) => k.id === selectedId);
        const label = await vscode.window.showInputBox({
            title: 'Save Reference Kit',
            prompt: 'Enter a label for this Reference Kit (saved in reference-kits.yaml)',
            value: existing?.label || '',
            placeHolder: 'e.g. BMAD Architecture Review',
            ignoreFocusOut: true
        });
        if (!label || !label.trim()) {
            return;
        }
        await this.handleSaveReferenceKit({
            id: existing && existing.label === label.trim() ? existing.id : undefined,
            label: label.trim(),
            selection: message?.selection || {},
            setDefault: false
        });
    }

    private async handlePromptCreateExtraSkill(): Promise<void> {
        const name = await vscode.window.showInputBox({
            title: 'New Extra Skill',
            prompt: 'Enter the Extra Skill name (creates <id>.yaml in skills directory)',
            placeHolder: 'e.g. bmad-ux-reviewer',
            ignoreFocusOut: true
        });
        if (!name || !name.trim()) {
            return;
        }
        const description = await vscode.window.showInputBox({
            title: 'New Extra Skill — Description',
            prompt: 'Enter a short description (optional)',
            placeHolder: 'e.g. UX and information architecture review checklist',
            ignoreFocusOut: true
        });
        await this.handleCreateExtraSkill({
            name: name.trim(),
            description: (description || '').trim(),
            instructions: ''
        });
    }

    private async handleResetSessionLedger(): Promise<void> {
        if (this.activeSession?.sessionUrl) {
            this.sessionAttachmentLedger.delete(this.activeSession.sessionUrl);
        }
        this.panel.webview.postMessage({
            command: 'aiChatSessionLedgerUpdated',
            sessionLedger: this.getSerializedActiveSessionLedger()
        });
        this.postStatus('Session attachment ledger cleared — all selected references will attach on next send.');
    }

    private async handleAddMissingFilesToExport(message: any): Promise<void> {
        const rawPaths: string[] = Array.isArray(message.paths) ? message.paths.map(String) : [];
        const wsPath = this.configService.getWorkspaceRootPath();
        let addedCount = 0;
        const resolvedPaths: string[] = [];

        for (const p of rawPaths) {
            const info = PathResolverService.resolvePath(p, wsPath);
            if (!info.rawPath) {
                continue;
            }
            resolvedPaths.push(info.resolvedPath);
            if (!this.state.selectedPaths.includes(info.resolvedPath)) {
                this.state.selectedPaths.push(info.resolvedPath);
                addedCount++;
            }
        }

        this.panel.webview.postMessage({ command: 'updatePaths', paths: this.state.selectedPaths });
        this.panel.webview.postMessage({
            command: 'aiChatMissingFilesAdded',
            addedCount,
            paths: resolvedPaths,
            autoRunExport: Boolean(message.autoRunExport)
        });
        vscode.window.showInformationMessage(
            `Added ${addedCount} missing file(s) to Export Source Paths (${resolvedPaths.length} total detected).`
        );
    }
}
