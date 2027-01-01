export const BACKTICKS_3 = String.fromCharCode(96).repeat(3);

export const el = (id) => document.getElementById(id);

export function createAiChatState() {
    return {
        bundle: null,
        currentRepo: '',
        repoGitInfo: { headTimestampMs: null, recentCommitTimestampsMs: [] },
        activeSession: null,
        sessions: [],
        sessionEntries: [],
        activeHistoryId: '',
        activeSelectedHistoryId: '',
        resultViewMode: 'thread',
        includeExchangeContext: false,
        exchangeContextMode: 'compact',
        activeSkillModalId: '',
        activePresetModalKind: '',
        activeLeftTab: 'prompt',
        terminalUnreadCount: 0,
        terminalLines: [],
        lastParsed: null,
        lastErrorContextForChat: '',
        lastMissingFiles: [],
        resultMode: 'patch',
        revertHistoryId: '',
        rawViewOverride: false,
        isStreamingResponse: false,
        pendingYamlSync: null,
        selectedNotebookIds: [],
        notebookSearchQuery: '',
        notebookSortMode: 'modified-desc',
        notebooksCardCollapsed: true,
        persistedRepoKey: '',
        includeLatestExport: false,
        latestExportInfo: null,
        externalFiles: [],
        reattachedFilePaths: new Set(),
        inFlightReattachedFilePaths: [],
        pendingClipboardImages: 0,
        pendingClipboardFiles: 0,
        sessionGeneration: 0,
        externalFilesCardCollapsed: true,
        isRefreshingExport: false,
        selectedExtraSkillIds: [],
        reattachedSkillIds: new Set(),
        inFlightSkillIds: [],
        inFlightOutputSkillIds: [],
        extraSkillSearchQuery: '',
        extraSkillSortMode: 'alpha-asc',
        extraSkillsCardCollapsed: true,
        selectedReferenceKitId: '',
        attachPolicy: 'new-session-or-changed',
        sessionLedger: { sessionUrl: '', notebooks: {}, files: {} },
        pendingContinueAfterApply: false,
        providerCapabilitiesByTarget: {},
        runtimeStatus: null,
        isBusy: false,
        initialized: false
    };
}

export function populateSelect(selectEl, items, selectedId, labelKey = 'label') {
    if (!selectEl) return;
    selectEl.innerHTML = '';
    (items || []).forEach((item) => {
        const opt = document.createElement('option');
        opt.value = item.id;
        opt.textContent = item[labelKey] || item.id;
        if (item.id === selectedId) {
            opt.selected = true;
        }
        selectEl.appendChild(opt);
    });
}

export function normalizeNotebookKey(text) {
    const raw = String(text || '').trim();
    const stripped = raw
        .replace(/^[\s\uFE0F\u200D\p{Extended_Pictographic}\p{Symbol}]+/gu, '')
        .trim();
    return (stripped || raw)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

export function normalizeNotebookSortMode(raw, fallback = 'alpha-asc') {
    const allowed = ['alpha-asc', 'alpha-desc', 'created-desc', 'created-asc', 'modified-desc', 'modified-asc'];
    const candidate = String(raw || '').trim();
    return allowed.includes(candidate) ? candidate : fallback;
}

export function getNotebookSortMetaLabel(mode) {
    switch (mode) {
        case 'alpha-desc': return 'Z→A';
        case 'created-desc': return 'Created ↓';
        case 'created-asc': return 'Created ↑';
        case 'modified-desc': return 'Modified ↓';
        case 'modified-asc': return 'Modified ↑';
        default: return 'A→Z';
    }
}

export function parseNotebookDateMs(raw) {
    const input = String(raw || '').trim();
    if (!input) return null;
    if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(input)) {
        const parsedIso = Date.parse(input);
        return Number.isFinite(parsedIso) ? parsedIso : null;
    }
    const stripped = input
        .replace(/^(?:date\s+de\s+cr[eé]ation|derni[eè]re\s+modification|last\s+modified|modified|updated|modifi[eé]e?\s*(?:le)?|cr[eé][eé]e?\s*(?:le)?|created(?:\s+on)?)\s*[:\-]?\s*/i, '')
        .trim();
    if (!stripped) return null;
    const monthMap = {
        jan: 0, january: 0, janv: 0, janvier: 0,
        feb: 1, february: 1, fev: 1, fevr: 1, fevrier: 1,
        mar: 2, march: 2, mars: 2,
        apr: 3, april: 3, avr: 3, avril: 3,
        may: 4, mai: 4,
        jun: 5, june: 5, juin: 5,
        jul: 6, july: 6, juil: 6, juillet: 6,
        aug: 7, august: 7, aout: 7,
        sep: 8, sept: 8, september: 8, septembre: 8,
        oct: 9, october: 9, octobre: 9,
        nov: 10, november: 10, novembre: 10,
        dec: 11, december: 11, decembre: 11
    };
    const folded = stripped
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\./g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    const monthFirst = folded.match(/^([a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
    if (monthFirst) {
        const monthIdx = monthMap[monthFirst[1]];
        const day = Number(monthFirst[2]);
        const year = Number(monthFirst[3]);
        if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, monthIdx, day);
        }
    }
    const dayFirst = folded.match(/^(\d{1,2})(?:er|st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})$/);
    if (dayFirst) {
        const day = Number(dayFirst[1]);
        const monthIdx = monthMap[dayFirst[2]];
        const year = Number(dayFirst[3]);
        if (monthIdx !== undefined && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, monthIdx, day);
        }
    }
    const slashDate = folded.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashDate) {
        const day = Number(slashDate[1]);
        const month = Number(slashDate[2]);
        const year = Number(slashDate[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 1970) {
            return Date.UTC(year, month - 1, day);
        }
    }
    const fallback = Date.parse(stripped);
    return Number.isFinite(fallback) ? fallback : null;
}

export function compareNullableSortNumbers(a, b, descending) {
    if (a !== null && b !== null) {
        if (a !== b) return descending ? (b - a) : (a - b);
        return 0;
    }
    if (a !== null) return -1;
    if (b !== null) return 1;
    return 0;
}

export function formatFileSize(bytes) {
    const num = Number(bytes) || 0;
    if (num <= 0) return '0 B';
    if (num < 1024) return `${num} B`;
    if (num < 1024 * 1024) return `${(num / 1024).toFixed(num < 10240 ? 1 : 0)} KB`;
    return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeAge(mtimeMs) {
    if (!mtimeMs || !Number.isFinite(mtimeMs)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - mtimeMs) / 1000));
    if (diffSec < 60) return 'just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    return `${Math.floor(diffSec / 86400)}d ago`;
}

export function formatFileSourceLabel(source) {
    switch (source) {
        case 'latest-export': return 'Latest Export';
        case 'active-editor': return 'Active Editor';
        case 'open-tabs': return 'Open Tabs';
        case 'git-diff': return 'Git Diff';
        case 'missing-files': return 'Missing Files';
        case 'rag-mcp': return 'RAG (redacted)';
        case 'clipboard': return 'Clipboard image';
        default: return 'Disk';
    }
}

export function estimateTokens(text) {
    const len = String(text || '').length;
    return len > 0 ? Math.max(1, Math.ceil(len / 4)) : 0;
}

export function formatDurationMs(durationMs) {
    const num = Number(durationMs);
    if (!Number.isFinite(num) || num <= 0) return '';
    const totalSec = Math.max(0, Math.round(num / 1000));
    if (totalSec < 60) {
        return `${totalSec}s`;
    }
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}m:${String(secs).padStart(2, '0')}s`;
}

export function formatTokenCount(tokens) {
    const num = Number(tokens);
    if (!Number.isFinite(num) || num <= 0) return '';
    if (num >= 1000) {
        return `${(num / 1000).toFixed(num >= 10000 ? 0 : 1)}k`;
    }
    return String(Math.round(num));
}

export function formatEntryDateTime(entry) {
    if (entry?.dateKey && entry?.timeKey) {
        return `${entry.dateKey} ${entry.timeKey}`;
    }
    const ts = Date.parse(entry?.timestamp || '');
    if (!Number.isFinite(ts)) return '';
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function extractPromptBlockFromText(rawText, targetBlock) {
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    const blockName = String(targetBlock || '').trim().toLowerCase();
    if (!['context', 'expected', 'output'].includes(blockName)) {
        return { hasAnyBlock: false, found: false, content: '' };
    }
    const hasAnyBlock = /<(context|expected|output)(?:\s+[^>\r\n]*)?>[\s\S]*?<\/\1>/i.test(text);
    if (!hasAnyBlock) {
        return { hasAnyBlock: false, found: false, content: '' };
    }

    const openLineRe = new RegExp(`^[ \\t]*<${blockName}(?:\\s+[^>\\r\\n]*)?>[ \\t]*\\n?`, 'im');
    const openLineMatch = openLineRe.exec(text);
    if (openLineMatch) {
        const contentStart = openLineMatch.index + openLineMatch[0].length;
        const afterOpen = text.slice(contentStart);
        const tokenLineRe = new RegExp(`^[ \\t]*<(\\/?)${blockName}(?:\\s+[^>\\r\\n]*)?>[ \\t]*$`, 'gim');
        let depth = 1;
        let tok;
        while ((tok = tokenLineRe.exec(afterOpen)) !== null) {
            if (tok[1] === '/') {
                depth -= 1;
                if (depth === 0) {
                    const inner = afterOpen.slice(0, tok.index).replace(/\n$/, '');
                    return { hasAnyBlock: true, found: true, content: inner };
                }
            } else {
                depth += 1;
            }
        }
    }

    const openInlineRe = new RegExp(`<${blockName}(?:\\s+[^>\\r\\n]*)?>`, 'i');
    const openInlineMatch = openInlineRe.exec(text);
    if (openInlineMatch) {
        const contentStart = openInlineMatch.index + openInlineMatch[0].length;
        const afterOpen = text.slice(contentStart);
        const tokenRe = new RegExp(`<(\\/?)${blockName}(?:\\s+[^>\\r\\n]*)?>`, 'gi');
        let depth = 1;
        let lastCloseIndex = -1;
        let tok;
        while ((tok = tokenRe.exec(afterOpen)) !== null) {
            if (tok[1] === '/') {
                depth -= 1;
                lastCloseIndex = tok.index;
                if (depth === 0) {
                    return { hasAnyBlock: true, found: true, content: afterOpen.slice(0, tok.index) };
                }
            } else {
                depth += 1;
            }
        }
        if (lastCloseIndex >= 0) {
            return { hasAnyBlock: true, found: true, content: afterOpen.slice(0, lastCloseIndex) };
        }
    }

    return { hasAnyBlock: true, found: false, content: '' };
}

export function extractAllPromptBlocksFromText(rawText) {
    const blocks = {};
    let hasAnyBlock = false;
    let foundCount = 0;
    for (const blockName of ['context', 'expected', 'output']) {
        const res = extractPromptBlockFromText(rawText, blockName);
        if (res.hasAnyBlock) {
            hasAnyBlock = true;
        }
        if (res.found) {
            blocks[blockName] = res.content;
            foundCount += 1;
        }
    }
    return { hasAnyBlock, foundCount, blocks };
}

export function isDiffContent(text) {
    const value = String(text || '');
    return /^diff --git /m.test(value) || (/^---\s+\S+/m.test(value) && /^\+\+\+\s+\S+/m.test(value) && /^@@\s+-\d+/m.test(value));
}

export function buildClientFileFingerprint(file) {
    const size = Number.isFinite(Number(file?.sizeBytes)) ? Math.max(0, Math.floor(Number(file.sizeBytes))) : 0;
    const mtime = typeof file?.mtimeMs === 'number' && Number.isFinite(file.mtimeMs) ? Math.floor(file.mtimeMs) : 0;
    return `${file?.path || ''}|${size}|${mtime}`;
}

export function getRefsStorageKey(state) {
    return `vfe.aiChat.refs.${state.currentRepo || 'default'}`;
}

export function loadPersistedReferencesForRepo(state) {
    const key = getRefsStorageKey(state);
    state.persistedRepoKey = key;
    state.reattachedSkillIds = new Set();
    const resetDefaults = () => {
        state.selectedNotebookIds = [];
        state.includeLatestExport = false;
        state.externalFiles = [];
        state.reattachedFilePaths = new Set();
        state.inFlightReattachedFilePaths = [];
        state.selectedExtraSkillIds = [];
        state.reattachedSkillIds = new Set();
        state.attachPolicy = 'new-session-or-changed';
        state.notebookSortMode = 'modified-desc';
        state.extraSkillSortMode = 'alpha-asc';
    };
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) {
            resetDefaults();
            return;
        }
        const parsed = JSON.parse(raw);
        state.selectedNotebookIds = Array.isArray(parsed?.notebookIds)
            ? Array.from(new Set(parsed.notebookIds.map((v) => String(v || '').trim()).filter(Boolean)))
            : [];
        state.includeLatestExport = Boolean(parsed?.includeLatestExport);
        state.externalFiles = Array.isArray(parsed?.externalFiles)
            ? parsed.externalFiles
                .map((f) => {
                    const p = String(f?.path || '').trim();
                    if (!p) return null;
                    return {
                        path: p,
                        label: String(f?.label || p.split(/[\\/]/).pop() || p),
                        displayPath: p,
                        source: String(f?.source || 'disk'),
                        exists: true,
                        isFile: true,
                        sizeBytes: 0,
                        isEmpty: false,
                        pendingInspection: true
                    };
                })
                .filter(Boolean)
            : [];
        state.selectedExtraSkillIds = Array.isArray(parsed?.extraSkillIds)
            ? Array.from(new Set(parsed.extraSkillIds.map((v) => String(v || '').trim()).filter(Boolean)))
            : [];
        state.attachPolicy = parsed?.attachPolicy === 'always' ? 'always' : 'new-session-or-changed';
        state.notebookSortMode = normalizeNotebookSortMode(parsed?.notebookSortMode, 'modified-desc');
        state.extraSkillSortMode = normalizeNotebookSortMode(parsed?.extraSkillSortMode);
    } catch {
        resetDefaults();
    }
}

export function savePersistedReferencesForRepo(state) {
    try {
        window.localStorage.setItem(getRefsStorageKey(state), JSON.stringify({
            notebookIds: state.selectedNotebookIds,
            includeLatestExport: Boolean(state.includeLatestExport),
            externalFiles: state.externalFiles.map((f) => ({
                path: f.path,
                label: f.label,
                source: f.source || 'disk'
            })),
            extraSkillIds: [...state.selectedExtraSkillIds],
            attachPolicy: state.attachPolicy,
            notebookSortMode: state.notebookSortMode,
            extraSkillSortMode: state.extraSkillSortMode
        }));
    } catch {
        // ignore storage errors in restricted webviews
    }
}
