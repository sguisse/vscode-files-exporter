import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el } from '../../ai-chat-state.js';

export class LogStreamComponent {
    constructor(state, { onCleared } = {}) {
        this.state = state;
        this.onCleared = onCleared;
    }

    init() {
        el('btn-ai-chat-terminal-copy')?.addEventListener('click', () => {
            const text = this.state.terminalLines.join('\n');
            bridge.postMessage('aiChatCopyText', { text, label: 'AI Chat terminal logs' });
        });
        el('btn-ai-chat-terminal-clear')?.addEventListener('click', () => {
            this.clear();
            this.onCleared?.();
        });
    }

    append(text, level = 'info', timestamp = '') {
        const out = el('ai-chat-terminal-output');
        if (!out) return false;
        const lineText = timestamp ? `[${timestamp}] ${text}` : String(text || '');
        this.state.terminalLines.push(lineText);
        if (this.state.terminalLines.length > 1000) {
            this.state.terminalLines.shift();
            if (out.firstChild) out.removeChild(out.firstChild);
        }
        const row = document.createElement('div');
        row.className = `ai-chat-log-line is-${level || 'info'}`;
        row.textContent = lineText;
        out.appendChild(row);
        out.scrollTop = out.scrollHeight;
        return true;
    }

    clear() {
        this.state.terminalLines = [];
        const out = el('ai-chat-terminal-output');
        if (out) out.textContent = '';
    }

    scrollToBottom() {
        const out = el('ai-chat-terminal-output');
        if (out) out.scrollTop = out.scrollHeight;
    }
}
