import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';

// Holds the selected response (the patch text that Apply reads) and renders markdown for the thread cards.
export class ResponseViewerComponent {
    constructor() {
        this.value = '';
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

    getValue() {
        return this.value;
    }

    setValue(text) {
        this.value = text || '';
    }
}
