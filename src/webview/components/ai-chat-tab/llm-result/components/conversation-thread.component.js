import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';
import {
    BACKTICKS_3,
    el,
    estimateTokens,
    formatDurationMs,
    formatEntryDateTime,
    formatTokenCount,
    isDiffContent
} from '../../ai-chat-state.js';

const STATUS_ICONS = {
    committed: 'codicon-git-commit',
    validated: 'codicon-pass',
    received: 'codicon-check',
    copied: 'codicon-copy',
    sent: 'codicon-loading codicon-modifier-spin',
    cancelled: 'codicon-circle-slash',
    error: 'codicon-error'
};

function extractAffectedFilesQuick(patchText) {
    const files = new Set();
    const lines = String(patchText || '').replace(/\r\n/g, '\n').split('\n');
    for (const line of lines) {
        const diffGit = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
        if (diffGit) {
            const target = diffGit[2] !== '/dev/null' ? diffGit[2] : diffGit[1];
            if (target && target !== '/dev/null') {
                files.add(target.replace(/^["']|["']$/g, ''));
            }
            continue;
        }
        const plusPath = line.match(/^\+\+\+ b\/(.+)$/);
        if (plusPath && plusPath[1] !== '/dev/null') {
            files.add(plusPath[1].replace(/^["']|["']$/g, ''));
        }
    }
    return Array.from(files);
}

function countFallbackFiles(entry) {
    if (typeof entry?.attachedFileCount === 'number' && Number.isFinite(entry.attachedFileCount)) {
        return Math.max(0, Math.floor(entry.attachedFileCount));
    }
    const refs = entry?.references;
    if (!refs) return 0;
    const extCount = Array.isArray(refs.externalFiles) ? refs.externalFiles.length : 0;
    return extCount + (refs.includeLatestExport ? 1 : 0);
}

function getUserFileTooltip(entry, fileCount) {
    const parts = [`${fileCount} file(s) attached`];
    if (typeof entry?.uploadedDeltaFileCount === 'number' && entry.uploadedDeltaFileCount !== fileCount) {
        parts.push(`${entry.uploadedDeltaFileCount} newly uploaded on this turn`);
    }
    const extFiles = entry?.references?.externalFiles;
    if (Array.isArray(extFiles) && extFiles.length > 0) {
        const names = extFiles.slice(0, 8).map((f) => f.label || f.path).filter(Boolean);
        if (names.length > 0) {
            parts.push(names.join(', '));
        }
    }
    if (entry?.references?.includeLatestExport) {
        parts.push('Includes Latest Export');
    }
    return parts.join(' • ');
}

function getPromptTokensDisplay(entry) {
    const usage = entry?.usage;
    let value = 0;
    let estimated = false;
    if (typeof usage?.promptTokens === 'number' && usage.promptTokens > 0) {
        value = usage.promptTokens;
        estimated = false;
    } else if (typeof usage?.estimatedPromptTokens === 'number' && usage.estimatedPromptTokens > 0) {
        value = usage.estimatedPromptTokens;
        estimated = true;
    } else {
        const fallbackText = entry?.assembledPrompt
            || `${entry?.contextText || ''}\n${entry?.expectedText || ''}\n${entry?.outputText || ''}`;
        value = estimateTokens(fallbackText);
        estimated = true;
    }
    const formatted = formatTokenCount(value);
    const breakdown = [];
    if (usage?.estimatedBasePromptTokens) breakdown.push(`Prompt: ~${formatTokenCount(usage.estimatedBasePromptTokens)}`);
    if (usage?.estimatedSkillsTokens) breakdown.push(`Skills: ~${formatTokenCount(usage.estimatedSkillsTokens)}`);
    if (usage?.estimatedExchangeContextTokens) breakdown.push(`Exchange ctx: ~${formatTokenCount(usage.estimatedExchangeContextTokens)}`);
    if (usage?.estimatedFilesTokens) breakdown.push(`Files: ~${formatTokenCount(usage.estimatedFilesTokens)}`);
    const tip = `${estimated ? 'Estimated' : 'Exact provider'} transmitted tokens${breakdown.length > 0 ? ` (${breakdown.join(' • ')})` : ''}`;
    return {
        label: formatted ? `↑ ${estimated ? '~' : ''}${formatted} tok` : '',
        tooltip: tip
    };
}

function getResponseTokensDisplay(entry, fallbackText = '') {
    const usage = entry?.usage;
    let value = 0;
    let estimated = false;
    if (typeof usage?.completionTokens === 'number' && usage.completionTokens > 0) {
        value = usage.completionTokens;
        estimated = false;
    } else if (typeof usage?.estimatedResponseTokens === 'number' && usage.estimatedResponseTokens > 0) {
        value = usage.estimatedResponseTokens;
        estimated = true;
    } else {
        value = estimateTokens(fallbackText || entry?.rawResponse || entry?.patchText || '');
        estimated = true;
    }
    const formatted = formatTokenCount(value);
    return {
        label: formatted ? `↓ ${estimated ? '~' : ''}${formatted} tok` : '',
        tooltip: estimated ? 'Estimated response tokens' : 'Exact provider completion tokens'
    };
}

function resolveEntryError(entry) {
    if (entry?.error?.id && entry?.error?.message) {
        return entry.error;
    }
    if (Array.isArray(entry?.errors) && entry.errors.length > 0) {
        const latest = entry.errors[entry.errors.length - 1];
        if (latest && (latest.id || latest.message)) {
            return latest;
        }
    }
    if (entry?.errorMessage?.trim()) {
        const isCancel = entry?.status === 'cancelled' || /\bstopped by user\b|\baborted by user\b|\bcancelled\b|\bcanceled\b/i.test(entry.errorMessage);
        return {
            id: isCancel ? 'ERR_CANCELLED' : 'ERR_UNKNOWN',
            category: isCancel ? 'provider-cancelled' : 'unknown',
            message: entry.errorMessage.trim()
        };
    }
    return null;
}

function isEntryCancelled(entry) {
    if (!entry) return false;
    if (entry.status === 'cancelled') return true;
    const err = resolveEntryError(entry);
    return Boolean(err && (err.category === 'provider-cancelled' || err.id === 'ERR_CANCELLED'));
}

function isEntryError(entry) {
    if (!entry || isEntryCancelled(entry)) return false;
    if (entry.status === 'error') return true;
    return Boolean(entry.error?.message || entry.errorMessage?.trim());
}

function buildErrorCopyPayload(err) {
    const id = String(err?.id || 'ERR_UNKNOWN');
    const message = String(err?.message || '').trim();
    const lines = [
        '<error>',
        `  <id>${id}</id>`,
        `  <message>${message}</message>`,
        '</error>'
    ];
    if (err?.detail && err.detail.trim() && err.detail.trim() !== message) {
        lines.push('', err.detail.trim());
    }
    return lines.join('\n');
}

function resolveEntryScreenshotPath(entry, err) {
    const direct = String(err?.screenshotPath || entry?.error?.screenshotPath || '').trim();
    if (direct) return direct;
    const text = String(err?.message || entry?.errorMessage || err?.detail || '');
    const parenMatch = text.match(/\(Debug screenshot:\s*([^\r\n)]+?\.(?:png|jpe?g|webp|gif))\s*\)/i);
    if (parenMatch && parenMatch[1]) {
        return parenMatch[1].trim();
    }
    const plainMatch = text.match(/Debug screenshot:\s*([^\r\n]+?\.(?:png|jpe?g|webp|gif))/i);
    return plainMatch && plainMatch[1] ? plainMatch[1].trim() : '';
}

function trimTrailingUrlPunctuation(rawUrl) {
    let clean = String(rawUrl || '');
    let trailing = '';
    while (clean.length > 0 && /[.,;:!?]$/.test(clean)) {
        trailing = clean.slice(-1) + trailing;
        clean = clean.slice(0, -1);
    }
    return { clean, trailing };
}

function parsePathAndLine(rawTarget) {
    const match = String(rawTarget || '').match(/^(.*?):(\d+)(?::\d+)?$/);
    if (match && match[1] && !/^[A-Za-z]$/.test(match[1]) && !/^https?$/i.test(match[1]) && !/^file$/i.test(match[1])) {
        return { target: match[1], line: Number(match[2]) || 0 };
    }
    return { target: String(rawTarget || ''), line: 0 };
}

function buildOpenLinkAnchor(rawTarget, displayText, explicitLine = 0) {
    const { target, line } = explicitLine ? { target: rawTarget, line: explicitLine } : parsePathAndLine(rawTarget);
    const lineAttr = line > 0 ? ` data-open-line="${line}"` : '';
    return `<a href="#" class="ai-chat-exchange-link" data-open-link="${escapeAttr(target)}"${lineAttr} title="${escapeAttr(`Open in VS Code editor tab: ${rawTarget}`)}">${escapeHtml(displayText)}</a>`;
}

const LINKIFY_TOKEN_RE = /((?:Debug\s+)?[Ss]creenshot:\s*)((?:\/|~\/|[A-Za-z]:[\\/])[^\r\n<>"')\]`]+?\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?(?=$|[\s<>"')\]`,;!?]|\.(?:$|\s)|:(?!\d)))|(https?:\/\/[^\s<>"')\]`]+)|(file:\/\/\/[^\s<>"')\]`]+)|((?:\/|~\/|[A-Za-z]:[\\/])(?:[^\s<>"')\]`]| (?:Support|Files|x86|\(x86\)))+?\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?(?=$|[\s<>"')\]`,;!?]|\.(?:$|\s)|:(?!\d)))|((?:\.\.?\/)?(?:[A-Za-z0-9_.@-]+\/)+[A-Za-z0-9_.@-]+\.[A-Za-z][A-Za-z0-9]{0,9}(?::\d+(?::\d+)?)?(?=$|[\s<>"')\]`,;!?]|\.(?:$|\s)|:(?!\d)))/g;

function linkifyPlainTextToSafeHtml(rawText) {
    const text = String(rawText || '');
    if (!text) return '';
    let out = '';
    let lastIdx = 0;
    LINKIFY_TOKEN_RE.lastIndex = 0;
    let match;
    while ((match = LINKIFY_TOKEN_RE.exec(text)) !== null) {
        if (match.index > lastIdx) {
            out += escapeHtml(text.slice(lastIdx, match.index));
        }
        if (match[1] && match[2]) {
            out += escapeHtml(match[1]) + buildOpenLinkAnchor(match[2], match[2]);
        } else if (match[3]) {
            const { clean, trailing } = trimTrailingUrlPunctuation(match[3]);
            out += buildOpenLinkAnchor(clean, clean) + escapeHtml(trailing);
        } else if (match[4]) {
            const { clean, trailing } = trimTrailingUrlPunctuation(match[4]);
            out += buildOpenLinkAnchor(clean, clean) + escapeHtml(trailing);
        } else if (match[5]) {
            out += buildOpenLinkAnchor(match[5], match[5]);
        } else if (match[6]) {
            const prevChar = match.index > 0 ? text[match.index - 1] : '';
            if (/[A-Za-z0-9_:]/.test(prevChar)) {
                out += escapeHtml(match[6]);
            } else {
                out += buildOpenLinkAnchor(match[6], match[6]);
            }
        } else {
            out += escapeHtml(match[0]);
        }
        lastIdx = match.index + match[0].length;
    }
    if (lastIdx < text.length) {
        out += escapeHtml(text.slice(lastIdx));
    }
    return out;
}

function decodeBasicHtmlEntities(escaped) {
    return String(escaped || '')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

function linkifySafeHtml(safeHtml) {
    const parts = String(safeHtml || '').split(/(<[^>]+>)/g);
    let anchorDepth = 0;
    return parts.map((part) => {
        if (!part) return '';
        if (part.startsWith('<')) {
            if (/^<a[\s>]/i.test(part)) anchorDepth += 1;
            else if (/^<\/a>/i.test(part) && anchorDepth > 0) anchorDepth -= 1;
            return part;
        }
        if (anchorDepth > 0) {
            return part;
        }
        const subParts = part.split(/(&(?:lt|gt|quot|#39|apos);)/g);
        return subParts.map((seg) => {
            if (!seg || /^&(?:lt|gt|quot|#39|apos);$/.test(seg)) return seg;
            return linkifyPlainTextToSafeHtml(decodeBasicHtmlEntities(seg));
        }).join('');
    }).join('');
}

function buildUserPromptCopyPayload(entry) {
    const sections = [];
    const ctx = String(entry?.contextText || '').trim();
    const exp = String(entry?.expectedText || '').trim();
    const out = String(entry?.outputText || '').trim();
    if (ctx) sections.push(`<context>\n${ctx}\n</context>`);
    if (exp) sections.push(`<expected>\n${exp}\n</expected>`);
    if (out) sections.push(`<output>\n${out}\n</output>`);
    return sections.length > 0 ? sections.join('\n\n') : String(entry?.assembledPrompt || '').trim();
}

function buildLlmResponseCopyPayload(entry, primaryErr) {
    const parts = [];
    const reply = String(entry?.rawResponse || entry?.patchText || '').replace(/\r\n/g, '\n').trim();
    if (reply) {
        parts.push(reply);
    }
    if (primaryErr) {
        parts.push(buildErrorCopyPayload(primaryErr));
    }
    return parts.join('\n\n');
}

function buildFullExchangeCopyPayload(entry, turnNum, primaryErr) {
    const attrs = [`turn="${turnNum}"`];
    if (entry?.status) attrs.push(`status="${String(entry.status)}"`);
    const dt = formatEntryDateTime(entry);
    if (dt) attrs.push(`date="${dt}"`);
    const model = [entry?.targetName || entry?.targetId || '', entry?.modelLabel || entry?.modelId || ''].filter(Boolean).join(' / ');
    if (model) attrs.push(`model="${model}"`);
    const inner = [];
    const promptText = buildUserPromptCopyPayload(entry);
    if (promptText) {
        inner.push(promptText);
    }
    const reply = String(entry?.rawResponse || entry?.patchText || '').replace(/\r\n/g, '\n').trim();
    if (reply) {
        inner.push(`<response>\n${reply}\n</response>`);
    }
    if (primaryErr) {
        inner.push(buildErrorCopyPayload(primaryErr));
    }
    return `<exchange ${attrs.join(' ')}>\n${inner.join('\n\n')}\n</exchange>`;
}

export class ConversationThreadComponent {
    constructor(state, { renderMarkdown, onSelectEntry, onParse, onPreviewDiff, onRevert, onRateEntry, onForkEntry, onOpenInDock, onOpenPasteDock, onFixError, onCollapseStateChanged, onMissingAction, onRunValidationScript } = {}) {
        this.state = state;
        this.renderMarkdown = renderMarkdown || ((md) => `<pre>${escapeHtml(md)}</pre>`);
        this.onSelectEntry = onSelectEntry;
        this.onParse = onParse;
        this.onPreviewDiff = onPreviewDiff;
        this.onRevert = onRevert;
        this.onRateEntry = onRateEntry;
        this.onForkEntry = onForkEntry;
        this.onOpenInDock = onOpenInDock;
        this.onOpenPasteDock = onOpenPasteDock;
        this.onFixError = onFixError;
        this.onCollapseStateChanged = onCollapseStateChanged;
        this.onMissingAction = onMissingAction;
        this.onRunValidationScript = onRunValidationScript;
        this.missingFilesByEntry = new Map();
        this.rawBubbleIds = new Set();
        this.collapsedExchangeIds = new Set();
        this.collapsedBySession = new Map();
        this.activeSessionKey = '';
        this.collapseOlder = true;
        this.lastEntries = [];
        this.streamingEntryId = '';
        this.streamingRaf = null;
        this.pendingStreamPayload = null;
        this.copyResetTimers = new Map();
        this.runningScriptKeys = new Set();
    }

    init() {
        const listEl = el('ai-chat-thread-list');
        if (!listEl) return;
        listEl.addEventListener('click', (e) => {
            if (e.target.closest?.('#ai-chat-commit-footer')) return;
            const linkEl = e.target.closest?.('a.ai-chat-exchange-link, .ai-chat-file-chip[data-open-link], a[href]');
            if (linkEl) {
                const target = linkEl.dataset.openLink || linkEl.getAttribute('href') || '';
                if (target && target !== '#') {
                    e.preventDefault();
                    e.stopPropagation();
                    const line = Number(linkEl.dataset.openLine) || 0;
                    bridge.postMessage('aiChatOpenLink', {
                        target,
                        ...(line > 0 ? { line } : {})
                    });
                    return;
                }
            }
            const actionBtn = e.target.closest?.('[data-thread-action]');
            if (actionBtn) {
                e.preventDefault();
                e.stopPropagation();
                const action = actionBtn.dataset.threadAction;
                const entryId = actionBtn.dataset.entryId || '';
                const entry = this.lastEntries.find((item) => item && item.id === entryId);
                if (action === 'paste-dock') {
                    this.onOpenPasteDock?.();
                    return;
                }
                if (!entry) return;
                if (actionBtn.disabled) return;
                if (action === 'parse') {
                    this.onParse?.(entry);
                } else if (action === 'preview-diff') {
                    this.onPreviewDiff?.(entry);
                } else if (action === 'revert') {
                    this.onRevert?.(entry);
                } else if (action.startsWith('missing-')) {
                    const pending = this.missingFilesByEntry.get(entry.id);
                    if (pending && !pending.handled) {
                        if (action === 'missing-manifest') {
                            pending.attachAsManifest = !pending.attachAsManifest;
                            actionBtn.setAttribute('aria-pressed', String(pending.attachAsManifest));
                        } else if (action === 'missing-ignore') {
                            pending.handled = true;
                            actionBtn.closest('.ai-chat-missing-footer')?.remove();
                        } else {
                            this.onMissingAction?.(action.slice(8), pending.paths, pending.attachAsManifest);
                        }
                    }
                } else if (action === 'like' || action === 'dislike') {
                    const nextRating = entry.rating === action ? null : action;
                    this.onRateEntry?.(entry.id, nextRating);
                } else if (action === 'fork') {
                    this.onForkEntry?.(entry.id);
                } else if (action === 'copy-user') {
                    const text = buildUserPromptCopyPayload(entry);
                    bridge.postMessage('aiChatCopyText', { text, label: 'User Prompt' });
                    this.flashCopyButton(actionBtn, `user:${entry.id}`);
                } else if (action === 'copy') {
                    const primaryErr = resolveEntryError(entry);
                    const text = buildLlmResponseCopyPayload(entry, primaryErr);
                    bridge.postMessage('aiChatCopyText', { text, label: 'LLM Response' });
                    this.flashCopyButton(actionBtn, entry.id);
                } else if (action === 'copy-exchange') {
                    const idx = this.lastEntries.indexOf(entry);
                    const turnNum = Number(entry?.turnNumber) > 0 ? Math.floor(Number(entry.turnNumber)) : (idx >= 0 ? idx + 1 : 1);
                    const primaryErr = resolveEntryError(entry);
                    const text = buildFullExchangeCopyPayload(entry, turnNum, primaryErr);
                    bridge.postMessage('aiChatCopyText', { text, label: `Exchange ${turnNum}` });
                    this.flashCopyButton(actionBtn, `ex:${entry.id}`, 'codicon-files');
                } else if (action === 'copy-error') {
                    const err = resolveEntryError(entry);
                    if (err) {
                        bridge.postMessage('aiChatCopyText', { text: buildErrorCopyPayload(err), label: 'Error Details' });
                        this.flashCopyButton(actionBtn, `err:${entry.id}`);
                    }
                } else if (action === 'open-screenshot') {
                    const shotPath = actionBtn.dataset.screenshotPath || '';
                    if (shotPath) {
                        bridge.postMessage('aiChatOpenDebugScreenshot', { path: shotPath });
                    }
                } else if (action === 'fix-error') {
                    this.onFixError?.(entry, resolveEntryError(entry));
                } else if (action === 'run-validation-script') {
                    const scriptPath = actionBtn.dataset.scriptPath || '';
                    const key = `${entry.id}:${scriptPath}`;
                    if (scriptPath && !this.runningScriptKeys.has(key)) {
                        this.runningScriptKeys.add(key);
                        actionBtn.disabled = true;
                        actionBtn.textContent = 'Running…';
                        this.onRunValidationScript?.(entry, scriptPath);
                    }
                } else if (action === 'toggle-collapse') {
                    if (this.collapsedExchangeIds.has(entry.id)) {
                        this.collapsedExchangeIds.delete(entry.id);
                    } else {
                        this.collapsedExchangeIds.add(entry.id);
                    }
                    this.persistCollapsedSet();
                    this.render(this.lastEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
                        streamingEntryId: this.streamingEntryId,
                        collapseOlder: this.collapseOlder,
                        preserveScroll: true
                    });
                    this.onCollapseStateChanged?.();
                } else if (action === 'toggle-raw') {
                    if (this.rawBubbleIds.has(entry.id)) {
                        this.rawBubbleIds.delete(entry.id);
                    } else {
                        this.rawBubbleIds.add(entry.id);
                    }
                    this.render(this.lastEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
                        streamingEntryId: this.streamingEntryId,
                        collapseOlder: this.collapseOlder,
                        preserveScroll: true
                    });
                } else if (action === 'open-dock') {
                    this.onOpenInDock?.(entry);
                }
                return;
            }
            const bubble = e.target.closest?.('.ai-chat-bubble-llm[data-entry-id]');
            if (bubble) {
                const entry = this.lastEntries.find((item) => item && item.id === bubble.dataset.entryId);
                if (entry) {
                    this.onSelectEntry?.(entry);
                }
            }
        });
    }

    setMissingFiles(entryId, missingFiles) {
        const paths = Array.isArray(missingFiles) ? missingFiles : [];
        const previous = this.missingFilesByEntry.get(entryId);
        if (previous && JSON.stringify(previous.paths) === JSON.stringify(paths)) return;
        if (paths.length) {
            this.missingFilesByEntry.set(entryId, { paths: [...paths], attachAsManifest: false, handled: false });
        } else {
            this.missingFilesByEntry.delete(entryId);
        }
    }

    dismissMissingFiles() {
        for (const pending of this.missingFilesByEntry.values()) pending.handled = true;
    }

    flashCopyButton(btn, key, restoreIconClass = 'codicon-copy') {
        const icon = btn.querySelector('.codicon');
        btn.classList.add('is-copied');
        if (icon) icon.className = 'codicon codicon-check';
        const prev = this.copyResetTimers.get(key);
        if (prev) clearTimeout(prev);
        const timer = setTimeout(() => {
            btn.classList.remove('is-copied');
            if (icon) icon.className = `codicon ${restoreIconClass}`;
            this.copyResetTimers.delete(key);
        }, 1500);
        this.copyResetTimers.set(key, timer);
    }

    setCollapseOlder(collapsed) {
        this.collapseOlder = Boolean(collapsed);
    }

    persistCollapsedSet() {
        if (this.activeSessionKey) {
            this.collapsedBySession.set(this.activeSessionKey, new Set(this.collapsedExchangeIds));
        }
    }

    syncSessionKey(sessionKey) {
        const nextKey = String(sessionKey || '__default__');
        if (this.activeSessionKey === nextKey) return;
        this.persistCollapsedSet();
        this.activeSessionKey = nextKey;
        const saved = this.collapsedBySession.get(nextKey);
        this.collapsedExchangeIds = saved ? new Set(saved) : new Set();
    }

    applyAutoCollapseIfLong(entries, sessionKey) {
        this.syncSessionKey(sessionKey);
        const list = Array.isArray(entries) ? entries : [];
        if (this.collapsedBySession.has(this.activeSessionKey)) {
            return;
        }
        if (list.length >= 4) {
            this.collapsedExchangeIds.clear();
            for (let i = 0; i < list.length - 1; i += 1) {
                const id = list[i]?.id;
                if (id && id !== this.streamingEntryId) {
                    this.collapsedExchangeIds.add(id);
                }
            }
            this.persistCollapsedSet();
        }
    }

    collapseAllExceptLast(entries = this.lastEntries) {
        const list = Array.isArray(entries) ? entries : [];
        this.collapsedExchangeIds.clear();
        for (let i = 0; i < list.length - 1; i += 1) {
            const id = list[i]?.id;
            if (id && id !== this.streamingEntryId) {
                this.collapsedExchangeIds.add(id);
            }
        }
        this.persistCollapsedSet();
        this.render(list, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
            streamingEntryId: this.streamingEntryId,
            collapseOlder: this.collapseOlder
        });
    }

    expandAll() {
        this.collapsedExchangeIds.clear();
        this.persistCollapsedSet();
        this.render(this.lastEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
            streamingEntryId: this.streamingEntryId,
            collapseOlder: this.collapseOlder,
            preserveScroll: true
        });
    }

    getCollapseStats(entries = this.lastEntries) {
        const list = Array.isArray(entries) ? entries : [];
        const totalTurns = list.length;
        const collapsedCount = list.filter((e) => e?.id && this.collapsedExchangeIds.has(e.id)).length;
        const canCollapseMore = list.slice(0, Math.max(0, totalTurns - 1)).some(
            (e) => e?.id && e.id !== this.streamingEntryId && !this.collapsedExchangeIds.has(e.id)
        );
        const canExpandMore = collapsedCount > 0;
        const koEntries = list.filter((e) => isEntryError(e));
        return {
            totalTurns,
            collapsedCount,
            canCollapseMore,
            canExpandMore,
            koCount: koEntries.length,
            latestKoId: koEntries[koEntries.length - 1]?.id || ''
        };
    }

    jumpToEntry(entryId) {
        if (!entryId) return;
        if (this.collapsedExchangeIds.has(entryId)) {
            this.collapsedExchangeIds.delete(entryId);
            this.persistCollapsedSet();
        }
        this.render(this.lastEntries, entryId, {
            streamingEntryId: this.streamingEntryId,
            collapseOlder: this.collapseOlder,
            scrollToEntryId: entryId
        });
    }

    setSelectedId(selectedId) {
        const listEl = el('ai-chat-thread-list');
        if (!listEl) return;
        listEl.querySelectorAll('.ai-chat-bubble-llm[data-entry-id]').forEach((node) => {
            node.classList.toggle('is-selected', Boolean(selectedId && node.dataset.entryId === selectedId));
        });
        this.dockCommitFooter();
        this.refreshActionButtons(selectedId);
    }

    // The single Git Commit block sits in the footer of the selected Response Card, else at the bottom of the pane.
    dockCommitFooter() {
        const footer = el('ai-chat-commit-footer');
        const resizer = el('ai-chat-result-resizer');
        if (!footer || !resizer) return;
        const selectedId = this.state.activeSelectedHistoryId || this.state.activeHistoryId;
        const card = selectedId && this.state.resultViewMode !== 'raw'
            ? el('ai-chat-thread-list')?.querySelector(`.ai-chat-bubble-llm[data-entry-id="${CSS.escape(selectedId)}"]`)
            : null;
        if (card ? footer.parentElement === card : footer.previousElementSibling === resizer) return;
        const focused = footer.contains(document.activeElement) ? document.activeElement : null;
        if (card) card.insertBefore(footer, card.querySelector(':scope > .ai-chat-validation-script-card'));
        else resizer.after(footer);
        focused?.focus({ preventScroll: true });
    }

    updateCommitLine(entryId, message) {
        const line = el('ai-chat-thread-list')?.querySelector(`[data-bubble-body-for="${CSS.escape(entryId)}"] .ai-chat-bubble-commit`);
        if (!line) return;
        const firstLine = String(message || '').trim().split('\n')[0];
        line.hidden = !firstLine;
        line.lastElementChild.textContent = firstLine;
    }

    refreshActionButtons(selectedId) {
        el('ai-chat-thread-list')?.querySelectorAll('[data-thread-action="parse"], [data-thread-action="preview-diff"], [data-thread-action="revert"]').forEach((button) => {
            const entry = this.lastEntries.find((item) => item?.id === button.dataset.entryId);
            const applied = entry?.patchApplied ?? ['validated', 'committed'].includes(entry?.status);
            if (button.dataset.threadAction === 'revert') {
                button.disabled = this.state.isBusy || !entry || entry.id !== selectedId || entry.id !== this.state.revertHistoryId
                    || !applied || !['validated', 'committed'].includes(entry.status);
            } else {
                button.disabled = this.state.isBusy || (button.dataset.threadAction === 'parse' && applied);
            }
        });
    }

    renderUserPromptSections(entry) {
        const ctx = String(entry?.contextText || '').trim();
        const exp = String(entry?.expectedText || '').trim();
        const out = String(entry?.outputText || '').trim();
        if (!ctx && !exp && !out) {
            return '<div class="ai-chat-prompt-empty">(empty prompt)</div>';
        }
        const parts = [];
        if (ctx) {
            const preset = entry?.contextPresetId ? ` preset="${escapeHtml(entry.contextPresetId)}"` : '';
            const tok = formatTokenCount(estimateTokens(ctx));
            parts.push(`<details class="ai-chat-prompt-section"><summary><span class="ai-chat-prompt-tag">&lt;context${preset}&gt;</span>${tok ? `<span class="ai-chat-prompt-tok">~${tok} tok</span>` : ''}</summary><pre class="ai-chat-prompt-body">${linkifyPlainTextToSafeHtml(ctx)}</pre></details>`);
        }
        if (exp) {
            parts.push(`<div class="ai-chat-prompt-expected"><div class="ai-chat-prompt-tag">&lt;expected&gt;</div><div class="ai-chat-prompt-expected-text">${linkifyPlainTextToSafeHtml(exp)}</div></div>`);
        }
        if (out) {
            const preset = entry?.outputPresetId ? ` preset="${escapeHtml(entry.outputPresetId)}"` : '';
            const tok = formatTokenCount(estimateTokens(out));
            parts.push(`<details class="ai-chat-prompt-section"><summary><span class="ai-chat-prompt-tag">&lt;output${preset}&gt;</span>${tok ? `<span class="ai-chat-prompt-tok">~${tok} tok</span>` : ''}</summary><pre class="ai-chat-prompt-body">${linkifyPlainTextToSafeHtml(out)}</pre></details>`);
        }
        return parts.join('');
    }

    renderLlmBodyHtml(entry, { isStreaming, streamingText, isLatestOrSelected, isKo = false, isCancelled = false, primaryErr = null }) {
        if (isStreaming) {
            const text = String(streamingText || '');
            const isDiff = isDiffContent(text) || text.includes(`${BACKTICKS_3}diff`) || text.includes(`${BACKTICKS_3}patch`);
            if (!text.trim()) {
                return '<div class="ai-chat-bubble-streaming-wait"><span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true"></span><span>Waiting for response...</span></div>';
            }
            return isDiff
                ? `<pre class="ai-chat-bubble-diff is-streaming"><code>${escapeHtml(text)}</code></pre>`
                : `<div class="ai-chat-bubble-md is-streaming">${this.renderMarkdown(text)}</div>`;
        }
        const raw = String(entry?.rawResponse || '');
        const patch = String(entry?.patchText || '').trim();
        const hasReply = Boolean(raw.trim() || patch);
        let errorCardHtml = '';
        if (primaryErr) {
            const incidentPart = primaryErr.incidentId ? `<span class="ai-chat-err-incident">${escapeHtml(primaryErr.incidentId)}</span>` : '';
            const stagePart = primaryErr.stage ? `<span class="ai-chat-err-stage">stage: ${escapeHtml(primaryErr.stage)}</span>` : '';
            const prevErrCount = Array.isArray(entry?.errors) && entry.errors.length > 1 ? entry.errors.length - 1 : 0;
            const prevPart = prevErrCount > 0 ? `<span class="ai-chat-err-prev" data-tooltip="${prevErrCount} earlier error(s) recorded on this turn">+${prevErrCount} prev</span>` : '';
            const detailHtml = primaryErr.detail && primaryErr.detail.trim() && primaryErr.detail.trim() !== String(primaryErr.message || '').trim()
                ? `<details class="ai-chat-err-details"><summary>Details</summary><pre class="ai-chat-err-detail-pre">${linkifyPlainTextToSafeHtml(primaryErr.detail)}</pre></details>`
                : '';
            const shotPath = resolveEntryScreenshotPath(entry, primaryErr);
            const shotBtnHtml = shotPath
                ? `<button type="button" class="ai-chat-bubble-inline-btn is-screenshot" data-thread-action="open-screenshot" data-entry-id="${escapeAttr(entry.id)}" data-screenshot-path="${escapeAttr(shotPath)}" aria-label="Open debug screenshot in VS Code editor" data-tooltip="Open debug screenshot: ${escapeAttr(shotPath)}"><span class="codicon codicon-file-media" aria-hidden="true"></span><span>Open Screenshot</span></button>`
                : '';
            const errBtns = [];
            if (isKo) {
                errBtns.push(`<button type="button" class="ai-chat-bubble-inline-btn is-fix" data-thread-action="fix-error" data-entry-id="${escapeAttr(entry.id)}"><span class="codicon codicon-wrench" aria-hidden="true"></span><span>Fix in Chat</span></button>`);
                errBtns.push(`<button type="button" class="ai-chat-bubble-inline-btn" data-thread-action="copy-error" data-entry-id="${escapeAttr(entry.id)}"><span class="codicon codicon-copy" aria-hidden="true"></span><span>Copy Error</span></button>`);
            }
            if (shotBtnHtml) {
                errBtns.push(shotBtnHtml);
            }
            const actionsHtml = errBtns.length > 0
                ? `<div class="ai-chat-err-actions">${errBtns.join('')}</div>`
                : '';
            errorCardHtml = `<div class="ai-chat-bubble-error-card${isCancelled ? ' is-cancelled' : ''}" role="${isCancelled ? 'note' : 'alert'}"><div class="ai-chat-err-head"><span class="codicon ${isCancelled ? 'codicon-circle-slash' : 'codicon-error'}" aria-hidden="true"></span><span class="ai-chat-err-id">${escapeHtml(primaryErr.id || (isCancelled ? 'ERR_CANCELLED' : 'ERR_UNKNOWN'))}</span>${incidentPart}${stagePart}${prevPart}</div><div class="ai-chat-err-msg">${linkifyPlainTextToSafeHtml(primaryErr.message || (isCancelled ? 'Stopped by user.' : 'Execution failed.'))}</div>${detailHtml}${actionsHtml}</div>`;
        }
        if (errorCardHtml && !hasReply) {
            return errorCardHtml;
        }
        if (!hasReply) {
            const hint = entry?.executionMode === 'clipboard'
                ? 'Prompt copied to clipboard. Paste the LLM reply to attach it to this turn.'
                : 'No response captured for this turn.';
            return `<div class="ai-chat-bubble-placeholder"><span>${escapeHtml(hint)}</span><button type="button" class="ai-chat-bubble-inline-btn" data-thread-action="paste-dock" data-entry-id="${escapeAttr(entry.id)}"><span class="codicon codicon-clippy" aria-hidden="true"></span><span>Paste Reply</span></button></div>`;
        }
        if (this.rawBubbleIds.has(entry.id)) {
            return `${errorCardHtml}<pre class="ai-chat-bubble-raw"><code>${linkifyPlainTextToSafeHtml(raw || patch)}</code></pre>`;
        }
        const isPatch = Boolean(patch) || isDiffContent(raw);
        if (isPatch) {
            const diffText = patch || raw;
            const files = extractAffectedFilesQuick(diffText);
            const openAttr = (!this.collapseOlder || isLatestOrSelected) ? ' open' : '';
            const commitFirstLine = String(entry?.commitMessage || '').trim().split('\n')[0];
            const commitLine = `<div class="ai-chat-bubble-commit"${commitFirstLine ? '' : ' hidden'}><span class="codicon codicon-git-commit" aria-hidden="true"></span><span>${escapeHtml(commitFirstLine)}</span></div>`;
            const chips = files.length > 0
                ? `<div class="ai-chat-bubble-files">${files.slice(0, 12).map((f) => `<button type="button" class="ai-chat-file-chip is-link" data-open-link="${escapeAttr(f)}" title="${escapeAttr(`Open in VS Code editor tab: ${f}`)}">${escapeHtml(f)}</button>`).join('')}${files.length > 12 ? `<span class="ai-chat-file-chip">+${files.length - 12} more</span>` : ''}</div>`
                : '';
            const valNote = entry?.validationSummary
                ? `<div class="ai-chat-bubble-validation">${escapeHtml(entry.validationSummary)}</div>`
                : '';
            return `${errorCardHtml}${commitLine}${chips}<details class="ai-chat-diff-details"${openAttr}><summary><span class="codicon codicon-diff" aria-hidden="true"></span><span>Unified Diff (${diffText.split('\n').length} lines${files.length > 0 ? `, ${files.length} file${files.length === 1 ? '' : 's'}` : ''})</span></summary><pre class="ai-chat-bubble-diff"><code>${escapeHtml(diffText)}</code></pre></details>${valNote}`;
        }
        return `${errorCardHtml}<div class="ai-chat-bubble-md">${linkifySafeHtml(this.renderMarkdown(raw))}</div>`;
    }

    renderValidationScriptsHtml(entry, patchText) {
        const scripts = extractAffectedFilesQuick(patchText).filter((file) => file.toLowerCase().endsWith('.sh'));
        if (!scripts.length) return '';
        const results = Array.isArray(entry?.validationScripts) ? entry.validationScripts : [];
        const applied = entry?.patchApplied ?? ['validated', 'committed'].includes(entry?.status);
        return `<section class="ai-chat-validation-script-card" aria-label="Validation scripts">
            <div class="ai-chat-validation-script-title"><span class="codicon codicon-terminal" aria-hidden="true"></span>Validation scripts <span class="ai-chat-validation-script-note">Runs from workspace root</span></div>
            ${scripts.map((scriptPath) => {
                const result = results.find((item) => item.scriptPath === scriptPath);
                const key = `${entry.id}:${scriptPath}`;
                const running = this.runningScriptKeys.has(key);
                const status = result ? `<span class="ai-chat-validation-script-status is-${escapeAttr(result.status)}">${result.status === 'passed' ? 'Passed' : 'Failed'} (${result.durationMs ? `${(result.durationMs / 1000).toFixed(1)}s` : 'done'})</span>` : '';
                const output = result?.output
                    ? `<details class="ai-chat-validation-script-output"><summary>Output</summary><pre>${escapeHtml(result.output)}</pre></details>`
                    : '';
                return `<div class="ai-chat-validation-script-row"><code>${escapeHtml(scriptPath)}</code><button type="button" class="ai-chat-bubble-inline-btn" data-thread-action="run-validation-script" data-entry-id="${escapeAttr(entry.id)}" data-script-path="${escapeAttr(scriptPath)}" ${!applied || running ? 'disabled' : ''}><span class="codicon ${running ? 'codicon-loading codicon-modifier-spin' : 'codicon-play'}" aria-hidden="true"></span><span>${running ? 'Running…' : (!applied ? 'Apply patch first' : (result ? 'Run again' : 'Run validation'))}</span></button>${status}</div>${output}`;
            }).join('')}
        </section>`;
    }

    clearValidationScriptRun(entryId, scriptPath) {
        this.runningScriptKeys.delete(`${entryId}:${scriptPath}`);
    }

    renderExchangeHtml(entry, idx, total, selectedId, { streamingEntryId, streamingText }) {
        const turnNum = Number(entry?.turnNumber) > 0 ? Math.floor(Number(entry.turnNumber)) : (idx + 1);
        const isStreaming = Boolean(streamingEntryId && entry.id === streamingEntryId);
        const isSelected = Boolean(selectedId && entry.id === selectedId);
        const isLatestOrSelected = isStreaming || isSelected || idx === total - 1;
        const fileCount = countFallbackFiles(entry);
        const nbCount = Math.max(0, Number(entry?.attachedNotebookCount) || 0);
        const skillCount = Math.max(0, Number(entry?.attachedSkillCount) || 0);
        const exCtxCount = Math.max(0, Number(entry?.includedExchangeCount) || 0);
        const dateStr = formatEntryDateTime(entry);
        const modelLabel = [entry?.targetName || entry?.targetId || '', entry?.modelLabel || entry?.modelId || ''].filter(Boolean).join(' / ');
        const promptTok = getPromptTokensDisplay(entry);
        const isCancelled = !isStreaming && isEntryCancelled(entry);
        const isKo = !isStreaming && isEntryError(entry);
        const primaryErr = (!isStreaming && (isKo || isCancelled)) ? resolveEntryError(entry) : null;
        const isCollapsed = !isStreaming && this.collapsedExchangeIds.has(entry.id);
        const status = isCancelled ? 'cancelled' : String(entry?.status || 'sent').toLowerCase();
        const statusIcon = STATUS_ICONS[status] || 'codicon-circle-outline';
        const hasPatch = Boolean((entry?.patchText || '').trim()) || isDiffContent(entry?.rawResponse || '');
        const hasReply = Boolean((entry?.rawResponse || '').trim() || (entry?.patchText || '').trim());
        const kindLabel = isStreaming ? 'Streaming' : (hasPatch ? 'Patch' : (isCancelled ? 'Cancelled' : (isKo && !hasReply ? 'Error' : 'Text')));
        const elapsed = formatDurationMs(entry?.durationMs);
        const respTok = isStreaming ? { label: '', tooltip: '' } : getResponseTokensDisplay(entry);
        const isRaw = this.rawBubbleIds.has(entry.id);
        const liked = entry?.rating === 'like';
        const disliked = entry?.rating === 'dislike';
        const exchangeStateCls = isKo ? ' is-error' : (isCancelled ? ' is-cancelled' : '');
        if (isCollapsed) {
            const reqPreviewRaw = String(entry?.expectedText || entry?.contextText || entry?.commitMessage || '(empty prompt)').replace(/\s+/g, ' ').trim();
            const reqPreview = reqPreviewRaw.length > 88 ? `${reqPreviewRaw.slice(0, 85).trimEnd()}...` : reqPreviewRaw;
            const errChip = primaryErr
                ? `<span class="ai-chat-collapsed-err-chip${isCancelled ? ' is-cancelled' : ''}">${escapeHtml(primaryErr.id || 'ERR')}</span>`
                : '';
            const errMsgSnippet = primaryErr?.message
                ? `<span class="ai-chat-collapsed-err-msg" title="${escapeAttr(primaryErr.message)}">${escapeHtml(primaryErr.message.slice(0, 64))}</span>`
                : '';
            const collapsedShotPath = primaryErr ? resolveEntryScreenshotPath(entry, primaryErr) : '';
            const collapsedShotIcon = collapsedShotPath
                ? '<span class="codicon codicon-file-media ai-chat-collapsed-shot-icon" title="Debug screenshot attached" aria-label="Debug screenshot attached"></span>'
                : '';
            const ratingIcon = liked
                ? '<span class="codicon codicon-thumbsup ai-chat-collapsed-rating is-like" title="Liked" aria-label="Liked"></span>'
                : (disliked ? '<span class="codicon codicon-thumbsdown ai-chat-collapsed-rating is-dislike" title="Disliked" aria-label="Disliked"></span>' : '');
            return `
                <article class="ai-chat-exchange is-collapsed${exchangeStateCls}" data-history-id="${escapeAttr(entry.id)}" data-turn="${turnNum}">
                    <div class="ai-chat-exchange-summary-row${exchangeStateCls}">
                        <button type="button" class="ai-chat-exchange-summary" data-thread-action="toggle-collapse" data-entry-id="${escapeAttr(entry.id)}" aria-expanded="false" aria-label="Expand exchange ${turnNum} of ${total}">
                            <span class="codicon codicon-chevron-right ai-chat-collapse-chev" aria-hidden="true"></span>
                            <span class="ai-chat-collapsed-turn">T${turnNum}</span>
                            <span class="ai-chat-collapsed-prompt" title="${escapeAttr(reqPreviewRaw)}">${escapeHtml(reqPreview)}</span>
                            ${errChip}
                            ${errMsgSnippet}
                            <span class="ai-chat-collapsed-right">
                                ${modelLabel ? `<span class="ai-chat-collapsed-model">${escapeHtml(entry?.targetName || entry?.modelLabel || '')}</span>` : ''}
                                <span class="ai-chat-hist-status-pill is-${escapeAttr(status)}"><span class="codicon ${statusIcon}" aria-hidden="true"></span><span>${escapeHtml(status)}</span></span>
                                ${elapsed ? `<span class="ai-chat-collapsed-time">${escapeHtml(elapsed)}</span>` : ''}
                                ${collapsedShotIcon}
                                ${ratingIcon}
                            </span>
                        </button>
                        <button type="button" class="ai-chat-msg-action-btn ai-chat-collapsed-copy-btn" data-thread-action="copy-exchange" data-entry-id="${escapeAttr(entry.id)}" aria-label="Copy exchange ${turnNum}" data-tooltip="Copy full exchange (prompt + response/error)"><span class="codicon codicon-files" aria-hidden="true"></span></button>
                    </div>
                </article>
            `;
        }

        const userBadges = [
            `<span class="ai-chat-msg-badge" data-tooltip="${escapeAttr(getUserFileTooltip(entry, fileCount))}"><span class="codicon codicon-file" aria-hidden="true"></span>${fileCount}</span>`,
            nbCount > 0 ? `<span class="ai-chat-msg-badge" data-tooltip="${nbCount} notebook(s) attached"><span class="codicon codicon-book" aria-hidden="true"></span>${nbCount}</span>` : '',
            skillCount > 0 ? `<span class="ai-chat-msg-badge" data-tooltip="${skillCount} skill(s) injected"><span class="codicon codicon-sparkle" aria-hidden="true"></span>${skillCount}</span>` : '',
            exCtxCount > 0 ? `<span class="ai-chat-msg-badge is-ctx" data-tooltip="${exCtxCount} prior exchange(s) sent as exchange-context"><span class="codicon codicon-history" aria-hidden="true"></span>+${exCtxCount} ctx</span>` : '',
            entry?.isForked ? `<span class="ai-chat-msg-badge is-fork" data-tooltip="Forked session turn"><span class="codicon codicon-repo-forked" aria-hidden="true"></span>Fork</span>` : ''
        ].filter(Boolean).join('');

        const userFooterParts = [
            dateStr ? `<span>${escapeHtml(dateStr)}</span>` : '',
            modelLabel ? `<span>${escapeHtml(modelLabel)}</span>` : '',
            promptTok.label ? `<span data-tooltip="${escapeAttr(promptTok.tooltip)}">${escapeHtml(promptTok.label)}</span>` : ''
        ].filter(Boolean).join('<span class="ai-chat-meta-sep" aria-hidden="true">·</span>');

        const llmMetaParts = [
            `<span>${escapeHtml(elapsed || '—')}</span>`,
            respTok.label ? `<span data-tooltip="${escapeAttr(respTok.tooltip)}">${escapeHtml(respTok.label)}</span>` : '',
            disliked ? '<span class="ai-chat-msg-excluded-note">Excluded from context</span>' : ''
        ].filter(Boolean).join('<span class="ai-chat-meta-sep" aria-hidden="true">·</span>');

        const llmHeaderActions = hasReply && !isStreaming
            ? `<button type="button" class="ai-chat-bubble-hdr-btn" data-thread-action="toggle-raw" data-entry-id="${escapeAttr(entry.id)}" aria-label="${isRaw ? 'Show rendered view' : 'Show raw text'}" data-tooltip="${isRaw ? 'Show rendered view' : 'Show raw text'}"><span class="codicon ${isRaw ? 'codicon-preview' : 'codicon-code'}" aria-hidden="true"></span></button>${hasPatch ? `<button type="button" class="ai-chat-bubble-hdr-btn" data-thread-action="open-dock" data-entry-id="${escapeAttr(entry.id)}" aria-label="Edit patch in Raw dock" data-tooltip="Load patch into Raw / Paste editor"><span class="codicon codicon-edit" aria-hidden="true"></span></button>` : ''}`
            : '';
        const errHeaderBadge = primaryErr
            ? `<span class="ai-chat-msg-badge ${isCancelled ? 'is-cancelled-badge' : 'is-err-badge'}">${escapeHtml(primaryErr.id || 'ERR')}</span>`
            : '';
        const collapseHeaderBtn = !isStreaming
            ? `<button type="button" class="ai-chat-bubble-hdr-btn is-collapse" data-thread-action="toggle-collapse" data-entry-id="${escapeAttr(entry.id)}" aria-expanded="true" aria-label="Collapse exchange ${turnNum}" data-tooltip="Collapse exchange ${turnNum}"><span class="codicon codicon-chevron-down" aria-hidden="true"></span></button>`
            : '';
        const missing = this.missingFilesByEntry.get(entry.id);
        const missingFooter = !isStreaming && missing && !missing.handled ? `
            <div class="ai-chat-missing-footer">
                <span class="ai-chat-missing-count"><span class="codicon codicon-warning" aria-hidden="true"></span><span>${missing.paths.length} missing file${missing.paths.length === 1 ? '' : 's'}</span></span>
                <div class="ai-chat-missing-actions" role="group" aria-label="Missing file actions">
                    <button type="button" class="ai-chat-msg-action-btn ai-chat-missing-manifest" data-thread-action="missing-manifest" data-entry-id="${escapeAttr(entry.id)}" aria-label="Attach as YAML manifest" aria-pressed="${missing.attachAsManifest}" data-tooltip="Attach requested files as a YAML manifest instead of individual files"><span class="codicon codicon-file-code" aria-hidden="true"></span></button>
                    <span class="ai-chat-missing-separator" aria-hidden="true"></span>
                    ${[
                        ['attach', 'codicon-references', 'Attach to References'],
                        ['resend', 'codicon-send', 'Attach to References and re-send']
                    ].map(([action, icon, label]) => `<button type="button" class="ai-chat-msg-action-btn" data-thread-action="missing-${action}" data-entry-id="${escapeAttr(entry.id)}" aria-label="${label}" data-tooltip="${label}"><span class="codicon ${icon}" aria-hidden="true"></span></button>`).join('')}
                    <span class="ai-chat-missing-separator" aria-hidden="true"></span>
                    ${[
                        ['export', 'codicon-add', 'Add to Export'],
                        ['open-export', 'codicon-go-to-file', 'Add and open Export']
                    ].map(([action, icon, label]) => `<button type="button" class="ai-chat-msg-action-btn" data-thread-action="missing-${action}" data-entry-id="${escapeAttr(entry.id)}" aria-label="${label}" data-tooltip="${label}"><span class="codicon ${icon}" aria-hidden="true"></span></button>`).join('')}
                    <button type="button" class="ai-chat-msg-action-btn ai-chat-missing-ignore" data-thread-action="missing-ignore" data-entry-id="${escapeAttr(entry.id)}" aria-label="Ignore missing files" data-tooltip="Ignore missing files"><span class="codicon codicon-close" aria-hidden="true"></span></button>
                </div>
            </div>` : '';

        return `
            <article class="ai-chat-exchange${exchangeStateCls}" data-history-id="${escapeAttr(entry.id)}" data-turn="${turnNum}">
                <div class="ai-chat-msg-row is-user">
                    <div class="ai-chat-bubble ai-chat-bubble-user">
                        <div class="ai-chat-bubble-header">
                            <span class="ai-chat-bubble-role"><span class="codicon codicon-account" aria-hidden="true"></span><span>You</span></span>
                            <div class="ai-chat-bubble-badges">${userBadges}<span class="ai-chat-msg-exchange-idx">Exchange ${turnNum} / ${total}</span>${collapseHeaderBtn}</div>
                        </div>
                        <div class="ai-chat-bubble-body">${this.renderUserPromptSections(entry)}</div>
                    </div>
                    <div class="ai-chat-msg-meta is-user">
                        <div class="ai-chat-msg-meta-stats">${userFooterParts}</div>
                        <div class="ai-chat-msg-actions"><button type="button" class="ai-chat-msg-action-btn" data-thread-action="copy-user" data-entry-id="${escapeAttr(entry.id)}" aria-label="Copy user prompt blocks" data-tooltip="Copy prompt (&lt;context&gt;, &lt;expected&gt;, &lt;output&gt;)"><span class="codicon codicon-copy" aria-hidden="true"></span></button></div>
                    </div>
                </div>
                <div class="ai-chat-msg-row is-llm">
                    <div class="ai-chat-bubble ai-chat-bubble-llm${hasPatch ? ' is-patch' : ''}${isSelected ? ' is-selected' : ''}${isStreaming ? ' is-streaming' : ''}${exchangeStateCls}" data-entry-id="${escapeAttr(entry.id)}">
                        <div class="ai-chat-bubble-header">
                            <span class="ai-chat-bubble-role"><span class="codicon codicon-sparkle" aria-hidden="true"></span><span>${escapeHtml(modelLabel || entry?.targetName || 'LLM')}</span></span>
                            <div class="ai-chat-bubble-badges">
                                ${hasReply && !isStreaming ? `<button type="button" class="ai-chat-bubble-hdr-btn" data-thread-action="parse" data-entry-id="${escapeAttr(entry.id)}" aria-label="Parse response" data-tooltip="Extract patch, commit message and missing files"><span class="codicon codicon-wand" aria-hidden="true"></span></button>` : ''}
                                ${hasPatch && !isStreaming ? `<button type="button" class="ai-chat-bubble-hdr-btn" data-thread-action="preview-diff" data-entry-id="${escapeAttr(entry.id)}" aria-label="Preview diff" data-tooltip="Preview patch in the VS Code Diff Editor"><span class="codicon codicon-diff" aria-hidden="true"></span></button>` : ''}
                                <span class="ai-chat-msg-badge">${escapeHtml(kindLabel)}${hasPatch && entry?.commitSha ? `: ${escapeHtml(entry.commitSha)}` : ''}</span>
                                ${errHeaderBadge}
                                <span class="ai-chat-hist-status-pill is-${escapeAttr(status)}"><span class="codicon ${statusIcon}" aria-hidden="true"></span><span>${escapeHtml(status)}</span></span>
                                ${hasPatch && !isStreaming ? `<button type="button" class="ai-chat-bubble-hdr-btn" data-thread-action="revert" data-entry-id="${escapeAttr(entry.id)}" aria-label="Revert patch" data-tooltip="Revert the selected latest validated or committed patch" disabled><span class="codicon codicon-discard" aria-hidden="true"></span></button>` : ''}
                                ${llmHeaderActions}
                            </div>
                        </div>
                        <div class="ai-chat-bubble-body" data-bubble-body-for="${escapeAttr(entry.id)}">${this.renderLlmBodyHtml(entry, { isStreaming, streamingText, isLatestOrSelected, isKo, isCancelled, primaryErr })}</div>
                        ${missingFooter}
                        ${isStreaming ? '' : this.renderValidationScriptsHtml(entry, String(entry?.patchText || '').trim() || String(entry?.rawResponse || ''))}
                    </div>
                    <div class="ai-chat-msg-meta is-llm">
                        <div class="ai-chat-msg-meta-stats">${llmMetaParts}</div>
                        ${!isStreaming ? `<div class="ai-chat-msg-actions">
                            <button type="button" class="ai-chat-msg-action-btn is-like${liked ? ' is-active' : ''}" data-thread-action="like" data-entry-id="${escapeAttr(entry.id)}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="Like response" data-tooltip="Like response"><span class="codicon codicon-thumbsup" aria-hidden="true"></span></button>
                            <button type="button" class="ai-chat-msg-action-btn is-dislike${disliked ? ' is-active' : ''}" data-thread-action="dislike" data-entry-id="${escapeAttr(entry.id)}" aria-pressed="${disliked ? 'true' : 'false'}" aria-label="Dislike response" data-tooltip="Dislike response (excluded from future exchange-context)"><span class="codicon codicon-thumbsdown" aria-hidden="true"></span></button>
                            <button type="button" class="ai-chat-msg-action-btn" data-thread-action="fork" data-entry-id="${escapeAttr(entry.id)}" aria-label="Fork session from turn ${turnNum}" data-tooltip="Fork session from turn ${turnNum}"><span class="codicon codicon-repo-forked" aria-hidden="true"></span></button>
                            ${(hasReply || Boolean(primaryErr)) ? `<button type="button" class="ai-chat-msg-action-btn" data-thread-action="copy" data-entry-id="${escapeAttr(entry.id)}" aria-label="Copy response or error" data-tooltip="${primaryErr && !hasReply ? 'Copy error block' : 'Copy response'}"><span class="codicon codicon-copy" aria-hidden="true"></span></button>` : ''}
                            <button type="button" class="ai-chat-msg-action-btn" data-thread-action="copy-exchange" data-entry-id="${escapeAttr(entry.id)}" aria-label="Copy full exchange" data-tooltip="Copy full exchange (prompt + response/error)"><span class="codicon codicon-files" aria-hidden="true"></span></button>
                        </div>` : ''}
                    </div>
                </div>
            </article>
        `;
    }

    render(entries, selectedId = '', options = {}) {
        const listEl = el('ai-chat-thread-list');
        if (!listEl) return;
        this.lastEntries = Array.isArray(entries) ? entries : [];
        this.streamingEntryId = options.streamingEntryId || '';
        if (typeof options.collapseOlder === 'boolean') {
            this.collapseOlder = options.collapseOlder;
        }
        const prevScrollTop = listEl.scrollTop;
        const wasNearBottom = (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight) < 80;
        const footer = el('ai-chat-commit-footer');
        const focused = footer?.contains(document.activeElement) ? document.activeElement : null;
        if (footer && listEl.contains(footer)) el('ai-chat-result-resizer')?.after(footer);
        if (this.lastEntries.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-thread-empty"><span class="codicon codicon-comment-discussion" aria-hidden="true"></span><div class="ai-chat-thread-empty-title">Conversation Thread</div><p>Send a prompt from <strong>&lt;context&gt;</strong> + <strong>&lt;expected&gt;</strong> + <strong>&lt;output&gt;</strong>, or switch to <strong>Raw / Paste</strong> to parse a manual reply.</p></div>';
            return;
        }
        const total = this.lastEntries.length;
        const activeId = selectedId || this.lastEntries[total - 1]?.id || '';
        listEl.innerHTML = this.lastEntries
            .map((entry, idx) => this.renderExchangeHtml(entry, idx, total, activeId, {
                streamingEntryId: this.streamingEntryId,
                streamingText: options.streamingText || ''
            }))
            .join('');
        this.dockCommitFooter();
        focused?.focus({ preventScroll: true });
        this.refreshActionButtons(selectedId);
        if (options.scrollToEntryId) {
            const targetEl = listEl.querySelector(`[data-history-id="${CSS.escape(options.scrollToEntryId)}"]`);
            if (targetEl) {
                targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
                targetEl.classList.add('is-jump-highlight');
                window.setTimeout(() => targetEl.classList.remove('is-jump-highlight'), 1600);
            }
        } else if (options.preserveScroll) {
            listEl.scrollTop = prevScrollTop;
        } else if (wasNearBottom || this.streamingEntryId) {
            listEl.scrollTop = listEl.scrollHeight;
        }
    }

    updateStreamingContent(rawText, isDiff = false) {
        if (!this.streamingEntryId) return;
        this.pendingStreamPayload = { rawText: String(rawText || ''), isDiff: Boolean(isDiff) };
        if (this.streamingRaf !== null) return;
        this.streamingRaf = window.setTimeout(() => {
            this.streamingRaf = null;
            const payload = this.pendingStreamPayload;
            this.pendingStreamPayload = null;
            if (!payload || !this.streamingEntryId) return;
            const listEl = el('ai-chat-thread-list');
            const bodyEl = listEl?.querySelector(`[data-bubble-body-for="${CSS.escape(this.streamingEntryId)}"]`);
            if (!bodyEl) return;
            const wasNearBottom = (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight) < 80;
            bodyEl.innerHTML = payload.isDiff
                ? `<pre class="ai-chat-bubble-diff is-streaming"><code>${escapeHtml(payload.rawText)}</code></pre>`
                : `<div class="ai-chat-bubble-md is-streaming">${this.renderMarkdown(payload.rawText)}</div>`;
            if (wasNearBottom) {
                listEl.scrollTop = listEl.scrollHeight;
            }
        }, 90);
    }

    stopStreamingIndicator() {
        if (this.streamingRaf !== null) {
            clearTimeout(this.streamingRaf);
            this.streamingRaf = null;
        }
        this.pendingStreamPayload = null;
        this.streamingEntryId = '';
        el('ai-chat-thread-list')?.querySelectorAll('.is-streaming').forEach((n) => n.classList.remove('is-streaming'));
    }

    updateEntryRating(entryId, rating) {
        if (!entryId) return;
        const entry = this.lastEntries.find((item) => item && item.id === entryId);
        if (entry) {
            entry.rating = rating;
        }
        this.render(this.lastEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
            streamingEntryId: this.streamingEntryId,
            collapseOlder: this.collapseOlder,
            preserveScroll: true
        });
    }
}
