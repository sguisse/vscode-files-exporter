import { bridge } from '../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../js/core/dom-safe.js';
import { el, formatRelativeAge } from '../ai-chat-state.js';

const SESSION_CAT_META = {
    'web-chat': { label: 'Web Chat', badgeClass: 'is-cat-web-chat' },
    sdk: { label: 'SDK', badgeClass: 'is-cat-sdk' },
    local: { label: 'Local', badgeClass: 'is-cat-local' }
};

export function buildClientSessionKey(targetId, sessionUrl, sessionName) {
    const cleanTarget = String(targetId || 'default').trim();
    const url = String(sessionUrl || '').trim();
    const isGenericWebHome = /^https?:\/\/(?:gemini\.google\.com\/app|chatgpt\.com|claude\.ai\/new)\/?$/i.test(url);
    if (url && !isGenericWebHome) {
        return `${cleanTarget}::${url}`;
    }
    const cleanName = String(sessionName || '').trim().toLowerCase() || 'unnamed session';
    return `${cleanTarget}::name:${cleanName}`;
}

export class SessionBarComponent {
    constructor(state, { onNewSessionChanged, onLoadSession, onAddSession, onDuplicateSession, onResetSession, onRemoveSession } = {}) {
        this.onDuplicateSession = onDuplicateSession;
        this.state = state;
        this.onNewSessionChanged = onNewSessionChanged;
        this.onLoadSession = onLoadSession;
        this.onAddSession = onAddSession;
        this.onResetSession = onResetSession;
        this.onRemoveSession = onRemoveSession;
        this.sessions = [];
        this.filteredSessions = [];
        this.isOpen = false;
        this.filterActive = false;
        this.highlightedIndex = -1;
        this.newSessionMode = true;
        this.pendingNewSessionName = '';
        this.showAllRepos = false;
    }

    init() {
        el('btn-ai-chat-open-session')?.addEventListener('click', () => {
            const url = String(this.state.activeSession?.sessionUrl || '').trim();
            if (/^https?:\/\//i.test(url)) {
                bridge.postMessage('aiChatOpenSessionUrl', { url });
            }
        });
        const nameEl = el('ai-chat-session-name');
        const toggleBtn = el('btn-ai-chat-session-toggle');
        const addBtn = el('btn-ai-chat-add-session');
        const removeBtn = el('btn-ai-chat-remove-session');
        const menu = el('ai-chat-session-menu');
        const root = el('ai-chat-session-combobox');
        const repoToggleBtn = el('btn-ai-chat-session-repo-toggle');

        nameEl?.addEventListener('input', () => {
            this.pendingNewSessionName = '';
            this.filterActive = true;
            this.highlightedIndex = -1;
            this.setOpen(true);
            this.syncComboboxState();
        });
        nameEl?.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                if (!this.isOpen) {
                    this.filterActive = false;
                    this.setOpen(true);
                }
                this.moveHighlight(1);
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                if (!this.isOpen) {
                    this.filterActive = false;
                    this.setOpen(true);
                }
                this.moveHighlight(-1);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (this.isOpen && this.highlightedIndex >= 0 && this.filteredSessions[this.highlightedIndex]) {
                    this.chooseSession(this.filteredSessions[this.highlightedIndex]);
                    return;
                }
                const matches = this.getMatchingSessions(this.getSessionName().trim());
                if (matches.length === 1) {
                    this.chooseSession(matches[0]);
                } else if (matches.length === 0 && this.getSessionName().trim()) {
                    this.setStatus('Session not found in history — click Add to create a new session.');
                    this.syncComboboxState();
                }
            } else if (e.key === 'Escape' && this.isOpen) {
                e.preventDefault();
                this.setOpen(false);
                if (nameEl) {
                    nameEl.value = this.state.activeSession?.sessionName || this.pendingNewSessionName || '';
                }
                this.syncComboboxState();
            }
        });
        toggleBtn?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (this.isOpen) {
                this.setOpen(false);
            } else {
                this.filterActive = false;
                this.highlightedIndex = -1;
                this.setOpen(true);
                bridge.postMessage('aiChatListSessions', {
                    query: '',
                    repo: this.showAllRepos ? 'all' : (this.state.currentRepo || '')
                });
            }
        });
        repoToggleBtn?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            this.showAllRepos = !this.showAllRepos;
            this.refreshRepoScope();
            bridge.postMessage('aiChatListSessions', {
                query: '',
                repo: this.showAllRepos ? 'all' : (this.state.currentRepo || '')
            });
        });
        addBtn?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            const typed = this.getSessionName().trim();
            const preserveName = typed && this.isTypedNameNotFound(typed) ? typed : '';
            this.setOpen(false);
            this.onAddSession?.(preserveName);
        });
        el('btn-ai-chat-duplicate-session')?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            this.setOpen(false);
            this.onDuplicateSession?.(this.getDuplicateName());
        });
        el('btn-ai-chat-reset-session')?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            this.setOpen(false);
            this.onResetSession?.();
        });
        removeBtn?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            const resolved = this.resolveActiveSessionForDelete();
            if (!resolved.sessionKey) return;
            this.setOpen(false);
            this.onRemoveSession?.(resolved);
        });
        document.addEventListener('click', (e) => {
            if (!this.isOpen) return;
            const target = e.target;
            if (!(target instanceof Node) || !target.isConnected) return;
            if (root && root.contains(target)) return;
            if (menu && menu.contains(target)) return;
            this.setOpen(false);
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && this.isOpen) {
                this.setOpen(false);
            }
        });
        window.addEventListener('resize', () => {
            if (this.isOpen) this.positionMenu();
        });
        window.addEventListener('scroll', (e) => {
            if (!this.isOpen) return;
            if (menu && e.target instanceof Node && menu.contains(e.target)) return;
            this.positionMenu();
        }, true);
        this.refreshRepoScope();
        this.syncComboboxState();
    }

    refreshRepoScope() {
        const button = el('btn-ai-chat-session-repo-toggle');
        const icon = el('ai-chat-session-repo-toggle-icon');
        if (button) {
            button.setAttribute('aria-pressed', this.showAllRepos ? 'true' : 'false');
            button.setAttribute(
                'data-tooltip',
                this.showAllRepos
                    ? 'All repository sessions (click for current repository)'
                    : `Current repository sessions${this.state.currentRepo ? `: ${this.state.currentRepo}` : ''} (click for all repositories)`
            );
        }
        if (icon) {
            icon.className = `codicon ${this.showAllRepos ? 'codicon-comment-discussion' : 'codicon-comment'}`;
        }
    }

    applyCapabilities(capabilities) {
        if (!capabilities) return;
        const headlessWrap = el('ai-chat-headless-wrap');
        const openSessionBtn = el('btn-ai-chat-open-session');
        const nameEl = el('ai-chat-session-name');

        if (headlessWrap) {
            headlessWrap.hidden = !capabilities.supportsHeadlessToggle;
        }
        if (openSessionBtn) {
            openSessionBtn.hidden = !capabilities.supportsSessionUrl;
        }
        if (nameEl) {
            nameEl.placeholder = capabilities.supportsSessionUrl
                ? 'Search or name a session (auto-detected from Gemini)'
                : 'Search or name a session (tracks multi-turn context)';
        }
    }

    setStatus(text) {
        const statusEl = el('ai-chat-status-text');
        if (statusEl) {
            statusEl.textContent = text || 'Ready';
            statusEl.title = text || '';
        }
    }

    updateActiveSession(session) {
        this.state.activeSession = session || null;
        if (session) {
            this.pendingNewSessionName = '';
        }
        const openBtn = el('btn-ai-chat-open-session');
        const nameEl = el('ai-chat-session-name');
        const turnBadge = el('ai-chat-turn-badge');

        if (openBtn) {
            const url = String(session?.sessionUrl || '').trim();
            openBtn.disabled = !/^https?:\/\//i.test(url);
        }
        if (nameEl && session?.sessionName) {
            nameEl.value = session.sessionName;
        }
        if (turnBadge) {
            const turns = Number(session?.turnCount || 0);
            if (turns > 0) {
                turnBadge.hidden = false;
                turnBadge.textContent = turns >= 6 ? `Turn ${turns} — consider New Session` : `Turn ${turns}`;
                turnBadge.className = turns >= 6 ? 'ai-chat-pill ai-chat-pill-warn' : 'ai-chat-pill ai-chat-pill-muted';
            } else if (this.newSessionMode) {
                turnBadge.hidden = false;
                turnBadge.textContent = 'New';
                turnBadge.className = 'ai-chat-pill ai-chat-pill-muted';
            } else {
                turnBadge.hidden = true;
            }
        }
        this.updateForkBadge(turnBadge, session);
        this.syncComboboxState();
    }

    ensureForkBadge(turnBadge) {
        let badge = el('ai-chat-fork-badge');
        if (!badge && turnBadge && turnBadge.parentElement) {
            badge = document.createElement('span');
            badge.id = 'ai-chat-fork-badge';
            badge.className = 'ai-chat-pill ai-chat-pill-fork';
            badge.hidden = true;
            turnBadge.insertAdjacentElement('afterend', badge);
        }
        return badge;
    }

    updateForkBadge(turnBadge, session) {
        const badge = this.ensureForkBadge(turnBadge);
        if (!badge) return;
        if (!session?.isForked) {
            badge.hidden = true;
            badge.textContent = '';
            return;
        }
        const parentMatch = session.parentSessionKey
            ? this.sessions.find((s) => s.sessionKey === session.parentSessionKey)
            : null;
        const fallbackBase = String(session.sessionName || '').replace(/\s*\(fork T\d+(?:-\d+)?\)$/i, '').trim() || 'parent';
        const parentLabel = parentMatch?.sessionName || fallbackBase;
        const turnSuffix = typeof session.forkPointTurn === 'number' && session.forkPointTurn > 0
            ? ` @ T${session.forkPointTurn}`
            : '';
        badge.hidden = false;
        badge.innerHTML = `<span class="codicon codicon-repo-forked" aria-hidden="true"></span><span>Forked from ${escapeHtml(parentLabel)}${escapeHtml(turnSuffix)}</span>`;
        badge.setAttribute('data-tooltip', `Branched from "${parentLabel}"${turnSuffix}`);
    }

    isNewSession() {
        return Boolean(this.newSessionMode);
    }

    setNewSession(checked) {
        const prev = this.newSessionMode;
        this.newSessionMode = Boolean(checked);
        const turnBadge = el('ai-chat-turn-badge');
        if (turnBadge && Number(this.state.activeSession?.turnCount || 0) === 0) {
            if (this.newSessionMode) {
                turnBadge.hidden = false;
                turnBadge.textContent = 'New';
                turnBadge.className = 'ai-chat-pill ai-chat-pill-muted';
            } else {
                turnBadge.hidden = true;
            }
        }
        if (prev !== this.newSessionMode) {
            this.onNewSessionChanged?.();
        }
    }

    setBusy(busy) {
        const isBusy = Boolean(busy);
        const addBtn = el('btn-ai-chat-add-session');
        const removeBtn = el('btn-ai-chat-remove-session');
        const repoToggleBtn = el('btn-ai-chat-session-repo-toggle');
        if (addBtn) addBtn.disabled = isBusy;
        const duplicateBtn = el('btn-ai-chat-duplicate-session');
        if (duplicateBtn) duplicateBtn.disabled = isBusy;
        const resetBtn = el('btn-ai-chat-reset-session');
        if (resetBtn) resetBtn.disabled = isBusy;
        if (removeBtn) removeBtn.disabled = isBusy || !this.resolveActiveSessionForDelete().sessionKey;
        if (repoToggleBtn) repoToggleBtn.disabled = isBusy;
    }

    setSessions(sessions) {
        const list = Array.isArray(sessions) ? [...sessions] : [];
        list.sort((a, b) => Number(b?.lastTimestampMs || 0) - Number(a?.lastTimestampMs || 0));
        this.sessions = this.showAllRepos
            ? list
            : list.filter((session) => !this.state.currentRepo || !session.repo || session.repo === this.state.currentRepo);
        if (this.showAllRepos) {
            const repoGroups = new Map();
            this.sessions.forEach((session) => {
                const repo = String(session.repo || 'Other').trim() || 'Other';
                if (!repoGroups.has(repo)) {
                    repoGroups.set(repo, []);
                }
                repoGroups.get(repo).push(session);
            });
            this.sessions = Array.from(repoGroups.entries())
                .sort((a, b) => {
                    const aLatest = Math.max(...a[1].map((session) => Number(session.lastTimestampMs || 0)));
                    const bLatest = Math.max(...b[1].map((session) => Number(session.lastTimestampMs || 0)));
                    return bLatest - aLatest;
                })
                .flatMap(([, repoSessions]) => repoSessions);
        }
        if (this.isOpen) {
            this.renderMenu();
            this.positionMenu();
        }
        this.syncComboboxState();
    }

    getMatchingSessions(query) {
        const q = String(query || '').trim().toLowerCase();
        if (!q) {
            return this.sessions;
        }
        return this.sessions.filter((s) => {
            const hay = `${s.sessionName || ''}\n${s.targetName || ''}\n${s.targetId || ''}\n${s.repo || ''}`.toLowerCase();
            return hay.includes(q);
        });
    }

    isTypedNameNotFound(typed) {
        const clean = String(typed || '').trim();
        if (!clean) return false;
        if (this.pendingNewSessionName && clean === this.pendingNewSessionName) {
            return false;
        }
        if (this.state.activeSession?.sessionName && clean.toLowerCase() === this.state.activeSession.sessionName.trim().toLowerCase()) {
            return false;
        }
        return this.getMatchingSessions(clean).length === 0;
    }

    getDuplicateName() {
        const base = this.getSessionName().trim().replace(/ \(copy(?: \d+)?\)$/, '') || 'Session';
        const taken = new Set(this.sessions.map((s) => String(s.sessionName || '').trim().toLowerCase()));
        let name = `${base} (copy)`;
        for (let i = 2; taken.has(name.toLowerCase()); i++) {
            name = `${base} (copy ${i})`;
        }
        return name;
    }

    findSessionForEntry(entry) {
        if (!entry) return null;
        if (entry.sessionKey) {
            const byKey = this.sessions.find((s) => s.sessionKey === entry.sessionKey);
            if (byKey) return byKey;
        }
        const targetId = String(entry.targetId || entry.targetName || 'default').trim();
        const computedKey = buildClientSessionKey(targetId, entry.sessionUrl, entry.sessionName);
        return this.sessions.find((s) => s.sessionKey === computedKey) || null;
    }

    resolveActiveSessionForDelete() {
        const active = this.state.activeSession;
        if (!active) {
            return { sessionKey: '', sessionName: '' };
        }
        const typed = this.getSessionName().trim();
        if (typed && active.sessionName && typed.toLowerCase() !== active.sessionName.trim().toLowerCase()) {
            return { sessionKey: '', sessionName: '' };
        }
        const matched = this.findSessionForEntry(active);
        const sessionKey = active.sessionKey || matched?.sessionKey || '';
        const sessionName = active.sessionName || matched?.sessionName || typed || '';
        return { sessionKey, sessionName };
    }

    syncComboboxState() {
        const root = el('ai-chat-session-combobox');
        const nameEl = el('ai-chat-session-name');
        const warnIcon = el('ai-chat-session-warn-icon');
        const removeBtn = el('btn-ai-chat-remove-session');
        const addBtn = el('btn-ai-chat-add-session');
        const typed = this.getSessionName().trim();
        const isNotFound = this.isTypedNameNotFound(typed);

        if (root) {
            root.classList.toggle('is-not-found', isNotFound);
        }
        if (warnIcon) {
            warnIcon.hidden = !isNotFound;
        }
        if (nameEl) {
            const tip = isNotFound
                ? 'Session not found in history — click Add to create a new session and reset all fields'
                : 'Type to search sessions across all targets, or open the dropdown';
            nameEl.setAttribute('data-tooltip', tip);
            nameEl.title = tip;
        }
        if (removeBtn) {
            removeBtn.disabled = Boolean(this.state.isBusy) || !this.resolveActiveSessionForDelete().sessionKey;
        }
        if (addBtn) {
            addBtn.disabled = Boolean(this.state.isBusy);
        }
    }

    setOpen(open) {
        this.isOpen = Boolean(open);
        const root = el('ai-chat-session-combobox');
        const nameEl = el('ai-chat-session-name');
        const toggleBtn = el('btn-ai-chat-session-toggle');
        const menu = el('ai-chat-session-menu');

        if (menu && this.isOpen && menu.parentElement !== document.body) {
            document.body.appendChild(menu);
        }
        if (menu) menu.hidden = !this.isOpen;
        if (root) root.classList.toggle('is-open', this.isOpen);
        if (nameEl) nameEl.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');
        if (this.isOpen) {
            this.renderMenu();
            this.positionMenu();
        }
    }

    positionMenu() {
        const root = el('ai-chat-session-combobox');
        const menu = el('ai-chat-session-menu');
        if (!root || !menu || menu.hidden) return;

        const rect = root.getBoundingClientRect();
        const margin = 8;
        const viewportW = window.innerWidth || document.documentElement.clientWidth || 1000;
        const viewportH = window.innerHeight || document.documentElement.clientHeight || 700;
        const desiredWidth = Math.max(320, Math.min(540, Math.round(rect.width + 120)));
        const finalWidth = Math.min(desiredWidth, Math.max(240, viewportW - margin * 2));
        const left = Math.max(margin, Math.min(Math.round(rect.left), viewportW - finalWidth - margin));
        const spaceBelow = viewportH - rect.bottom - margin - 4;
        const spaceAbove = rect.top - margin - 4;
        const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
        const maxHeight = Math.max(160, Math.min(360, Math.floor(openUpward ? spaceAbove : spaceBelow)));

        menu.style.position = 'fixed';
        menu.style.width = `${finalWidth}px`;
        menu.style.left = `${left}px`;
        menu.style.maxHeight = `${maxHeight}px`;
        if (openUpward) {
            menu.style.top = 'auto';
            menu.style.bottom = `${Math.max(margin, Math.round(viewportH - rect.top + 4))}px`;
        } else {
            menu.style.bottom = 'auto';
            menu.style.top = `${Math.round(rect.bottom + 4)}px`;
        }
    }

    moveHighlight(delta) {
        const menu = el('ai-chat-session-menu');
        if (!menu || this.filteredSessions.length === 0) return;
        const count = this.filteredSessions.length;
        this.highlightedIndex = (this.highlightedIndex + delta + count) % count;
        const options = menu.querySelectorAll('.ai-chat-session-option');
        options.forEach((opt, idx) => {
            opt.classList.toggle('is-highlighted', idx === this.highlightedIndex);
        });
        options[this.highlightedIndex]?.scrollIntoView({ block: 'nearest' });
    }

    chooseSession(session) {
        if (!session?.sessionKey) return;
        this.pendingNewSessionName = '';
        this.filterActive = false;
        this.highlightedIndex = -1;
        this.setOpen(false);
        const nameEl = el('ai-chat-session-name');
        if (nameEl) {
            nameEl.value = session.sessionName || session.targetName || '';
        }
        this.syncComboboxState();
        this.onLoadSession?.(session.sessionKey);
    }

    renderMenu() {
        const menu = el('ai-chat-session-menu');
        if (!menu) return;
        const typed = this.getSessionName().trim();
        this.filteredSessions = this.filterActive ? this.getMatchingSessions(typed) : this.sessions;
        if (this.highlightedIndex >= this.filteredSessions.length) {
            this.highlightedIndex = -1;
        }

        if (this.filteredSessions.length === 0) {
            menu.innerHTML = typed
                ? `<div class="ai-chat-session-empty">No session matching "${escapeHtml(typed)}". Click <strong>Add</strong> to create a new session and reset all fields.</div>`
                : '<div class="ai-chat-session-empty">No recorded sessions yet. Send a prompt or click <strong>Add</strong> to start.</div>';
            return;
        }

        const activeKey = this.resolveActiveSessionForDelete().sessionKey || this.state.activeSession?.sessionKey || '';
        menu.innerHTML = this.filteredSessions.map((s, idx) => {
            const isSelected = Boolean(activeKey && s.sessionKey === activeKey);
            const isHighlighted = idx === this.highlightedIndex;
            const catMeta = SESSION_CAT_META[s.category] || SESSION_CAT_META['web-chat'];
            const label = s.sessionName || s.targetName || 'Session';
            const targetLabel = s.targetName || s.targetId || catMeta.label;
            const turns = Number(s.turnCount || 0);
            const age = formatRelativeAge(s.lastTimestampMs);
            const fallbackTime = `${s.dateKey || ''} ${String(s.timeKey || '').slice(0, 5)}`.trim();
            const repoColorClass = this.showAllRepos
                ? ` ai-chat-session-option-repo-${this.getRepoColorIndex(s.repo)}`
                : '';
            const metaParts = [
                `${turns} turn${turns === 1 ? '' : 's'}`,
                s.repo || '',
                age || fallbackTime
            ].filter(Boolean);
            return `
                <button type="button" class="ai-chat-session-option${isSelected ? ' is-selected' : ''}${isHighlighted ? ' is-highlighted' : ''}${repoColorClass}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-session-key="${escapeAttr(s.sessionKey)}" tabindex="-1">
                    <span class="ai-chat-session-option-top">
                        <span class="ai-chat-session-option-name" title="${escapeAttr(label)}">${escapeHtml(label)}</span>
                            ${s.isForked ? '<span class="ai-chat-session-fork-tag" title="Forked session"><span class="codicon codicon-repo-forked" aria-hidden="true"></span>Fork</span>' : ''}
                        <span class="ai-chat-cat-pill ${catMeta.badgeClass}">${escapeHtml(targetLabel)}</span>
                    </span>
                    <span class="ai-chat-session-option-meta">${escapeHtml(metaParts.join(' • '))}</span>
                </button>
            `;
        }).join('');

        const byKey = new Map(this.filteredSessions.map((s) => [s.sessionKey, s]));
        menu.querySelectorAll('.ai-chat-session-option').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const picked = byKey.get(btn.dataset.sessionKey);
                if (picked) {
                    this.chooseSession(picked);
                }
            });
        });
    }

    getRepoColorIndex(repo) {
        const name = String(repo || 'Other').trim();
        let hash = 0;
        for (let i = 0; i < name.length; i += 1) {
            hash = ((hash * 31) + name.charCodeAt(i)) >>> 0;
        }
        return hash % 6;
    }

    isHeadless() {
        return Boolean(el('ai-chat-headless')?.checked);
    }

    setHeadless(checked) {
        const headlessEl = el('ai-chat-headless');
        if (headlessEl) {
            headlessEl.checked = Boolean(checked);
        }
    }

    getSessionName() {
        return el('ai-chat-session-name')?.value || '';
    }

    setSessionName(name, { allowNewName = false } = {}) {
        const nameEl = el('ai-chat-session-name');
        if (nameEl) {
            nameEl.value = name || '';
        }
        this.pendingNewSessionName = allowNewName ? String(name || '').trim() : '';
        this.syncComboboxState();
    }
}
