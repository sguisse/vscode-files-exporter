import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { AiChatHistoryEntry, AiChatHistorySearchFilter } from '../interfaces/ai-chat.interface';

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
