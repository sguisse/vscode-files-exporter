import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatConfigBundle,
    AiChatModelOption,
    AiChatModelsDocument,
    AiChatNotebookItem,
    AiChatNotebooksDiffSummary,
    AiChatNotebooksDocument,
    AiChatPresetsDocument,
    AiChatPromptHistory,
    AiChatPromptHistoryEntry,
    AiChatPromptKind,
    AiChatPromptPreset,
    AiChatProviderCategory,
    AiChatReferenceKit,
    AiChatReferenceKitsDocument,
    AiChatSkillDefinition,
    AiChatSkillId,
    AiChatTargetConfig,
    AiChatTargetModelsConfig,
    AiChatTargetNotebooksConfig,
    AiChatTargetsDocument,
    AiChatTransport,
    AiChatValidatorRule,
    AiChatValidatorsDocument
} from '../../interfaces/ai-chat.interface';
import { ConfigService } from '../config.service';
import { parseSimpleYaml, stringifySimpleYaml } from '../simple-yaml.util';

export const GEMINI_SKILLS_URL = 'https://gemini.google.com/customize/skills';

export function normalizeGeminiSkillsUrl(rawUrl?: string): string {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed || /^https?:\/\/gemini\.google\.com\/skills\/?$/i.test(trimmed)) {
        return GEMINI_SKILLS_URL;
    }
    return trimmed;
}

export const AI_CHAT_SKILL_IDS: AiChatSkillId[] = [
    'git-patch-manifest-builder',
    'missing-files-list-builder'
];

export class AiChatConfigService {
    private readonly bundledDir: string;
    private readonly userFallbackDir: string;

    constructor(
        private readonly configService: ConfigService,
        extensionPath: string,
        globalStoragePath: string
    ) {
        this.bundledDir = path.join(extensionPath, 'assets', 'ai-chat');
        this.userFallbackDir = path.join(globalStoragePath, 'ai-chat');
    }

    private resolveFileLocations(settingKey: string, relativeAssetPath: string): {
        bundledPath: string;
        writablePath: string;
        hasExplicitSetting: boolean;
    } {
        const bundledPath = path.join(this.bundledDir, relativeAssetPath);
        const rawSetting = this.configService.getAiChatRawConfigSetting(settingKey);
        if (rawSetting) {
            return {
                bundledPath,
                writablePath: this.configService.resolveConfiguredPath(rawSetting, bundledPath),
                hasExplicitSetting: true
            };
        }
        return {
            bundledPath,
            writablePath: path.join(this.userFallbackDir, relativeAssetPath),
            hasExplicitSetting: false
        };
    }

    private resolveSkillsDirLocations(): {
        bundledDir: string;
        writableDir: string;
        hasExplicitSetting: boolean;
    } {
        const bundledDir = path.join(this.bundledDir, 'skills');
        const rawSetting = this.configService.getAiChatRawConfigSetting('skillsConfigDir');
        if (rawSetting) {
            return {
                bundledDir,
                writableDir: this.configService.resolveConfiguredPath(rawSetting, bundledDir),
                hasExplicitSetting: true
            };
        }
        return {
            bundledDir,
            writableDir: path.join(this.userFallbackDir, 'skills'),
            hasExplicitSetting: false
        };
    }

    private readYamlWithFallback<T>(writablePath: string, bundledPath: string): { data: T; activePath: string; isOverridden: boolean } {
        if (fs.existsSync(writablePath)) {
            const raw = fs.readFileSync(writablePath, 'utf8');
            return { data: parseSimpleYaml<T>(raw), activePath: writablePath, isOverridden: true };
        }
        if (fs.existsSync(bundledPath)) {
            const raw = fs.readFileSync(bundledPath, 'utf8');
            return { data: parseSimpleYaml<T>(raw), activePath: bundledPath, isOverridden: false };
        }
        return { data: {} as T, activePath: writablePath, isOverridden: false };
    }

    public async ensureWritableConfigFile(kind: 'targets' | 'models' | 'notebooks' | 'referenceKits' | 'contexts' | 'expecteds' | 'outputs' | 'validators'): Promise<string> {
        const mapping: Record<typeof kind, { key: string; rel: string }> = {
            targets: { key: 'targetsConfigPath', rel: 'targets.yaml' },
            models: { key: 'modelsConfigPath', rel: 'models.yaml' },
            notebooks: { key: 'notebooksConfigPath', rel: 'notebooks.yaml' },
            referenceKits: { key: 'referenceKitsConfigPath', rel: 'reference-kits.yaml' },
            contexts: { key: 'contextsConfigPath', rel: 'contexts.yaml' },
            expecteds: { key: 'expectedsConfigPath', rel: 'expecteds.yaml' },
            outputs: { key: 'outputsConfigPath', rel: 'outputs.yaml' },
            validators: { key: 'validatorsConfigPath', rel: 'validators.yaml' }
        };
        const entry = mapping[kind];
        const loc = this.resolveFileLocations(entry.key, entry.rel);
        if (!fs.existsSync(loc.writablePath)) {
            await fs.promises.mkdir(path.dirname(loc.writablePath), { recursive: true });
            if (fs.existsSync(loc.bundledPath)) {
                await fs.promises.copyFile(loc.bundledPath, loc.writablePath);
            } else {
                await fs.promises.writeFile(loc.writablePath, '', 'utf8');
            }
        }
        return loc.writablePath;
    }

    public async ensureWritableSkillFile(skillId: string): Promise<string> {
        const loc = this.resolveSkillsDirLocations();
        const fileName = `${skillId}.yaml`;
        const writablePath = path.join(loc.writableDir, fileName);
        const bundledPath = path.join(loc.bundledDir, fileName);
        if (!fs.existsSync(writablePath)) {
            await fs.promises.mkdir(path.dirname(writablePath), { recursive: true });
            if (fs.existsSync(bundledPath)) {
                await fs.promises.copyFile(bundledPath, writablePath);
            } else {
                const emptySkill = stringifySimpleYaml({ name: skillId, description: '', instructions: '' });
                await fs.promises.writeFile(writablePath, emptySkill, 'utf8');
            }
        }
        return writablePath;
    }

    private normalizeTransport(raw: unknown): AiChatTransport {
        const allowed: AiChatTransport[] = [
            'playwright-web',
            'vscode-lm',
            'copilot-sdk',
            'claude-agent-sdk',
            'ollama',
            'openai-compatible'
        ];
        const candidate = String(raw || '').trim() as AiChatTransport;
        return allowed.includes(candidate) ? candidate : 'playwright-web';
    }

    private inferCategory(transport: AiChatTransport, rawCategory?: unknown): AiChatProviderCategory {
        const candidate = String(rawCategory || '').trim() as AiChatProviderCategory;
        if (candidate === 'web-chat' || candidate === 'sdk' || candidate === 'local') {
            return candidate;
        }
        if (transport === 'vscode-lm' || transport === 'copilot-sdk' || transport === 'claude-agent-sdk') {
            return 'sdk';
        }
        if (transport === 'ollama' || transport === 'openai-compatible') {
            return 'local';
        }
        return 'web-chat';
    }

    private parseTargetEntry(t: any): AiChatTargetConfig {
        const transport = this.normalizeTransport(t?.transport);
        const category = this.inferCategory(transport, t?.category);
        const defaultBaseUrl = transport === 'ollama'
            ? 'http://localhost:11434'
            : (transport === 'playwright-web' ? 'https://gemini.google.com/app' : '');
        const baseUrl = String(t?.baseUrl ?? defaultBaseUrl).trim();
        const newChatUrl = String(t?.newChatUrl ?? baseUrl).trim();
        const parsedCtx = Number(t?.defaultContextLength);
        const executionMode = t?.executionMode === 'agent-direct' ? 'agent-direct' : (t?.executionMode === 'patch-only' ? 'patch-only' : undefined);

        return {
            id: String(t?.id || 'google-gemini'),
            name: String(t?.name || 'Google Gemini'),
            category,
            transport,
            ...(t?.description ? { description: String(t.description).trim() } : {}),
            baseUrl,
            newChatUrl,
            ...(transport === 'playwright-web'
                ? { skillsUrl: normalizeGeminiSkillsUrl(t?.skillsUrl) }
                : (t?.skillsUrl ? { skillsUrl: String(t.skillsUrl).trim() } : {})),
            ...(t?.vendor !== undefined ? { vendor: String(t.vendor).trim() } : {}),
            ...(t?.family !== undefined ? { family: String(t.family).trim() } : {}),
            ...(Number.isFinite(parsedCtx) && parsedCtx > 0 ? { defaultContextLength: Math.floor(parsedCtx) } : {}),
            ...(t?.keepAlive ? { keepAlive: String(t.keepAlive).trim() } : {}),
            ...(t?.secretRef ? { secretRef: String(t.secretRef).trim() } : {}),
            ...(executionMode ? { executionMode } : {}),
            timing: {
                stabilityMs: Number(t?.timing?.stabilityMs) || 1400,
                responseTimeoutMs: Number(t?.timing?.responseTimeoutMs) || 300000,
                signInTimeoutMs: Number(t?.timing?.signInTimeoutMs) || 300000
            },
            selectors: {
                input: Array.isArray(t?.selectors?.input) ? t.selectors.input.map(String) : [],
                sendButton: Array.isArray(t?.selectors?.sendButton) ? t.selectors.sendButton.map(String) : [],
                stopButton: Array.isArray(t?.selectors?.stopButton) ? t.selectors.stopButton.map(String) : [],
                newChatButton: Array.isArray(t?.selectors?.newChatButton) ? t.selectors.newChatButton.map(String) : [],
                responseContainer: Array.isArray(t?.selectors?.responseContainer) ? t.selectors.responseContainer.map(String) : [],
                copyResponseButton: Array.isArray(t?.selectors?.copyResponseButton) ? t.selectors.copyResponseButton.map(String) : [],
                sessionTitle: Array.isArray(t?.selectors?.sessionTitle) ? t.selectors.sessionTitle.map(String) : [],
                attachmentMenuButton: Array.isArray(t?.selectors?.attachmentMenuButton) ? t.selectors.attachmentMenuButton.map(String) : [],
                attachmentFilesItem: Array.isArray(t?.selectors?.attachmentFilesItem) ? t.selectors.attachmentFilesItem.map(String) : [],
                attachmentNotebooksItem: Array.isArray(t?.selectors?.attachmentNotebooksItem) ? t.selectors.attachmentNotebooksItem.map(String) : [],
                notebookModalContainer: Array.isArray(t?.selectors?.notebookModalContainer) ? t.selectors.notebookModalContainer.map(String) : [],
                notebookModalItem: Array.isArray(t?.selectors?.notebookModalItem) ? t.selectors.notebookModalItem.map(String) : [],
                notebookModalAddButton: Array.isArray(t?.selectors?.notebookModalAddButton) ? t.selectors.notebookModalAddButton.map(String) : [],
                notebookModalCancelButton: Array.isArray(t?.selectors?.notebookModalCancelButton) ? t.selectors.notebookModalCancelButton.map(String) : [],
                skillListItem: Array.isArray(t?.selectors?.skillListItem) ? t.selectors.skillListItem.map(String) : [],
                skillNameField: Array.isArray(t?.selectors?.skillNameField) ? t.selectors.skillNameField.map(String) : [],
                skillDescriptionField: Array.isArray(t?.selectors?.skillDescriptionField) ? t.selectors.skillDescriptionField.map(String) : [],
                skillInstructionsField: Array.isArray(t?.selectors?.skillInstructionsField) ? t.selectors.skillInstructionsField.map(String) : []
            }
        };
    }

    public loadTargets(): { doc: AiChatTargetsDocument; activePath: string } {
        const loc = this.resolveFileLocations('targetsConfigPath', 'targets.yaml');
        const { data, activePath, isOverridden } = this.readYamlWithFallback<Partial<AiChatTargetsDocument>>(loc.writablePath, loc.bundledPath);
        const rawTargets = Array.isArray(data.targets) ? data.targets : [];
        const configuredIds = new Set(rawTargets.map((t: any) => String(t?.id || '').trim()).filter(Boolean));
        const targets: AiChatTargetConfig[] = rawTargets
            .filter((t: any) => t?.enabled !== false)
            .map((t: any) => this.parseTargetEntry(t));

        const allowBundledMerge = (data as { disableBundledMerge?: boolean })?.disableBundledMerge !== true;
        if (isOverridden && allowBundledMerge && fs.existsSync(loc.bundledPath)) {
            const bundledData = parseSimpleYaml<Partial<AiChatTargetsDocument>>(fs.readFileSync(loc.bundledPath, 'utf8'));
            const bundledTargets = (Array.isArray(bundledData.targets) ? bundledData.targets : [])
                .filter((t: any) => t?.enabled !== false)
                .map((t: any) => this.parseTargetEntry(t));
            for (const bt of bundledTargets) {
                if (!configuredIds.has(bt.id)) {
                    configuredIds.add(bt.id);
                    targets.push(bt);
                }
            }
        }

        const defaultTargetId = String(data.defaultTargetId || targets[0]?.id || 'google-gemini');
        return { doc: { defaultTargetId, targets }, activePath };
    }

    public async setDefaultTarget(targetId: string): Promise<{ activePath: string; defaultTargetId: string; targetName: string }> {
        const cleanId = String(targetId || '').trim();
        if (!cleanId) {
            throw new Error('Target ID cannot be empty.');
        }
        const { doc } = this.loadTargets();
        const target = doc.targets.find((t) => t.id === cleanId);
        if (!target) {
            throw new Error(`Target "${cleanId}" not found in targets.yaml.`);
        }
        const targetPath = await this.ensureWritableConfigFile('targets');
        const raw = fs.existsSync(targetPath) ? fs.readFileSync(targetPath, 'utf8').replace(/\r\n/g, '\n') : '';
        const newLine = `defaultTargetId: ${JSON.stringify(cleanId)}`;
        let updated: string;
        if (/^defaultTargetId\s*:.*$/m.test(raw)) {
            updated = raw.replace(/^defaultTargetId\s*:.*$/m, newLine);
        } else if (raw.trim()) {
            updated = `${newLine}\n${raw}`;
        } else {
            updated = `${newLine}\ntargets: []\n`;
        }
        const finalContent = updated.endsWith('\n') ? updated : `${updated}\n`;
        await fs.promises.writeFile(targetPath, finalContent, 'utf8');
        return { activePath: targetPath, defaultTargetId: cleanId, targetName: target.name };
    }

    public loadPresets(kind: 'contexts' | 'expecteds' | 'outputs'): { doc: AiChatPresetsDocument; activePath: string } {
        const settingKey = `${kind}ConfigPath`;
        const relPath = `${kind}.yaml`;
        const loc = this.resolveFileLocations(settingKey, relPath);
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatPresetsDocument>>(loc.writablePath, loc.bundledPath);
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const items: AiChatPromptPreset[] = rawItems.map((item: any, idx: number) => ({
            id: String(item?.id || `${kind}-${idx + 1}`),
            label: String(item?.label || item?.id || `Preset ${idx + 1}`),
            content: String(item?.content ?? '')
        }));
        const defaultId = String(data.defaultId || items[0]?.id || '');
        return { doc: { defaultId, items }, activePath };
    }

    public async savePresets(kind: 'contexts' | 'expecteds' | 'outputs', doc: AiChatPresetsDocument): Promise<string> {
        const targetPath = await this.ensureWritableConfigFile(kind);
        const sanitized: AiChatPresetsDocument = {
            defaultId: String(doc.defaultId || doc.items[0]?.id || ''),
            items: (doc.items || []).map((item, idx) => ({
                id: String(item.id || `${kind}-${idx + 1}`).trim(),
                label: String(item.label || `Preset ${idx + 1}`).trim(),
                content: String(item.content ?? '')
            }))
        };
        await fs.promises.writeFile(targetPath, stringifySimpleYaml(sanitized), 'utf8');
        return targetPath;
    }

    // Sent prompts stay in the extension's own storage, never beside a preset file that may be shared.
    private promptHistoryPath(kind: AiChatPromptKind): string {
        return path.join(this.userFallbackDir, `${kind}-history.yaml`);
    }

    /** Sent contents of one prompt block, oldest first. */
    public loadPromptHistory(kind: AiChatPromptKind): AiChatPromptHistoryEntry[] {
        const file = this.promptHistoryPath(kind);
        if (!fs.existsSync(file)) {
            return [];
        }
        const data = parseSimpleYaml<{ entries?: any[] }>(fs.readFileSync(file, 'utf8'));
        return (Array.isArray(data.entries) ? data.entries : [])
            .map((entry: any) => ({ at: String(entry?.at || ''), content: String(entry?.content ?? '') }))
            .filter((entry) => entry.at && entry.content.trim());
    }

    public loadPromptHistories(): AiChatPromptHistory {
        return {
            contexts: this.loadPromptHistory('contexts'),
            expecteds: this.loadPromptHistory('expecteds'),
            outputs: this.loadPromptHistory('outputs')
        };
    }

    public addPromptHistory(kind: AiChatPromptKind, content: string): void {
        // Normalized the way YAML reads it back, so an identical send is recognized.
        const text = String(content || '').replace(/\r\n/g, '\n').replace(/^[ \t]+$/gm, '').trimEnd();
        const entries = this.loadPromptHistory(kind);
        if (!text || entries[entries.length - 1]?.content === text) {
            return;
        }
        // ponytail: the file is rewritten on each send; the 100-entry cap keeps that cheap.
        this.writePromptHistory(kind, [...entries, { at: new Date().toISOString(), content: text }].slice(-100));
    }

    public removePromptHistory(kind: AiChatPromptKind, at: string): void {
        this.writePromptHistory(kind, this.loadPromptHistory(kind).filter((entry) => entry.at !== at));
    }

    private writePromptHistory(kind: AiChatPromptKind, entries: AiChatPromptHistoryEntry[]): void {
        const file = this.promptHistoryPath(kind);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, stringifySimpleYaml({ entries }), 'utf8');
    }

    public loadSkill(skillId: string): AiChatSkillDefinition {
        const loc = this.resolveSkillsDirLocations();
        const fileName = `${skillId}.yaml`;
        const writablePath = path.join(loc.writableDir, fileName);
        const bundledPath = path.join(loc.bundledDir, fileName);
        const { data, activePath, isOverridden } = this.readYamlWithFallback<{
            name?: string;
            description?: string;
            instructions?: string;
        }>(writablePath, bundledPath);

        let createdAt: string | undefined;
        let modifiedAt: string | undefined;
        try {
            if (activePath && fs.existsSync(activePath)) {
                const stat = fs.statSync(activePath);
                const birthMs = stat.birthtimeMs > 0
                    ? stat.birthtimeMs
                    : (stat.ctimeMs > 0 ? stat.ctimeMs : stat.mtimeMs);
                if (Number.isFinite(birthMs) && birthMs > 0) {
                    createdAt = new Date(birthMs).toISOString();
                }
                if (Number.isFinite(stat.mtimeMs) && stat.mtimeMs > 0) {
                    modifiedAt = new Date(stat.mtimeMs).toISOString();
                }
            }
        } catch {
            // ignore filesystem stat errors
        }

        return {
            id: skillId as AiChatSkillId,
            filePath: activePath,
            isOverridden,
            isExtra: !AI_CHAT_SKILL_IDS.includes(skillId as AiChatSkillId),
            name: String(data.name || skillId),
            description: String(data.description || ''),
            instructions: String(data.instructions || ''),
            ...(createdAt ? { createdAt } : {}),
            ...(modifiedAt ? { modifiedAt } : {})
        };
    }

    public async saveSkill(
        skillId: string,
        payload: { name: string; description: string; instructions: string }
    ): Promise<AiChatSkillDefinition> {
        const targetPath = await this.ensureWritableSkillFile(skillId);
        const yamlContent = stringifySimpleYaml({
            name: String(payload.name || '').trim(),
            description: String(payload.description || '').trim(),
            instructions: String(payload.instructions || '')
        });
        await fs.promises.writeFile(targetPath, yamlContent, 'utf8');
        return this.loadSkill(skillId);
    }

    public listExtraSkills(): AiChatSkillDefinition[] {
        const loc = this.resolveSkillsDirLocations();
        const builtInSet = new Set<string>(AI_CHAT_SKILL_IDS);
        const discoveredIds = new Set<string>();

        for (const dir of [loc.bundledDir, loc.writableDir]) {
            if (!fs.existsSync(dir)) {
                continue;
            }
            try {
                const entries = fs.readdirSync(dir, { withFileTypes: true });
                for (const entry of entries) {
                    if (!entry.isFile()) continue;
                    if (!/\.ya?ml$/i.test(entry.name)) continue;
                    const skillId = entry.name.replace(/\.ya?ml$/i, '').trim();
                    if (!skillId || builtInSet.has(skillId)) continue;
                    discoveredIds.add(skillId);
                }
            } catch {
                // ignore unreadable skill directories
            }
        }

        return Array.from(discoveredIds)
            .map((id) => this.loadSkill(id))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    }

    public hasSkillFile(skillId: string): boolean {
        const clean = String(skillId || '').trim();
        if (!clean || clean.includes('..') || /[\\/]/.test(clean)) {
            return false;
        }
        const loc = this.resolveSkillsDirLocations();
        const fileName = `${clean}.yaml`;
        return fs.existsSync(path.join(loc.writableDir, fileName)) || fs.existsSync(path.join(loc.bundledDir, fileName));
    }

    public async deleteExtraSkill(skillId: string): Promise<{ id: string; deletedPath: string; stillBundled: boolean }> {
        const clean = String(skillId || '').trim();
        if (!clean || clean.includes('..') || /[\\/]/.test(clean)) {
            throw new Error(`Invalid AI Chat skill id: ${String(skillId)}`);
        }
        if (AI_CHAT_SKILL_IDS.includes(clean as AiChatSkillId)) {
            throw new Error(`Built-in skill "${clean}" cannot be deleted.`);
        }
        const loc = this.resolveSkillsDirLocations();
        const writableCandidates = [
            path.join(loc.writableDir, `${clean}.yaml`),
            path.join(loc.writableDir, `${clean}.yml`)
        ];
        const bundledCandidates = [
            path.join(loc.bundledDir, `${clean}.yaml`),
            path.join(loc.bundledDir, `${clean}.yml`)
        ];
        let deletedPath = '';
        for (const candidate of writableCandidates) {
            if (fs.existsSync(candidate)) {
                await fs.promises.unlink(candidate);
                deletedPath = candidate;
            }
        }
        const stillBundled = bundledCandidates.some((candidate) => fs.existsSync(candidate));
        if (!deletedPath && stillBundled) {
            throw new Error(`Skill "${clean}" is a bundled read-only skill and cannot be deleted.`);
        }
        if (!deletedPath) {
            throw new Error(`Extra skill "${clean}" was not found in ${loc.writableDir}.`);
        }
        return { id: clean, deletedPath, stillBundled };
    }

    public loadValidators(): { doc: AiChatValidatorsDocument; activePath: string } {
        const loc = this.resolveFileLocations('validatorsConfigPath', 'validators.yaml');
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatValidatorsDocument>>(loc.writablePath, loc.bundledPath);
        const rawList = Array.isArray(data.validators) ? data.validators : [];
        const validators: AiChatValidatorRule[] = rawList.map((rule: any, idx: number) => ({
            id: String(rule?.id || `validator-${idx + 1}`),
            label: String(rule?.label || rule?.id || `Validator ${idx + 1}`),
            enabled: rule?.enabled !== false,
            extensions: Array.isArray(rule?.extensions) ? rule.extensions.map((e: unknown) => String(e).toLowerCase()) : [],
            detectFiles: Array.isArray(rule?.detectFiles) ? rule.detectFiles.map(String) : undefined,
            requirePackageScript: rule?.requirePackageScript ? String(rule.requirePackageScript) : undefined,
            optionalTool: Boolean(rule?.optionalTool),
            command: String(rule?.command || ''),
            args: Array.isArray(rule?.args) ? rule.args.map(String) : [],
            timeoutMs: Number(rule?.timeoutMs) || 120000
        })).filter((r) => r.command.length > 0);

        return { doc: { validators }, activePath };
    }

    private parseTargetModelsEntry(t: any): AiChatTargetModelsConfig {
        const rawOptions = Array.isArray(t?.options) ? t.options : [];
        const options: AiChatModelOption[] = rawOptions.map((opt: any, idx: number) => {
            const maxTokens = Number(opt?.maxInputTokens);
            return {
                id: String(opt?.id || `model-${idx + 1}`),
                label: String(opt?.label || opt?.model || `Model ${idx + 1}`),
                model: String(opt?.model || ''),
                level: String(opt?.level || ''),
                modelMatchTexts: Array.isArray(opt?.modelMatchTexts) ? opt.modelMatchTexts.map(String) : [],
                levelMatchTexts: Array.isArray(opt?.levelMatchTexts) ? opt.levelMatchTexts.map(String) : [],
                ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { maxInputTokens: Math.floor(maxTokens) } : {}),
                ...(typeof opt?.supportsThinking === 'boolean' ? { supportsThinking: opt.supportsThinking } : {}),
                ...(opt?.family ? { family: String(opt.family).trim() } : {}),
                ...(opt?.sizeLabel ? { sizeLabel: String(opt.sizeLabel).trim() } : {})
            };
        });
        return {
            targetId: String(t?.targetId || 'google-gemini'),
            defaultOptionId: String(t?.defaultOptionId || options[0]?.id || 'auto'),
            pickerSelectors: Array.isArray(t?.pickerSelectors) ? t.pickerSelectors.map(String) : [],
            levelMenuTexts: Array.isArray(t?.levelMenuTexts) ? t.levelMenuTexts.map(String) : [],
            options
        };
    }

    public loadModels(): { doc: AiChatModelsDocument; activePath: string } {
        const loc = this.resolveFileLocations('modelsConfigPath', 'models.yaml');
        const { data, activePath, isOverridden } = this.readYamlWithFallback<Partial<AiChatModelsDocument>>(loc.writablePath, loc.bundledPath);
        const rawTargets = Array.isArray(data.targets) ? data.targets : [];
        const targets: AiChatTargetModelsConfig[] = rawTargets.map((t: any) => this.parseTargetModelsEntry(t));

        if (isOverridden && fs.existsSync(loc.bundledPath)) {
            const bundledData = parseSimpleYaml<Partial<AiChatModelsDocument>>(fs.readFileSync(loc.bundledPath, 'utf8'));
            const bundledTargets = (Array.isArray(bundledData.targets) ? bundledData.targets : []).map((t: any) => this.parseTargetModelsEntry(t));
            const existingIds = new Set(targets.map((t) => t.targetId));
            for (const bt of bundledTargets) {
                if (!existingIds.has(bt.targetId)) {
                    targets.push(bt);
                }
            }
        }
        return { doc: { targets }, activePath };
    }

    public getTargetModelsConfig(targetId: string): AiChatTargetModelsConfig | undefined {
        const { doc } = this.loadModels();
        if (!targetId) {
            return doc.targets[0];
        }
        return doc.targets.find((t) => t.targetId === targetId);
    }

    public readModelsYamlRaw(): { rawYaml: string; activePath: string; isOverridden: boolean } {
        const loc = this.resolveFileLocations('modelsConfigPath', 'models.yaml');
        if (fs.existsSync(loc.writablePath)) {
            return {
                rawYaml: fs.readFileSync(loc.writablePath, 'utf8'),
                activePath: loc.writablePath,
                isOverridden: true
            };
        }
        if (fs.existsSync(loc.bundledPath)) {
            return {
                rawYaml: fs.readFileSync(loc.bundledPath, 'utf8'),
                activePath: loc.bundledPath,
                isOverridden: false
            };
        }
        return { rawYaml: '', activePath: loc.writablePath, isOverridden: false };
    }

    public buildProposedModelsYaml(updatedTarget: AiChatTargetModelsConfig): {
        currentYaml: string;
        proposedYaml: string;
        activePath: string;
    } {
        const current = this.readModelsYamlRaw();
        const { doc } = this.loadModels();
        const idx = doc.targets.findIndex((t) => t.targetId === updatedTarget.targetId);
        const targets = idx >= 0
            ? doc.targets.map((t, i) => (i === idx ? updatedTarget : t))
            : [...doc.targets, updatedTarget];
        const proposedYaml = stringifySimpleYaml({ targets });
        return {
            currentYaml: current.rawYaml,
            proposedYaml,
            activePath: current.activePath
        };
    }

    public async saveModelsYamlRaw(rawYaml: string): Promise<{ activePath: string; doc: AiChatModelsDocument }> {
        const normalized = String(rawYaml || '').replace(/\r\n/g, '\n');
        if (!normalized.trim()) {
            throw new Error('models.yaml content cannot be empty.');
        }
        const parsed = parseSimpleYaml<Partial<AiChatModelsDocument>>(normalized);
        if (!parsed || !Array.isArray(parsed.targets) || parsed.targets.length === 0) {
            throw new Error('Invalid models.yaml: expected a non-empty "targets" list.');
        }
        for (const t of parsed.targets) {
            if (!t || !String((t as any).targetId || '').trim() || !Array.isArray((t as any).options)) {
                throw new Error('Invalid models.yaml: each target entry must define "targetId" and an "options" list.');
            }
        }
        const targetPath = await this.ensureWritableConfigFile('models');
        const finalContent = normalized.endsWith('\n') ? normalized : `${normalized}\n`;
        await fs.promises.writeFile(targetPath, finalContent, 'utf8');
        const reloaded = this.loadModels();
        return { activePath: targetPath, doc: reloaded.doc };
    }

    public async setDefaultModel(
        targetId: string,
        modelId: string
    ): Promise<{ activePath: string; targetId: string; defaultOptionId: string; optionLabel: string }> {
        const cleanTargetId = String(targetId || '').trim();
        const cleanModelId = String(modelId || '').trim();
        if (!cleanTargetId || !cleanModelId) {
            throw new Error('Target ID and Model ID are required to set a default model.');
        }
        const { doc } = this.loadModels();
        const targetIdx = doc.targets.findIndex((t) => t.targetId === cleanTargetId);
        if (targetIdx < 0) {
            throw new Error(`No models configuration found for target "${cleanTargetId}" in models.yaml.`);
        }
        const targetCfg = doc.targets[targetIdx];
        const matchedOption = targetCfg.options.find((o) => o.id === cleanModelId);
        if (!matchedOption) {
            throw new Error(`Model "${cleanModelId}" not found for target "${cleanTargetId}" in models.yaml.`);
        }
        const updatedTargets = doc.targets.map((t, idx) =>
            idx === targetIdx ? { ...t, defaultOptionId: matchedOption.id } : t
        );
        const targetPath = await this.ensureWritableConfigFile('models');
        await fs.promises.writeFile(targetPath, stringifySimpleYaml({ targets: updatedTargets }), 'utf8');
        return {
            activePath: targetPath,
            targetId: cleanTargetId,
            defaultOptionId: matchedOption.id,
            optionLabel: matchedOption.label || matchedOption.id
        };
    }

    public normalizeNotebookSortKey(title: string): string {
        const raw = String(title || '').trim();
        const stripped = raw
            .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
            .trim();
        const base = stripped || raw;
        return base
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    }

    private stripLeadingEmoji(title: string): string {
        return String(title || '')
            .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
            .trim();
    }

    private slugifyConfigId(value: string, fallbackPrefix: string): string {
        const slug = this.normalizeNotebookSortKey(value)
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return slug || `${fallbackPrefix}-${Date.now()}`;
    }

    public sortNotebooksAlphabetically(notebooks: AiChatNotebookItem[]): AiChatNotebookItem[] {
        return [...notebooks].sort((a, b) => {
            const keyA = this.normalizeNotebookSortKey(a.title);
            const keyB = this.normalizeNotebookSortKey(b.title);
            const primary = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
            if (primary !== 0) {
                return primary;
            }
            return String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
        });
    }

    private serializeNotebookForYaml(item: AiChatNotebookItem): Record<string, unknown> {
        const out: Record<string, unknown> = {
            id: item.id,
            title: item.title
        };
        if (typeof item.sourcesCount === 'number' && Number.isFinite(item.sourcesCount)) {
            out.sourcesCount = item.sourcesCount;
        }
        if (item.createdLabel) {
            out.createdLabel = item.createdLabel;
        }
        if (item.updatedLabel) {
            out.updatedLabel = item.updatedLabel;
        }
        if (item.lastModifiedAt) {
            out.lastModifiedAt = item.lastModifiedAt;
        }
        if (typeof item.recentOrder === 'number' && Number.isFinite(item.recentOrder) && item.recentOrder > 0) {
            out.recentOrder = item.recentOrder;
        }
        out.matchTexts = Array.from(new Set(item.matchTexts.map((t) => String(t || '').trim()).filter(Boolean)));
        if (item.alias) {
            out.alias = item.alias;
        }
        if (item.tags && item.tags.length > 0) {
            out.tags = item.tags;
        }
        return out;
    }

    public loadNotebooks(): { doc: AiChatNotebooksDocument; activePath: string } {
        const loc = this.resolveFileLocations('notebooksConfigPath', 'notebooks.yaml');
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatNotebooksDocument>>(loc.writablePath, loc.bundledPath);
        const rawTargets = Array.isArray(data.targets) ? data.targets : [];
        const targets: AiChatTargetNotebooksConfig[] = rawTargets.map((t: any) => {
            const rawItems = Array.isArray(t?.notebooks) ? t.notebooks : [];
            const notebooks: AiChatNotebookItem[] = rawItems
                .map((nb: any, idx: number): AiChatNotebookItem => {
                    const title = String(nb?.title || nb?.name || '').trim();
                    const id = String(nb?.id || '').trim() || this.slugifyConfigId(title, `notebook-${idx + 1}`);
                    const parsedCount = nb?.sourcesCount !== undefined && nb?.sourcesCount !== ''
                        ? Number(nb.sourcesCount)
                        : undefined;
                    const parsedRecentOrder = nb?.recentOrder !== undefined && nb?.recentOrder !== ''
                        ? Number(nb.recentOrder)
                        : undefined;
                    const matchTexts = Array.isArray(nb?.matchTexts)
                        ? nb.matchTexts.map((m: unknown) => String(m || '').trim()).filter(Boolean)
                        : (title ? [title] : []);
                    return {
                        id,
                        title: title || id,
                        ...(parsedCount !== undefined && Number.isFinite(parsedCount) ? { sourcesCount: parsedCount } : {}),
                        ...(nb?.createdLabel ? { createdLabel: String(nb.createdLabel).trim() } : {}),
                        ...(nb?.updatedLabel ? { updatedLabel: String(nb.updatedLabel).trim() } : {}),
                        ...(nb?.lastModifiedAt ? { lastModifiedAt: String(nb.lastModifiedAt).trim() } : {}),
                        ...(parsedRecentOrder !== undefined && Number.isFinite(parsedRecentOrder) && parsedRecentOrder > 0 ? { recentOrder: parsedRecentOrder } : {}),
                        matchTexts: matchTexts.length > 0 ? matchTexts : [title || id],
                        ...(nb?.alias ? { alias: String(nb.alias).trim() } : {}),
                        ...(Array.isArray(nb?.tags) && nb.tags.length > 0 ? { tags: nb.tags.map((tag: unknown) => String(tag).trim()).filter(Boolean) } : {})
                    };
                })
                .filter((nb: AiChatNotebookItem) => nb.title.length > 0);
            return {
                targetId: String(t?.targetId || 'google-gemini'),
                notebooks: this.sortNotebooksAlphabetically(notebooks)
            };
        });
        return { doc: { targets }, activePath };
    }

    public getTargetNotebooksConfig(targetId: string): AiChatTargetNotebooksConfig | undefined {
        const { doc } = this.loadNotebooks();
        if (!targetId) {
            return doc.targets[0];
        }
        return doc.targets.find((t) => t.targetId === targetId);
    }

    public readNotebooksYamlRaw(): { rawYaml: string; activePath: string; isOverridden: boolean } {
        const loc = this.resolveFileLocations('notebooksConfigPath', 'notebooks.yaml');
        if (fs.existsSync(loc.writablePath)) {
            return {
                rawYaml: fs.readFileSync(loc.writablePath, 'utf8'),
                activePath: loc.writablePath,
                isOverridden: true
            };
        }
        if (fs.existsSync(loc.bundledPath)) {
            return {
                rawYaml: fs.readFileSync(loc.bundledPath, 'utf8'),
                activePath: loc.bundledPath,
                isOverridden: false
            };
        }
        return { rawYaml: '', activePath: loc.writablePath, isOverridden: false };
    }

    private matchesTruncatedTitle(a: string, b: string): boolean {
        const clean = (s: string) => this.normalizeNotebookSortKey(s).replace(/\.{3}$|…$/, '').trim();
        const normA = clean(a);
        const normB = clean(b);
        if (normA.length < 12 || normB.length < 12) {
            return false;
        }
        const aTrunc = /(\.{3}|…)$/.test(a.trim());
        const bTrunc = /(\.{3}|…)$/.test(b.trim());
        if (aTrunc && normB.startsWith(normA)) {
            return true;
        }
        if (bTrunc && normA.startsWith(normB)) {
            return true;
        }
        return false;
    }

    public mergeNotebooksForTarget(
        existingTarget: AiChatTargetNotebooksConfig | undefined,
        targetId: string,
        scrapedNotebooks: AiChatNotebookItem[],
        options?: { ignoreCountsOnly?: boolean }
    ): { mergedTarget: AiChatTargetNotebooksConfig; summary: AiChatNotebooksDiffSummary } {
        const ignoreCountsOnly = Boolean(options?.ignoreCountsOnly);
        const existingList = existingTarget?.notebooks || [];
        const matchedExistingIds = new Set<string>();
        const usedIds = new Set<string>();
        const merged: AiChatNotebookItem[] = [];

        let added = 0;
        let countsChanged = 0;

        for (const scraped of scrapedNotebooks) {
            const scrapedTitle = String(scraped.title || '').trim();
            if (!scrapedTitle) {
                continue;
            }
            const scrapedKey = this.normalizeNotebookSortKey(scrapedTitle);
            const existing = existingList.find((ex) => {
                if (matchedExistingIds.has(ex.id)) {
                    return false;
                }
                if (scraped.id && ex.id === scraped.id) {
                    return true;
                }
                if (ex.title.trim().toLowerCase() === scrapedTitle.toLowerCase()) {
                    return true;
                }
                if (this.normalizeNotebookSortKey(ex.title) === scrapedKey) {
                    return true;
                }
                if (this.matchesTruncatedTitle(scrapedTitle, ex.title)) {
                    return true;
                }
                return ex.matchTexts.some((mt) => this.normalizeNotebookSortKey(mt) === scrapedKey);
            });

            if (existing) {
                matchedExistingIds.add(existing.id);
                const scrapedIsTruncated = /(\.{3}|…)$/.test(scrapedTitle);
                const existingIsTruncated = /(\.{3}|…)$/.test(existing.title.trim());
                const chosenTitle = (scrapedIsTruncated && !existingIsTruncated && existing.title.length > scrapedTitle.length)
                    ? existing.title
                    : scrapedTitle;

                const countDiffers = typeof scraped.sourcesCount === 'number'
                    && Number.isFinite(scraped.sourcesCount)
                    && scraped.sourcesCount !== existing.sourcesCount;
                const createdDiffers = Boolean(scraped.createdLabel)
                    && scraped.createdLabel !== existing.createdLabel;
                const updatedDiffers = Boolean(scraped.updatedLabel)
                    && scraped.updatedLabel !== existing.updatedLabel;
                const recentDiffers = typeof scraped.recentOrder === 'number'
                    && Number.isFinite(scraped.recentOrder)
                    && scraped.recentOrder !== existing.recentOrder;
                const titleDiffers = chosenTitle !== existing.title;
                if (countDiffers || createdDiffers || updatedDiffers || recentDiffers) {
                    countsChanged++;
                }

                const effectiveCount = ignoreCountsOnly
                    ? (existing.sourcesCount !== undefined ? existing.sourcesCount : scraped.sourcesCount)
                    : (scraped.sourcesCount !== undefined ? scraped.sourcesCount : existing.sourcesCount);
                const effectiveCreated = ignoreCountsOnly
                    ? (existing.createdLabel || scraped.createdLabel)
                    : (scraped.createdLabel || existing.createdLabel);
                const effectiveUpdated = ignoreCountsOnly
                    ? (existing.updatedLabel || scraped.updatedLabel)
                    : (scraped.updatedLabel || existing.updatedLabel);
                const effectiveRecentOrder = ignoreCountsOnly
                    ? (existing.recentOrder !== undefined ? existing.recentOrder : scraped.recentOrder)
                    : (scraped.recentOrder !== undefined ? scraped.recentOrder : existing.recentOrder);
                const effectiveLastModifiedAt = ignoreCountsOnly
                    ? (existing.lastModifiedAt || scraped.lastModifiedAt)
                    : (scraped.lastModifiedAt
                        || ((countDiffers || titleDiffers || updatedDiffers) ? new Date().toISOString() : existing.lastModifiedAt));
                const strippedTitle = this.stripLeadingEmoji(chosenTitle);
                const matchTexts = Array.from(new Set([
                    chosenTitle,
                    ...(strippedTitle && strippedTitle !== chosenTitle ? [strippedTitle] : []),
                    ...existing.matchTexts,
                    ...(scraped.matchTexts || [])
                ].map((t) => String(t || '').trim()).filter(Boolean)));

                usedIds.add(existing.id);
                merged.push({
                    id: existing.id,
                    title: chosenTitle,
                    ...(effectiveCount !== undefined && Number.isFinite(effectiveCount) ? { sourcesCount: effectiveCount } : {}),
                    ...(effectiveCreated ? { createdLabel: effectiveCreated } : {}),
                    ...(effectiveUpdated ? { updatedLabel: effectiveUpdated } : {}),
                    ...(effectiveLastModifiedAt ? { lastModifiedAt: effectiveLastModifiedAt } : {}),
                    ...(effectiveRecentOrder !== undefined && Number.isFinite(effectiveRecentOrder) && effectiveRecentOrder > 0 ? { recentOrder: effectiveRecentOrder } : {}),
                    matchTexts,
                    ...(existing.alias ? { alias: existing.alias } : {}),
                    ...(existing.tags && existing.tags.length > 0 ? { tags: existing.tags } : {})
                });
            } else {
                added++;
                const baseId = scraped.id?.trim() || this.slugifyConfigId(scrapedTitle, 'notebook');
                let uniqueId = baseId;
                let suffix = 2;
                while (usedIds.has(uniqueId)) {
                    uniqueId = `${baseId}-${suffix++}`;
                }
                usedIds.add(uniqueId);
                const strippedTitle = this.stripLeadingEmoji(scrapedTitle);
                const matchTexts = Array.from(new Set([
                    scrapedTitle,
                    ...(strippedTitle && strippedTitle !== scrapedTitle ? [strippedTitle] : []),
                    ...(scraped.matchTexts || [])
                ].map((t) => String(t || '').trim()).filter(Boolean)));
                merged.push({
                    id: uniqueId,
                    title: scrapedTitle,
                    ...(typeof scraped.sourcesCount === 'number' && Number.isFinite(scraped.sourcesCount) ? { sourcesCount: scraped.sourcesCount } : {}),
                    ...(scraped.createdLabel ? { createdLabel: scraped.createdLabel } : {}),
                    ...(scraped.updatedLabel ? { updatedLabel: scraped.updatedLabel } : {}),
                    ...(scraped.lastModifiedAt ? { lastModifiedAt: scraped.lastModifiedAt } : {}),
                    ...(typeof scraped.recentOrder === 'number' && Number.isFinite(scraped.recentOrder) && scraped.recentOrder > 0 ? { recentOrder: scraped.recentOrder } : {}),
                    matchTexts
                });
            }
        }

        const removed = existingList.filter((ex) => !matchedExistingIds.has(ex.id)).length;
        const sortedNotebooks = this.sortNotebooksAlphabetically(merged);

        return {
            mergedTarget: {
                targetId,
                notebooks: sortedNotebooks
            },
            summary: {
                added,
                removed,
                countsChanged,
                total: sortedNotebooks.length,
                hasStructuralChanges: added > 0 || removed > 0,
                ignoreCountsOnly
            }
        };
    }

    public buildProposedNotebooksYaml(
        targetId: string,
        scrapedNotebooks: AiChatNotebookItem[],
        options?: { ignoreCountsOnly?: boolean }
    ): {
        currentYaml: string;
        proposedYaml: string;
        activePath: string;
        summary: AiChatNotebooksDiffSummary;
        mergedTarget: AiChatTargetNotebooksConfig;
    } {
        const current = this.readNotebooksYamlRaw();
        const { doc } = this.loadNotebooks();
        const existingTarget = doc.targets.find((t) => t.targetId === targetId);
        const { mergedTarget, summary } = this.mergeNotebooksForTarget(existingTarget, targetId, scrapedNotebooks, options);

        const idx = doc.targets.findIndex((t) => t.targetId === targetId);
        const updatedTargets = idx >= 0
            ? doc.targets.map((t, i) => (i === idx ? mergedTarget : t))
            : [...doc.targets, mergedTarget];

        const serializableTargets = updatedTargets.map((t) => ({
            targetId: t.targetId,
            notebooks: this.sortNotebooksAlphabetically(t.notebooks).map((nb) => this.serializeNotebookForYaml(nb))
        }));
        const proposedYaml = stringifySimpleYaml({ targets: serializableTargets });

        return {
            currentYaml: current.rawYaml,
            proposedYaml,
            activePath: current.activePath,
            summary,
            mergedTarget
        };
    }

    public async saveNotebooksYamlRaw(rawYaml: string): Promise<{ activePath: string; doc: AiChatNotebooksDocument }> {
        const normalized = String(rawYaml || '').replace(/\r\n/g, '\n');
        if (!normalized.trim()) {
            throw new Error('notebooks.yaml content cannot be empty.');
        }
        const parsed = parseSimpleYaml<Partial<AiChatNotebooksDocument>>(normalized);
        if (!parsed || !Array.isArray(parsed.targets) || parsed.targets.length === 0) {
            throw new Error('Invalid notebooks.yaml: expected a non-empty "targets" list.');
        }
        for (const t of parsed.targets) {
            if (!t || !String((t as any).targetId || '').trim() || !Array.isArray((t as any).notebooks)) {
                throw new Error('Invalid notebooks.yaml: each target entry must define "targetId" and a "notebooks" list.');
            }
        }
        const targetPath = await this.ensureWritableConfigFile('notebooks');
        const finalContent = normalized.endsWith('\n') ? normalized : `${normalized}\n`;
        await fs.promises.writeFile(targetPath, finalContent, 'utf8');
        const reloaded = this.loadNotebooks();
        return { activePath: targetPath, doc: reloaded.doc };
    }

    public loadReferenceKits(): { doc: AiChatReferenceKitsDocument; activePath: string } {
        const loc = this.resolveFileLocations('referenceKitsConfigPath', 'reference-kits.yaml');
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatReferenceKitsDocument>>(loc.writablePath, loc.bundledPath);
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const items: AiChatReferenceKit[] = rawItems
            .map((item: any, idx: number): AiChatReferenceKit => ({
                id: String(item?.id || `kit-${idx + 1}`).trim(),
                label: String(item?.label || item?.id || `Kit ${idx + 1}`).trim(),
                notebookIds: Array.isArray(item?.notebookIds) ? item.notebookIds.map((v: unknown) => String(v).trim()).filter(Boolean) : [],
                includeLatestExport: Boolean(item?.includeLatestExport),
                externalFiles: Array.isArray(item?.externalFiles)
                    ? item.externalFiles
                        .map((f: any) => ({
                            path: String(f?.path || '').trim(),
                            ...(f?.label ? { label: String(f.label).trim() } : {}),
                            source: (f?.source || 'disk') as AiChatReferenceKit['externalFiles'][number]['source']
                        }))
                        .filter((f: { path: string }) => f.path.length > 0)
                    : [],
                extraSkillIds: Array.isArray(item?.extraSkillIds) ? item.extraSkillIds.map((v: unknown) => String(v).trim()).filter(Boolean) : [],
                attachPolicy: item?.attachPolicy === 'always' ? 'always' : 'new-session-or-changed'
            }))
            .filter((kit) => kit.label.length > 0);
        const defaultId = String(data.defaultId || '');
        return { doc: { defaultId, items }, activePath };
    }

    public async saveReferenceKits(doc: AiChatReferenceKitsDocument): Promise<string> {
        const targetPath = await this.ensureWritableConfigFile('referenceKits');
        const sanitized = {
            defaultId: String(doc.defaultId || ''),
            items: (doc.items || []).map((kit, idx) => ({
                id: String(kit.id || `kit-${idx + 1}`).trim(),
                label: String(kit.label || `Kit ${idx + 1}`).trim(),
                notebookIds: Array.from(new Set((kit.notebookIds || []).map((v) => String(v).trim()).filter(Boolean))),
                includeLatestExport: Boolean(kit.includeLatestExport),
                externalFiles: (kit.externalFiles || [])
                    .filter((f) => String(f?.path || '').trim().length > 0)
                    .map((f) => ({
                        path: String(f.path).trim(),
                        ...(f.label ? { label: String(f.label).trim() } : {}),
                        source: f.source || 'disk'
                    })),
                extraSkillIds: Array.from(new Set((kit.extraSkillIds || []).map((v) => String(v).trim()).filter(Boolean))),
                attachPolicy: kit.attachPolicy === 'always' ? 'always' : 'new-session-or-changed'
            }))
        };
        await fs.promises.writeFile(targetPath, stringifySimpleYaml(sanitized), 'utf8');
        return targetPath;
    }

    public loadBundle(): AiChatConfigBundle {
        const targets = this.loadTargets();
        const models = this.loadModels();
        const notebooks = this.loadNotebooks();
        const referenceKits = this.loadReferenceKits();
        const contexts = this.loadPresets('contexts');
        const expecteds = this.loadPresets('expecteds');
        const outputs = this.loadPresets('outputs');
        const validators = this.loadValidators();
        const skillsLoc = this.resolveSkillsDirLocations();

        const skills = {
            'git-patch-manifest-builder': this.loadSkill('git-patch-manifest-builder'),
            'missing-files-list-builder': this.loadSkill('missing-files-list-builder')
        };

        return {
            targetsDoc: targets.doc,
            modelsDoc: models.doc,
            notebooksDoc: notebooks.doc,
            referenceKitsDoc: referenceKits.doc,
            contextsDoc: contexts.doc,
            expectedsDoc: expecteds.doc,
            outputsDoc: outputs.doc,
            promptHistory: this.loadPromptHistories(),
            skills,
            extraSkills: this.listExtraSkills(),
            validatorsDoc: validators.doc,
            paths: {
                targetsConfigPath: targets.activePath,
                modelsConfigPath: models.activePath,
                notebooksConfigPath: notebooks.activePath,
                referenceKitsConfigPath: referenceKits.activePath,
                contextsConfigPath: contexts.activePath,
                expectedsConfigPath: expecteds.activePath,
                outputsConfigPath: outputs.activePath,
                skillsConfigDir: fs.existsSync(skillsLoc.writableDir) ? skillsLoc.writableDir : skillsLoc.bundledDir,
                validatorsConfigPath: validators.activePath,
                historyPath: this.configService.getAiChatHistoryPath()
            },
            headless: this.configService.getAiChatHeadless(),
            chromeIdleTimeoutMinutes: Math.round(this.configService.getAiChatChromeIdleTimeoutMs() / 60000),
            responseTimeoutSeconds: this.configService.getAiChatResponseTimeoutSeconds()
        };
    }

    public getTargetById(targetId: string): AiChatTargetConfig | undefined {
        const { doc } = this.loadTargets();
        return doc.targets.find((t) => t.id === targetId) || doc.targets[0];
    }
}
