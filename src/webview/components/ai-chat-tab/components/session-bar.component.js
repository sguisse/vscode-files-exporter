import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';

export class SessionBarComponent {
    constructor(state, { onNewSessionChanged } = {}) {
        this.state = state;
        this.onNewSessionChanged = onNewSessionChanged;
    }

    init() {
        el('btn-ai-chat-open-session')?.addEventListener('click', () => {
            if (this.state.activeSession?.sessionUrl) {
                bridge.postMessage('aiChatOpenSessionUrl', { url: this.state.activeSession.sessionUrl });
            }
        });
        el('ai-chat-new-session')?.addEventListener('change', () => {
            this.onNewSessionChanged?.();
        });
    }

    applyCapabilities(capabilities) {
        if (!capabilities) return;
        const headlessWrap = el('ai-chat-headless-wrap');
        const openSessionBtn = el('btn-ai-chat-open-session');
        const nameEl = el('ai-chat-session-name');

        if (headlessWrap) {
            headlessWrap.hidden = !capabilities.supportsHeadlessToggle;
        }
        if (openSessionBtn) {
            openSessionBtn.hidden = !capabilities.supportsSessionUrl;
        }
        if (nameEl) {
            nameEl.placeholder = capabilities.supportsSessionUrl
                ? 'Session name (auto-detected from Gemini)'
                : 'Session name (optional, tracks multi-turn context)';
        }
    }

    setStatus(text) {
        const statusEl = el('ai-chat-status-text');
        if (statusEl) {
            statusEl.textContent = text || 'Ready';
            statusEl.title = text || '';
        }
    }

    updateActiveSession(session) {
        this.state.activeSession = session || null;
        const openBtn = el('btn-ai-chat-open-session');
        const nameEl = el('ai-chat-session-name');
        const turnBadge = el('ai-chat-turn-badge');

        if (openBtn) {
            openBtn.disabled = !session?.sessionUrl;
        }
        if (nameEl && session?.sessionName) {
            nameEl.value = session.sessionName;
        }
        if (turnBadge) {
            const turns = Number(session?.turnCount || 0);
            if (turns > 0) {
                turnBadge.hidden = false;
                turnBadge.textContent = turns >= 6 ? `Turn ${turns} — consider New Session` : `Turn ${turns}`;
                turnBadge.className = turns >= 6 ? 'ai-chat-pill ai-chat-pill-warn' : 'ai-chat-pill ai-chat-pill-muted';
            } else {
                turnBadge.hidden = true;
            }
        }
    }

    isNewSession() {
        return Boolean(el('ai-chat-new-session')?.checked);
    }

    setNewSession(checked) {
        const newSessionEl = el('ai-chat-new-session');
        if (newSessionEl) {
            newSessionEl.checked = Boolean(checked);
        }
    }

    isHeadless() {
        return Boolean(el('ai-chat-headless')?.checked);
    }

    setHeadless(checked) {
        const headlessEl = el('ai-chat-headless');
        if (headlessEl) {
            headlessEl.checked = Boolean(checked);
        }
    }

    getSessionName() {
        return el('ai-chat-session-name')?.value || '';
    }

    setSessionName(name) {
        const nameEl = el('ai-chat-session-name');
        if (nameEl) {
            nameEl.value = name || '';
        }
    }
}
