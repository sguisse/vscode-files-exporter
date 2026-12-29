import { AiChatTranscriptMessage } from './ai-chat-provider.interface';

interface SessionRecord {
    messages: AiChatTranscriptMessage[];
    turnCount: number;
    updatedAt: number;
}

export class SessionTranscriptService {
    private readonly maxMessagesPerSession = 40;
    private readonly maxSessions = 24;
    private readonly sessions = new Map<string, SessionRecord>();
    private readonly locks = new Map<string, Promise<void>>();

    public getMessages(sessionId: string): AiChatTranscriptMessage[] {
        if (!sessionId) return [];
        const rec = this.sessions.get(sessionId);
        return rec ? rec.messages.map((m) => ({ ...m })) : [];
    }

    public getTurnCount(sessionId: string): number {
        if (!sessionId) return 0;
        return this.sessions.get(sessionId)?.turnCount || 0;
    }

    public appendTurn(sessionId: string, userContent: string, assistantContent: string): number {
        if (!sessionId) return 1;
        const now = Date.now();
        const existing = this.sessions.get(sessionId) || { messages: [], turnCount: 0, updatedAt: now };
        existing.messages.push(
            { role: 'user', content: userContent, timestamp: now },
            { role: 'assistant', content: assistantContent, timestamp: now }
        );
        if (existing.messages.length > this.maxMessagesPerSession) {
            existing.messages = existing.messages.slice(-this.maxMessagesPerSession);
        }
        existing.turnCount += 1;
        existing.updatedAt = now;
        this.sessions.set(sessionId, existing);
        this.pruneOldSessions();
        return existing.turnCount;
    }

    public clearSession(sessionId: string): void {
        if (!sessionId) return;
        this.sessions.delete(sessionId);
    }

    public replaceSession(sessionId: string, messages: AiChatTranscriptMessage[], turnCount?: number): number {
        if (!sessionId) return 0;
        const now = Date.now();
        const trimmed = messages
            .filter((m) => m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant'))
            .slice(-this.maxMessagesPerSession)
            .map((m) => ({ ...m }));
        const computedTurns = typeof turnCount === 'number' && Number.isFinite(turnCount) && turnCount >= 0
            ? turnCount
            : trimmed.filter((m) => m.role === 'assistant').length;
        if (trimmed.length === 0 && computedTurns === 0) {
            this.sessions.delete(sessionId);
            return 0;
        }
        this.sessions.set(sessionId, {
            messages: trimmed,
            turnCount: computedTurns,
            updatedAt: now
        });
        this.pruneOldSessions();
        return computedTurns;
    }

    public async withSessionLock<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
        const key = sessionId || '__default__';
        const previous = this.locks.get(key) || Promise.resolve();
        let release!: () => void;
        const current = new Promise<void>((resolve) => {
            release = resolve;
        });
        const tail = previous.then(() => current);
        this.locks.set(key, tail);
        await previous;
        try {
            return await task();
        } finally {
            release();
            if (this.locks.get(key) === tail) {
                this.locks.delete(key);
            }
        }
    }

    private pruneOldSessions(): void {
        if (this.sessions.size <= this.maxSessions) return;
        const ordered = Array.from(this.sessions.entries()).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
        while (ordered.length > this.maxSessions) {
            const oldest = ordered.shift();
            if (oldest) this.sessions.delete(oldest[0]);
        }
    }
}
