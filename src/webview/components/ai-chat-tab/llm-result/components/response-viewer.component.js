import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';
import { BACKTICKS_3, el } from '../../ai-chat-state.js';

export class ResponseViewerComponent {
    constructor(state, { onInputChanged, onPasteParse, onClearRequested } = {}) {
        this.state = state;
        this.onInputChanged = onInputChanged;
        this.onPasteParse = onPasteParse;
        this.onClearRequested = onClearRequested;
    }

    init() {
        const patchEl = el('ai-chat-patch-output');
        const htmlEl = el('ai-chat-response-html');

        patchEl?.addEventListener('input', () => {
            this.onInputChanged?.();
        });
        patchEl?.addEventListener('paste', () => {
            setTimeout(() => {
                const raw = patchEl.value || '';
                if (raw.includes(BACKTICKS_3) || /^diff --git /m.test(raw)) {
                    this.onPasteParse?.();
                }
            }, 30);
        });
        htmlEl?.addEventListener('paste', (e) => {
            const pasted = e.clipboardData?.getData('text/plain') || '';
            if (!pasted) return;
            e.preventDefault();
            if (patchEl) {
                patchEl.value = pasted;
            }
            this.state.rawViewOverride = false;
            this.state.isStreamingResponse = false;
            this.onPasteParse?.();
        });
        el('btn-ai-chat-clear-response-html')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.onClearRequested?.();
        });

        const htmlCopyBtn = el('btn-ai-chat-copy-response-html');
        let htmlCopyResetTimer = null;
        htmlCopyBtn?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const text = String(htmlEl?.innerText || htmlEl?.textContent || '')
                .replace(/\r\n/g, '\n')
                .trim();
            bridge.postMessage('aiChatCopyText', { text, label: 'LLM Response' });
            if (text) {
                const icon = htmlCopyBtn.querySelector('.codicon');
                htmlCopyBtn.classList.add('is-copied');
                if (icon) icon.className = 'codicon codicon-check';
                if (htmlCopyResetTimer) clearTimeout(htmlCopyResetTimer);
                htmlCopyResetTimer = setTimeout(() => {
                    htmlCopyBtn.classList.remove('is-copied');
                    if (icon) icon.className = 'codicon codicon-copy';
                }, 1500);
            }
        });
    }

    formatInlineMarkdown(raw) {
        const placeholders = [];
        const stash = (html) => {
            const token = `\u0000MD${placeholders.length}\u0000`;
            placeholders.push(html);
            return token;
        };
        let text = String(raw || '').replace(/\u0000/g, '');
        text = text.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));
        text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
            stash(`<a href="${escapeAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
        );
        text = escapeHtml(text);
        text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
        text = text.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
        text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
        text = text.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
        return text.replace(/\u0000MD(\d+)\u0000/g, (_, idx) => placeholders[Number(idx)] || '');
    }

    renderMarkdownToSafeHtml(markdown) {
        const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n');
        const out = [];
        const fenceOpenRe = /^(`{3,})([a-zA-Z0-9_-]*)\s*$/;
        const fenceCloseRe = /^(`{3,})\s*$/;
        const tableSepRe = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
        const splitTableRow = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        let i = 0;
        while (i < lines.length) {
            const line = lines[i];
            if (!line.trim()) {
                i++;
                continue;
            }
            const fenceOpen = line.match(fenceOpenRe);
            if (fenceOpen) {
                const minLen = fenceOpen[1].length;
                const lang = fenceOpen[2] || '';
                const codeLines = [];
                i++;
                while (i < lines.length) {
                    const closeMatch = lines[i].match(fenceCloseRe);
                    if (closeMatch && closeMatch[1].length >= minLen) {
                        i++;
                        break;
                    }
                    codeLines.push(lines[i]);
                    i++;
                }
                const langAttr = lang ? ` class="language-${escapeAttr(lang)}"` : '';
                out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
                continue;
            }
            const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
            if (headingMatch) {
                const lvl = headingMatch[1].length;
                out.push(`<h${lvl}>${this.formatInlineMarkdown(headingMatch[2].trim())}</h${lvl}>`);
                i++;
                continue;
            }
            if (/^(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
                out.push('<hr />');
                i++;
                continue;
            }
            if (i + 1 < lines.length && line.includes('|') && tableSepRe.test(lines[i + 1])) {
                const headers = splitTableRow(line);
                i += 2;
                const rows = [];
                while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
                    rows.push(splitTableRow(lines[i]));
                    i++;
                }
                const thead = `<thead><tr>${headers.map((h) => `<th>${this.formatInlineMarkdown(h)}</th>`).join('')}</tr></thead>`;
                const tbody = rows.length
                    ? `<tbody>${rows.map((r) => `<tr>${headers.map((_, ci) => `<td>${this.formatInlineMarkdown(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
                    : '';
                out.push(`<table>${thead}${tbody}</table>`);
                continue;
            }
            if (/^>\s?/.test(line)) {
                const quoteLines = [];
                while (i < lines.length && /^>\s?/.test(lines[i])) {
                    quoteLines.push(lines[i].replace(/^>\s?/, ''));
                    i++;
                }
                out.push(`<blockquote>${quoteLines.map((l) => this.formatInlineMarkdown(l)).join('<br />')}</blockquote>`);
                continue;
            }
            if (/^\s*[-*+]\s+/.test(line)) {
                const items = [];
                while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
                    items.push(lines[i].replace(/^\s*[-*+]\s+/, ''));
                    i++;
                }
                out.push(`<ul>${items.map((it) => `<li>${this.formatInlineMarkdown(it)}</li>`).join('')}</ul>`);
                continue;
            }
            if (/^\s*\d+\.\s+/.test(line)) {
                const items = [];
                while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
                    items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
                    i++;
                }
                out.push(`<ol>${items.map((it) => `<li>${this.formatInlineMarkdown(it)}</li>`).join('')}</ol>`);
                continue;
            }
            const paraLines = [];
            while (
                i < lines.length &&
                lines[i].trim() &&
                !fenceOpenRe.test(lines[i]) &&
                !/^(#{1,6})\s+/.test(lines[i]) &&
                !/^(?:---+|\*\*\*+|___+)\s*$/.test(lines[i]) &&
                !/^>\s?/.test(lines[i]) &&
                !/^\s*[-*+]\s+/.test(lines[i]) &&
                !/^\s*\d+\.\s+/.test(lines[i]) &&
                !(i + 1 < lines.length && lines[i].includes('|') && tableSepRe.test(lines[i + 1]))
            ) {
                paraLines.push(this.formatInlineMarkdown(lines[i]));
                i++;
            }
            if (paraLines.length > 0) {
                out.push(`<p>${paraLines.join('<br />')}</p>`);
            }
        }
        return out.join('');
    }

    renderHtml(rawText, streaming = false) {
        const htmlEl = el('ai-chat-response-html');
        if (!htmlEl) return;
        const wasNearBottom = (htmlEl.scrollHeight - htmlEl.scrollTop - htmlEl.clientHeight) < 48;
        const text = String(rawText || '');
        htmlEl.innerHTML = text.trim() ? this.renderMarkdownToSafeHtml(text) : '';
        htmlEl.classList.toggle('is-streaming', Boolean(streaming));
        if (streaming && wasNearBottom) {
            htmlEl.scrollTop = htmlEl.scrollHeight;
        }
    }

    stopStreamingIndicator() {
        el('ai-chat-response-html')?.classList.remove('is-streaming');
    }

    updateMode({ isStdResponse, showHtml }) {
        const htmlWrap = el('ai-chat-response-html-wrap');
        const patchEl = el('ai-chat-patch-output');
        if (htmlWrap) {
            htmlWrap.hidden = !showHtml;
        }
        if (patchEl) {
            const label = isStdResponse ? 'LLM Response' : 'Git Patch / LLM Response';
            patchEl.dataset.copyLabel = label;
            const copyBtn = patchEl.parentElement?.querySelector('.ai-chat-textarea-copy-btn');
            if (copyBtn) {
                copyBtn.setAttribute('aria-label', `Copy ${label} to clipboard`);
                copyBtn.setAttribute('data-tooltip', `Copy ${label} to clipboard`);
            }
            const clearBtn = patchEl.parentElement?.querySelector('.ai-chat-textarea-clear-btn');
            if (clearBtn) {
                clearBtn.setAttribute('aria-label', `Clear ${label}`);
                clearBtn.setAttribute('data-tooltip', `Clear ${label}`);
            }
        }
    }

    getValue() {
        return el('ai-chat-patch-output')?.value || '';
    }

    setValue(text) {
        const patchEl = el('ai-chat-patch-output');
        if (patchEl) {
            patchEl.value = text || '';
        }
    }

    focusRaw() {
        el('ai-chat-patch-output')?.focus();
    }
}
