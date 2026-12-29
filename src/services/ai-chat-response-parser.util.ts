import {
    AiChatExchangeContextMode,
    AiChatHistoryEntry,
    AiChatParsedResponse,
    AiChatPhaseMarker,
    AiChatSkillDefinition
} from '../interfaces/ai-chat.interface';

interface FencedBlock {
    lang: string;
    content: string;
    startIndex: number;
    endIndex: number;
}

function escapeXmlAttribute(value: string): string {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function indentBlock(text: string, prefix: string): string {
    return String(text || '')
        .replace(/\r\n/g, '\n')
        .trim()
        .split('\n')
        .map((line) => (line.length > 0 ? `${prefix}${line}` : ''))
        .join('\n');
}

export function assembleAiChatPrompt(params: {
    contextText: string;
    expectedText: string;
    outputText: string;
    injectedSkills?: AiChatSkillDefinition[];
    exchangeContextXml?: string;
}): string {
    const sections: string[] = [];

    if (params.injectedSkills && params.injectedSkills.length > 0) {
        const skillsBody = params.injectedSkills.map((s) => {
            const nameAttr = escapeXmlAttribute(s.name || s.id);
            const descBody = indentBlock(s.description || '', '      ');
            const instrBody = indentBlock(s.instructions || '', '      ');
            return [
                `  <skill name="${nameAttr}">`,
                '    <description>',
                descBody,
                '    </description>',
                '    <instructions>',
                instrBody,
                '    </instructions>',
                '  </skill>'
            ].join('\n');
        }).join('\n');
        sections.push(`<skills>\n${skillsBody}\n</skills>`);
    }

    const exchangeXml = String(params.exchangeContextXml || '').trim();
    if (exchangeXml) {
        sections.push(exchangeXml);
    }

    const ctx = String(params.contextText || '').trim();
    const exp = String(params.expectedText || '').trim();
    const out = String(params.outputText || '').trim();

    if (ctx) {
        sections.push(`<context>\n${ctx}\n</context>`);
    }
    if (exp) {
        sections.push(`<expected>\n${exp}\n</expected>`);
    }
    if (out) {
        sections.push(`<output>\n${out}\n</output>`);
    }

    return sections.join('\n\n');
}

export interface BuildExchangeContextOptions {
    mode?: AiChatExchangeContextMode;
    sourceSession?: string;
    forkedFromTurn?: number;
    excludeDisliked?: boolean;
    compactMaxResponseChars?: number;
    maxExchanges?: number;
}

export interface ExchangeContextBuildResult {
    xml: string;
    includedCount: number;
    excludedDislikedCount: number;
}

function escapeXmlText(value: string): string {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function truncateText(text: string, maxChars: number): string {
    const clean = String(text || '').replace(/\r\n/g, '\n').trim();
    if (clean.length <= maxChars) {
        return clean;
    }
    const keep = Math.max(80, maxChars - 24);
    return `${clean.slice(0, keep).trimEnd()}\n...[truncated ${clean.length - keep} chars]`;
}

function summarizeResponseForCompactMode(entry: AiChatHistoryEntry, maxChars: number): string {
    const patch = String(entry.patchText || '').trim();
    if (patch) {
        const files = extractAffectedFilesFromPatch(patch);
        const parts: string[] = [];
        if (entry.commitMessage?.trim()) {
            parts.push(`Commit: ${entry.commitMessage.trim().split('\n')[0]}`);
        }
        if (entry.commitSha?.trim()) {
            parts.push(`SHA: ${entry.commitSha.trim()}`);
        }
        if (files.length > 0) {
            parts.push(`Modified files (${files.length}): ${files.join(', ')}`);
        } else {
            parts.push(`Unified diff (${patch.split('\n').length} lines)`);
        }
        if (entry.validationSummary?.trim()) {
            parts.push(`Validation: ${entry.validationSummary.trim()}`);
        }
        return truncateText(parts.join('\n'), maxChars);
    }
    return truncateText(entry.rawResponse || entry.errorMessage || '', maxChars);
}

export function buildExchangeContextXml(
    entries: AiChatHistoryEntry[],
    options: BuildExchangeContextOptions = {}
): ExchangeContextBuildResult {
    const mode: AiChatExchangeContextMode = options.mode === 'full' ? 'full' : 'compact';
    const excludeDisliked = options.excludeDisliked !== false;
    const compactMaxChars = Math.max(200, Number(options.compactMaxResponseChars) || 1200);
    const maxExchanges = Math.max(1, Number(options.maxExchanges) || 20);

    const eligible = (entries || []).filter((entry) => {
        if (!entry) return false;
        const hasReply = Boolean(
            (entry.rawResponse || '').trim()
            || (entry.patchText || '').trim()
            || (entry.errorMessage || '').trim()
        );
        const hasReq = Boolean((entry.expectedText || '').trim() || (entry.assembledPrompt || '').trim());
        return hasReq && (hasReply || entry.rating === 'dislike');
    });

    const sliced = eligible.slice(-maxExchanges);
    if (sliced.length === 0) {
        return { xml: '', includedCount: 0, excludedDislikedCount: 0 };
    }

    let excludedDislikedCount = 0;
    const blocks: string[] = [];

    sliced.forEach((entry, idx) => {
        const turnNum = Number(entry.turnNumber) > 0 ? Math.floor(Number(entry.turnNumber)) : (idx + 1);
        const attrs: string[] = [`turn="${turnNum}"`];
        if (entry.status) {
            attrs.push(`status="${escapeXmlAttribute(entry.status)}"`);
        }
        if (entry.commitSha) {
            attrs.push(`commit-sha="${escapeXmlAttribute(entry.commitSha)}"`);
        }
        if (entry.rating === 'like' || entry.rating === 'dislike') {
            attrs.push(`rating="${entry.rating}"`);
        }
        if (entry.isForked) {
            attrs.push('forked="true"');
        }

        const rawReq = (entry.expectedText || '').trim()
            || (mode === 'full' ? (entry.assembledPrompt || '').trim() : '')
            || (entry.commitMessage || '').trim();
        const reqBody = indentBlock(escapeXmlText(mode === 'compact' ? truncateText(rawReq, 1600) : rawReq), '      ');

        if (entry.rating === 'dislike' && excludeDisliked) {
            excludedDislikedCount += 1;
            attrs.push('omitted="true"');
            const note = entry.errorMessage
                ? `Excluded (disliked): ${truncateText(entry.errorMessage.split('\n')[0], 200)}`
                : 'Excluded (disliked by user).';
            blocks.push([
                `  <exchange ${attrs.join(' ')}>`,
                '    <request>',
                reqBody,
                '    </request>',
                `    <note>${escapeXmlText(note)}</note>`,
                '  </exchange>'
            ].join('\n'));
            return;
        }

        const rawResp = mode === 'compact'
            ? summarizeResponseForCompactMode(entry, compactMaxChars)
            : String(entry.rawResponse || entry.patchText || entry.errorMessage || '').trim();
        const respBody = indentBlock(escapeXmlText(rawResp), '      ');

        blocks.push([
            `  <exchange ${attrs.join(' ')}>`,
            '    <request>',
            reqBody,
            '    </request>',
            '    <response>',
            respBody,
            '    </response>',
            '  </exchange>'
        ].join('\n'));
    });

    const rootAttrs: string[] = [`mode="${mode}"`];
    if (options.sourceSession?.trim()) {
        rootAttrs.push(`source-session="${escapeXmlAttribute(options.sourceSession.trim())}"`);
    }
    if (typeof options.forkedFromTurn === 'number' && Number.isFinite(options.forkedFromTurn) && options.forkedFromTurn > 0) {
        rootAttrs.push(`forked-from-turn="${Math.floor(options.forkedFromTurn)}"`);
    }

    return {
        xml: `<exchange-context ${rootAttrs.join(' ')}>\n${blocks.join('\n')}\n</exchange-context>`,
        includedCount: blocks.length,
        excludedDislikedCount
    };
}

function extractFencedBlocks(markdown: string): FencedBlock[] {
    const normalized = String(markdown || '').replace(/\r\n/g, '\n');
    const lines = normalized.split('\n');
    const blocks: FencedBlock[] = [];

    let openFenceLen = 0;
    let openLang = '';
    let openStart = 0;
    let buffer: string[] = [];

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (openFenceLen === 0) {
            const openMatch = line.match(/^(`{3,})([a-zA-Z0-9_-]*)\s*$/);
            if (openMatch) {
                openFenceLen = openMatch[1].length;
                openLang = (openMatch[2] || '').toLowerCase();
                openStart = i;
                buffer = [];
            }
        } else {
            const closeMatch = line.match(/^(`{3,})\s*$/);
            if (closeMatch && closeMatch[1].length >= openFenceLen) {
                blocks.push({
                    lang: openLang,
                    content: buffer.join('\n'),
                    startIndex: openStart,
                    endIndex: i
                });
                openFenceLen = 0;
                openLang = '';
                buffer = [];
            } else {
                buffer.push(line);
            }
        }
    }

    if (openFenceLen > 0 && buffer.length > 0) {
        blocks.push({
            lang: openLang,
            content: buffer.join('\n'),
            startIndex: openStart,
            endIndex: lines.length - 1
        });
    }

    return blocks;
}

export function extractAffectedFilesFromPatch(patchText: string): string[] {
    const files = new Set<string>();
    const lines = String(patchText || '').replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
        const diffGit = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
        if (diffGit) {
            const target = diffGit[2] !== '/dev/null' ? diffGit[2] : diffGit[1];
            if (target && target !== '/dev/null') {
                files.add(target.replace(/^["']|["']$/g, ''));
            }
            continue;
        }
        const plusPath = line.match(/^\+\+\+ b\/(.+)$/);
        if (plusPath && plusPath[1] !== '/dev/null') {
            files.add(plusPath[1].replace(/^["']|["']$/g, ''));
        }
    }
    return Array.from(files);
}

export function detectPhaseMarker(text: string): AiChatPhaseMarker | undefined {
    const match = String(text || '').match(/\bPhase\s+(\d+)\s*(?:\/|of)\s*(\d+)\b/i);
    if (!match) {
        return undefined;
    }
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isFinite(current) || !Number.isFinite(total) || total < 1 || current < 1) {
        return undefined;
    }
    return {
        current,
        total,
        hasNext: current < total
    };
}

function looksLikeMissingFilesList(blockContent: string): string[] {
    const lines = blockContent
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
    if (lines.length === 0) {
        return [];
    }
    const validPaths: string[] = [];
    for (const line of lines) {
        if (/^[-*#>\d.]+\s/.test(line) || /\s{2,}/.test(line) || line.includes('://')) {
            return [];
        }
        if (/^(?:[A-Za-z0-9_.@-]+\/)*[A-Za-z0-9_.@-]+\.[A-Za-z0-9]+$/.test(line) || /^Makefile$|^Dockerfile$/.test(line)) {
            validPaths.push(line.replace(/^\.\//, ''));
        } else {
            return [];
        }
    }
    return validPaths;
}

export function parseAiChatResponse(rawResponse: string): AiChatParsedResponse {
    const raw = String(rawResponse || '').replace(/\r\n/g, '\n');
    const blocks = extractFencedBlocks(raw);

    let patchText = '';
    let diffBlockIndex = -1;
    for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (b.lang === 'diff' || b.lang === 'patch' || /^diff --git /m.test(b.content)) {
            patchText = b.content.trim();
            diffBlockIndex = i;
            break;
        }
    }

    if (!patchText && /^diff --git /m.test(raw)) {
        const startIdx = raw.search(/^diff --git /m);
        patchText = raw.slice(startIdx).trim();
    }

    let commitMessage = '';
    if (diffBlockIndex >= 0) {
        for (let i = diffBlockIndex + 1; i < blocks.length; i++) {
            const b = blocks[i];
            if (b.lang === 'text' || b.lang === 'txt' || b.lang === '') {
                commitMessage = b.content.trim();
                break;
            }
        }
    } else {
        const commitBlock = blocks.find((b) =>
            (b.lang === 'text' || b.lang === 'txt' || b.lang === '') &&
            /^(feat|fix|refactor|chore|docs|style|test|perf|build|ci)(\([^)]+\))?!?:/i.test(b.content.trim())
        );
        if (commitBlock) {
            commitMessage = commitBlock.content.trim();
        }
    }

    let missingFiles: string[] = [];
    if (!patchText) {
        for (const b of blocks) {
            if (b.lang === 'text' || b.lang === 'txt' || b.lang === '') {
                const detected = looksLikeMissingFilesList(b.content);
                if (detected.length > 0) {
                    missingFiles = detected;
                    break;
                }
            }
        }
    }

    const affectedFiles = patchText ? extractAffectedFilesFromPatch(patchText) : [];
    const phaseMarker = detectPhaseMarker(raw);
    const responseKind: AiChatParsedResponse['responseKind'] = patchText
        ? 'patch'
        : (missingFiles.length > 0 ? 'missing-files' : 'text');

    return {
        rawResponse: raw,
        patchText,
        commitMessage,
        missingFiles,
        affectedFiles,
        phaseMarker,
        responseKind
    };
}
