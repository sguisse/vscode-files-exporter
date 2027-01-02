import { bridge } from '../core/vscode.bridge.js';
import { state } from '../core/state.manager.js';
import { UIController } from '../core/ui.controller.js';
import { escapeHtml } from '../core/dom-safe.js';
import { PopupModalUtils } from './popup-modal-utils.js';

const DIALOG_ID = 'notebook-sync-modal-dialog';
const RUN_IDLE_HTML = '<span class="codicon codicon-play" style="font-size: 16px;"></span><div style="display: flex; flex-direction: column; align-items: center; gap: 2px;"><span>RUN</span><span>EXPORT</span></div>';
const RUN_BUSY_HTML = '<span class="codicon codicon-sync spin-anim" style="font-size: 16px;"></span><div style="display: flex; flex-direction: column; align-items: center; gap: 2px;"><span>EXPORTING...</span></div>';

// Global tooltip lives in <body>, which sits below the open dialog's top layer; it is moved into the dialog while it is open.
let tooltipEl = null;
let running = false;
let stopping = false;
let previewDone = false;
let currentPattern = '';
const emptyProgress = () => ({ removeTotal: 0, removeDone: 0, addTotal: 0, addDone: 0 });
let progress = emptyProgress();
let startedAt = 0;
let endedAt = 0;
let timer;

const el = (id) => document.getElementById(DIALOG_ID)?.querySelector(`#${id}`) ?? null;
const loadingHtml = (text) => `<div class="nb-sync-placeholder"><span class="codicon codicon-sync spin-anim"></span> ${escapeHtml(text)}</div>`;

const itemHtml = (name, kind) => {
    const icon = kind === 'delete' ? 'codicon-remove' : 'codicon-file-add';
    return `<li class="nb-sync-item" data-name="${escapeHtml(name)}"><span class="nb-sync-icon codicon ${icon}"></span><span class="nb-sync-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span></li>`;
};

function renderList(bodyId, countId, names, kind, emptyHtml) {
    el(countId).textContent = String(names.length);
    el(bodyId).innerHTML = names.length
        ? `<ul class="nb-sync-list">${names.map(name => itemHtml(name, kind)).join('')}</ul>`
        : `<div class="nb-sync-placeholder">${emptyHtml}</div>`;
}

function markItem(bodyId, name, stateClass, iconClass) {
    const li = [...(el(bodyId)?.querySelectorAll('li.nb-sync-item') ?? [])].find(item => item.dataset.name === name);
    if (!li) return;
    li.classList.add(stateClass);
    li.querySelector('.nb-sync-icon').className = `nb-sync-icon codicon ${iconClass}`;
}

function emptyDeleteHtml() {
    return `<span class="codicon codicon-inbox"></span> Notebook is empty or has no source matching <code>${escapeHtml(currentPattern)}</code>.<br>Nothing will be deleted — files will simply be added.`;
}

function updateProgress() {
    const { removeTotal, removeDone, addTotal, addDone } = progress;
    const width = (done) => `${removeTotal + addTotal ? (done / (removeTotal + addTotal)) * 100 : 0}%`;
    const elapsed = new Date((endedAt || Date.now()) - startedAt).toISOString().slice(14, 19);
    el('nb-sync-progress-remove').style.width = width(removeDone);
    el('nb-sync-progress-add').style.width = width(addDone);
    el('nb-sync-progress-text').innerHTML = `<span class="nb-sync-count-remove">${removeDone} / ${removeTotal} files removal processed</span> | <span class="nb-sync-count-add">${addDone} / ${addTotal} files to Add/Replace to process</span> | time elapsed ${elapsed}`;
}

function startTimer() {
    clearInterval(timer);
    startedAt = Date.now();
    endedAt = 0;
    timer = setInterval(updateProgress, 1000);
}

function stopTimer() {
    clearInterval(timer);
    endedAt = Date.now();
    updateProgress();
}

function setStatus(text) {
    const status = el('nb-sync-status');
    if (status) status.innerHTML = linkifyMessage(text);
}

function refreshButtons() {
    const runBtn = el('btn-nb-sync-run');
    const hasUrl = !!document.getElementById(DIALOG_ID)?.dataset.notebookUrl;
    runBtn.disabled = running || !previewDone;
    runBtn.innerHTML = running ? RUN_BUSY_HTML : RUN_IDLE_HTML;
    const stopBtn = el('btn-nb-sync-stop');
    stopBtn.style.display = running ? '' : 'none';
    stopBtn.disabled = stopping;
    el('nb-sync-stop-label').textContent = stopping ? 'STOPPING...' : 'STOP';
    el('btn-nb-sync-close').disabled = running;
    el('btn-nb-sync-open').disabled = running || !hasUrl;
}

function setRunning(on) {
    running = on;
    if (!on) stopping = false;
    refreshButtons();
    if (on) startTimer();
    else stopTimer();
}

// Turns the "(page screenshot: <path>)" suffix of an error into a link that opens the image in VS Code.
function linkifyMessage(text) {
    const match = String(text).match(/\(page screenshot: (.+)\)\s*$/);
    if (!match) return escapeHtml(text);
    const filePath = match[1];
    return `${escapeHtml(text.slice(0, match.index))}(page screenshot: <a href="#" class="nb-sync-link" data-path="${escapeHtml(filePath)}">${escapeHtml(filePath)}</a>)`;
}

function showBanner(message) {
    const banner = el('nb-sync-banner');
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

export const NotebookSyncModalComponent = {
    open(notebookId, options = {}) {
        if (running) return false;
        this.close();
        running = true;
        stopping = false;
        previewDone = false;
        progress = emptyProgress();
        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.id = DIALOG_ID;
        dialog.className = 'vfe-modal nb-sync-modal';
        dialog.setAttribute('aria-labelledby', 'nb-sync-title');
        dialog.innerHTML = `
            <div class="nb-sync-header">
                <img src="../../assets/brands/gemini-notebook.svg" alt="" class="nb-sync-logo">
                <div>
                    <div id="nb-sync-title" class="nb-sync-title">Notebook Auto Sync${options.live ? '' : ' — Interactive'}</div>
                    <div class="nb-sync-subtitle">${options.live ? 'Headless live sync' : 'Read-only preview'} · Notebook ID <code>${escapeHtml(notebookId || '—')}</code></div>
                </div>
            </div>
            <div id="nb-sync-banner" class="nb-sync-banner" role="status" hidden></div>
            <div class="nb-sync-columns">
                <section class="nb-sync-panel nb-sync-panel-delete">
                    <header><span class="codicon codicon-trash"></span> Deleted from Notebook <span id="nb-sync-delete-count" class="nb-sync-badge">…</span></header>
                    <div id="nb-sync-delete-body" class="nb-sync-body">${loadingHtml('Waiting for export to finish...')}</div>
                </section>
                <div class="nb-sync-arrow codicon codicon-arrow-right" aria-hidden="true"></div>
                <section class="nb-sync-panel nb-sync-panel-add">
                    <header><span class="codicon codicon-cloud-upload"></span> Replaced with these files <span id="nb-sync-add-count" class="nb-sync-badge">…</span></header>
                    <div id="nb-sync-add-body" class="nb-sync-body">${loadingHtml('Running export...')}</div>
                </section>
            </div>
            <div class="nb-sync-progress-wrap">
                <div class="nb-sync-progress"><div id="nb-sync-progress-remove" class="nb-sync-progress-remove"></div><div id="nb-sync-progress-add" class="nb-sync-progress-add"></div></div>
                <div id="nb-sync-progress-text" class="nb-sync-progress-text"></div>
            </div>
            <div id="nb-sync-status" class="nb-sync-status" role="status"></div>
            <div id="nb-sync-footer-info" class="nb-sync-footer-info"></div>
            <div class="nb-sync-actions">
                <vscode-button id="btn-nb-sync-open" class="nb-sync-btn" appearance="secondary" disabled>Open Notebook</vscode-button>
                <vscode-button id="btn-nb-sync-clear-chrome" class="nb-sync-btn" appearance="secondary" title="Find and stop an automated Chrome session using the Notebook profile">Clear Chrome Session</vscode-button>
                <button id="btn-nb-sync-run" class="btn-run-custom nb-sync-run" disabled data-tooltip="Run the export and replace the notebook sources (Auto Sync), with live progress here">${RUN_IDLE_HTML}</button>
                <button id="btn-nb-sync-stop" class="btn-run-custom nb-sync-stop" style="display: none;" data-tooltip="Stop the export and the notebook sync; a sync may be partially applied"><span class="codicon codicon-debug-stop"></span> <span id="nb-sync-stop-label">STOP</span></button>
                <vscode-button id="btn-nb-sync-close" class="nb-sync-btn" appearance="primary" disabled>Close</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);
        makeDraggable(dialog, dialog.querySelector('.nb-sync-header'));

        dialog.addEventListener('click', (e) => {
            const link = e.target.closest('.nb-sync-link');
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
        dialog.querySelector('#btn-nb-sync-close')?.addEventListener('click', () => { if (!running) closePopup(); });
        dialog.querySelector('#btn-nb-sync-open')?.addEventListener('click', () => {
            if (dialog.dataset.notebookUrl) bridge.postMessage('openBrowserTab', { url: dialog.dataset.notebookUrl, openInVSCode: false });
        });
        dialog.querySelector('#btn-nb-sync-clear-chrome')?.addEventListener('click', () => {
            const button = el('btn-nb-sync-clear-chrome');
            if (button.disabled) return;
            button.disabled = true;
            bridge.postMessage('clearNotebookChromeSession');
        });
        dialog.querySelector('#btn-nb-sync-run')?.addEventListener('click', () => {
            if (running || !previewDone) return;
            progress = emptyProgress();
            setRunning(true);
            setStatus('Starting export...');
            updateProgress();
            bridge.postMessage('runExportWithNotebookSync', {
                currentHistoryId: state.currentSelectedId,
                data: UIController.getExportFormData()
            });
        });
        dialog.querySelector('#btn-nb-sync-stop')?.addEventListener('click', () => {
            if (!running || stopping) return;
            stopping = true;
            refreshButtons();
            setStatus('Stopping...');
            bridge.postMessage('stopNotebookSync');
        });

        startTimer();
        updateProgress();
        refreshButtons();
        dialog.showModal();
        if (options.live && options.data) {
            setStatus('Starting export...');
            bridge.postMessage('runExportWithNotebookSync', {
                currentHistoryId: state.currentSelectedId,
                data: options.data
            });
        }
        return true;
    },

    close() {
        if (running) return;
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
            renderList('nb-sync-add-body', 'nb-sync-add-count', filesToPush, 'add', 'The export produced no <code>.txt</code> file to upload.');
        }
        if (message.stage === 'notebook') {
            el('nb-sync-delete-body').innerHTML = loadingHtml('Reading notebook sources (complete the SSO login in Chrome if prompted)...');
        }
        if (sourcesToDelete) {
            renderList('nb-sync-delete-body', 'nb-sync-delete-count', sourcesToDelete, 'delete', emptyDeleteHtml());
        }
        if (filesToPush && sourcesToDelete) {
            progress = { ...emptyProgress(), removeTotal: sourcesToDelete.length, addTotal: filesToPush.length };
            updateProgress();
        }
        if (message.exportDir) {
            el('nb-sync-footer-info').innerHTML = `<div><span class="codicon codicon-folder"></span><span>${escapeHtml(message.exportDir)}</span></div>${currentPattern ? `<div><span class="codicon codicon-filter"></span><span>Pattern <code>${escapeHtml(currentPattern)}</code></span></div>` : ''}`;
        }
        if (message.notebookUrl) {
            dialog.dataset.notebookUrl = message.notebookUrl;
        }
        if (message.error) {
            showBanner(message.error);
            if (!filesToPush) {
                el('nb-sync-add-count').textContent = '–';
                el('nb-sync-add-body').innerHTML = '<div class="nb-sync-placeholder">Unavailable</div>';
            }
            el('nb-sync-delete-count').textContent = '–';
            el('nb-sync-delete-body').innerHTML = '<div class="nb-sync-placeholder">Unavailable</div>';
        }
        if (message.stage === 'done' || message.stage === 'stopped' || message.error) {
            previewDone = message.stage === 'done';
            if (message.stage === 'stopped') setStatus('Stopped by user.');
        }
        refreshButtons();
    },

    handleChromeSessionCheckFinished() {
        const button = el('btn-nb-sync-clear-chrome');
        if (button) button.disabled = false;
    },

    handleSyncEvent(event) {
        if (!document.getElementById(DIALOG_ID)) return;
        if (stopping && !['done', 'stopped', 'error', 'finished'].includes(event.type)) return;
        switch (event.type) {
            case 'status':
                setStatus(event.text);
                break;
            case 'plan':
                renderList('nb-sync-delete-body', 'nb-sync-delete-count', event.remove || [], 'delete', emptyDeleteHtml());
                renderList('nb-sync-add-body', 'nb-sync-add-count', event.upload || [], 'add', 'No file to upload.');
                progress = { ...emptyProgress(), removeTotal: (event.remove || []).length, addTotal: (event.upload || []).length };
                updateProgress();
                setStatus(`Replacing ${(event.remove || []).length} source(s) with ${(event.upload || []).length} file(s)...`);
                break;
            case 'removed':
                markItem('nb-sync-delete-body', event.name, 'is-removed', 'codicon-close');
                progress.removeDone++;
                updateProgress();
                setStatus(`Removed "${event.name}".`);
                break;
            case 'uploaded':
                markItem('nb-sync-add-body', event.name, 'is-uploaded', 'codicon-check');
                progress.addDone++;
                updateProgress();
                setStatus(`Uploaded "${event.name}".`);
                break;
            case 'done':
                setStatus(`Sync completed: ${event.removed} removed, ${event.added} uploaded. Report: ${event.reportPath}`);
                break;
            case 'stopped':
                setStatus(event.message || 'Stopped.');
                break;
            case 'error':
                showBanner(event.message);
                setStatus('Sync failed.');
                break;
            case 'finished':
                setRunning(false);
                break;
        }
    }
};
