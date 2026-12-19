import { state } from '../core/state.manager.js';
import { bridge } from '../core/vscode.bridge.js';
import { UIController } from '../core/ui.controller.js';
import { escapeHtml } from '../core/dom-safe.js';

export const SourcePathsManager = {
  getCurrentPaths() {
    return (document.getElementById('pathList')?.value || '')
      .split(/[\n,;]/)
      .map(p => p.trim())
      .filter(p => p);
  },

  saveActiveTextareaCursorIndex() {
    const textarea = document.getElementById('pathList');
    const hiddenInput = document.getElementById('hiddenPathListCursorIndex');
    if (!textarea || !hiddenInput) return;

    const nativeTextarea = textarea.shadowRoot?.querySelector('textarea') || textarea;
    const selectionStart = nativeTextarea.selectionStart || 0;
    const textContent = nativeTextarea.value || '';

    const textUpToCursor = textContent.substring(0, selectionStart);
    const lineIndex = textUpToCursor.split('\n').length;

    hiddenInput.value = lineIndex.toString();
  },

  copySourceFilesToClipboard() {
    const paths = SourcePathsManager.getCurrentPaths();
    bridge.postMessage('copySourceFilesToClipboard', { paths });
  },

  copySourceFilesAsYaml() {
    const paths = SourcePathsManager.getCurrentPaths();
    bridge.postMessage('copySourceFilesAsYaml', { paths });
  },

  clearPaths() {
    state.selectedPaths = [];
    const pathEl = document.getElementById('pathList');
    if (pathEl) pathEl.value = '';
    bridge.postMessage('clearPaths');
    this.updatePathCounts({ folders: 0, files: 0 });
    UIController.checkSyncStatus();
  },

  updatePathCounts(counts) {
    const el = document.getElementById('source-paths-counts');
    if (!el) return;
    const folders = Number(counts?.folders) || 0;
    const files = Number(counts?.files) || 0;
    const folderLabel = folders === 1 ? 'folder' : 'folders';
    const fileLabel = files === 1 ? 'file' : 'files';
    el.textContent = `(${folders} ${folderLabel} / ${files} ${fileLabel})`;
  },

  addOpenFiles() {
    const currentPaths = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p);
    bridge.postMessage('addOpenFiles', { currentPaths });
  },

  addGitDiffFiles() {
    const currentPaths = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p);
    bridge.postMessage('addGitDiffFiles', { currentPaths });
  },

  openPathAtCursor() {
    const { path: lineContent, lineNum } = SourcePathsManager.getPathAtCursor();
    bridge.postMessage('openPathAtCursor', { path: lineContent, lineNum });
  },

  revealPathAtCursor() {
    const { path: lineContent, lineNum } = SourcePathsManager.getPathAtCursor();
    bridge.postMessage('revealSourcePathAtCursor', { path: lineContent, lineNum });
  },

  getPathAtCursor() {
    const textarea = document.getElementById('pathList');
    const hiddenInput = document.getElementById('hiddenPathListCursorIndex');
    if (!textarea || !hiddenInput) return { path: '', lineNum: 1 };

    const text = textarea.value || '';
    const lines = text.split('\n');

    let savedLineIndex = parseInt(hiddenInput.value || '1', 10);
    if (isNaN(savedLineIndex) || savedLineIndex < 1) savedLineIndex = 1;
    if (savedLineIndex > lines.length) savedLineIndex = lines.length;

    const lineContent = (lines[savedLineIndex - 1] || '').trim();
    return { path: lineContent, lineNum: savedLineIndex };
  },

  sortPaths() {
    const textarea = document.getElementById('pathList');
    const button = document.getElementById('btn-sort-source-paths');
    if (!textarea || !button) return;

    const currentDir = button.getAttribute('data-dir');
    const nextDir = currentDir === 'asc' ? 'desc' : 'asc';
    const lines = textarea.value.split('\n').map(p => p.trim()).filter(Boolean);
    const direction = nextDir === 'asc' ? 1 : -1;
    lines.sort((a, b) =>
      direction * (a.localeCompare(b, undefined, { sensitivity: 'base' }) ||
        a.localeCompare(b))
    );

    textarea.value = lines.join('\n');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    textarea.dispatchEvent(new Event('change', { bubbles: true }));
    button.setAttribute('data-dir', nextDir);
    button.innerHTML = `<span class="codicon codicon-arrow-${nextDir === 'asc' ? 'up' : 'down'}"></span>`;
    button.setAttribute('data-tooltip', `Source Paths sorted ${nextDir.toUpperCase()} (case-insensitive)`);
    UIController.checkSyncStatus();
  },

  // Source paths are matched against exclusion rules using normalized absolute paths.
  refreshExcludedWarning() {
    const box = document.getElementById('pathExcludedWarning');
    if (!box) return;
    const splitLines = (value) => String(value || '').split(/[\n,;]/).map(s => s.trim()).filter(Boolean);
    const rootPath = String(state.defaultSettings?.src || state.osHome || '').replace(/\\/g, '/');
    const root = rootPath.replace(/\/+$/, '') || (rootPath.startsWith('/') ? '/' : '');
    const useGitignore = !!document.getElementById('useGitignore')?.checked;
    const rules = [
      ...splitLines(document.getElementById('excPaths')?.value).map(p => ({ pattern: p, origin: 'Exclude Paths' })),
      ...(useGitignore ? splitLines(document.getElementById('gitignoreExclusions')?.value).map(p => ({ pattern: p, origin: '.gitignore' })) : [])
    ].map(rule => {
      try { return { ...rule, regex: new RegExp(rule.pattern) }; } catch { return null; }
    }).filter(Boolean);

    const hits = [];
    for (const rawSource of splitLines(document.getElementById('pathList')?.value)) {
      let clean = rawSource.replace(/^['"]|['"]$/g, '').replace(/\\/g, '/');
      if (state.osHome && (clean === '~' || clean.startsWith('~/'))) {
        clean = state.osHome.replace(/\\/g, '/').replace(/\/+$/, '') + clean.slice(1);
      }
      const isAbs = clean.startsWith('/') || /^[a-zA-Z]:\//.test(clean);
      const path = isAbs || !root ? clean : `${root.replace(/\/$/, '')}/${clean}`;
      const parts = [];
      for (const part of path.split('/')) {
        if (part === '..') {
          if (parts.length && parts[parts.length - 1] !== '..' && !/^[a-zA-Z]:$/.test(parts[parts.length - 1])) parts.pop();
          else if (!isAbs && !root) parts.push(part);
        } else if (part && part !== '.') {
          parts.push(part);
        }
      }
      const normalizedPath = (path.startsWith('//') ? '//' : path.startsWith('/') ? '/' : '') + parts.join('/');
      const rule = rules.find(r => r.regex.test(normalizedPath) || r.regex.test(`${normalizedPath}/`));
      if (rule) hits.push({ source: rawSource, rule });
    }

    if (hits.length === 0) {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }
    box.hidden = false;
    box.innerHTML = `<div class="path-excluded-title"><span class="codicon codicon-warning"></span> ${hits.length} selected source(s) match an exclusion rule and will be excluded from the export. Source Paths only define search locations; filtering is strictly controlled by Include/Exclude rules.</div>`
      + hits.map(h => `<div class="path-excluded-item">• <code>${escapeHtml(h.source)}</code> — matches ${escapeHtml(h.rule.origin)}: <code>${escapeHtml(h.rule.pattern)}</code></div>`).join('');
  }
};