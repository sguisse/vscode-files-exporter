import { bridge } from '../core/vscode.bridge.js';
import { state } from '../core/state.manager.js';
import { UIController } from '../core/ui.controller.js';
import { escapeHtml } from '../core/dom-safe.js';
import { PopupModalUtils } from './popup-modal-utils.js';

const DIALOG_ID = 'notebook-simulation-modal-dialog';
const RUN_IDLE_HTML = '<span class="codicon codicon-play" style="font-size: 16px;"></span><div style="display: flex; flex-direction: column; align-items: center; gap: 2px;"><span>RUN</span><span>EXPORT</span></div>';
const RUN_BUSY_HTML = '<span class="codicon codicon-sync spin-anim" style="font-size: 16px;"></span><div style="display: flex; flex-direction: column; align-items: center; gap: 2px;"><span>EXPORTING...</span></div>';

// Global tooltip lives in <body>, which sits below the open dialog's top layer; it is moved into the dialog while it is open.
let tooltipEl = null;
let running = false;
let simulationDone = false;
let currentPattern = '';
let progress = { total: 0, done: 0 };

const el = (id) => document.getElementById(DIALOG_ID)?.querySelector(`#${id}`) ?? null;
const loadingHtml = (text) => `<div class="nb-sim-placeholder"><span class="codicon codicon-sync spin-anim"></span> ${escapeHtml(text)}</div>`;

const itemHtml = (name, kind) => {
    const icon = kind === 'delete' ? 'codicon-remove' : 'codicon-file-add';
    return `<li class="nb-sim-item" data-name="${escapeHtml(name)}"><span class="nb-sim-icon codicon ${icon}"></span><span class="nb-sim-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span></li>`;
};

function renderList(bodyId, countId, names, kind, emptyHtml) {
    el(countId).textContent = String(names.length);
    el(bodyId).innerHTML = names.length
        ? `<ul class="nb-sim-list">${names.map(name => itemHtml(name, kind)).join('')}</ul>`
        : `<div class="nb-sim-placeholder">${emptyHtml}</div>`;
}

function markItem(bodyId, name, stateClass, iconClass) {
    const li = [...(el(bodyId)?.querySelectorAll('li.nb-sim-item') ?? [])].find(item => item.dataset.name === name);
    if (!li) return;
    li.classList.add(stateClass);
    li.querySelector('.nb-sim-icon').className = `nb-sim-icon codicon ${iconClass}`;
}

function emptyDeleteHtml() {
    return `<span class="codicon codicon-inbox"></span> Notebook is empty or has no source matching <code>${escapeHtml(currentPattern)}</code>.<br>Nothing will be deleted — files will simply be added.`;
}

function updateProgress() {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    el('nb-sim-progress-bar').style.width = `${pct}%`;
    el('nb-sim-progress-text').textContent = `${progress.done} / ${progress.total} file(s) processed`;
}

function setStatus(text) {
    const status = el('nb-sim-status');
    if (status) status.innerHTML = linkifyMessage(text);
}

function refreshButtons() {
    const runBtn = el('btn-nb-sim-run');
    const hasUrl = !!document.getElementById(DIALOG_ID)?.dataset.notebookUrl;
    runBtn.disabled = running || !simulationDone;
    runBtn.innerHTML = running ? RUN_BUSY_HTML : RUN_IDLE_HTML;
    el('btn-nb-sim-stop').style.display = running ? '' : 'none';
    el('btn-nb-sim-close').disabled = running;
    el('btn-nb-sim-open').disabled = running || !hasUrl;
}

function setRunning(on) {
    running = on;
    refreshButtons();
}

// Turns the "(page screenshot: <path>)" suffix of an error into a link that opens the image in VS Code.
function linkifyMessage(text) {
    const match = String(text).match(/\(page screenshot: (.+)\)\s*$/);
    if (!match) return escapeHtml(text);
    const filePath = match[1];
    return `${escapeHtml(text.slice(0, match.index))}(page screenshot: <a href="#" class="nb-sim-link" data-path="${escapeHtml(filePath)}">${escapeHtml(filePath)}</a>)`;
}

function showBanner(message) {
    const banner = el('nb-sim-banner');
    banner.hidden = false;
    banner.innerHTML = `<span class="codicon codicon-error"></span> ${linkifyMessage(message)}`;
}

// makeResizable sets position: relative; switch to fixed coordinates so the header can move the popup.
function makeDraggable(dialog, handle) {
    let offset = null;
    handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const rect = dialog.getBoundingClientRect();
        dialog.style.position = 'fixed';
        dialog.style.margin = '0';
        dialog.style.left = `${rect.left}px`;
        dialog.style.top = `${rect.top}px`;
        offset = { x: e.clientX - rect.left, y: e.clientY - rect.top };
        handle.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
        if (!offset) return;
        const maxLeft = Math.max(0, window.innerWidth - dialog.offsetWidth);
        const maxTop = Math.max(0, window.innerHeight - dialog.offsetHeight);
        dialog.style.left = `${Math.min(Math.max(0, e.clientX - offset.x), maxLeft)}px`;
        dialog.style.top = `${Math.min(Math.max(0, e.clientY - offset.y), maxTop)}px`;
    });
    const endDrag = () => { offset = null; };
    handle.addEventListener('pointerup', endDrag);
    handle.addEventListener('pointercancel', endDrag);
}

function restoreTooltip() {
    if (tooltipEl && !document.body.contains(tooltipEl)) {
        tooltipEl.style.display = 'none';
        document.body.appendChild(tooltipEl);
    }
    tooltipEl = null;
}

export const NotebookSimulationModalComponent = {
    open(notebookId, options = {}) {
        this.close();
        running = false;
        simulationDone = false;
        progress = { total: 0, done: 0 };
        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.id = DIALOG_ID;
        dialog.className = 'vfe-modal nb-sim-modal';
        dialog.setAttribute('aria-labelledby', 'nb-sim-title');
        dialog.innerHTML = `
            <div class="nb-sim-header">
                <img src="assets/brands/gemini-notebook.svg" alt="" class="nb-sim-logo">
                <div>
                    <div id="nb-sim-title" class="nb-sim-title">Notebook Auto Sync${options.live ? '' : ' — Simulation'}</div>
                    <div class="nb-sim-subtitle">${options.live ? 'Headless live sync' : 'Read-only preview'} · Notebook ID <code>${escapeHtml(notebookId || '—')}</code></div>
                </div>
            </div>
            <div id="nb-sim-banner" class="nb-sim-banner" role="status" hidden></div>
            <div class="nb-sim-columns">
                <section class="nb-sim-panel nb-sim-panel-delete">
                    <header><span class="codicon codicon-trash"></span> Deleted from Notebook <span id="nb-sim-delete-count" class="nb-sim-badge">…</span></header>
                    <div id="nb-sim-delete-body" class="nb-sim-body">${loadingHtml('Waiting for export to finish...')}</div>
                </section>
                <div class="nb-sim-arrow codicon codicon-arrow-right" aria-hidden="true"></div>
                <section class="nb-sim-panel nb-sim-panel-add">
                    <header><span class="codicon codicon-cloud-upload"></span> Replaced with these files <span id="nb-sim-add-count" class="nb-sim-badge">…</span></header>
                    <div id="nb-sim-add-body" class="nb-sim-body">${loadingHtml('Running export...')}</div>
                </section>
            </div>
            <div class="nb-sim-progress-wrap">
                <div class="nb-sim-progress"><div id="nb-sim-progress-bar" class="nb-sim-progress-bar"></div></div>
                <div id="nb-sim-progress-text" class="nb-sim-progress-text">0 / 0 file(s) processed</div>
            </div>
            <div id="nb-sim-status" class="nb-sim-status" role="status"></div>
            <div id="nb-sim-footer-info" class="nb-sim-footer-info"></div>
            <div class="nb-sim-actions">
                <vscode-button id="btn-nb-sim-open" class="nb-sim-btn" appearance="secondary" disabled>Open Notebook</vscode-button>
                <button id="btn-nb-sim-run" class="btn-run-custom nb-sim-run" disabled data-tooltip="Run the export and replace the notebook sources (Auto Sync), with live progress here">${RUN_IDLE_HTML}</button>
                <button id="btn-nb-sim-stop" class="btn-run-custom nb-sim-stop" style="display: none;" data-tooltip="Stop the export and the notebook sync"><span class="codicon codicon-debug-stop"></span> STOP</button>
                <vscode-button id="btn-nb-sim-close" class="nb-sim-btn" appearance="primary">Close</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);
        makeDraggable(dialog, dialog.querySelector('.nb-sim-header'));

        dialog.addEventListener('click', (e) => {
            const link = e.target.closest('.nb-sim-link');
            if (!link) return;
            e.preventDefault();
            bridge.postMessage('openLocalFile', { path: link.dataset.path });
        });

        tooltipEl = document.getElementById('global-cursor-tooltip');
        if (tooltipEl) dialog.appendChild(tooltipEl);

        const closePopup = () => {
            this.close();
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
        };
        dialog.addEventListener('cancel', (e) => {
            e.preventDefault();
            if (!running) closePopup();
        });
        dialog.querySelector('#btn-nb-sim-close')?.addEventListener('click', () => { if (!running) closePopup(); });
        dialog.querySelector('#btn-nb-sim-open')?.addEventListener('click', () => {
            if (dialog.dataset.notebookUrl) bridge.postMessage('openBrowserTab', { url: dialog.dataset.notebookUrl, openInVSCode: false });
        });
        dialog.querySelector('#btn-nb-sim-run')?.addEventListener('click', () => {
            if (running || !simulationDone) return;
            setRunning(true);
            setStatus('Starting export...');
            progress = { total: 0, done: 0 };
            updateProgress();
            bridge.postMessage('runExportWithNotebookSync', {
                currentHistoryId: state.currentSelectedId,
                data: UIController.getExportFormData()
            });
        });
        dialog.querySelector('#btn-nb-sim-stop')?.addEventListener('click', () => {
            setStatus('Stopping...');
            bridge.postMessage('stopNotebookSync');
        });

        updateProgress();
        refreshButtons();
        dialog.showModal();
        if (options.live && options.data) {
            setRunning(true);
            setStatus('Starting export...');
            progress = { total: 0, done: 0 };
            updateProgress();
            bridge.postMessage('runExportWithNotebookSync', {
                currentHistoryId: state.currentSelectedId,
                data: options.data
            });
        }
    },

    close() {
        const dialog = document.getElementById(DIALOG_ID);
        if (dialog) {
            if (dialog.open) dialog.close();
            dialog.remove();
        }
        restoreTooltip();
    },

    handleResult(message) {
        const dialog = document.getElementById(DIALOG_ID);
        if (!dialog) return;
        const filesToPush = Array.isArray(message.filesToPush) ? message.filesToPush : null;
        const sourcesToDelete = Array.isArray(message.sourcesToDelete) ? message.sourcesToDelete : null;
        if (message.filenameRoot) currentPattern = `${message.filenameRoot}_*.txt`;

        if (filesToPush) {
            renderList('nb-sim-add-body', 'nb-sim-add-count', filesToPush, 'add', 'The export produced no <code>.txt</code> file to upload.');
        }
        if (message.stage === 'notebook') {
            el('nb-sim-delete-body').innerHTML = loadingHtml('Reading notebook sources (complete the SSO login in Chrome if prompted)...');
        }
        if (sourcesToDelete) {
            renderList('nb-sim-delete-body', 'nb-sim-delete-count', sourcesToDelete, 'delete', emptyDeleteHtml());
        }
        if (filesToPush && sourcesToDelete) {
            progress = { total: filesToPush.length + sourcesToDelete.length, done: 0 };
            updateProgress();
        }
        if (message.exportDir) {
            el('nb-sim-footer-info').innerHTML = `<div><span class="codicon codicon-folder"></span><span>${escapeHtml(message.exportDir)}</span></div>${currentPattern ? `<div><span class="codicon codicon-filter"></span><span>Pattern <code>${escapeHtml(currentPattern)}</code></span></div>` : ''}`;
        }
        if (message.notebookUrl) {
            dialog.dataset.notebookUrl = message.notebookUrl;
        }
        if (message.error) {
            showBanner(message.error);
            if (!filesToPush) {
                el('nb-sim-add-count').textContent = '–';
                el('nb-sim-add-body').innerHTML = '<div class="nb-sim-placeholder">Unavailable</div>';
            }
            el('nb-sim-delete-count').textContent = '–';
            el('nb-sim-delete-body').innerHTML = '<div class="nb-sim-placeholder">Unavailable</div>';
        }
        if (message.stage === 'done' || message.error) {
            simulationDone = true;
        }
        refreshButtons();
    },

    handleSyncEvent(event) {
        if (!document.getElementById(DIALOG_ID)) return;
        switch (event.type) {
            case 'status':
                setStatus(event.text);
                break;
            case 'plan':
                renderList('nb-sim-delete-body', 'nb-sim-delete-count', event.remove || [], 'delete', emptyDeleteHtml());
                renderList('nb-sim-add-body', 'nb-sim-add-count', event.upload || [], 'add', 'No file to upload.');
                progress = { total: (event.remove || []).length + (event.upload || []).length, done: 0 };
                updateProgress();
                setStatus(`Replacing ${(event.remove || []).length} source(s) with ${(event.upload || []).length} file(s)...`);
                break;
            case 'removed':
                markItem('nb-sim-delete-body', event.name, 'is-removed', 'codicon-close');
                progress.done++;
                updateProgress();
                setStatus(`Removed "${event.name}".`);
                break;
            case 'uploaded':
                markItem('nb-sim-add-body', event.name, 'is-uploaded', 'codicon-check');
                progress.done++;
                updateProgress();
                setStatus(`Uploaded "${event.name}".`);
                break;
            case 'done':
                setRunning(false);
                setStatus(`Sync completed: ${event.removed} removed, ${event.added} uploaded. Report: ${event.reportPath}`);
                break;
            case 'stopped':
                setRunning(false);
                setStatus(event.message || 'Stopped.');
                break;
            case 'error':
                setRunning(false);
                showBanner(event.message);
                setStatus('Sync failed.');
                break;
        }
    }
};
