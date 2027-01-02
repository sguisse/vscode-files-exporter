import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeAttr } from '../../../../js/core/dom-safe.js';

const KIND_LABELS = {
    notebook: 'Notebook',
    file: 'External file',
    skill: 'Extra skill'
};

export function referenceTitle(kind, title) {
    return `${KIND_LABELS[kind]} - ${title}`;
}

export function referenceCopyButtonHtml(kind, title) {
    const text = referenceTitle(kind, title);
    return `<button type="button" class="ai-chat-ref-icon-btn ai-chat-ref-copy-btn" data-copy-reference="${escapeAttr(text)}" title="Copy reference title" aria-label="Copy ${escapeAttr(text)}"><span class="codicon codicon-copy"></span></button>`;
}

export function bindReferenceCopyButtons(listEl) {
    listEl?.querySelectorAll('[data-copy-reference]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            bridge.postMessage('aiChatCopyText', { text: btn.dataset.copyReference, label: 'Reference title' });
        });
    });
}

export function copySelectedReferenceTitles(lines, label) {
    bridge.postMessage('aiChatCopyText', { text: lines.join('\n'), label });
}
