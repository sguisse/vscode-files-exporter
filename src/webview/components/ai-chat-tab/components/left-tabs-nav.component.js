import { el } from '../ai-chat-state.js';

export class LeftTabsNavComponent {
    constructor(state, { onTabActivated } = {}) {
        this.state = state;
        this.onTabActivated = onTabActivated;
    }

    init() {
        el('btn-ai-chat-left-tab-prompt')?.addEventListener('click', () => {
            this.switchTo('prompt');
        });
        el('btn-ai-chat-left-tab-references')?.addEventListener('click', () => {
            this.switchTo('references');
        });
        el('btn-ai-chat-left-tab-terminal')?.addEventListener('click', () => {
            this.switchTo('terminal');
        });
    }

    switchTo(tab) {
        const target = tab === 'terminal' ? 'terminal' : (tab === 'references' ? 'references' : 'prompt');
        this.state.activeLeftTab = target;
        const promptBtn = el('btn-ai-chat-left-tab-prompt');
        const refsBtn = el('btn-ai-chat-left-tab-references');
        const termBtn = el('btn-ai-chat-left-tab-terminal');
        const promptPanel = el('ai-chat-left-panel-prompt');
        const refsPanel = el('ai-chat-left-panel-references');
        const termPanel = el('ai-chat-left-panel-terminal');

        if (promptBtn) {
            promptBtn.classList.toggle('active', target === 'prompt');
            promptBtn.setAttribute('aria-selected', target === 'prompt' ? 'true' : 'false');
        }
        if (refsBtn) {
            refsBtn.classList.toggle('active', target === 'references');
            refsBtn.setAttribute('aria-selected', target === 'references' ? 'true' : 'false');
        }
        if (termBtn) {
            termBtn.classList.toggle('active', target === 'terminal');
            termBtn.setAttribute('aria-selected', target === 'terminal' ? 'true' : 'false');
        }
        if (promptPanel) promptPanel.hidden = target !== 'prompt';
        if (refsPanel) refsPanel.hidden = target !== 'references';
        if (termPanel) termPanel.hidden = target !== 'terminal';

        this.onTabActivated?.(target);
    }
}
