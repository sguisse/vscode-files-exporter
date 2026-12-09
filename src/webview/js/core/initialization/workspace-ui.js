import { bridge } from '../vscode.bridge.js';
import { state } from '../state.manager.js';

export function getHomeSaveDir() {
  const home = (state.osHome || '').replace(/[\\/]+$/, '');
  const sep = home.includes('\\') ? '\\' : '/';
  return home ? `${home}${sep}.exported-files${sep}save` : '~/.exported-files/save';
}

export function getWorkspaceDefaultDestDir() {
  return state.defaultSettings?.dest || '';
}

export function getWorkspaceName() {
  const wsRoot = String(state.defaultSettings?.src || '').trim().replace(/[\\/]+$/, '');
  if (wsRoot) {
    const parts = wsRoot.split(/[\\/]/).filter(Boolean);
    if (parts.length > 0) {
      return parts[parts.length - 1];
    }
  }
  return String(state.currentRepo || '').trim();
}

export function renderIconPreviewImage(previewEl, srcUrl) {
  previewEl.style.display = 'inline-flex';
  previewEl.innerHTML = '';

  if (!srcUrl) {
    previewEl.textContent = '❌';
    return;
  }

  const img = document.createElement('img');
  img.src = srcUrl;
  img.alt = 'icon preview';
  img.style.cssText = 'max-width: 32px; max-height: 32px; object-fit: contain; display: block;';
  img.onerror = () => {
    if (previewEl.contains(img)) {
      previewEl.textContent = '❌';
      window.forceGlobalSummariesUpdate?.();
    }
  };
  previewEl.appendChild(img);
}

export function updateBaseFilenameIconPreview(rawValue) {
  const previewEl = document.getElementById('baseFilenameIconPreview');
  if (!previewEl) return;

  const val = String(rawValue ?? '').trim();
  const isEmojiOnly = val !== '' && /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*$/u.test(val);

  if (!val || isEmojiOnly) {
    previewEl.style.display = 'none';
    previewEl.innerHTML = '';
    return;
  }

  if (/^(https?:\/\/|data:image\/)/i.test(val)) {
    renderIconPreviewImage(previewEl, val);
  } else if (/^file:\/\//i.test(val) || val.startsWith('/') || val.startsWith('~/') || /^[a-zA-Z]:[\\/]/.test(val)) {
    previewEl.style.display = 'none';
    previewEl.innerHTML = '';
    bridge.postMessage('resolveIconPreview', { rawIcon: val });
  } else {
    previewEl.style.display = 'inline-flex';
    previewEl.textContent = '❌';
  }
}

export function handleIconPreviewResolved(message) {
  const currentVal = (document.getElementById('baseFilenameIcon')?.value || '').trim();
  if (currentVal !== String(message.rawIcon || '').trim()) return;

  const previewEl = document.getElementById('baseFilenameIconPreview');
  if (!previewEl) return;

  renderIconPreviewImage(previewEl, message.resolvedSrc || '');
  window.forceGlobalSummariesUpdate?.();
}

export function updateScopeToggleButton(btn, scope) {
  if (!btn) return;
  btn.setAttribute('data-scope', scope);
  if (scope === 'home') {
    btn.innerHTML = '<span class="codicon codicon-folder-library"></span>';
    btn.setAttribute('data-tooltip', 'Currently pointing to USER_HOME/.exported-files/save — click to switch to Workspace export folder');
  } else {
    btn.innerHTML = '<span class="codicon codicon-home"></span>';
    btn.setAttribute('data-tooltip', 'Currently pointing to Workspace export folder — click to switch to USER_HOME/.exported-files/save');
  }
}

export function renderWorkspaceToggles(toggles) {
  const refreshIcon = document.querySelector('#btn-refresh-workspace-toggles .codicon');
  if (refreshIcon) {
    refreshIcon.classList.remove('spin-anim');
  }

  const container = document.getElementById('workspace-toggles-container');
  if (!container) return;
  container.innerHTML = '';

  const list = Array.isArray(toggles) ? toggles : [];
  list.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `workspace-toggle-btn ${item.isActive ? 'active' : ''}`;
    const pct = typeof item.correspondencePercent === 'number' ? item.correspondencePercent : 0;
    const existing = typeof item.existingFiles === 'number' ? item.existingFiles : 0;
    const total = typeof item.totalFiles === 'number' ? item.totalFiles : 0;
    const statusText = item.isActive
      ? 'Active in workspace (>= 80%) — click to remove files'
      : 'Not active in workspace (< 80%) — click to unarchive files';
    btn.setAttribute(
      'data-tooltip',
      `<strong>${item.name}</strong><br/>${statusText}<br/>Workspace match: <strong>${pct}%</strong> (${existing}/${total} files)`
    );

    const rawIcon = (item.icon || '').trim();
    if (/^(https?:\/\/|data:image\/)/i.test(rawIcon)) {
      const img = document.createElement('img');
      img.src = rawIcon;
      img.alt = item.name;
      img.style.maxWidth = '32px';
      img.style.maxHeight = '32px';
      img.style.objectFit = 'contain';
      btn.appendChild(img);
    } else {
      btn.textContent = rawIcon || '📦';
    }

    btn.addEventListener('click', () => {
      btn.disabled = true;
      bridge.postMessage('toggleWorkspaceConfig', {
        reportPath: item.reportPath,
        enable: !item.isActive
      });
    });

    container.appendChild(btn);
  });
}
