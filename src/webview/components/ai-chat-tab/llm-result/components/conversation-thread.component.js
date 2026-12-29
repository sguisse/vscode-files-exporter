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

export class ConversationThreadComponent {
    constructor(state, { renderMarkdown, onSelectEntry, onRateEntry, onForkEntry, onOpenInDock, onOpenPasteDock } = {}) {
        this.state = state;
        this.renderMarkdown = renderMarkdown || ((md) => `<pre>${escapeHtml(md)}</pre>`);
        this.onSelectEntry = onSelectEntry;
        this.onRateEntry = onRateEntry;
        this.onForkEntry = onForkEntry;
        this.onOpenInDock = onOpenInDock;
        this.onOpenPasteDock = onOpenPasteDock;
        this.rawBubbleIds = new Set();
        this.collapseOlder = true;
        this.lastEntries = [];
        this.streamingEntryId = '';
        this.streamingRaf = null;
        this.pendingStreamPayload = null;
        this.copyResetTimers = new Map();
    }

    init() {
        const listEl = el('ai-chat-thread-list');
        if (!listEl) return;
        listEl.addEventListener('click', (e) => {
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
                if (action === 'like' || action === 'dislike') {
                    const nextRating = entry.rating === action ? null : action;
                    this.onRateEntry?.(entry.id, nextRating);
                } else if (action === 'fork') {
                    this.onForkEntry?.(entry.id);
                } else if (action === 'copy') {
                    const text = String(entry.rawResponse || entry.patchText || '').replace(/\r\n/g, '\n').trim();
                    bridge.postMessage('aiChatCopyText', { text, label: 'LLM Response' });
                    this.flashCopyButton(actionBtn, entry.id);
                } else if (action === 'toggle-raw') {
                    if (this.rawBubbleIds.has(entry.id)) {
                        this.rawBubbleIds.delete(entry.id);
                    } else {
                        this.rawBubbleIds.add(entry.id);
                    }
                    this.render(this.lastEntries, this.state.activeSelectedHistoryId || this.state.activeHistoryId, {
                        streamingEntryId: this.streamingEntryId,
                        collapseOlder: this.collapseOlder
                    });
                } else if (action === 'open-dock') {
                    this.onOpenInDock?.(entry);
                }
                return;
            }
            if (e.target.closest?.('summary, details, a, pre, code')) {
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

    flashCopyButton(btn, key) {
        const icon = btn.querySelector('.codicon');
        btn.classList.add('is-copied');
        if (icon) icon.className = 'codicon codicon-check';
        const prev = this.copyResetTimers.get(key);
        if (prev) clearTimeout(prev);
        const timer = setTimeout(() => {
            btn.classList.remove('is-copied');
            if (icon) icon.className = 'codicon codicon-copy';
            this.copyResetTimers.delete(key);
        }, 1500);
        this.copyResetTimers.set(key, timer);
    }

    setCollapseOlder(collapsed) {
        this.collapseOlder = Boolean(collapsed);
    }

    setSelectedId(selectedId) {
        const listEl = el('ai-chat-thread-list');
        if (!listEl) return;
        listEl.querySelectorAll('.ai-chat-bubble-llm[data-entry-id]').forEach((node) => {
            node.classList.toggle('is-selected', Boolean(selectedId && node.dataset.entryId === selectedId));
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
            parts.push(`<details class="ai-chat-prompt-section"><summary><span class="ai-chat-prompt-tag">&lt;context${preset}&gt;</span>${tok ? `<span class="ai-chat-prompt-tok">~${tok} tok</span>` : ''}</summary><pre class="ai-chat-prompt-body">${escapeHtml(ctx)}</pre></details>`);
        }
        if (exp) {
            parts.push(`<div class="ai-chat-prompt-expected"><div class="ai-chat-prompt-tag">&lt;expected&gt;</div><div class="ai-chat-prompt-expected-text">${escapeHtml(exp)}</div></div>`);
        }
        if (out) {
            const preset = entry?.outputPresetId ? ` preset="${escapeHtml(entry.outputPresetId)}"` : '';
            const tok = formatTokenCount(estimateTokens(out));
            parts.push(`<details class="ai-chat-prompt-section"><summary><span class="ai-chat-prompt-tag">&lt;output${preset}&gt;</span>${tok ? `<span class="ai-chat-prompt-tok">~${tok} tok</span>` : ''}</summary><pre class="ai-chat-prompt-body">${escapeHtml(out)}</pre></details>`);
        }
        return parts.join('');
    }

    renderLlmBodyHtml(entry, { isStreaming, streamingText, isLatestOrSelected }) {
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
        if (entry?.status === 'error' && !hasReply) {
            return `<div class="ai-chat-bubble-error"><span class="codicon codicon-error" aria-hidden="true"></span><span>${escapeHtml(entry.errorMessage || 'Execution failed.')}</span></div>`;
        }
        if (!hasReply) {
            const hint = entry?.executionMode === 'clipboard'
                ? 'Prompt copied to clipboard. Paste the LLM reply to attach it to this turn.'
                : 'No response captured for this turn.';
            return `<div class="ai-chat-bubble-placeholder"><span>${escapeHtml(hint)}</span><button type="button" class="ai-chat-bubble-inline-btn" data-thread-action="paste-dock" data-entry-id="${escapeAttr(entry.id)}"><span class="codicon codicon-clippy" aria-hidden="true"></span><span>Paste Reply</span></button></div>`;
        }
        if (this.rawBubbleIds.has(entry.id)) {
            return `<pre class="ai-chat-bubble-raw"><code>${escapeHtml(raw || patch)}</code></pre>`;
        }
        const isPatch = Boolean(patch) || isDiffContent(raw);
        if (isPatch) {
            const diffText = patch || raw;
            const files = extractAffectedFilesQuick(diffText);
            const openAttr = (!this.collapseOlder || isLatestOrSelected) ? ' open' : '';
            const commitLine = entry?.commitMessage?.trim()
                ? `<div class="ai-chat-bubble-commit"><span class="codicon codicon-git-commit" aria-hidden="true"></span><span>${escapeHtml(entry.commitMessage.trim().split('\n')[0])}</span></div>`
                : '';
            const chips = files.length > 0
                ? `<div class="ai-chat-bubble-files">${files.slice(0, 12).map((f) => `<span class="ai-chat-file-chip">${escapeHtml(f)}</span>`).join('')}${files.length > 12 ? `<span class="ai-chat-file-chip">+${files.length - 12} more</span>` : ''}</div>`
                : '';
            const valNote = entry?.validationSummary
                ? `<div class="ai-chat-bubble-validation">${escapeHtml(entry.validationSummary)}</div>`
                : '';
            return `${commitLine}${chips}<details class="ai-chat-diff-details"${openAttr}><summary><span class="codicon codicon-diff" aria-hidden="true"></span><span>Unified Diff (${diffText.split('\n').length} lines${files.length > 0 ? `, ${files.length} file${files.length === 1 ? '' : 's'}` : ''})</span></summary><pre class="ai-chat-bubble-diff"><code>${escapeHtml(diffText)}</code></pre></details>${valNote}`;
        }
        return `<div class="ai-chat-bubble-md">${this.renderMarkdown(raw)}</div>`;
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
        const status = String(entry?.status || 'sent').toLowerCase();
        const statusIcon = STATUS_ICONS[status] || 'codicon-circle-outline';
        const hasPatch = Boolean((entry?.patchText || '').trim()) || isDiffContent(entry?.rawResponse || '');
        const hasReply = Boolean((entry?.rawResponse || '').trim() || (entry?.patchText || '').trim());
        const kindLabel = isStreaming ? 'Streaming' : (hasPatch ? 'Patch' : (status === 'error' && !hasReply ? 'Error' : 'Text'));
        const elapsed = formatDurationMs(entry?.durationMs);
        const respTok = isStreaming ? { label: '', tooltip: '' } : getResponseTokensDisplay(entry);
        const isRaw = this.rawBubbleIds.has(entry.id);
        const liked = entry?.rating === 'like';
        const disliked = entry?.rating === 'dislike';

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

        return `
            <article class="ai-chat-exchange" data-history-id="${escapeAttr(entry.id)}" data-turn="${turnNum}">
                <div class="ai-chat-msg-row is-user">
                    <div class="ai-chat-bubble ai-chat-bubble-user">
                        <div class="ai-chat-bubble-header">
                            <span class="ai-chat-bubble-role"><span class="codicon codicon-account" aria-hidden="true"></span><span>You</span></span>
                            <div class="ai-chat-bubble-badges">${userBadges}<span class="ai-chat-msg-exchange-idx">Exchange ${turnNum} / ${total}</span></div>
                        </div>
                        <div class="ai-chat-bubble-body">${this.renderUserPromptSections(entry)}</div>
                    </div>
                    <div class="ai-chat-msg-meta is-user">${userFooterParts}</div>
                </div>
                <div class="ai-chat-msg-row is-llm">
                    <div class="ai-chat-bubble ai-chat-bubble-llm${hasPatch ? ' is-patch' : ''}${isSelected ? ' is-selected' : ''}${isStreaming ? ' is-streaming' : ''}" data-entry-id="${escapeAttr(entry.id)}">
                        <div class="ai-chat-bubble-header">
                            <span class="ai-chat-bubble-role"><span class="codicon codicon-sparkle" aria-hidden="true"></span><span>${escapeHtml(modelLabel || entry?.targetName || 'LLM')}</span></span>
                            <div class="ai-chat-bubble-badges">
                                <span class="ai-chat-msg-badge">${escapeHtml(kindLabel)}</span>
                                <span class="ai-chat-hist-status-pill is-${escapeAttr(status)}"><span class="codicon ${statusIcon}" aria-hidden="true"></span><span>${escapeHtml(status)}</span></span>
                                ${entry?.commitSha ? `<span class="ai-chat-file-chip">${escapeHtml(entry.commitSha)}</span>` : ''}
                                ${llmHeaderActions}
                            </div>
                        </div>
                        <div class="ai-chat-bubble-body" data-bubble-body-for="${escapeAttr(entry.id)}">${this.renderLlmBodyHtml(entry, { isStreaming, streamingText, isLatestOrSelected })}</div>
                    </div>
                    <div class="ai-chat-msg-meta is-llm">
                        <div class="ai-chat-msg-meta-stats">${llmMetaParts}</div>
                        ${!isStreaming ? `<div class="ai-chat-msg-actions">
                            <button type="button" class="ai-chat-msg-action-btn is-like${liked ? ' is-active' : ''}" data-thread-action="like" data-entry-id="${escapeAttr(entry.id)}" aria-pressed="${liked ? 'true' : 'false'}" aria-label="Like response" data-tooltip="Like response"><span class="codicon codicon-thumbsup" aria-hidden="true"></span></button>
                            <button type="button" class="ai-chat-msg-action-btn is-dislike${disliked ? ' is-active' : ''}" data-thread-action="dislike" data-entry-id="${escapeAttr(entry.id)}" aria-pressed="${disliked ? 'true' : 'false'}" aria-label="Dislike response" data-tooltip="Dislike response (excluded from future exchange-context)"><span class="codicon codicon-thumbsdown" aria-hidden="true"></span></button>
                            <button type="button" class="ai-chat-msg-action-btn" data-thread-action="fork" data-entry-id="${escapeAttr(entry.id)}" aria-label="Fork session from turn ${turnNum}" data-tooltip="Fork session from turn ${turnNum}"><span class="codicon codicon-repo-forked" aria-hidden="true"></span></button>
                            ${hasReply ? `<button type="button" class="ai-chat-msg-action-btn" data-thread-action="copy" data-entry-id="${escapeAttr(entry.id)}" aria-label="Copy response" data-tooltip="Copy response"><span class="codicon codicon-copy" aria-hidden="true"></span></button>` : ''}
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
        const wasNearBottom = (listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight) < 80;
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
        if (wasNearBottom || this.streamingEntryId) {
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
            collapseOlder: this.collapseOlder
        });
    }
}
