import { el } from '../../ai-chat-state.js';

export class MetaStripComponent {
    constructor() {
        this.filesExpanded = false;
    }

    renderAffectedFiles(files) {
        const strip = el('ai-chat-meta-strip');
        const filesEl = el('ai-chat-affected-files');
        const valsEl = el('ai-chat-validation-results');
        if (!strip || !filesEl) return;

        const list = Array.isArray(files) ? files : [];
        filesEl.innerHTML = '';
        if (list.length > 0) {
            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'ai-chat-affected-files-toggle';
            toggle.setAttribute('data-tooltip', 'Show or hide the files this patch affects');
            const chevron = document.createElement('span');
            const title = document.createElement('span');
            title.textContent = `Files (${list.length}):`;
            toggle.append(chevron, title);

            const body = document.createElement('div');
            body.className = 'ai-chat-affected-files-body';
            list.forEach((file) => {
                const chip = document.createElement('span');
                chip.className = 'ai-chat-file-chip';
                chip.textContent = file;
                body.appendChild(chip);
            });

            const syncExpanded = () => {
                toggle.setAttribute('aria-expanded', String(this.filesExpanded));
                chevron.className = `codicon ${this.filesExpanded ? 'codicon-chevron-down' : 'codicon-chevron-right'}`;
                body.hidden = !this.filesExpanded;
            };
            toggle.addEventListener('click', () => {
                this.filesExpanded = !this.filesExpanded;
                syncExpanded();
            });
            syncExpanded();
            filesEl.append(toggle, body);
        }
        strip.hidden = list.length === 0 && (!valsEl || valsEl.children.length === 0);
    }

    renderValidators(validators) {
        const strip = el('ai-chat-meta-strip');
        const valsEl = el('ai-chat-validation-results');
        const filesEl = el('ai-chat-affected-files');
        if (!strip || !valsEl) return;

        valsEl.innerHTML = '';
        (validators || []).forEach((v) => {
            const pill = document.createElement('span');
            const cls = v.status === 'passed'
                ? 'ai-chat-pill-warm'
                : (v.status === 'failed' ? 'ai-chat-pill-error' : 'ai-chat-pill-idle');
            const symbol = v.status === 'passed' ? '✓' : (v.status === 'failed' ? '✗' : '–');
            pill.className = `ai-chat-pill ${cls}`;
            pill.textContent = `${v.label} ${symbol}`;
            pill.title = v.reason || v.output || v.commandDisplay || '';
            valsEl.appendChild(pill);
        });
        strip.hidden = valsEl.children.length === 0 && (!filesEl || filesEl.children.length === 0);
    }

    clear() {
        this.renderAffectedFiles([]);
        this.renderValidators([]);
    }
}
