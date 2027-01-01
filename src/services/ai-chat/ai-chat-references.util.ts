import {
    AiChatAttachPolicy,
    AiChatNotebookItem,
    AiChatNotebookSortMode,
    AiChatSkillSortMode
} from '../../interfaces/ai-chat.interface';

export interface SessionAttachmentLedgerEntry {
    notebooks: Map<string, number>;
    files: Map<string, { fingerprint: string; turn: number }>;
    skills?: Map<string, { fingerprint: string; turn: number; modifiedAt?: string }>;
}

export interface SerializedSessionAttachmentLedger {
    sessionUrl: string;
    notebooks: Record<string, number>;
    files: Record<string, { fingerprint: string; turn: number }>;
    skills: Record<string, { fingerprint: string; turn: number; modifiedAt?: string }>;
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

const NOTEBOOK_MONTH_MAP: Record<string, number> = {
    jan: 0, january: 0, janv: 0, janvier: 0,
    feb: 1, february: 1, fev: 1, fevr: 1, fevrier: 1,
    mar: 2, march: 2, mars: 2,
    apr: 3, april: 3, avr: 3, avril: 3,
    may: 4, mai: 4,
    jun: 5, june: 5, juin: 5,
    jul: 6, july: 6, juil: 6, juillet: 6,
    aug: 7, august: 7, aout: 7,
    sep: 8, sept: 8, september: 8, septembre: 8,
    oct: 9, october: 9, octobre: 9,
    nov: 10, november: 10, novembre: 10,
    dec: 11, december: 11, decembre: 11
};

export function parseNotebookDateMs(raw: string | undefined): number | null {
    const input = String(raw || '').trim();
    if (!input) {
        return null;
    }
    if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(input)) {
        const parsedIso = Date.parse(input);
        return Number.isFinite(parsedIso) ? parsedIso : null;
    }
    const stripped = input
        .replace(/^(?:date\s+de\s+cr[eé]ation|derni[eè]re\s+modification|last\s+modified|modified|updated|modifi[eé]e?\s*(?:le)?|cr[eé][eé]e?\s*(?:le)?|created(?:\s+on)?)\s*[:\-]?\s*/i, '')
        .trim();
    if (!stripped) {
        return null;
    }
    const folded = stripped
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\./g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const monthFirst = folded.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
    if (monthFirst) {
        const monthIdx = NOTEBOOK_MONTH_MAP[monthFirst[1]];
        const day = Number(monthFirst[2]);
        const year = Number(monthFirst[3]);
        if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, monthIdx, day);
        }
    }

    const dayFirst = folded.match(/^(\d{1,2})(?:er|st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})$/);
    if (dayFirst) {
        const day = Number(dayFirst[1]);
        const monthIdx = NOTEBOOK_MONTH_MAP[dayFirst[2]];
        const year = Number(dayFirst[3]);
        if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, monthIdx, day);
        }
    }

    const slashDate = folded.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashDate) {
        const day = Number(slashDate[1]);
        const month = Number(slashDate[2]);
        const year = Number(slashDate[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, month - 1, day);
        }
    }

    const fallback = Date.parse(stripped);
    return Number.isFinite(fallback) ? fallback : null;
}

function compareNotebookAlpha(aTitle: string, bTitle: string): number {
    const keyA = normalizeNotebookSortKey(aTitle);
    const keyB = normalizeNotebookSortKey(bTitle);
    const primary = keyA.localeCompare(keyB, undefined, { numeric: true, sensitivity: 'base' });
    if (primary !== 0) {
        return primary;
    }
    return String(aTitle || '').localeCompare(String(bTitle || ''), undefined, { numeric: true, sensitivity: 'variant' });
}

function compareNullableNumbers(a: number | null, b: number | null, descending: boolean): number {
    if (a !== null && b !== null) {
        if (a !== b) {
            return descending ? (b - a) : (a - b);
        }
        return 0;
    }
    if (a !== null) return -1;
    if (b !== null) return 1;
    return 0;
}

export function sortNotebooksAlphabetically<T extends Pick<AiChatNotebookItem, 'title'>>(notebooks: T[]): T[] {
    return [...notebooks].sort((a, b) => compareNotebookAlpha(a.title, b.title));
}

export function sortNotebooks<
    T extends Pick<AiChatNotebookItem, 'title' | 'createdLabel' | 'updatedLabel' | 'lastModifiedAt' | 'recentOrder'>
>(notebooks: T[], mode: AiChatNotebookSortMode = 'alpha-asc'): T[] {
    const list = [...(notebooks || [])];
    if (mode === 'alpha-asc') {
        return list.sort((a, b) => compareNotebookAlpha(a.title, b.title));
    }
    if (mode === 'alpha-desc') {
        return list.sort((a, b) => compareNotebookAlpha(b.title, a.title));
    }
    if (mode === 'created-desc' || mode === 'created-asc') {
        const desc = mode === 'created-desc';
        return list.sort((a, b) => {
            const cmp = compareNullableNumbers(
                parseNotebookDateMs(a.createdLabel),
                parseNotebookDateMs(b.createdLabel),
                desc
            );
            return cmp !== 0 ? cmp : compareNotebookAlpha(a.title, b.title);
        });
    }

    const desc = mode === 'modified-desc';
    return list.sort((a, b) => {
        const modA = parseNotebookDateMs(a.lastModifiedAt) ?? parseNotebookDateMs(a.updatedLabel);
        const modB = parseNotebookDateMs(b.lastModifiedAt) ?? parseNotebookDateMs(b.updatedLabel);
        const modCmp = compareNullableNumbers(modA, modB, desc);
        if (modCmp !== 0) {
            return modCmp;
        }

        const rankA = (typeof a.recentOrder === 'number' && Number.isFinite(a.recentOrder) && a.recentOrder > 0)
            ? a.recentOrder
            : null;
        const rankB = (typeof b.recentOrder === 'number' && Number.isFinite(b.recentOrder) && b.recentOrder > 0)
            ? b.recentOrder
            : null;
        const rankCmp = compareNullableNumbers(rankA, rankB, !desc);
        if (rankCmp !== 0) {
            return rankCmp;
        }

        const createdCmp = compareNullableNumbers(
            parseNotebookDateMs(a.createdLabel),
            parseNotebookDateMs(b.createdLabel),
            desc
        );
        return createdCmp !== 0 ? createdCmp : compareNotebookAlpha(a.title, b.title);
    });
}

export function sortExtraSkills<
    T extends { id?: string; name?: string; createdAt?: string; modifiedAt?: string }
>(skills: T[], mode: AiChatSkillSortMode = 'alpha-asc'): T[] {
    const list = [...(skills || [])];
    const labelOf = (s: T): string => String(s.name || s.id || '');
    if (mode === 'alpha-asc') {
        return list.sort((a, b) => compareNotebookAlpha(labelOf(a), labelOf(b)));
    }
    if (mode === 'alpha-desc') {
        return list.sort((a, b) => compareNotebookAlpha(labelOf(b), labelOf(a)));
    }
    if (mode === 'created-desc' || mode === 'created-asc') {
        const desc = mode === 'created-desc';
        return list.sort((a, b) => {
            const cmp = compareNullableNumbers(
                parseNotebookDateMs(a.createdAt),
                parseNotebookDateMs(b.createdAt),
                desc
            );
            return cmp !== 0 ? cmp : compareNotebookAlpha(labelOf(a), labelOf(b));
        });
    }
    const desc = mode === 'modified-desc';
    return list.sort((a, b) => {
        const modCmp = compareNullableNumbers(
            parseNotebookDateMs(a.modifiedAt),
            parseNotebookDateMs(b.modifiedAt),
            desc
        );
        if (modCmp !== 0) {
            return modCmp;
        }
        const createdCmp = compareNullableNumbers(
            parseNotebookDateMs(a.createdAt),
            parseNotebookDateMs(b.createdAt),
            desc
        );
        return createdCmp !== 0 ? createdCmp : compareNotebookAlpha(labelOf(a), labelOf(b));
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
    reattachedFilePaths?: string[];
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
    const reattachedPaths = new Set(params.reattachedFilePaths || []);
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
        if (!prevEntry || prevEntry.fingerprint !== fp || reattachedPaths.has(p)) {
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
    const skills: Record<string, { fingerprint: string; turn: number; modifiedAt?: string }> = Object.create(null);
    if (entry) {
        entry.notebooks.forEach((turn, id) => {
            notebooks[id] = turn;
        });
        entry.files.forEach((info, filePath) => {
            files[filePath] = { fingerprint: info.fingerprint, turn: info.turn };
        });
        entry.skills?.forEach((info, id) => {
            skills[id] = info;
        });
    }
    return { sessionUrl, notebooks, files, skills };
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
