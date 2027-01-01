import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import {
    AiChatErrorInfo,
    AiChatHistoryEntry,
    AiChatHistorySearchFilter,
    AiChatResponseRating,
    AiChatSessionSummary
} from '../../interfaces/ai-chat.interface';

export function buildAiChatSessionKey(
    targetId: string,
    sessionUrl?: string,
    sessionName?: string
): string {
    const cleanTarget = String(targetId || 'default').trim();
    const url = String(sessionUrl || '').trim();
    const isGenericWebHome = /^https?:\/\/(?:gemini\.google\.com\/app|chatgpt\.com|claude\.ai\/new)\/?$/i.test(url);
    if (url && !isGenericWebHome) {
        return `${cleanTarget}::${url}`;
    }
    const cleanName = String(sessionName || '').trim().toLowerCase() || 'unnamed session';
    return `${cleanTarget}::name:${cleanName}`;
}

function parseEntryTimestampMs(entry: AiChatHistoryEntry): number {
    const ts = Date.parse(entry.timestamp || '');
    if (Number.isFinite(ts)) {
        return ts;
    }
    const combined = Date.parse(`${entry.dateKey || ''}T${entry.timeKey || '00:00:00'}`);
    return Number.isFinite(combined) ? combined : 0;
}

function formatLocalDateTimeKeys(date: Date): { dateKey: string; timeKey: string } {
    const pad = (n: number) => String(n).padStart(2, '0');
    const dateKey = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const timeKey = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
    return { dateKey, timeKey };
}

export class AiChatHistoryService {
    private writeQueue: Promise<void> = Promise.resolve();

    constructor(private readonly getFilePath: () => string) {}

    private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
        const run = this.writeQueue.then(task, task);
        this.writeQueue = run.then(
            () => undefined,
            () => undefined
        );
        return run;
    }

    public getHistoryFilePath(): string {
        return this.getFilePath();
    }

    private async readAllEntries(): Promise<AiChatHistoryEntry[]> {
        const filePath = this.getFilePath();
        if (!existsSync(filePath)) {
            return [];
        }
        try {
            const raw = await fs.readFile(filePath, 'utf8');
            const entries: AiChatHistoryEntry[] = [];
            for (const line of raw.split(/\r?\n/)) {
                const trimmed = line.trim();
                if (!trimmed) {
                    continue;
                }
                try {
                    const parsed = JSON.parse(trimmed) as AiChatHistoryEntry;
                    if (parsed && typeof parsed.id === 'string') {
                        entries.push(parsed);
                    }
                } catch {
                    // Skip malformed history line
                }
            }
            return entries;
        } catch {
            return [];
        }
    }

    private async writeAllEntries(entries: AiChatHistoryEntry[]): Promise<void> {
        const filePath = this.getFilePath();
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        const payload = entries.map((e) => JSON.stringify(e)).join('\n');
        const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        try {
            await fs.writeFile(tmpPath, payload ? `${payload}\n` : '', 'utf8');
            await fs.rename(tmpPath, filePath);
        } catch (err) {
            await fs.unlink(tmpPath).catch(() => {});
            throw err;
        }
    }

    public async append(
        input: Omit<AiChatHistoryEntry, 'id' | 'timestamp' | 'dateKey' | 'timeKey'> &
            Partial<Pick<AiChatHistoryEntry, 'id' | 'timestamp'>>
    ): Promise<AiChatHistoryEntry> {
        const now = input.timestamp ? new Date(input.timestamp) : new Date();
        const { dateKey, timeKey } = formatLocalDateTimeKeys(now);
        const entry: AiChatHistoryEntry = {
            ...input,
            id: input.id || `${now.toISOString()}_${crypto.randomBytes(4).toString('hex')}`,
            timestamp: now.toISOString(),
            dateKey,
            timeKey
        };

        const filePath = this.getFilePath();
        await this.enqueueWrite(async () => {
            await fs.mkdir(path.dirname(filePath), { recursive: true });
            await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
        });
        return entry;
    }

    public async update(id: string, patch: Partial<AiChatHistoryEntry>): Promise<AiChatHistoryEntry | undefined> {
        return this.enqueueWrite(async () => {
            const entries = await this.readAllEntries();
            const index = entries.findIndex((e) => e.id === id);
            if (index === -1) {
                return undefined;
            }
            const updated: AiChatHistoryEntry = { ...entries[index], ...patch, id: entries[index].id };
            entries[index] = updated;
            await this.writeAllEntries(entries);
            return updated;
        });
    }

    public async findById(id: string): Promise<AiChatHistoryEntry | undefined> {
        return (await this.readAllEntries()).find((entry) => entry.id === id);
    }

    public async rateEntry(
        id: string,
        rating: AiChatResponseRating
    ): Promise<AiChatHistoryEntry | undefined> {
        const normalized: AiChatResponseRating = rating === 'like' || rating === 'dislike' ? rating : null;
        return this.update(id, { rating: normalized });
    }

    public async appendError(
        id: string,
        error: AiChatErrorInfo,
        patch: Partial<AiChatHistoryEntry> = {}
    ): Promise<AiChatHistoryEntry | undefined> {
        return this.enqueueWrite(async () => {
            const entries = await this.readAllEntries();
            const index = entries.findIndex((e) => e.id === id);
            if (index === -1) {
                return undefined;
            }
            const current = entries[index];
            const nextErrors = [...(Array.isArray(current.errors) ? current.errors : []), error];
            const updated: AiChatHistoryEntry = {
                ...current,
                ...patch,
                id: current.id,
                error,
                errors: nextErrors,
                errorMessage: error.message
            };
            entries[index] = updated;
            await this.writeAllEntries(entries);
            return updated;
        });
    }

    public async forkSessionUpTo(params: {
        sourceSessionKey?: string;
        upToEntryId: string;
        forkName?: string;
        newSessionUrl?: string;
    }): Promise<{
        forkedEntries: AiChatHistoryEntry[];
        sessionKey: string;
        sessionName: string;
        sessionUrl: string;
        targetId: string;
        parentSessionKey: string;
        forkPointTurn: number;
    } | undefined> {
        return this.enqueueWrite(async () => {
            const entries = await this.readAllEntries();
            const pivot = entries.find((e) => e.id === params.upToEntryId);
            if (!pivot) {
                return undefined;
            }
            const targetId = String(pivot.targetId || pivot.targetName || 'default').trim();
            const parentSessionKey = params.sourceSessionKey?.trim()
                || buildAiChatSessionKey(targetId, pivot.sessionUrl, pivot.sessionName);
            const sessionEntries = entries
                .filter((entry) => {
                    const entryTargetId = String(entry.targetId || entry.targetName || 'default').trim();
                    return buildAiChatSessionKey(entryTargetId, entry.sessionUrl, entry.sessionName) === parentSessionKey;
                })
                .sort((a, b) => parseEntryTimestampMs(a) - parseEntryTimestampMs(b));
            const pivotIndex = sessionEntries.findIndex((e) => e.id === pivot.id);
            const prefix = pivotIndex >= 0 ? sessionEntries.slice(0, pivotIndex + 1) : [pivot];
            const forkPointTurn = prefix.length;
            const rawBase = String(pivot.sessionName || pivot.targetName || 'Session').trim();
            const baseName = rawBase.replace(/\s*\(fork T\d+(?:-\d+)?\)$/i, '') || rawBase;
            const sessionName = params.forkName?.trim() || `${baseName} (fork T${forkPointTurn})`;
            const forkId = crypto.randomBytes(8).toString('hex');
            const sessionUrl = params.newSessionUrl?.trim() || `fork://${forkId}`;

            const forkedEntries: AiChatHistoryEntry[] = prefix.map((entry, idx) => ({
                ...entry,
                id: `${entry.timestamp || new Date().toISOString()}_fork_${crypto.randomBytes(4).toString('hex')}`,
                sessionName,
                sessionUrl,
                turnNumber: idx + 1,
                isForked: true,
                parentSessionKey,
                forkPointTurn,
                originEntryId: entry.originEntryId || entry.id
            }));

            entries.push(...forkedEntries);
            await this.writeAllEntries(entries);
            return {
                forkedEntries,
                sessionKey: buildAiChatSessionKey(targetId, sessionUrl, sessionName),
                sessionName,
                sessionUrl,
                targetId,
                parentSessionKey,
                forkPointTurn
            };
        });
    }

    public async rebindSessionUrl(
        oldSessionUrl: string,
        newSessionUrl: string,
        targetId?: string
    ): Promise<number> {
        const oldUrl = String(oldSessionUrl || '').trim();
        const newUrl = String(newSessionUrl || '').trim();
        if (!oldUrl || !newUrl || oldUrl === newUrl) {
            return 0;
        }
        return this.enqueueWrite(async () => {
            const entries = await this.readAllEntries();
            let count = 0;
            const next = entries.map((entry) => {
                if (entry.sessionUrl !== oldUrl) {
                    return entry;
                }
                if (targetId && entry.targetId !== targetId) {
                    return entry;
                }
                count += 1;
                return { ...entry, sessionUrl: newUrl };
            });
            if (count > 0) {
                await this.writeAllEntries(next);
            }
            return count;
        });
    }

    public async search(filter: AiChatHistorySearchFilter = {}): Promise<AiChatHistoryEntry[]> {
        const entries = await this.readAllEntries();
        const query = (filter.query || '').trim().toLowerCase();
        const date = (filter.date || '').trim();
        const timeFrom = (filter.timeFrom || '').trim();
        const timeTo = (filter.timeTo || '').trim();
        const sessionName = (filter.sessionName || '').trim().toLowerCase();
        const repo = (filter.repo || '').trim();
        const targetId = (filter.targetId || '').trim();
        const rating = filter.rating || 'all';
        const forkedOnly = Boolean(filter.forkedOnly);
        const limit = Math.max(1, Math.min(500, Number(filter.limit) || 200));

        const filtered = entries.filter((entry) => {
            if (repo && repo !== 'all' && entry.repo !== repo) {
                return false;
            }
            if (targetId && targetId !== 'all' && entry.targetId !== targetId) {
                return false;
            }
            if (date && entry.dateKey !== date) {
                return false;
            }
            if (timeFrom && entry.timeKey.slice(0, 5) < timeFrom) {
                return false;
            }
            if (timeTo && entry.timeKey.slice(0, 5) > timeTo) {
                return false;
            }
            if (sessionName && !(entry.sessionName || '').toLowerCase().includes(sessionName)) {
                return false;
            }
            if (rating === 'like' && entry.rating !== 'like') {
                return false;
            }
            if (rating === 'dislike' && entry.rating !== 'dislike') {
                return false;
            }
            if (rating === 'unrated' && (entry.rating === 'like' || entry.rating === 'dislike')) {
                return false;
            }
            if (forkedOnly && !entry.isForked) {
                return false;
            }
            if (query) {
                const haystack = [
                    entry.sessionName,
                    entry.sessionUrl,
                    entry.repo,
                    entry.targetName,
                    entry.dateKey,
                    entry.timeKey,
                    entry.contextText,
                    entry.expectedText,
                    entry.outputText,
                    entry.commitMessage,
                    entry.patchText,
                    entry.rawResponse,
                    entry.commitSha || '',
                    entry.errorMessage || '',
                    entry.error?.id || '',
                    entry.error?.message || '',
                    ...(Array.isArray(entry.errors) ? entry.errors.map((err) => `${err.id || ''} ${err.incidentId || ''} ${err.message || ''}`) : [])
                ].join('\n').toLowerCase();
                return haystack.includes(query);
            }
            return true;
        });

        return filtered.reverse().slice(0, limit);
    }

    public async listSessions(filter: {
        query?: string;
        repo?: string;
        targetId?: string;
        limit?: number;
    } = {}): Promise<AiChatSessionSummary[]> {
        const entries = await this.readAllEntries();
        const groups = new Map<string, AiChatSessionSummary>();

        for (const entry of entries) {
            const targetId = String(entry.targetId || entry.targetName || 'default').trim();
            const sessionKey = buildAiChatSessionKey(targetId, entry.sessionUrl, entry.sessionName);
            const tsMs = parseEntryTimestampMs(entry);
            const existing = groups.get(sessionKey);
            if (!existing) {
                groups.set(sessionKey, {
                    sessionKey,
                    sessionName: String(entry.sessionName || entry.targetName || 'Session').trim(),
                    targetId,
                    targetName: String(entry.targetName || targetId).trim(),
                    transport: entry.transport,
                    repo: String(entry.repo || '').trim(),
                    sessionUrl: String(entry.sessionUrl || '').trim(),
                    turnCount: 1,
                    lastTimestamp: entry.timestamp || '',
                    lastTimestampMs: tsMs,
                    dateKey: entry.dateKey || '',
                    timeKey: entry.timeKey || '',
                    latestEntryId: entry.id,
                    latestStatus: entry.status,
                    ...(entry.modelId ? { modelId: entry.modelId } : {}),
                    ...(entry.modelLabel ? { modelLabel: entry.modelLabel } : {}),
                    ...(entry.isForked ? { isForked: true } : {}),
                    ...(entry.parentSessionKey ? { parentSessionKey: entry.parentSessionKey } : {}),
                    ...(typeof entry.forkPointTurn === 'number' ? { forkPointTurn: entry.forkPointTurn } : {})
                });
            } else {
                existing.turnCount += 1;
                if (tsMs >= existing.lastTimestampMs) {
                    const nextName = String(entry.sessionName || '').trim();
                    existing.sessionName = nextName || existing.sessionName;
                    existing.targetId = targetId || existing.targetId;
                    existing.targetName = String(entry.targetName || existing.targetName).trim();
                    existing.transport = entry.transport || existing.transport;
                    existing.repo = String(entry.repo || existing.repo).trim();
                    existing.sessionUrl = String(entry.sessionUrl || existing.sessionUrl).trim();
                    existing.lastTimestamp = entry.timestamp || existing.lastTimestamp;
                    existing.lastTimestampMs = tsMs;
                    existing.dateKey = entry.dateKey || existing.dateKey;
                    existing.timeKey = entry.timeKey || existing.timeKey;
                    existing.latestEntryId = entry.id;
                    existing.latestStatus = entry.status;
                    if (entry.modelId) existing.modelId = entry.modelId;
                    if (entry.modelLabel) existing.modelLabel = entry.modelLabel;
                    if (entry.isForked) existing.isForked = true;
                    if (entry.parentSessionKey) existing.parentSessionKey = entry.parentSessionKey;
                    if (typeof entry.forkPointTurn === 'number') existing.forkPointTurn = entry.forkPointTurn;
                } else if (!existing.sessionName && entry.sessionName) {
                    existing.sessionName = String(entry.sessionName).trim();
                }
            }
        }

        const repo = (filter.repo || '').trim();
        const targetIdFilter = (filter.targetId || '').trim();
        const query = (filter.query || '').trim().toLowerCase();

        const filtered = Array.from(groups.values()).filter((s) => {
            if (repo && repo !== 'all' && s.repo !== repo) {
                return false;
            }
            if (targetIdFilter && targetIdFilter !== 'all' && s.targetId !== targetIdFilter) {
                return false;
            }
            if (query) {
                const hay = `${s.sessionName}\n${s.targetName}\n${s.targetId}\n${s.repo}\n${s.sessionUrl}`.toLowerCase();
                return hay.includes(query);
            }
            return true;
        });

        filtered.sort((a, b) => b.lastTimestampMs - a.lastTimestampMs);
        const maxLimit = Number(filter.limit);
        if (Number.isFinite(maxLimit) && maxLimit > 0) {
            return filtered.slice(0, Math.floor(maxLimit));
        }
        return filtered;
    }

    public async getEntriesForSession(sessionKey: string): Promise<AiChatHistoryEntry[]> {
        const cleanKey = String(sessionKey || '').trim();
        if (!cleanKey) {
            return [];
        }
        const entries = await this.readAllEntries();
        return entries
            .filter((entry) => {
                const targetId = String(entry.targetId || entry.targetName || 'default').trim();
                return buildAiChatSessionKey(targetId, entry.sessionUrl, entry.sessionName) === cleanKey;
            })
            .sort((a, b) => parseEntryTimestampMs(a) - parseEntryTimestampMs(b));
    }

    public async deleteSession(sessionKey: string): Promise<{ deletedCount: number; sessionName?: string; targetId?: string }> {
        return this.enqueueWrite(async () => {
            const cleanKey = String(sessionKey || '').trim();
            if (!cleanKey) {
                return { deletedCount: 0 };
            }
            const entries = await this.readAllEntries();
            const matched: AiChatHistoryEntry[] = [];
            const remaining: AiChatHistoryEntry[] = [];
            for (const entry of entries) {
                const targetId = String(entry.targetId || entry.targetName || 'default').trim();
                if (buildAiChatSessionKey(targetId, entry.sessionUrl, entry.sessionName) === cleanKey) {
                    matched.push(entry);
                } else {
                    remaining.push(entry);
                }
            }
            if (matched.length === 0) {
                return { deletedCount: 0 };
            }
            await this.writeAllEntries(remaining);
            const latest = matched[matched.length - 1];
            return {
                deletedCount: matched.length,
                sessionName: latest.sessionName,
                targetId: latest.targetId
            };
        });
    }

    public async deleteEntry(id: string): Promise<boolean> {
        return this.enqueueWrite(async () => {
            const entries = await this.readAllEntries();
            const next = entries.filter((e) => e.id !== id);
            if (next.length === entries.length) {
                return false;
            }
            await this.writeAllEntries(next);
            return true;
        });
    }

    public async clearAll(): Promise<void> {
        await this.enqueueWrite(() => this.writeAllEntries([]));
    }
}
