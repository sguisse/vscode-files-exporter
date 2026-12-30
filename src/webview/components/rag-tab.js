import { bridge } from '../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../js/core/dom-safe.js';

const byId = (id) => document.getElementById(id);
/** Actions that would start a second sync, or change sources under a running one. */
const BLOCKED_BY_SYNC = ['sync', 'analyze', 'addSource', 'rebuildSource', 'removeSource'];
const SYNC_POLL_MS = 2000;
const COLLAPSED_BLOCKS_KEY = 'files-exporter.rag.collapsedBlocks';

function megabytes(bytes) {
    return `${Math.round((Number(bytes) || 0) / 1024 / 1024)} MB`;
}

function when(iso) {
    return iso ? new Date(iso).toLocaleString() : 'never';
}

function sourceTotals(source) {
    const sum = (filter) => source.files.filter(filter).reduce((total, item) => total + item.count, 0);
    return { files: sum(() => true), errors: sum((item) => item.status === 'error') };
}

function drift(source) {
    const parts = [
        [source.changedFiles, 'changed'],
        [source.addedFiles, 'added'],
        [source.removedFiles, 'removed'],
        [(source.renamedFiles || []).length, 'renamed']
    ].filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
    if (source.redactionDrift) {
        parts.push('redaction rules changed');
    }
    return parts.join(', ') || 'up to date';
}

function compiled(source) {
    const languages = Object.entries(source.tiers || {}).filter(([, tier]) => tier === 'T2').map(([name]) => name);
    const gaps = (source.analysisGaps || []).length;
    const parts = [languages.length ? `compiler: ${languages.join(', ')}` : '', gaps ? `${gaps} analysis failed` : ''];
    return parts.filter(Boolean).join(' · ');
}

export class RagTab {
    constructor() {
        this.hits = [];
        this.selected = null;
        this.loaded = false;
        this.syncPid = null;
        this.sourceSort = [];
        this.resultSort = { column: 'relevance', direction: 'desc' };
        this.dependentCounts = new Map();
        this.pendingCount = null;
        this.searchRequestId = 0;
        this.selectionRequestId = 0;
    }

    init() {
        const root = byId('view-main-rag');
        if (!root) {
            return;
        }
        root.addEventListener('click', (event) => this.onClick(event));
        root.addEventListener('keydown', (event) => {
            const tab = event.target.closest('[data-rag-tab]');
            if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const name = event.key === 'Home' ? 'dependencies' : event.key === 'End' ? 'content'
                : tab.dataset.ragTab === 'dependencies' ? 'content' : 'dependencies';
            this.switchDetailTab(name, true);
        });
        this.restoreBlocks();
        byId('rag-search-form')?.addEventListener('submit', (event) => {
            event.preventDefault();
            this.search();
        });
        byId('rag-query')?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                this.search();
            }
        });
        byId('tab-main-rag')?.addEventListener('click', () => this.onTabActivated());
        byId('rag-summaries')?.addEventListener('change', (event) => {
            // The component also fires when the state is rendered: only a real difference is a choice
            if (this.summaries && event.target.checked !== this.summaries.enabled) {
                this.summaries.enabled = event.target.checked;
                bridge.postMessage('ragSetSummaries', { enabled: event.target.checked });
            }
        });
        // Only while the tab is on screen: the command palette, an agent or another window can start a sync
        setInterval(() => {
            if (this.loaded && !document.hidden && root.offsetParent) {
                bridge.postMessage('ragSyncStatus');
            }
        }, SYNC_POLL_MS);
    }

    onTabActivated() {
        if (!this.loaded) {
            this.notice('Reading the instance state…', true);
        }
        bridge.postMessage('ragRefresh');
    }

    show() {
        byId('main-mode-panels')?.setAttribute('activeid', 'tab-main-rag');
        this.onTabActivated();
    }

    onClick(event) {
        const toggle = event.target.closest('[data-rag-toggle]');
        if (toggle) {
            this.toggleBlock(toggle.closest('[data-rag-block]'));
            return;
        }
        const sort = event.target.closest('[data-rag-sort]');
        if (sort) {
            this.sortSources(sort.dataset.ragSort, event.shiftKey);
            return;
        }
        const resultSort = event.target.closest('[data-rag-result-sort]');
        if (resultSort) {
            this.sortResults(resultSort.dataset.ragResultSort);
            return;
        }
        const target = event.target.closest('[data-rag-action], [data-rag-hit], [data-rag-open], [data-rag-tab], #btn-rag-search, #btn-rag-reset, #btn-rag-refresh, #btn-rag-copy-password');
        if (!target) {
            return;
        }
        if (target.id === 'btn-rag-search') {
            this.search();
        } else if (target.id === 'btn-rag-reset') {
            this.resetSearch();
        } else if (target.id === 'btn-rag-copy-password') {
            bridge.postMessage('ragCopyPassword');
        } else if (target.id === 'btn-rag-refresh') {
            this.onTabActivated();
        } else if (target.dataset.ragAction) {
            this.runAction(target.dataset.ragAction, target.dataset.sourceId);
        } else if (target.dataset.ragHit !== undefined) {
            this.select(Number(target.dataset.ragHit));
        } else if (target.dataset.ragOpen !== undefined) {
            this.open(target.dataset);
        } else if (target.dataset.ragTab) {
            this.switchDetailTab(target.dataset.ragTab);
        }
    }

    restoreBlocks() {
        const saved = this.savedBlocks();
        document.querySelectorAll('#view-main-rag [data-rag-block]').forEach((section) => {
            this.setBlockCollapsed(section, Boolean(saved[section.dataset.ragBlock]));
        });
    }

    toggleBlock(section) {
        const collapsed = !section.querySelector(':scope > .rag-block-body').hidden;
        this.setBlockCollapsed(section, collapsed);
        const saved = this.savedBlocks();
        saved[section.dataset.ragBlock] = collapsed;
        window.localStorage.setItem(COLLAPSED_BLOCKS_KEY, JSON.stringify(saved));
    }

    setAllBlocksCollapsed(collapsed) {
        const saved = this.savedBlocks();
        document.querySelectorAll('#view-main-rag [data-rag-block]').forEach((section) => {
            const shouldCollapse = collapsed && section.dataset.ragBlock !== 'console';
            this.setBlockCollapsed(section, shouldCollapse);
            saved[section.dataset.ragBlock] = shouldCollapse;
        });
        window.localStorage.setItem(COLLAPSED_BLOCKS_KEY, JSON.stringify(saved));
    }

    setBlockCollapsed(section, collapsed) {
        section.querySelector(':scope > .rag-block-body').hidden = collapsed;
        section.querySelector('.rag-chevron').className = `codicon ${collapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'} rag-chevron`;
        section.querySelector('[data-rag-toggle]').setAttribute('aria-expanded', String(!collapsed));
    }

    savedBlocks() {
        try {
            return JSON.parse(window.localStorage.getItem(COLLAPSED_BLOCKS_KEY)) || {};
        } catch {
            return {};
        }
    }

    runAction(action, sourceId) {
        this.setBusy(true);
        this.notice('Working…', true);
        bridge.postMessage('ragAction', { action, sourceId });
    }

    setBusy(busy) {
        this.busy = busy;
        document.querySelectorAll('#view-main-rag [data-rag-action]').forEach((button) => {
            const action = button.dataset.ragAction;
            // Stop stays usable while the action that started the sync is still pending
            button.disabled = action !== 'stopSync' && (busy || button.dataset.unavailable === 'true'
                || Boolean(this.syncPid && BLOCKED_BY_SYNC.includes(action)));
        });
        const summaries = byId('rag-summaries');
        if (summaries) {
            summaries.disabled = busy || Boolean(this.syncPid) || !this.summaries?.available;
        }
    }

    renderSummaries(summaries) {
        this.summaries = summaries;
        const checkbox = byId('rag-summaries');
        if (checkbox && summaries) {
            checkbox.checked = summaries.enabled;
            checkbox.setAttribute('data-tooltip', summaries.available
                ? `Describe each piece of code with ${summaries.model} before indexing it`
                : 'Set filesExporter.rag.embeddingModel first');
        }
    }

    renderSync(pid) {
        this.syncPid = pid || null;
        const stop = byId('btn-rag-stop-sync');
        if (stop) {
            stop.hidden = !this.syncPid;
            stop.setAttribute('data-tooltip', `Stop the sync (PID ${this.syncPid})`);
        }
        this.setBusy(this.busy);
    }

    onSyncStatus(pid) {
        const ended = this.syncPid && !pid;
        this.renderSync(pid);
        if (ended) {
            this.onTabActivated();
        }
    }

    search() {
        const query = byId('rag-query')?.value?.trim();
        if (query) {
            this.selectionRequestId += 1;
            this.selected = null;
            this.hits = [];
            this.dependentCounts.clear();
            this.pendingCount = null;
            byId('rag-sort-status').textContent = '';
            byId('rag-results').innerHTML = '';
            byId('rag-detail').innerHTML = '<p class="rag-muted">Select a result to see its dependents and redacted source.</p>';
            byId('rag-search-meta').textContent = 'Searching…';
            bridge.postMessage('ragSearch', {
                query, fileType: byId('rag-file-type').value, referenceType: byId('rag-reference-type').value,
                requestId: ++this.searchRequestId
            });
        }
    }

    resetSearch() {
        this.searchRequestId += 1;
        this.selectionRequestId += 1;
        this.hits = [];
        this.dependentCounts.clear();
        this.pendingCount = null;
        this.resultSort = { column: 'relevance', direction: 'desc' };
        this.updateResultSortControls();
        byId('rag-sort-status').textContent = '';
        this.selected = null;
        byId('rag-query').value = '';
        byId('rag-file-type').value = 'all';
        byId('rag-reference-type').value = 'all';
        byId('rag-search-meta').textContent = '';
        byId('rag-results').innerHTML = '';
        byId('rag-detail').innerHTML = '<p class="rag-muted">Select a result to see its dependents and redacted source.</p>';
        byId('rag-query').focus();
    }

    open(data) {
        bridge.postMessage('ragOpen', { sourceId: data.sourceId, relPath: data.ragOpen, line: Number(data.line) });
    }

    notice(message, ok) {
        const element = byId('rag-notice');
        if (element) {
            element.textContent = message;
            element.hidden = !message;
            element.classList.toggle('is-error', !ok);
        }
    }

    handle(message) {
        const handlers = {
            ragState: () => this.renderState(message),
            ragNotice: () => this.handleNotice(message),
            ragActionDone: () => this.finishAction(),
            ragSyncStatus: () => this.onSyncStatus(message.pid),
            ragSearchResults: () => this.renderResults(message),
            ragSnippetResult: () => this.renderSnippet(message),
            ragImpactResult: () => this.renderImpact(message),
            ragShowTab: () => this.show()
        };
        handlers[message.command]?.();
    }

    handleNotice(message) {
        if (message.operation === 'ragSearch') {
            if (message.requestId !== this.searchRequestId) return;
            byId('rag-search-meta').textContent = 'Search failed';
        }
        if (message.operation === 'ragImpact' && message.purpose === 'sort') {
            if (message.requestId !== this.searchRequestId || message.symbolId !== this.pendingCount) return;
            this.dependentCounts.set(message.symbolId, null);
            this.pendingCount = null;
            this.notice(message.message, false);
            this.renderResultList();
            this.requestDependentCount();
            return;
        }
        if (['ragSnippet', 'ragImpact'].includes(message.operation)) {
            if (message.requestId !== this.selectionRequestId || message.symbolId !== this.selected?.symbolId) return;
            const panel = byId(message.operation === 'ragImpact' ? 'rag-dependencies' : 'rag-content');
            if (panel) panel.textContent = message.message;
            if (message.operation === 'ragImpact' && byId('rag-dependencies-count')) {
                byId('rag-dependencies-count').textContent = '?';
            }
        }
        this.notice(message.message, message.ok);
    }

    finishAction() {
        this.setBusy(false);
        if (byId('rag-notice')?.textContent === 'Working…') {
            this.notice('', true);
        }
    }

    renderState({ instance, index, syncPid, summaries }) {
        this.loaded = true;
        this.instance = instance;
        if (['Reading the instance state…'].includes(byId('rag-notice')?.textContent)) {
            this.notice('', true);
        }
        if (instance.error) {
            this.notice(instance.error, false);
        } else if (index.error) {
            this.notice(index.error, false);
        }
        this.renderFacts(instance, index);
        this.renderTower(instance, index);
        this.renderSources(index);
        this.renderAvailability(instance);
        this.renderSummaries(summaries);
        this.renderSync(syncPid);
    }

    renderFacts(instance, index) {
        const state = !instance.initialized ? 'Not initialized' : instance.running ? `Running (PID ${instance.pid})` : 'Stopped';
        const facts = [
            ['State', state],
            ['PostgreSQL', instance.pgVersion || 'not found'],
            ['pgvector', instance.pgvectorAvailable ? 'available' : 'not found'],
            ['Data folder', instance.dataDir],
            ['Disk use', instance.initialized ? megabytes(instance.dataDirBytes) : '–'],
            ['Database', index.database || '–']
        ];
        const jdbc = instance.jdbc;
        if (jdbc && index.database) {
            facts.push(['JDBC URL', `jdbc:postgresql://127.0.0.1:${jdbc.port}/${index.database}`], ['User', jdbc.user]);
        } else if (instance.running && !jdbc) {
            facts.push(['JDBC URL', 'Restart the instance to enable it']);
        }
        // One star per character; the password itself stays in the extension
        const password = jdbc && index.database
            ? `<dt>Password</dt><dd>${'*'.repeat(jdbc.passwordLength)} <vscode-button id="btn-rag-copy-password" appearance="icon" class="icon-btn" aria-label="Copy the database password" data-tooltip="Copy the password"><span class="codicon codicon-copy"></span></vscode-button></dd>`
            : '';
        byId('rag-instance-facts').innerHTML = facts
            .map(([name, value]) => `<dt>${escapeHtml(name)}</dt><dd>${escapeHtml(value)}</dd>`).join('') + password;
    }

    renderTower(instance, index) {
        const sources = index.sources || [];
        const floors = [
            ['Engine', !instance.error, instance.error ? 'PostgreSQL 19 with pgvector was not found.' : 'PostgreSQL 19 with pgvector', null],
            ['Instance', Boolean(instance.ready), instance.ready ? 'Running on a private Unix socket' : instance.initialized ? 'Initialized, stopped' : 'Not created yet', instance.initialized ? ['start', 'Start'] : ['initialize', 'Initialize']],
            ['Index', sources.length > 0, sources.length > 0 ? `${sources.length} source(s) indexed` : 'Nothing indexed yet', null],
            ['Agents', Boolean(index.mcpReady) && Boolean(instance.ready), index.mcpReady ? 'MCP server available to agents' : 'Available after the first sync', null]
        ];
        byId('rag-tower').innerHTML = floors.map(([name, done, detail, action], position) => `
            <li class="rag-floor ${done ? 'is-done' : 'is-todo'}">
                <span class="codicon codicon-${done ? 'pass-filled' : 'circle-large-outline'}" aria-hidden="true"></span>
                <div><strong>Floor ${position + 1} · ${escapeHtml(name)}</strong> — ${escapeHtml(done ? 'ready' : 'to do')}<br><span class="rag-muted">${escapeHtml(detail)}</span></div>
                ${!done && action && !instance.error ? `<vscode-button data-rag-action="${action[0]}">${action[1]}</vscode-button>` : ''}
            </li>`).join('');
    }

    renderSources(index) {
        this.sourceIndex = index;
        const sources = index.sources || [];
        if (sources.length === 0) {
            byId('rag-sources').innerHTML = '<p class="rag-muted">No source indexed. Start the instance, then Sync.</p>';
            return;
        }
        const value = (source, column) => ({
            source: source.rootPath,
            category: source.kind,
            files: sourceTotals(source).files,
            commit: source.indexedCommit || null,
            commits: source.pendingCommits ?? null,
            branch: source.indexedBranch || null,
            pendingFiles: source.filesToAnalyze ?? null,
            synced: source.syncedAt ? Date.parse(source.syncedAt) || 0 : 0,
            changes: drift(source)
        })[column];
        const sorted = [...sources].sort((a, b) => {
            for (const { column, direction } of this.sourceSort) {
                const left = value(a, column);
                const right = value(b, column);
                if (left == null || right == null) {
                    if (left == null && right == null) continue;
                    return left == null ? 1 : -1;
                }
                const comparison = typeof left === 'number' ? left - right : left.localeCompare(right);
                if (comparison) return direction === 'asc' ? comparison : -comparison;
            }
            return 0;
        });
        const rows = sorted.map((source) => {
            const totals = sourceTotals(source);
            const details = compiled(source);
            return `<tr>
                <td>${escapeHtml(source.rootPath)}${details ? `<br><span class="rag-muted">${escapeHtml(details)}</span>` : ''}</td>
                <td>${escapeHtml(source.kind)}</td>
                <td class="rag-number">${totals.files}${totals.errors ? ` (${totals.errors} errors)` : ''}</td>
                <td class="rag-centered">${escapeHtml(when(source.syncedAt))}</td>
                <td class="rag-centered" title="${escapeAttr(source.indexedCommit || '')}">${source.indexedCommit ? escapeHtml(source.indexedCommit.slice(0, 12)) : '—'}</td>
                <td class="rag-number">${escapeHtml(source.pendingCommits ?? '—')}</td>
                <td>${escapeHtml(source.indexedBranch === 'HEAD' ? 'HEAD (detached)' : source.indexedBranch || '—')}</td>
                <td class="rag-number">${escapeHtml(source.filesToAnalyze ?? '—')}</td>
                <td>${escapeHtml(drift(source))}</td>
                <td class="rag-centered"><vscode-button appearance="icon" class="icon-btn" data-rag-action="rebuildSource" data-source-id="${escapeAttr(source.sourceId)}" aria-label="Rebuild the index of ${escapeAttr(source.rootPath)}" title="Drop this source's index and read it again"><span class="codicon codicon-refresh"></span></vscode-button> <vscode-button appearance="icon" class="icon-btn" data-rag-action="removeSource" data-source-id="${escapeAttr(source.sourceId)}" aria-label="Remove the index of ${escapeAttr(source.rootPath)}" title="Remove this source's index"><span class="codicon codicon-trash"></span></vscode-button></td>
            </tr>`;
        }).join('');
        const headers = [
            ['source', 'Source'], ['category', 'Category'], ['files', 'Files', 'rag-number'],
            ['synced', 'Last sync', 'rag-centered'],
            ['commit', 'Analyzed commit', 'rag-centered', 'Commit checked out at the last sync; the snapshot may include uncommitted changes.'],
            ['commits', 'Unanalyzed commits', 'rag-number', 'Commits reachable from the current HEAD but not the indexed commit; — means unavailable.'],
            ['branch', 'Analyzed branch'],
            ['pendingFiles', 'Files to analyze', 'rag-number', 'Changed, added and renamed indexable files; deletions are shown separately. A redaction change requires all indexable files.'],
            ['changes', 'Changes since']
        ];
        const headings = headers.map(([column, label, alignment = '', description = '']) => {
            const position = this.sourceSort.findIndex((sort) => sort.column === column);
            const direction = this.sourceSort[position]?.direction;
            const indicator = direction ? `${direction === 'asc' ? '▲' : '▼'}${this.sourceSort.length > 1 ? position + 1 : ''}` : '↕';
            const ariaSort = position === 0 ? ` aria-sort="${direction === 'asc' ? 'ascending' : 'descending'}"` : '';
            return `<th scope="col" class="${alignment}"${ariaSort}><button type="button" data-rag-sort="${column}" title="${escapeAttr(`${description} Click to sort; Shift-click to sort by multiple columns`.trim())}"><span>${label}</span><span aria-hidden="true">${indicator}</span></button></th>`;
        }).join('');
        byId('rag-sources').innerHTML = `<table class="rag-table">
            <thead><tr>${headings}<th scope="col" class="rag-centered">Actions</th></tr></thead>
            <tbody>${rows}</tbody></table>`;
    }

    sortSources(column, shift) {
        const previous = this.sourceSort.find((sort) => sort.column === column);
        const direction = previous?.direction === 'desc' ? 'asc' : 'desc';
        if (shift && previous) {
            previous.direction = direction;
        } else if (shift) {
            this.sourceSort.push({ column, direction });
        } else {
            this.sourceSort = [{ column, direction }];
        }
        this.renderSources(this.sourceIndex);
        if (this.instance) this.renderAvailability(this.instance);
        byId('rag-sources').querySelector(`[data-rag-sort="${column}"]`)?.focus();
    }

    renderAvailability(instance) {
        const allowed = {
            start: instance.initialized && !instance.running,
            stop: instance.running,
            restart: instance.running,
            testConnection: instance.ready,
            sync: instance.ready,
            analyze: instance.ready,
            rebuildSource: instance.ready,
            dropDatabase: instance.ready,
            addSource: instance.ready,
            copyMcpConfig: instance.ready
        };
        document.querySelectorAll('#view-main-rag [data-rag-action]').forEach((button) => {
            button.dataset.unavailable = String(button.dataset.ragAction in allowed && !allowed[button.dataset.ragAction]);
        });
        this.setBusy(this.busy);
    }

    renderResults({ hits, ms, requestId }) {
        if (requestId !== undefined && requestId !== this.searchRequestId) return;
        this.hits = hits;
        this.selected = null;
        this.selectionRequestId += 1;
        byId('rag-search-meta').textContent = `${hits.length} result(s) in ${ms} ms`;
        byId('rag-detail').innerHTML = '<p class="rag-muted">Select a result to see its dependents and redacted source.</p>';
        this.dependentCounts.clear();
        this.pendingCount = null;
        this.renderResultList();
        this.requestDependentCount();
    }

    updateResultSortControls() {
        document.querySelectorAll('[data-rag-result-sort]').forEach((button) => {
            const active = button.dataset.ragResultSort === this.resultSort.column;
            button.setAttribute('aria-pressed', String(active));
            const label = { relevance: 'Relevance', dependents: 'Dependents', file: 'File type', category: 'Category' }[button.dataset.ragResultSort];
            button.textContent = `${label}${active && this.resultSort.column !== 'relevance' ? (this.resultSort.direction === 'asc' ? ' ▲' : ' ▼') : ''}`;
        });
    }

    sortResults(column) {
        const same = this.resultSort.column === column;
        this.resultSort = { column, direction: same && this.resultSort.direction === 'asc' ? 'desc'
            : same ? 'asc' : column === 'dependents' || column === 'relevance' ? 'desc' : 'asc' };
        this.updateResultSortControls();
        this.renderResultList();
        this.requestDependentCount();
    }

    renderResultList() {
        const { column, direction } = this.resultSort;
        const focused = document.activeElement?.closest('#rag-results [data-rag-hit]')?.dataset.ragHit;
        const fileType = (hit) => {
            const name = hit.relPath.split('/').pop();
            const dot = name.lastIndexOf('.');
            return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
        };
        const order = this.hits.map((hit, position) => ({ hit, position }));
        if (column !== 'relevance') {
            order.sort((a, b) => {
                if (column === 'dependents') {
                    const left = this.dependentCounts.get(a.hit.symbolId);
                    const right = this.dependentCounts.get(b.hit.symbolId);
                    if (!left || !right) return left ? -1 : right ? 1 : a.position - b.position;
                    return (direction === 'asc' ? 1 : -1) * (left.count - right.count) || a.position - b.position;
                }
                const left = column === 'file' ? fileType(a.hit) : a.hit.kind;
                const right = column === 'file' ? fileType(b.hit) : b.hit.kind;
                return (direction === 'asc' ? 1 : -1) * left.localeCompare(right) || a.position - b.position;
            });
        } else if (direction === 'asc') {
            order.reverse();
        }
        byId('rag-results').innerHTML = order.map(({ hit, position }) => {
            const count = this.dependentCounts.get(hit.symbolId);
            const countLabel = count ? ` · ${count.count}${count.partial ? '+' : ''} dependent(s)` : '';
            return `<li><button type="button" class="rag-result" data-rag-hit="${position}" aria-pressed="${hit === this.selected}">
                <strong>${escapeHtml(hit.qualifiedName)}</strong> <span>${escapeHtml(hit.kind)}</span>
                <span class="rag-muted">${countLabel}</span>
                <small>${escapeHtml(hit.sourceId.replace(/_[0-9a-f]{8}$/, ''))}: ${escapeHtml(hit.relPath)}:${hit.startLine}</small>
            </button></li>`;
        }).join('');
        if (focused !== undefined) {
            byId('rag-results').querySelector(`[data-rag-hit="${focused}"]`)?.focus({ preventScroll: true });
        }
    }

    requestDependentCount() {
        if (this.resultSort.column !== 'dependents') {
            byId('rag-sort-status').textContent = '';
            return;
        }
        const completed = this.hits.filter((hit) => this.dependentCounts.has(hit.symbolId)).length;
        byId('rag-sort-status').textContent = completed < this.hits.length
            ? `Counting dependents ${completed}/${this.hits.length}…`
            : [...this.dependentCounts.values()].some((count) => count === null || count.partial)
                ? 'Some counts are unavailable or partial (+).' : '';
        if (this.pendingCount) return;
        const next = this.hits.find((hit) => !this.dependentCounts.has(hit.symbolId));
        if (next) {
            this.pendingCount = next.symbolId;
            bridge.postMessage('ragImpact', { symbolId: next.symbolId, requestId: this.searchRequestId, purpose: 'sort' });
        }
    }

    select(position) {
        this.selected = this.hits[position] || null;
        document.querySelectorAll('#rag-results [data-rag-hit]').forEach((button) => {
            button.setAttribute('aria-pressed', String(Number(button.dataset.ragHit) === position));
        });
        if (this.selected) {
            const hit = this.selected;
            const requestId = ++this.selectionRequestId;
            byId('rag-detail').innerHTML = `
                <div class="rag-detail-heading">
                    <code id="rag-detail-path">${escapeHtml(hit.relPath)}:${escapeHtml(hit.startLine)}</code>
                    <vscode-button appearance="icon" class="icon-btn" data-rag-open="${escapeAttr(hit.relPath)}" data-source-id="${escapeAttr(hit.sourceId)}" data-line="${escapeAttr(hit.startLine)}" aria-label="Open file" data-tooltip="Open file"><span class="codicon codicon-go-to-file" aria-hidden="true"></span></vscode-button>
                </div>
                <div class="rag-detail-tabs" role="tablist" aria-label="Result details">
                    <button id="rag-tab-dependencies" type="button" class="rag-detail-tab" role="tab" data-rag-tab="dependencies" aria-selected="true" aria-controls="rag-dependencies" title="Symbols that depend on this result"><span>Dependencies (<span id="rag-dependencies-count">…</span>)</span></button>
                    <button id="rag-tab-content" type="button" class="rag-detail-tab" role="tab" data-rag-tab="content" aria-selected="false" aria-controls="rag-content" tabindex="-1">Content</button>
                </div>
                <div id="rag-dependencies" class="rag-detail-panel" role="tabpanel" aria-labelledby="rag-tab-dependencies" aria-live="polite"><p class="rag-muted">Loading dependents…</p></div>
                <div id="rag-content" class="rag-detail-panel" role="tabpanel" aria-labelledby="rag-tab-content" hidden><p class="rag-muted">Loading source…</p></div>`;
            bridge.postMessage('ragSnippet', { sourceId: hit.sourceId, symbolId: hit.symbolId, requestId });
            bridge.postMessage('ragImpact', { symbolId: hit.symbolId, requestId });
        }
    }

    switchDetailTab(name, focus = false) {
        if (!['dependencies', 'content'].includes(name)) return;
        document.querySelectorAll('#rag-detail [data-rag-tab]').forEach((tab) => {
            const selected = tab.dataset.ragTab === name;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            byId(tab.getAttribute('aria-controls')).hidden = !selected;
            if (selected && focus) tab.focus();
        });
    }

    renderSnippet({ symbolId, snippet, requestId }) {
        if (!this.selected || this.selected.symbolId !== symbolId
            || (requestId !== undefined && requestId !== this.selectionRequestId)) {
            return;
        }
        const content = byId('rag-content');
        if (!content) return;
        if (!snippet) {
            content.innerHTML = '<p class="rag-muted">This symbol is no longer indexed. Search again.</p>';
            return;
        }
        byId('rag-detail-path').textContent = `${snippet.relPath}:${snippet.startLine}-${snippet.endLine}`;
        content.innerHTML = `<pre class="rag-code" tabindex="0" aria-label="Redacted source">${escapeHtml(snippet.content)}</pre>`;
    }

    renderImpact({ symbolId, hits, count, truncatedBy, requestId, purpose }) {
        if (purpose === 'sort') {
            if (requestId !== this.searchRequestId || symbolId !== this.pendingCount) return;
            this.dependentCounts.set(symbolId, { count, partial: Boolean(truncatedBy) });
            this.pendingCount = null;
            this.renderResultList();
            this.requestDependentCount();
            return;
        }
        const element = byId('rag-dependencies');
        if (!element || this.selected?.symbolId !== symbolId
            || (requestId !== undefined && requestId !== this.selectionRequestId)) {
            return;
        }
        byId('rag-dependencies-count').textContent = `${hits.length}${truncatedBy ? '+' : ''}`;
        const partial = truncatedBy ? `<p class="rag-muted">Partial: stopped at the ${escapeHtml(truncatedBy)} limit.</p>` : '';
        const items = hits.map((hit) => `
            <li><button type="button" class="rag-result" data-rag-open="${escapeAttr(hit.relPath)}" data-source-id="${escapeAttr(hit.sourceId)}" data-line="${hit.startLine}">
                <strong>${escapeHtml(hit.qualifiedName)}</strong> <span>depth ${hit.depth} · ${escapeHtml(hit.linkKind)}</span>
                <small>${escapeHtml(hit.sourceId.replace(/_[0-9a-f]{8}$/, ''))}: ${escapeHtml(hit.relPath)}:${hit.startLine}</small>
            </button></li>`).join('');
        element.innerHTML = hits.length === 0
            ? `${partial}<p class="rag-muted">${truncatedBy ? 'No dependents found before the limit.' : 'Nothing in the index depends on it.'}</p>`
            : `<p><strong>${hits.length} dependent(s)</strong></p>${partial}<ul class="rag-list">${items}</ul>`;
    }
}
