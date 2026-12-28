import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatConfigBundle,
    AiChatModelOption,
    AiChatModelsDocument,
    AiChatPresetsDocument,
    AiChatPromptPreset,
    AiChatSkillDefinition,
    AiChatSkillId,
    AiChatTargetConfig,
    AiChatTargetModelsConfig,
    AiChatTargetsDocument,
    AiChatValidatorRule,
    AiChatValidatorsDocument
} from '../interfaces/ai-chat.interface';
import { ConfigService } from './config.service';
import { parseSimpleYaml, stringifySimpleYaml } from './simple-yaml.util';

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

    public async ensureWritableConfigFile(kind: 'targets' | 'models' | 'contexts' | 'outputs' | 'validators'): Promise<string> {
        const mapping: Record<typeof kind, { key: string; rel: string }> = {
            targets: { key: 'targetsConfigPath', rel: 'targets.yaml' },
            models: { key: 'modelsConfigPath', rel: 'models.yaml' },
            contexts: { key: 'contextsConfigPath', rel: 'contexts.yaml' },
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

    public async ensureWritableSkillFile(skillId: AiChatSkillId): Promise<string> {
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

    public loadTargets(): { doc: AiChatTargetsDocument; activePath: string } {
        const loc = this.resolveFileLocations('targetsConfigPath', 'targets.yaml');
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatTargetsDocument>>(loc.writablePath, loc.bundledPath);
        const rawTargets = Array.isArray(data.targets) ? data.targets : [];
        const targets: AiChatTargetConfig[] = rawTargets.map((t: any) => ({
            id: String(t?.id || 'google-gemini'),
            name: String(t?.name || 'Google Gemini'),
            baseUrl: String(t?.baseUrl || 'https://gemini.google.com/app'),
            newChatUrl: String(t?.newChatUrl || t?.baseUrl || 'https://gemini.google.com/app'),
            skillsUrl: t?.skillsUrl ? String(t.skillsUrl) : 'https://gemini.google.com/skills',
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
                skillListItem: Array.isArray(t?.selectors?.skillListItem) ? t.selectors.skillListItem.map(String) : [],
                skillNameField: Array.isArray(t?.selectors?.skillNameField) ? t.selectors.skillNameField.map(String) : [],
                skillDescriptionField: Array.isArray(t?.selectors?.skillDescriptionField) ? t.selectors.skillDescriptionField.map(String) : [],
                skillInstructionsField: Array.isArray(t?.selectors?.skillInstructionsField) ? t.selectors.skillInstructionsField.map(String) : []
            }
        }));

        const defaultTargetId = String(data.defaultTargetId || targets[0]?.id || 'google-gemini');
        return { doc: { defaultTargetId, targets }, activePath };
    }

    public loadPresets(kind: 'contexts' | 'outputs'): { doc: AiChatPresetsDocument; activePath: string } {
        const settingKey = kind === 'contexts' ? 'contextsConfigPath' : 'outputsConfigPath';
        const relPath = kind === 'contexts' ? 'contexts.yaml' : 'outputs.yaml';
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

    public async savePresets(kind: 'contexts' | 'outputs', doc: AiChatPresetsDocument): Promise<string> {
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

    public loadSkill(skillId: AiChatSkillId): AiChatSkillDefinition {
        const loc = this.resolveSkillsDirLocations();
        const fileName = `${skillId}.yaml`;
        const writablePath = path.join(loc.writableDir, fileName);
        const bundledPath = path.join(loc.bundledDir, fileName);
        const { data, activePath, isOverridden } = this.readYamlWithFallback<{
            name?: string;
            description?: string;
            instructions?: string;
        }>(writablePath, bundledPath);

        return {
            id: skillId,
            filePath: activePath,
            isOverridden,
            name: String(data.name || skillId),
            description: String(data.description || ''),
            instructions: String(data.instructions || '')
        };
    }

    public async saveSkill(
        skillId: AiChatSkillId,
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

    public loadModels(): { doc: AiChatModelsDocument; activePath: string } {
        const loc = this.resolveFileLocations('modelsConfigPath', 'models.yaml');
        const { data, activePath } = this.readYamlWithFallback<Partial<AiChatModelsDocument>>(loc.writablePath, loc.bundledPath);
        const rawTargets = Array.isArray(data.targets) ? data.targets : [];
        const targets: AiChatTargetModelsConfig[] = rawTargets.map((t: any) => {
            const rawOptions = Array.isArray(t?.options) ? t.options : [];
            const options: AiChatModelOption[] = rawOptions.map((opt: any, idx: number) => ({
                id: String(opt?.id || `model-${idx + 1}`),
                label: String(opt?.label || opt?.model || `Model ${idx + 1}`),
                model: String(opt?.model || ''),
                level: String(opt?.level || ''),
                modelMatchTexts: Array.isArray(opt?.modelMatchTexts) ? opt.modelMatchTexts.map(String) : [],
                levelMatchTexts: Array.isArray(opt?.levelMatchTexts) ? opt.levelMatchTexts.map(String) : []
            }));
            return {
                targetId: String(t?.targetId || 'google-gemini'),
                defaultOptionId: String(t?.defaultOptionId || options[0]?.id || 'auto'),
                pickerSelectors: Array.isArray(t?.pickerSelectors) ? t.pickerSelectors.map(String) : [],
                levelMenuTexts: Array.isArray(t?.levelMenuTexts) ? t.levelMenuTexts.map(String) : [],
                options
            };
        });
        return { doc: { targets }, activePath };
    }

    public getTargetModelsConfig(targetId: string): AiChatTargetModelsConfig | undefined {
        const { doc } = this.loadModels();
        return doc.targets.find((t) => t.targetId === targetId) || doc.targets[0];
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

    public loadBundle(): AiChatConfigBundle {
        const targets = this.loadTargets();
        const models = this.loadModels();
        const contexts = this.loadPresets('contexts');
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
            contextsDoc: contexts.doc,
            outputsDoc: outputs.doc,
            skills,
            validatorsDoc: validators.doc,
            paths: {
                targetsConfigPath: targets.activePath,
                modelsConfigPath: models.activePath,
                contextsConfigPath: contexts.activePath,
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
