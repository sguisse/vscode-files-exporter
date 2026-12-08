import { bridge } from '../core/vscode.bridge.js';
import { escapeHtml } from '../core/dom-safe.js';
import { PopupModalUtils } from './popup-modal-utils.js';

const DIALOG_ID = 'notebook-simulation-modal-dialog';

const loadingHtml = (text) => `<div class="nb-sim-placeholder"><span class="codicon codicon-sync spin-anim"></span> ${escapeHtml(text)}</div>`;

const listHtml = (items, icon, emptyHtml) => items.length
    ? `<ul class="nb-sim-list">${items.map(name => `<li><span class="codicon ${icon}"></span><span class="nb-sim-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span></li>`).join('')}</ul>`
    : `<div class="nb-sim-placeholder">${emptyHtml}</div>`;

export const NotebookSimulationModalComponent = {
    open(notebookId) {
        this.close();
        const previouslyFocused = document.activeElement;
        const dialog = document.createElement('dialog');
        dialog.id = DIALOG_ID;
        dialog.className = 'vfe-modal nb-sim-modal';
        dialog.setAttribute('aria-labelledby', 'nb-sim-title');
        dialog.innerHTML = `
            <div class="nb-sim-header">
                <img src="assets/brands/gemini-notebook.svg" alt="" class="nb-sim-logo">
                <div>
                    <div id="nb-sim-title" class="nb-sim-title">Notebook Auto Sync — Simulation</div>
                    <div class="nb-sim-subtitle">Read-only preview · Notebook ID <code>${escapeHtml(notebookId || '—')}</code></div>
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
            <div id="nb-sim-footer-info" class="nb-sim-footer-info"></div>
            <div class="nb-sim-actions">
                <vscode-button id="btn-nb-sim-open" appearance="secondary" disabled>Open Notebook</vscode-button>
                <vscode-button id="btn-nb-sim-close" appearance="primary">Close</vscode-button>
            </div>
        `;

        document.body.appendChild(dialog);
        PopupModalUtils.makeResizable(dialog);

        const closePopup = () => {
            this.close();
            if (previouslyFocused && typeof previouslyFocused.focus === 'function') previouslyFocused.focus();
        };
        dialog.addEventListener('cancel', (e) => { e.preventDefault(); closePopup(); });
        dialog.querySelector('#btn-nb-sim-close')?.addEventListener('click', closePopup);
        dialog.querySelector('#btn-nb-sim-open')?.addEventListener('click', () => {
            if (dialog.dataset.notebookUrl) bridge.postMessage('openBrowserTab', { url: dialog.dataset.notebookUrl, openInVSCode: false });
        });

        dialog.showModal();
    },

    close() {
        const dialog = document.getElementById(DIALOG_ID);
        if (!dialog) return;
        if (dialog.open) dialog.close();
        dialog.remove();
    },

    handleResult(message) {
        const dialog = document.getElementById(DIALOG_ID);
        if (!dialog) return;
        const $ = (id) => dialog.querySelector(`#${id}`);
        const filesToPush = Array.isArray(message.filesToPush) ? message.filesToPush : null;
        const sourcesToDelete = Array.isArray(message.sourcesToDelete) ? message.sourcesToDelete : null;
        const pattern = message.filenameRoot ? `${message.filenameRoot}_*.txt` : '';

        if (filesToPush) {
            $('nb-sim-add-count').textContent = String(filesToPush.length);
            $('nb-sim-add-body').innerHTML = listHtml(filesToPush, 'codicon-file-add', 'The export produced no <code>.txt</code> file to upload.');
        }

        if (message.stage === 'notebook') {
            $('nb-sim-delete-body').innerHTML = loadingHtml('Reading notebook sources (complete the SSO login in Chrome if prompted)...');
        }

        if (sourcesToDelete) {
            $('nb-sim-delete-count').textContent = String(sourcesToDelete.length);
            $('nb-sim-delete-body').innerHTML = listHtml(
                sourcesToDelete,
                'codicon-remove',
                `<span class="codicon codicon-inbox"></span> Notebook is empty or has no source matching <code>${escapeHtml(pattern)}</code>.<br>Nothing will be deleted — files will simply be added.`
            );
        }

        if (message.notebookUrl) {
            dialog.dataset.notebookUrl = message.notebookUrl;
            $('btn-nb-sim-open')?.removeAttribute('disabled');
        }

        if (message.exportDir) {
            $('nb-sim-footer-info').innerHTML = `<span class="codicon codicon-folder"></span> ${escapeHtml(message.exportDir)}${pattern ? ` · pattern <code>${escapeHtml(pattern)}</code>` : ''}`;
        }

        if (message.error) {
            const banner = $('nb-sim-banner');
            banner.hidden = false;
            banner.innerHTML = `<span class="codicon codicon-error"></span> ${escapeHtml(message.error)}`;
            if (!filesToPush) {
                $('nb-sim-add-count').textContent = '–';
                $('nb-sim-add-body').innerHTML = '<div class="nb-sim-placeholder">Unavailable</div>';
            }
            $('nb-sim-delete-count').textContent = '–';
            $('nb-sim-delete-body').innerHTML = '<div class="nb-sim-placeholder">Unavailable</div>';
        }
    }
};
