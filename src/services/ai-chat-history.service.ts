import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { AiChatHistoryEntry, AiChatHistorySearchFilter, AiChatSessionSummary } from '../interfaces/ai-chat.interface';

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
    constructor(private readonly getFilePath: () => string) {}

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
        await fs.writeFile(filePath, payload ? `${payload}\n` : '', 'utf8');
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
        await fs.mkdir(path.dirname(filePath), { recursive: true });
        await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
        return entry;
    }

    public async update(id: string, patch: Partial<AiChatHistoryEntry>): Promise<AiChatHistoryEntry | undefined> {
        const entries = await this.readAllEntries();
        const index = entries.findIndex((e) => e.id === id);
        if (index === -1) {
            return undefined;
        }
        const updated: AiChatHistoryEntry = { ...entries[index], ...patch, id: entries[index].id };
        entries[index] = updated;
        await this.writeAllEntries(entries);
        return updated;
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
                    entry.commitSha || ''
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
                    ...(entry.modelLabel ? { modelLabel: entry.modelLabel } : {})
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
    }

    public async deleteEntry(id: string): Promise<boolean> {
        const entries = await this.readAllEntries();
        const next = entries.filter((e) => e.id !== id);
        if (next.length === entries.length) {
            return false;
        }
        await this.writeAllEntries(next);
        return true;
    }

    public async clearAll(): Promise<void> {
        await this.writeAllEntries([]);
    }
}
