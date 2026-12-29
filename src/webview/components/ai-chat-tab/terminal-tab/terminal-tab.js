import { el } from '../ai-chat-state.js';
import { LogStreamComponent } from './components/log-stream.component.js';

export class AiChatTerminalTab {
    constructor(state) {
        this.state = state;
        this.logStream = new LogStreamComponent(state, {
            onCleared: () => this.resetUnreadBadge()
        });
    }

    init() {
        this.logStream.init();
    }

    appendLog(text, level = 'info', timestamp = '') {
        const appended = this.logStream.append(text, level, timestamp);
        if (!appended) return;
        if (this.state.activeLeftTab !== 'terminal') {
            this.state.terminalUnreadCount += 1;
            const badge = el('ai-chat-terminal-badge');
            if (badge) {
                badge.hidden = false;
                badge.textContent = this.state.terminalUnreadCount > 99 ? '99+' : String(this.state.terminalUnreadCount);
            }
        }
    }

    clear() {
        this.logStream.clear();
        this.resetUnreadBadge();
    }

    resetUnreadBadge() {
        this.state.terminalUnreadCount = 0;
        const badge = el('ai-chat-terminal-badge');
        if (badge) {
            badge.hidden = true;
            badge.textContent = '0';
        }
    }

    onActivated() {
        this.resetUnreadBadge();
        this.logStream.scrollToBottom();
    }
}
