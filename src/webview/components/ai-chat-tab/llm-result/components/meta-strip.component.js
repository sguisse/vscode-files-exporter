import { el } from '../../ai-chat-state.js';

export class MetaStripComponent {
    renderAffectedFiles(files) {
        const strip = el('ai-chat-meta-strip');
        const filesEl = el('ai-chat-affected-files');
        const valsEl = el('ai-chat-validation-results');
        if (!strip || !filesEl) return;

        const list = Array.isArray(files) ? files : [];
        filesEl.innerHTML = '';
        if (list.length > 0) {
            const label = document.createElement('span');
            label.className = 'ai-chat-hint-inline';
            label.textContent = `Files (${list.length}):`;
            filesEl.appendChild(label);
            list.forEach((file) => {
                const chip = document.createElement('span');
                chip.className = 'ai-chat-file-chip';
                chip.textContent = file;
                filesEl.appendChild(chip);
            });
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
