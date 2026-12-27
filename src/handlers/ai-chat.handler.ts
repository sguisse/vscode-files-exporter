import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatHistorySearchFilter,
    AiChatPresetsDocument,
    AiChatPromptRequest,
    AiChatSkillId
} from '../interfaces/ai-chat.interface';
import { ExtensionState } from '../interfaces/export.interface';
import { ConfigService } from '../services/config.service';
import { AiChatConfigService, AI_CHAT_SKILL_IDS } from '../services/ai-chat-config.service';
import { AiChatHistoryService } from '../services/ai-chat-history.service';
import { BrowserDaemonService } from '../services/browser-daemon.service';
import { AiChatPlaywrightService } from '../services/ai-chat-playwright.service';
import { AiChatPatchService } from '../services/ai-chat-patch.service';
import { assembleAiChatPrompt, parseAiChatResponse } from '../services/ai-chat-response-parser.util';
import { PathResolverService } from '../services/path-resolver.service';
import { postTerminalLog } from '../services/output-log.service';

interface ActiveSessionInfo {
    targetId: string;
    sessionUrl: string;
    sessionName: string;
    turnCount: number;
}

export class AiChatHandler {
    private readonly aiConfigService: AiChatConfigService;
    private readonly aiHistoryService: AiChatHistoryService;
    private readonly playwrightService: AiChatPlaywrightService;
    private readonly patchService: AiChatPatchService;
    private activeSession?: ActiveSessionInfo;
    private busy = false;

    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly panel: vscode.WebviewPanel,
        private readonly configService: ConfigService,
        private readonly state: ExtensionState,
        private readonly browserDaemon: BrowserDaemonService
    ) {
        this.aiConfigService = new AiChatConfigService(
            this.configService,
            this.context.extensionPath,
            this.context.globalStorageUri.fsPath
        );
        this.aiHistoryService = new AiChatHistoryService(() => this.configService.getAiChatHistoryPath());
        this.playwrightService = new AiChatPlaywrightService(this.browserDaemon);
        this.patchService = new AiChatPatchService();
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
            case 'aiChatSavePresets':
                await this.handleSavePresets(message);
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
            case 'aiChatStopRun':
                this.playwrightService.abort();
                this.postStatus('Stopping active Playwright run...');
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
            case 'aiChatRevertLastPatch':
                await this.handleRevertLastPatch();
                return true;
            case 'aiChatSearchHistory':
                await this.handleSearchHistory(message);
                return true;
            case 'aiChatDeleteHistoryEntry':
                await this.handleDeleteHistoryEntry(message);
                return true;
            case 'aiChatClearHistory':
                await this.handleClearHistory();
                return true;
            case 'aiChatCloseBrowser':
                await this.handleCloseBrowser();
                return true;
            case 'aiChatOpenSessionUrl':
                await this.handleOpenSessionUrl(message);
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

    private resolveSkillId(raw: unknown): AiChatSkillId {
        const candidate = String(raw || '').trim() as AiChatSkillId;
        if (AI_CHAT_SKILL_IDS.includes(candidate)) {
            return candidate;
        }
        throw new Error(`Unsupported AI Chat skill id: ${String(raw)}`);
    }

    private buildAssembledPrompt(request: AiChatPromptRequest): string {
        const injected = Array.isArray(request.injectSkills)
            ? request.injectSkills
                .filter((id): id is AiChatSkillId => AI_CHAT_SKILL_IDS.includes(id))
                .map((id) => this.aiConfigService.loadSkill(id))
            : [];
        return assembleAiChatPrompt({
            contextText: request.contextText || '',
            expectedText: request.expectedText || '',
            outputText: request.outputText || '',
            injectedSkills: injected
        });
    }

    private async handleLoadConfig(notifyReload: boolean): Promise<void> {
        try {
            const bundle = this.aiConfigService.loadBundle();
            const currentRepo = this.configService.getRepoName();
            const recentHistory = await this.aiHistoryService.search({ repo: currentRepo, limit: 100 });
            this.panel.webview.postMessage({
                command: 'aiChatConfigLoaded',
                bundle,
                daemonStatus: this.browserDaemon.getStatus(),
                hasRevertSnapshot: Boolean(this.patchService.getLastSnapshotDir()),
                currentRepo,
                activeSession: this.activeSession || null,
                history: recentHistory
            });
            if (notifyReload) {
                vscode.window.showInformationMessage('AI Chat YAML configurations reloaded.');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to load AI Chat configuration: ${msg}`);
        }
    }

    private async handleOpenConfigFile(message: any): Promise<void> {
        try {
            const kind = String(message.kind || '');
            let targetPath = '';
            if (kind === 'targets' || kind === 'contexts' || kind === 'outputs' || kind === 'validators') {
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
            const kind = message.kind === 'outputs' ? 'outputs' : 'contexts';
            const doc = message.doc as AiChatPresetsDocument;
            await this.aiConfigService.savePresets(kind, doc);
            await this.handleLoadConfig(false);
            vscode.window.showInformationMessage(`Saved AI Chat ${kind} YAML presets.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to save presets: ${msg}`);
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
            vscode.window.showWarningMessage('An AI Chat Playwright operation is already running.');
            return;
        }
        this.busy = true;
        try {
            const skillId = this.resolveSkillId(message.skillId);
            const target = this.aiConfigService.getTargetById(String(message.targetId || ''));
            if (!target) {
                throw new Error('No AI Chat target configured.');
            }
            const currentSkill = this.aiConfigService.loadSkill(skillId);
            const headless = typeof message.headless === 'boolean' ? message.headless : this.configService.getAiChatHeadless();

            this.postStatus(`Pulling "${currentSkill.name}" from ${target.name} Skills...`);
            const pulled = await this.playwrightService.syncSkillFromTarget(target, currentSkill, {
                profileDir: this.getProfileDir(),
                headless,
                idleTimeoutMs: this.configService.getAiChatChromeIdleTimeoutMs(),
                debugDir: this.getDebugDir(),
                onStatus: (text) => this.postStatus(text)
            });

            const saved = await this.aiConfigService.saveSkill(skillId, {
                name: pulled.name,
                description: pulled.description,
                instructions: pulled.instructions
            });
            postTerminalLog(this.panel, `\n🤖 [AI Chat] Synced local YAML skill "${saved.name}" from ${pulled.sourceUrl}\n`);
            await this.handleLoadConfig(false);
            this.panel.webview.postMessage({
                command: 'aiChatSkillSynced',
                skill: saved,
                sourceUrl: pulled.sourceUrl,
                daemonStatus: this.browserDaemon.getStatus()
            });
            vscode.window.showInformationMessage(`Updated local skill "${saved.name}" from ${target.name}.`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.panel.webview.postMessage({ command: 'aiChatRunError', error: msg, daemonStatus: this.browserDaemon.getStatus() });
            vscode.window.showErrorMessage(`Skill sync failed: ${msg}`);
        } finally {
            this.busy = false;
        }
    }

    private async handleCopyPrompt(message: any): Promise<void> {
        try {
            const request = (message.request || {}) as AiChatPromptRequest;
            const assembledPrompt = this.buildAssembledPrompt(request);
            if (!assembledPrompt.trim()) {
                vscode.window.showWarningMessage('Prompt is empty. Fill at least one block before copying.');
                return;
            }
            await vscode.env.clipboard.writeText(assembledPrompt);

            const target = this.aiConfigService.getTargetById(request.targetId);
            const repo = this.configService.getRepoName();
            const entry = await this.aiHistoryService.append({
                repo,
                targetId: target?.id || request.targetId || 'google-gemini',
                targetName: target?.name || 'Google Gemini',
                sessionName: request.sessionName?.trim() || this.activeSession?.sessionName || 'Clipboard Prompt',
                sessionUrl: request.sessionUrl?.trim() || this.activeSession?.sessionUrl || target?.baseUrl || '',
                isNewSession: Boolean(request.newSession),
                executionMode: 'clipboard',
                contextPresetId: request.contextPresetId || '',
                contextText: request.contextText || '',
                expectedText: request.expectedText || '',
                outputPresetId: request.outputPresetId || '',
                outputText: request.outputText || '',
                assembledPrompt,
                rawResponse: '',
                patchText: '',
                commitMessage: '',
                status: 'copied'
            });

            this.panel.webview.postMessage({
                command: 'aiChatPromptCopied',
                historyEntry: entry,
                assembledPrompt
            });
            vscode.window.showInformationMessage('Prompt copied to clipboard and saved to AI Chat history.');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to copy prompt: ${msg}`);
        }
    }

    private async handleRunPrompt(message: any): Promise<void> {
        if (this.busy) {
            vscode.window.showWarningMessage('An AI Chat Playwright operation is already running.');
            return;
        }
        this.busy = true;
        const request = (message.request || {}) as AiChatPromptRequest;
        const assembledPrompt = this.buildAssembledPrompt(request);
        if (!assembledPrompt.trim()) {
            this.busy = false;
            vscode.window.showWarningMessage('Prompt is empty. Fill at least one block before sending.');
            return;
        }

        const target = this.aiConfigService.getTargetById(request.targetId);
        if (!target) {
            this.busy = false;
            vscode.window.showErrorMessage('No AI Chat target configured in targets.yaml.');
            return;
        }

        const repo = this.configService.getRepoName();
        const historyEntry = await this.aiHistoryService.append({
            repo,
            targetId: target.id,
            targetName: target.name,
            sessionName: request.sessionName?.trim() || (request.newSession ? 'New Session' : (this.activeSession?.sessionName || target.name)),
            sessionUrl: request.newSession ? (target.newChatUrl || target.baseUrl) : (request.sessionUrl || this.activeSession?.sessionUrl || target.baseUrl),
            isNewSession: Boolean(request.newSession),
            executionMode: 'playwright',
            contextPresetId: request.contextPresetId || '',
            contextText: request.contextText || '',
            expectedText: request.expectedText || '',
            outputPresetId: request.outputPresetId || '',
            outputText: request.outputText || '',
            assembledPrompt,
            rawResponse: '',
            patchText: '',
            commitMessage: '',
            status: 'sent'
        });

        try {
            const headless = typeof request.headless === 'boolean' ? request.headless : this.configService.getAiChatHeadless();
            const effectiveRequest: AiChatPromptRequest = {
                ...request,
                sessionUrl: request.newSession ? undefined : (request.sessionUrl || this.activeSession?.sessionUrl)
            };

            const result = await this.playwrightService.sendPrompt(target, effectiveRequest, assembledPrompt, {
                profileDir: this.getProfileDir(),
                headless,
                idleTimeoutMs: this.configService.getAiChatChromeIdleTimeoutMs(),
                debugDir: this.getDebugDir(),
                onStatus: (text) => this.postStatus(text)
            });

            this.activeSession = {
                targetId: result.targetId,
                sessionUrl: result.sessionUrl,
                sessionName: result.sessionName,
                turnCount: result.turnCount
            };

            const updated = await this.aiHistoryService.update(historyEntry.id, {
                sessionName: result.sessionName,
                sessionUrl: result.sessionUrl,
                rawResponse: result.rawResponse,
                patchText: result.parsed.patchText,
                commitMessage: result.parsed.commitMessage,
                status: 'received'
            });

            postTerminalLog(
                this.panel,
                `\n🤖 [AI Chat] Response received from ${result.targetName} (${(result.durationMs / 1000).toFixed(1)}s, turn ${result.turnCount}, kind=${result.parsed.responseKind}).\n`
            );

            this.panel.webview.postMessage({
                command: 'aiChatRunResult',
                result,
                historyEntry: updated || historyEntry,
                activeSession: this.activeSession,
                daemonStatus: this.browserDaemon.getStatus()
            });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            await vscode.env.clipboard.writeText(assembledPrompt).then(undefined, () => {});
            await this.aiHistoryService.update(historyEntry.id, {
                status: 'error',
                errorMessage: msg
            });
            postTerminalLog(this.panel, `\n❌ [AI Chat] Playwright execution failed: ${msg}\n`);
            this.panel.webview.postMessage({
                command: 'aiChatRunError',
                error: `${msg} (Prompt copied to clipboard as fallback.)`,
                historyId: historyEntry.id,
                daemonStatus: this.browserDaemon.getStatus()
            });
        } finally {
            this.busy = false;
        }
    }

    private async handleParseResponse(message: any): Promise<void> {
        const rawResponse = String(message.rawResponse || '');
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
                    expectedText: req.expectedText || '',
                    outputPresetId: req.outputPresetId || '',
                    outputText: req.outputText || '',
                    assembledPrompt: this.buildAssembledPrompt(req),
                    rawResponse,
                    patchText: parsed.patchText,
                    commitMessage: parsed.commitMessage,
                    status: 'received'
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
            const files = await this.patchService.previewDiff(String(message.patchText || ''), workspaceRoot);
            vscode.window.showInformationMessage(`Opened diff preview for ${files.length} file(s).`);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Diff preview failed: ${msg}`);
        }
    }

    private async handleApplyPatch(message: any): Promise<void> {
        try {
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            const { doc: validatorsDoc } = this.aiConfigService.loadValidators();
            const tempPatchPath = this.configService.getAiChatPatchTempFilePath();
            const commitAfterValidation = message.commitAfterValidation !== false;
            const patchText = String(message.patchText || '');
            const commitMessage = String(message.commitMessage || '');
            const historyId = typeof message.historyId === 'string' ? message.historyId.trim() : '';

            this.postStatus(commitAfterValidation ? 'Applying patch, validating & committing...' : 'Applying patch & running validators...');
            const result = await this.patchService.applyAndCommit({
                patchText,
                commitMessage,
                commitAfterValidation,
                workspaceRoot,
                tempPatchPath,
                validators: validatorsDoc.validators,
                onLog: (line) => {
                    postTerminalLog(this.panel, `${line}\n`);
                    this.postStatus(line);
                }
            });

            const validationSummary = result.validators
                .map((v) => `${v.label}:${v.status}`)
                .join(', ');

            if (historyId) {
                await this.aiHistoryService.update(historyId, {
                    patchText,
                    commitMessage,
                    validationSummary,
                    commitSha: result.commitSha,
                    status: result.committed
                        ? 'committed'
                        : (result.applied && result.allValidatorsPassed ? 'validated' : 'error'),
                    errorMessage: result.error
                });
            }

            this.panel.webview.postMessage({
                command: 'aiChatPatchResult',
                result,
                hasRevertSnapshot: Boolean(this.patchService.getLastSnapshotDir())
            });

            if (result.committed) {
                vscode.window.showInformationMessage(
                    `Patch applied, validated, and committed${result.commitSha ? ` (${result.commitSha})` : ''}.`
                );
            } else if (result.applied && result.allValidatorsPassed) {
                vscode.window.showInformationMessage(`Patch applied and validated (${result.affectedFiles.length} file(s), uncommitted).`);
            } else if (result.error) {
                vscode.window.showWarningMessage(result.error);
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            this.panel.webview.postMessage({
                command: 'aiChatPatchResult',
                result: {
                    applied: false,
                    committed: false,
                    affectedFiles: [],
                    validators: [],
                    allValidatorsPassed: false,
                    error: msg
                },
                hasRevertSnapshot: Boolean(this.patchService.getLastSnapshotDir())
            });
            vscode.window.showErrorMessage(`Patch action failed: ${msg}`);
        }
    }

    private async handleRevertLastPatch(): Promise<void> {
        try {
            const confirm = await vscode.window.showWarningMessage(
                'Revert the last AI Chat patch using its recovery snapshot? Existing files will be restored and newly added files removed.',
                { modal: true },
                'Revert Patch'
            );
            if (confirm !== 'Revert Patch') {
                return;
            }
            const workspaceRoot = this.configService.getWorkspaceRootPath();
            const res = await this.patchService.revertLastPatch(workspaceRoot);
            vscode.window.showInformationMessage(
                `Reverted last AI Chat patch: restored ${res.restoredCount} file(s), removed ${res.removedNewCount} new file(s).`
            );
            this.panel.webview.postMessage({ command: 'aiChatPatchReverted', result: res });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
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
        this.panel.webview.postMessage({ command: 'aiChatHistoryResults', entries: [] });
    }

    private async handleCloseBrowser(): Promise<void> {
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
