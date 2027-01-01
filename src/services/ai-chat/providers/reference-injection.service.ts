import * as fs from 'fs';
import * as path from 'path';
import {
    AiChatNotebookItem,
    AiChatReferenceInjectionMode,
    AiChatSkillDefinition
} from '../../../interfaces/ai-chat.interface';
import { assembleAiChatPrompt } from '../ai-chat-response-parser.util';
import { AiChatInjectedReferences } from './ai-chat-provider.interface';

const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.svgz',
    '.pdf', '.zip', '.tar', '.gz', '.bz2', '.xz', '.7z', '.rar',
    '.exe', '.dll', '.so', '.dylib', '.vsix', '.pyc', '.class', '.jar',
    '.woff', '.woff2', '.ttf', '.otf', '.eot', '.mp3', '.mp4', '.mov', '.wav'
]);

export interface ReferenceInjectionParams {
    mode: AiChatReferenceInjectionMode;
    contextText: string;
    expectedText: string;
    outputText: string;
    injectedSkills: AiChatSkillDefinition[];
    filesToAttach: string[];
    requiredFiles?: string[];
    notebooksToAttach: AiChatNotebookItem[];
    workspaceRoot?: string;
    maxContextTokens?: number;
    exchangeContextXml?: string;
}

export interface ReferenceInjectionTokenBreakdown {
    estimatedPromptTokens: number;
    estimatedBasePromptTokens: number;
    estimatedSkillsTokens: number;
    estimatedExchangeContextTokens: number;
    estimatedFilesTokens: number;
}

export interface ReferenceInjectionResult {
    assembledPrompt: string;
    userTurnContent: string;
    systemInstructions: string;
    injectedReferences: AiChatInjectedReferences;
    tokenBreakdown?: ReferenceInjectionTokenBreakdown;
}

export class ReferenceInjectionService {
    private formatDisplayPath(absPath: string, workspaceRoot?: string): string {
        if (workspaceRoot) {
            const rel = path.relative(workspaceRoot, absPath);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
                return rel.replace(/\\/g, '/');
            }
        }
        return absPath;
    }

    private isLikelyBinaryFile(filePath: string, rawBuffer: Buffer): boolean {
        const ext = path.extname(filePath).toLowerCase();
        if (BINARY_EXTENSIONS.has(ext)) {
            return true;
        }
        const sampleLen = Math.min(rawBuffer.length, 8192);
        for (let i = 0; i < sampleLen; i++) {
            if (rawBuffer[i] === 0) {
                return true;
            }
        }
        return false;
    }

    private formatSkillsAsSystemInstructions(skills: AiChatSkillDefinition[]): string {
        if (!skills || skills.length === 0) {
            return '';
        }
        const blocks = skills.map((skill) => [
            `### Skill: ${skill.name}`,
            ...(skill.description ? [`Description: ${skill.description}`] : []),
            skill.instructions.trim()
        ].filter(Boolean).join('\n'));
        return `<skills>\n${blocks.join('\n\n')}\n</skills>`;
    }

    private estimateTokens(text: string): number {
        const len = text.length;
        return len > 0 ? Math.max(1, Math.ceil(len / 4)) : 0;
    }

    public prepare(params: ReferenceInjectionParams): ReferenceInjectionResult {
        const exchangeContextXml = String(params.exchangeContextXml || '').trim();
        const corePromptOnly = assembleAiChatPrompt({
            contextText: params.contextText || '',
            expectedText: params.expectedText || '',
            outputText: params.outputText || '',
            injectedSkills: []
        });
        const assembledPrompt = assembleAiChatPrompt({
            contextText: params.contextText || '',
            expectedText: params.expectedText || '',
            outputText: params.outputText || '',
            injectedSkills: params.injectedSkills || [],
            exchangeContextXml
        });
        const estimatedBasePromptTokens = this.estimateTokens(corePromptOnly);
        const estimatedExchangeContextTokens = this.estimateTokens(exchangeContextXml);

        if (params.mode === 'dom-upload') {
            const estimatedPromptTokens = this.estimateTokens(assembledPrompt);
            const estimatedSkillsTokens = Math.max(0, estimatedPromptTokens - estimatedBasePromptTokens - estimatedExchangeContextTokens);
            return {
                assembledPrompt,
                userTurnContent: assembledPrompt,
                systemInstructions: '',
                injectedReferences: {
                    systemInstructions: '',
                    inlineContextEnvelope: '',
                    filesToUpload: [...params.filesToAttach],
                    notebooksToAttach: [...params.notebooksToAttach],
                    skippedFiles: [],
                    estimatedTokens: estimatedPromptTokens
                },
                tokenBreakdown: {
                    estimatedPromptTokens,
                    estimatedBasePromptTokens,
                    estimatedSkillsTokens,
                    estimatedExchangeContextTokens,
                    estimatedFilesTokens: 0
                }
            };
        }

        const systemInstructions = this.formatSkillsAsSystemInstructions(params.injectedSkills || []);
        const estimatedSkillsTokens = this.estimateTokens(systemInstructions);
        const baseUserPrompt = assembleAiChatPrompt({
            contextText: params.contextText || '',
            expectedText: params.expectedText || '',
            outputText: params.outputText || '',
            injectedSkills: [],
            exchangeContextXml
        });

        if (params.mode === 'workspace-manifest') {
            const manifestLines = params.filesToAttach.map((fp) => `- ${this.formatDisplayPath(fp, params.workspaceRoot)}`);
            const envelope = manifestLines.length > 0
                ? `<workspace_reference_files>\n${manifestLines.join('\n')}\n</workspace_reference_files>`
                : '';
            const userTurnContent = envelope ? `${envelope}\n\n${baseUserPrompt}` : baseUserPrompt;
            const estimatedFilesTokens = this.estimateTokens(envelope);
            const estimatedPromptTokens = this.estimateTokens(`${systemInstructions}\n${userTurnContent}`);
            return {
                assembledPrompt,
                userTurnContent,
                systemInstructions,
                injectedReferences: {
                    systemInstructions,
                    inlineContextEnvelope: envelope,
                    filesToUpload: [...params.filesToAttach],
                    notebooksToAttach: [],
                    skippedFiles: [],
                    estimatedTokens: estimatedPromptTokens
                },
                tokenBreakdown: {
                    estimatedPromptTokens,
                    estimatedBasePromptTokens,
                    estimatedSkillsTokens,
                    estimatedExchangeContextTokens,
                    estimatedFilesTokens
                }
            };
        }

        // inline-envelope mode (used by vscode-lm, ollama, openai-compatible)
        const contextTokens = Math.max(4096, Number(params.maxContextTokens) || 32768);
        const maxEnvelopeChars = Math.max(12000, Math.floor(contextTokens * 4 * 0.65) - baseUserPrompt.length - systemInstructions.length);
        let remainingChars = Math.max(4000, maxEnvelopeChars);
        const fileBlocks: string[] = [];
        const skippedFiles: Array<{ path: string; reason: string }> = [];

        for (const filePath of params.filesToAttach) {
            const displayPath = this.formatDisplayPath(filePath, params.workspaceRoot);
            try {
                if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
                    skippedFiles.push({ path: displayPath, reason: 'file not found' });
                    continue;
                }
                const rawBuffer = fs.readFileSync(filePath);
                if (this.isLikelyBinaryFile(filePath, rawBuffer)) {
                    skippedFiles.push({ path: displayPath, reason: 'binary file skipped for inline injection' });
                    continue;
                }
                let content = rawBuffer.toString('utf8').replace(/\r\n/g, '\n');
                if (remainingChars < 500) {
                    skippedFiles.push({ path: displayPath, reason: 'context window budget exhausted' });
                    continue;
                }
                if (content.length > remainingChars) {
                    if (params.requiredFiles?.includes(filePath)) {
                        skippedFiles.push({ path: displayPath, reason: 'file exceeds remaining context window budget' });
                        continue;
                    }
                    const kept = content.slice(0, Math.max(200, remainingChars - 120));
                    content = `${kept}\n...[truncated ${content.length - kept.length} chars to fit model context budget]`;
                }
                remainingChars -= content.length;
                fileBlocks.push(`<attached_file path="${displayPath}" bytes="${rawBuffer.length}">\n${content}\n</attached_file>`);
            } catch (err: unknown) {
                const reason = err instanceof Error ? err.message : String(err);
                skippedFiles.push({ path: displayPath, reason });
            }
        }

        const inlineContextEnvelope = fileBlocks.length > 0
            ? `<attached_references>\n${fileBlocks.join('\n\n')}\n</attached_references>`
            : '';
        const userTurnContent = inlineContextEnvelope
            ? `${inlineContextEnvelope}\n\n${baseUserPrompt}`
            : baseUserPrompt;
        const estimatedFilesTokens = this.estimateTokens(inlineContextEnvelope);
        const estimatedPromptTokens = this.estimateTokens(`${systemInstructions}\n${userTurnContent}`);

        return {
            assembledPrompt,
            userTurnContent,
            systemInstructions,
            injectedReferences: {
                systemInstructions,
                inlineContextEnvelope,
                filesToUpload: [],
                notebooksToAttach: [],
                skippedFiles,
                estimatedTokens: estimatedPromptTokens
            },
            tokenBreakdown: {
                estimatedPromptTokens,
                estimatedBasePromptTokens,
                estimatedSkillsTokens,
                estimatedExchangeContextTokens,
                estimatedFilesTokens
            }
        };
    }
}
