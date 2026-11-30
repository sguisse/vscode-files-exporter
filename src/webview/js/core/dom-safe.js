/**
 * Shared DOM & HTML sanitization helpers for Webview components.
 * Prevents DOM-based XSS when rendering untrusted file names, paths,
 * report metadata, or tooltips inside innerHTML sinks.
 */
export function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function escapeAttr(str) {
    return escapeHtml(str).replace(/`/g, '&#96;');
}

/**
 * Sanitizes a limited rich-text string (such as tooltips or notifications)
 * by escaping all HTML first, then restoring only a strict allowlist of
 * safe inline formatting tags (<strong>, <b>, <code>, <br/>, and codicon <span>).
 */
export function sanitizeInlineMarkup(raw) {
    let safe = escapeHtml(raw);
    // Restore safe <br> / <br/> tags
    safe = safe.replace(/&lt;br\s*\/?&gt;/gi, '<br/>');
    // Restore safe <strong>...</strong>, <b>...</b>, <code>...</code>
    safe = safe.replace(/&lt;(\/?)(strong|b|code)&gt;/gi, '<$1$2>');
    // Restore safe <span class="codicon codicon-..."></span>
    safe = safe.replace(
        /&lt;span\s+class=&quot;(codicon(?:\s+codicon-[a-z0-9-]+)*)&quot;&gt;&lt;\/span&gt;/gi,
        '<span class="$1"></span>'
    );
    return safe;
}