import { bridge } from '../../../../js/core/vscode.bridge.js';
import { el } from '../../ai-chat-state.js';

const label = (entry) => {
    const date = new Date(entry.at);
    const pad = (n) => String(n).padStart(2, '0');
    const line = entry.content.trim().split('\n')[0];
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} · ${line.length > 60 ? `${line.slice(0, 57)}...` : line}`;
};

// Sent-content history of one prompt textarea: header dropdown, remove / save-as-preset, and ↑/↓ recall.
export class PromptHistoryComponent {
    constructor(state, { name, kind, textareaId, onToPreset }) {
        this.state = state;
        this.name = name;
        this.kind = kind;
        this.textareaId = textareaId;
        this.onToPreset = onToPreset;
        this.index = -1;
        this.draft = '';
        this.applying = false;
    }

    init() {
        const textarea = el(this.textareaId);
        const block = textarea?.closest('.ai-chat-block, .ai-chat-quick-footer');
        const title = block?.querySelector('.ai-chat-block-title');
        if (!title) return;

        this.select = document.createElement('select');
        this.select.id = `ai-chat-${this.name}-history`;
        this.select.className = 'ai-chat-select ai-chat-history-select';
        this.select.setAttribute('aria-label', 'Sent history (↑/↓ in the text area)');
        this.removeButton = this.iconButton('history-remove', 'codicon-close', 'Remove the selected entry from history', () => this.removeSelected());
        this.presetButton = this.iconButton('history-preset', 'codicon-star-add', 'Save the selected history entry as a new preset', () => {
            const entry = this.selected();
            if (entry) this.onToPreset?.(entry.content);
        });
        const group = document.createElement('div');
        group.className = 'ai-chat-history-controls';
        group.append(this.select, this.removeButton, this.presetButton);
        title.after(group);

        this.select.addEventListener('change', () => {
            const index = this.entries().findIndex((entry) => entry.at === this.select.value);
            if (index < 0) return this.reset();
            this.show(index, false);
        });
        block.querySelector('.ai-chat-preset-select')?.addEventListener('change', () => this.reset());
        textarea.addEventListener('input', () => {
            if (!this.applying) this.reset();
        });
        textarea.addEventListener('keydown', (e) => {
            if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
            const { selectionStart, selectionEnd, value } = textarea;
            if (selectionStart !== selectionEnd) return;
            // Like Copilot Chat: ↑ recalls from the very start of the text, ↓ from its very end.
            const step = e.key === 'ArrowUp' && selectionStart === 0 ? 1
                : (e.key === 'ArrowDown' && selectionEnd === value.length && this.index >= 0 ? -1 : 0);
            if (step && this.step(step)) e.preventDefault();
        });
        this.refresh();
    }

    iconButton(suffix, icon, tooltip, onClick) {
        const button = document.createElement('vscode-button');
        button.id = `btn-ai-chat-${this.name}-${suffix}`;
        button.setAttribute('appearance', 'icon');
        button.className = 'icon-btn';
        button.setAttribute('aria-label', tooltip);
        button.setAttribute('data-tooltip', tooltip);
        const glyph = document.createElement('span');
        glyph.className = `codicon ${icon}`;
        button.append(glyph);
        button.addEventListener('click', onClick);
        return button;
    }

    // Newest first.
    entries() {
        return [...(this.state.bundle?.promptHistory?.[this.kind] || [])].reverse();
    }

    selected() {
        return this.entries().find((entry) => entry.at === this.select?.value);
    }

    step(direction) {
        const textarea = el(this.textareaId);
        const list = this.entries();
        let next = this.index + direction;
        // Skip entries that would leave the text unchanged, such as the one just sent.
        while (next >= 0 && next < list.length && list[next].content === textarea.value) next += direction;
        if (next >= list.length || next < -1) return false;
        this.show(next, direction > 0);
        return true;
    }

    show(index, cursorAtStart) {
        const textarea = el(this.textareaId);
        const entry = this.entries()[index];
        if (this.index < 0) this.draft = textarea.value;
        this.index = index;
        textarea.value = entry ? entry.content : this.draft;
        const cursor = cursorAtStart ? 0 : textarea.value.length;
        textarea.setSelectionRange(cursor, cursor);
        this.applying = true;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        this.applying = false;
        this.select.value = entry?.at || '';
        this.refreshButtons();
    }

    removeSelected() {
        const entry = this.selected();
        if (!entry) return;
        bridge.postMessage('aiChatRemovePromptHistory', { kind: this.kind, at: entry.at });
        this.reset();
    }

    refresh() {
        if (!this.select) return;
        const list = this.entries();
        this.select.replaceChildren(...[{ at: '', text: `History (${list.length})` }, ...list.map((entry) => ({ at: entry.at, text: label(entry) }))]
            .map(({ at, text }) => new Option(text, at)));
        this.select.disabled = list.length === 0;
        this.reset();
    }

    reset() {
        this.index = -1;
        if (this.select) this.select.value = '';
        this.refreshButtons();
    }

    refreshButtons() {
        const none = !this.selected();
        if (this.removeButton) this.removeButton.disabled = none;
        if (this.presetButton) this.presetButton.disabled = none;
    }
}
