import {
    AiChatAttachPolicy,
    AiChatNotebookItem
} from '../interfaces/ai-chat.interface';

export interface SessionAttachmentLedgerEntry {
    notebooks: Map<string, number>;
    files: Map<string, { fingerprint: string; turn: number }>;
}

export interface SerializedSessionAttachmentLedger {
    sessionUrl: string;
    notebooks: Record<string, number>;
    files: Record<string, { fingerprint: string; turn: number }>;
}

export interface AttachableFileCandidate {
    path: string;
    sizeBytes: number;
    mtimeMs?: number;
}

export interface SessionAttachmentDeltaResult {
    notebooksToAttach: string[];
    filesToAttach: string[];
    fileFingerprints: Map<string, string>;
}

export interface PreFlightBudgetResult {
    promptTokens: number;
    extraSkillTokens: number;
    totalTokens: number;
    fileBytes: number;
    missingCount: number;
    pct: number;
    level: 'healthy' | 'warn' | 'error';
}

export function normalizeNotebookSortKey(title: string): string {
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

export function sortNotebooksAlphabetically<T extends Pick<AiChatNotebookItem, 'title'>>(notebooks: T[]): T[] {
    return [...notebooks].sort((a, b) => {
        const keyA = normalizeNotebookSortKey(a.title);
        const keyB = normalizeNotebookSortKey(b.title);
        const primary = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
        if (primary !== 0) {
            return primary;
        }
        return String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'variant' });
    });
}

export function buildExternalFileFingerprint(file: AttachableFileCandidate): string {
    const mtime = typeof file.mtimeMs === 'number' && Number.isFinite(file.mtimeMs)
        ? Math.floor(file.mtimeMs)
        : 0;
    const size = Number.isFinite(file.sizeBytes) ? Math.max(0, Math.floor(file.sizeBytes)) : 0;
    return `${file.path}|${size}|${mtime}`;
}

export function computeSessionAttachmentDelta(params: {
    isNewSession: boolean;
    attachPolicy: AiChatAttachPolicy;
    previousLedger?: SessionAttachmentLedgerEntry;
    selectedNotebookIds: string[];
    candidateFiles: AttachableFileCandidate[];
}): SessionAttachmentDeltaResult {
    const effectivePrev = (params.isNewSession || params.attachPolicy === 'always')
        ? undefined
        : params.previousLedger;

    const uniqueNotebooks = Array.from(new Set(
        (params.selectedNotebookIds || []).map((id) => String(id || '').trim()).filter(Boolean)
    ));
    const notebooksToAttach = effectivePrev
        ? uniqueNotebooks.filter((id) => !effectivePrev.notebooks.has(id))
        : uniqueNotebooks;

    const seenPaths = new Set<string>();
    const fileFingerprints = new Map<string, string>();
    const filesToAttach: string[] = [];

    for (const file of (params.candidateFiles || [])) {
        const p = String(file?.path || '').trim();
        if (!p || seenPaths.has(p)) {
            continue;
        }
        seenPaths.add(p);
        const fp = buildExternalFileFingerprint(file);
        fileFingerprints.set(p, fp);
        const prevEntry = effectivePrev?.files.get(p);
        if (!prevEntry || prevEntry.fingerprint !== fp) {
            filesToAttach.push(p);
        }
    }

    return {
        notebooksToAttach,
        filesToAttach,
        fileFingerprints
    };
}

export function serializeSessionAttachmentLedger(
    sessionUrl: string,
    entry?: SessionAttachmentLedgerEntry
): SerializedSessionAttachmentLedger {
    const notebooks: Record<string, number> = {};
    const files: Record<string, { fingerprint: string; turn: number }> = {};
    if (entry) {
        entry.notebooks.forEach((turn, id) => {
            notebooks[id] = turn;
        });
        entry.files.forEach((info, filePath) => {
            files[filePath] = { fingerprint: info.fingerprint, turn: info.turn };
        });
    }
    return { sessionUrl, notebooks, files };
}

export function estimatePromptTokens(text: string): number {
    const len = String(text || '').length;
    return len > 0 ? Math.max(1, Math.ceil(len / 4)) : 0;
}

export function hasExtraSkillPatchConflict(
    outputIsPatch: boolean,
    skill: { description?: string; instructions?: string } | null | undefined
): boolean {
    if (!outputIsPatch || !skill) {
        return false;
    }
    const body = `${skill.description || ''}\n${skill.instructions || ''}`;
    return /no\s+diff|plain\s+prose|free-?form|markdown\s+report\s+only|do\s+not\s+output\s+a?\s*patch/i.test(body);
}

export function computePreFlightBudget(params: {
    promptText: string;
    extraSkillTexts: string[];
    fileBytes: number;
    missingCount: number;
    maxSoftTokens?: number;
}): PreFlightBudgetResult {
    const promptTokens = estimatePromptTokens(params.promptText);
    const extraSkillTokens = (params.extraSkillTexts || []).reduce(
        (sum, txt) => sum + estimatePromptTokens(txt),
        0
    );
    const totalTokens = promptTokens + extraSkillTokens;
    const maxSoft = params.maxSoftTokens && params.maxSoftTokens > 0 ? params.maxSoftTokens : 32000;
    const pct = Math.min(100, Math.round((totalTokens / maxSoft) * 100));
    const missingCount = Math.max(0, Number(params.missingCount) || 0);
    const level: PreFlightBudgetResult['level'] = (missingCount > 0 || totalTokens >= 24000)
        ? 'error'
        : (totalTokens >= 12000 ? 'warn' : 'healthy');
    return { promptTokens, extraSkillTokens, totalTokens, fileBytes: Math.max(0, Number(params.fileBytes) || 0), missingCount, pct, level };
}
