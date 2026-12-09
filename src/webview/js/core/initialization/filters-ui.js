import { bridge } from '../vscode.bridge.js';
import { UIController } from '../ui.controller.js';
import { FiltersManager } from '../../services/filters-manager.js';
import { FiltersSimulator } from '../../services/filters-simulator.js';

export function setupFilterSimulator() {
  const filterSimulatorInput = document.getElementById('filters-simulator-input');
  if (!filterSimulatorInput) return;
  filterSimulatorInput.addEventListener('input', (e) => {
    FiltersSimulator.updateEmoji(e.target.value);
  });
  filterSimulatorInput.addEventListener('blur', (e) => {
    FiltersSimulator.updateEmoji(e.target.value);
  });
}

export function syncGitignoreBoxVisibility() {
  const useGitignoreCb = document.getElementById('useGitignore');
  const container = document.getElementById('gitignore-exclusions-container');
  if (!useGitignoreCb || !container) return;

  const isEnabled = !!useGitignoreCb.checked;
  container.style.display = isEnabled ? 'block' : 'none';

  if (isEnabled) {
    const currentPaths = (document.getElementById('pathList')?.value || '')
      .split(/[\n,;]/)
      .map(p => p.trim())
      .filter(Boolean);
    bridge.postMessage('loadGitignorePatterns', { paths: currentPaths });
  } else {
    const giArea = document.getElementById('gitignoreExclusions');
    if (giArea) giArea.value = '';
  }
}

export function setupTextAreaSync() {
  const textAreas = [
    document.getElementById('incPaths'),
    document.getElementById('incExts'),
    document.getElementById('excPaths'),
    document.getElementById('excExts'),
    document.getElementById('gitignoreExclusions')
  ].filter(Boolean);

  let isSynchronizing = false;

  const synchronizeHeights = (targetHeight) => {
    if (isSynchronizing) return;
    isSynchronizing = true;

    let maxHeight = targetHeight;

    if (!maxHeight) {
      const heights = textAreas.map(ta => {
        const inner = ta.shadowRoot?.querySelector('textarea');
        return inner ? inner.offsetHeight : ta.offsetHeight;
      });
      maxHeight = Math.max(...heights);
    }

    textAreas.forEach(ta => {
      ta.style.height = `${maxHeight}px`;
      const inner = ta.shadowRoot?.querySelector('textarea');
      if (inner) {
        inner.style.height = '100%';
      }
    });

    isSynchronizing = false;
  };

  if (typeof ResizeObserver !== 'undefined' && textAreas.length > 0) {
    const observer = new ResizeObserver((entries) => {
      if (isSynchronizing) return;

      let highest = 0;
      for (const entry of entries) {
        const height = entry.borderBoxSize?.[0]?.blockSize || entry.target.offsetHeight;
        if (height > highest) {
          highest = height;
        }
      }

      if (highest > 0) {
        synchronizeHeights(highest);
      }
    });

    textAreas.forEach(ta => {
      observer.observe(ta);
      const inner = ta.shadowRoot?.querySelector('textarea');
      if (inner) {
        observer.observe(inner);
      } else {
        setTimeout(() => {
          const dynamicInner = ta.shadowRoot?.querySelector('textarea');
          if (dynamicInner) observer.observe(dynamicInner);
        }, 100);
      }
    });
  }

  setTimeout(() => synchronizeHeights(), 100);
}

export function bindFilterControls(getModifierPressed, setModifierPressed) {
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (!getModifierPressed()) {
        setModifierPressed(true);
        FiltersManager.updateMenuHotkeysLayout(true);
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === 'Control' || e.key === 'Meta') {
      if (getModifierPressed()) {
        setModifierPressed(false);
        FiltersManager.updateMenuHotkeysLayout(false);
      }
    }
  });

  document.getElementById('btn-sort-incPaths')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('incPaths'));
  document.getElementById('btn-sort-excPaths')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('excPaths'));
  document.getElementById('btn-sort-incExts')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('incExts'));
  document.getElementById('btn-sort-excExts')?.addEventListener('click', () => FiltersManager.sortTextAreaLines('excExts'));

  document.getElementById('btn-explode-incExts')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('incExts'));
  document.getElementById('btn-explode-incPaths')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('incPaths'));
  document.getElementById('btn-explode-excPaths')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('excPaths'));
  document.getElementById('btn-explode-excExts')?.addEventListener('click', () => FiltersManager.explodeTextAreaRegex('excExts'));

  document.getElementById('btn-clear-incPaths')?.addEventListener('click', () => FiltersManager.clearTextArea('incPaths'));
  document.getElementById('btn-clear-excPaths')?.addEventListener('click', () => FiltersManager.clearTextArea('excPaths'));
  document.getElementById('btn-clear-incExts')?.addEventListener('click', () => FiltersManager.clearTextArea('incExts'));
  document.getElementById('btn-clear-excExts')?.addEventListener('click', () => FiltersManager.clearTextArea('excExts'));

  document.getElementById('btn-close-gitignore')?.addEventListener('click', () => {
    const useGitignoreCb = document.getElementById('useGitignore');
    if (useGitignoreCb) {
      useGitignoreCb.checked = false;
    }
    syncGitignoreBoxVisibility();
    UIController.checkSyncStatus();
    window.forceGlobalSummariesUpdate();
  });

  document.getElementById('btn-group-incExts')?.addEventListener('click', () => FiltersManager.groupTextAreaExtensions('incExts'));
  document.getElementById('btn-group-excExts')?.addEventListener('click', () => FiltersManager.groupTextAreaExtensions('excExts'));

  document.getElementById('btn-predefined-inclusions')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = document.getElementById('predefined-inclusions-menu');
    if (menu) {
      const isOpening = menu.style.display !== 'block';
      if (isOpening) {
        FiltersManager.renderPredefinedMenu('predefined-inclusions-menu', 'incExts', 'includeExtsMenuEnabled', getModifierPressed());
        menu.style.display = 'block';
      } else {
        menu.style.display = 'none';
      }
    }
  });

  document.getElementById('btn-predefined-exclusions')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = document.getElementById('predefined-exclusions-menu');
    if (menu) {
      const isOpening = menu.style.display !== 'block';
      if (isOpening) {
        FiltersManager.renderPredefinedMenu('predefined-exclusions-menu', 'excExts', 'excludeExtsMenuEnabled', getModifierPressed());
        menu.style.display = 'block';
      } else {
        menu.style.display = 'none';
      }
    }
  });

  document.addEventListener('click', () => {
    const incMenu = document.getElementById('predefined-inclusions-menu');
    const excMenu = document.getElementById('predefined-exclusions-menu');
    if (incMenu) incMenu.style.display = 'none';
    if (excMenu) excMenu.style.display = 'none';
  });
}
