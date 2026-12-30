import { bridge } from '../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../js/core/dom-safe.js';

const byId = (id) => document.getElementById(id);
/** Actions that would start a second sync, or change sources under a running one. */
const BLOCKED_BY_SYNC = ['sync', 'analyze', 'addSource', 'rebuildSource', 'removeSource'];
const SYNC_POLL_MS = 2000;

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
    }

    init() {
        const root = byId('view-main-rag');
        if (!root) {
            return;
        }
        root.addEventListener('click', (event) => this.onClick(event));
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
        const target = event.target.closest('[data-rag-action], [data-rag-hit], [data-rag-open], [data-rag-impact], #btn-rag-search, #btn-rag-refresh, #btn-rag-copy-password');
        if (!target) {
            return;
        }
        if (target.id === 'btn-rag-search') {
            this.search();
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
        } else if (this.selected) {
            bridge.postMessage('ragImpact', { symbolId: this.selected.symbolId });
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
            byId('rag-search-meta').textContent = 'Searching…';
            bridge.postMessage('ragSearch', { query });
        }
    }

    open(data) {
        bridge.postMessage('ragOpen', { sourceId: data.sourceId, relPath: data.ragOpen, line: Number(data.line) });
    }

    notice(message, ok) {
        if (!ok && byId('rag-search-meta')?.textContent === 'Searching…') {
            byId('rag-search-meta').textContent = 'Search failed';
        }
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
            ragNotice: () => this.notice(message.message, message.ok),
            ragActionDone: () => this.finishAction(),
            ragSyncStatus: () => this.onSyncStatus(message.pid),
            ragSearchResults: () => this.renderResults(message),
            ragSnippetResult: () => this.renderSnippet(message),
            ragImpactResult: () => this.renderImpact(message),
            ragShowTab: () => this.show()
        };
        handlers[message.command]?.();
    }

    finishAction() {
        this.setBusy(false);
        if (byId('rag-notice')?.textContent === 'Working…') {
            this.notice('', true);
        }
    }

    renderState({ instance, index, syncPid, summaries }) {
        this.loaded = true;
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
        const sources = index.sources || [];
        if (sources.length === 0) {
            byId('rag-sources').innerHTML = '<p class="rag-muted">No source indexed. Start the instance, then Sync.</p>';
            return;
        }
        const rows = sources.map((source) => {
            const totals = sourceTotals(source);
            return `<tr>
                <td>${escapeHtml(source.rootPath)}<br><span class="rag-muted">${escapeHtml([source.kind, compiled(source)].filter(Boolean).join(' · '))}</span></td>
                <td>${totals.files}${totals.errors ? ` (${totals.errors} errors)` : ''}</td>
                <td>${escapeHtml(when(source.syncedAt))}</td>
                <td>${escapeHtml(drift(source))}</td>
                <td><vscode-button appearance="icon" class="icon-btn" data-rag-action="rebuildSource" data-source-id="${escapeAttr(source.sourceId)}" aria-label="Rebuild the index of ${escapeAttr(source.rootPath)}" title="Drop this source's index and read it again"><span class="codicon codicon-refresh"></span></vscode-button> <vscode-button appearance="icon" class="icon-btn" data-rag-action="removeSource" data-source-id="${escapeAttr(source.sourceId)}" aria-label="Remove the index of ${escapeAttr(source.rootPath)}" title="Remove this source's index"><span class="codicon codicon-trash"></span></vscode-button></td>
            </tr>`;
        }).join('');
        byId('rag-sources').innerHTML = `<table class="rag-table">
            <thead><tr><th>Source</th><th>Files</th><th>Last sync</th><th>Changes since</th><th>Actions</th></tr></thead>
            <tbody>${rows}</tbody></table>`;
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

    renderResults({ hits, ms }) {
        this.hits = hits;
        this.selected = null;
        byId('rag-search-meta').textContent = `${hits.length} result(s) in ${ms} ms`;
        byId('rag-detail').innerHTML = '<p class="rag-muted">Select a result to read its redacted source.</p>';
        byId('rag-results').innerHTML = hits.map((hit, position) => `
            <li><button type="button" class="rag-result" data-rag-hit="${position}" aria-pressed="false">
                <strong>${escapeHtml(hit.qualifiedName)}</strong> <span>${escapeHtml(hit.kind)}</span>
                <small>${escapeHtml(hit.sourceId.replace(/_[0-9a-f]{8}$/, ''))}: ${escapeHtml(hit.relPath)}:${hit.startLine}</small>
            </button></li>`).join('');
    }

    select(position) {
        this.selected = this.hits[position] || null;
        document.querySelectorAll('#rag-results [data-rag-hit]').forEach((button) => {
            button.setAttribute('aria-pressed', String(Number(button.dataset.ragHit) === position));
        });
        if (this.selected) {
            bridge.postMessage('ragSnippet', { sourceId: this.selected.sourceId, symbolId: this.selected.symbolId });
        }
    }

    renderSnippet({ symbolId, snippet }) {
        if (!this.selected || this.selected.symbolId !== symbolId) {
            return;
        }
        if (!snippet) {
            byId('rag-detail').innerHTML = '<p class="rag-muted">This symbol is no longer indexed. Search again.</p>';
            return;
        }
        byId('rag-detail').innerHTML = `
            <p><code>${escapeHtml(snippet.relPath)}:${snippet.startLine}-${snippet.endLine}</code></p>
            <div class="rag-actions">
                <vscode-button appearance="secondary" data-rag-open="${escapeAttr(snippet.relPath)}" data-source-id="${escapeAttr(snippet.sourceId)}" data-line="${snippet.startLine}">Open file</vscode-button>
                <vscode-button appearance="secondary" data-rag-impact>What depends on it</vscode-button>
            </div>
            <pre class="rag-code" tabindex="0" aria-label="Redacted source">${escapeHtml(snippet.content)}</pre>
            <div id="rag-impact" aria-live="polite"></div>`;
    }

    renderImpact({ symbolId, hits, truncatedBy }) {
        const element = byId('rag-impact');
        if (!element || this.selected?.symbolId !== symbolId) {
            return;
        }
        const partial = truncatedBy ? `<p class="rag-muted">Partial: stopped at the ${escapeHtml(truncatedBy)} limit.</p>` : '';
        const items = hits.map((hit) => `
            <li><button type="button" class="rag-result" data-rag-open="${escapeAttr(hit.relPath)}" data-source-id="${escapeAttr(hit.sourceId)}" data-line="${hit.startLine}">
                <strong>${escapeHtml(hit.qualifiedName)}</strong> <span>depth ${hit.depth} · ${escapeHtml(hit.linkKind)}</span>
                <small>${escapeHtml(hit.sourceId.replace(/_[0-9a-f]{8}$/, ''))}: ${escapeHtml(hit.relPath)}:${hit.startLine}</small>
            </button></li>`).join('');
        element.innerHTML = hits.length === 0
            ? '<p class="rag-muted">Nothing in the index depends on it.</p>'
            : `<p><strong>${hits.length} dependent(s)</strong></p>${partial}<ul class="rag-list">${items}</ul>`;
    }
}
