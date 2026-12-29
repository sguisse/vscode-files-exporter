import { state, normalizeBlocLayout } from './state.manager.js';
import { bridge } from './vscode.bridge.js';
import { sanitizeInlineMarkup } from './dom-safe.js';
import { ValidatorService } from '../services/validator.service.js';
import { AnonymizationManager } from '../services/anonymization-manager.js';

let overrideCheckTimer = null;

export const UIController = {
  syncNotebookFields() {
    const enabled = !!document.getElementById('notebook')?.checked;
    const fields = [
      ['overrideExistingExport', 'checked', true],
      ['format', 'value', 'txt'],
      ['includeTimestampInFilename', 'checked', false],
      ['compressContent', 'checked', false]
    ];
    fields.forEach(([id, property, value]) => {
      const field = document.getElementById(id);
      if (!field) return;
      if (enabled) field[property] = value;
      field.disabled = enabled;
    });
    const autoSync = document.getElementById('notebookAutoSync');
    if (autoSync) autoSync.disabled = !enabled;
    const headlessSync = document.getElementById('notebookHeadlessSync');
    if (headlessSync) {
      headlessSync.disabled = !enabled || !autoSync?.checked;
      if (headlessSync.disabled) headlessSync.checked = false;
    }
    const interactiveBtn = document.getElementById('btn-notebook-interactive');
    const showAutoSyncActions = enabled && !!autoSync?.checked ? '' : 'none';
    if (interactiveBtn) interactiveBtn.style.display = showAutoSyncActions;
    const exportScriptBtn = document.getElementById('btn-notebook-export-script');
    if (exportScriptBtn) exportScriptBtn.style.display = showAutoSyncActions;
    this.syncOpenNotebookLink();
  },

  syncOpenNotebookLink() {
    const link = document.getElementById('openNotebook');
    if (!link) return;
    const hasId = !!(document.getElementById('notebookId')?.value || '').trim();
    link.classList.toggle('is-disabled', !hasId);
    link.setAttribute('aria-disabled', String(!hasId));
    link.tabIndex = hasId ? 0 : -1;
  },

  persistBlocLayout() {
    if (state.isInitializing) return;
    const normalized = normalizeBlocLayout(state.blocLayout);
    state.blocLayout = normalized;

    const activeId = state.currentSelectedId;
    if (!activeId || activeId === 'default' || String(activeId).startsWith('team:')) {
      return;
    }

    const entry = state.historyList.find(h => h.id === activeId);
    if (!entry || entry.frozen) {
      return;
    }

    entry.config = {
      ...(entry.config || {}),
      BlocLayout: { ...normalized }
    };

    bridge.postMessage('updateBlocLayout', {
      id: activeId,
      blocLayout: normalized
    });
  },

  ensureAriaLiveRegion() {
    let region = document.getElementById('vfe-aria-live-status');
    if (!region) {
      region = document.createElement('div');
      region.id = 'vfe-aria-live-status';
      region.setAttribute('role', 'status');
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-atomic', 'true');
      region.style.cssText = 'position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;';
      document.body.appendChild(region);
    }
    return region;
  },

  announceStatus(message) {
    const region = this.ensureAriaLiveRegion();
    region.textContent = '';
    requestAnimationFrame(() => {
      region.textContent = String(message || '');
    });
  },

  positionTooltipNearElement(targetEl, tooltipEl) {
    const targetRect = targetEl.getBoundingClientRect();
    const tipRect = tooltipEl.getBoundingClientRect();
    let top = targetRect.bottom + 8;
    if (top + tipRect.height > window.innerHeight - 5) {
      top = Math.max(5, targetRect.top - tipRect.height - 8);
    }
    let left = targetRect.left;
    if (left + tipRect.width > window.innerWidth - 5) {
      left = Math.max(5, window.innerWidth - tipRect.width - 8);
    }
    tooltipEl.style.top = `${top}px`;
    tooltipEl.style.left = `${left}px`;
  },

  initCursorTooltipTracker() {
    const tooltipEl = document.getElementById('global-cursor-tooltip');
    this.ensureAriaLiveRegion();

    let tooltipTimeout = null;
    let activeTarget = null;

    const hideTooltip = () => {
      activeTarget = null;
      if (tooltipTimeout) clearTimeout(tooltipTimeout);
      if (tooltipEl) tooltipEl.style.display = 'none';
    };

    document.body.addEventListener('mousemove', (e) => {
      const target = e.target.closest('[data-tooltip]');
      if (target) {
        if (activeTarget !== target) {
          activeTarget = target;
          if (tooltipTimeout) clearTimeout(tooltipTimeout);
          if (tooltipEl) tooltipEl.style.display = 'none';
          tooltipTimeout = setTimeout(() => {
            if (tooltipEl && activeTarget) {
              tooltipEl.innerHTML = sanitizeInlineMarkup(activeTarget.getAttribute('data-tooltip') || '');
              tooltipEl.style.display = 'block';
              this.positionTooltipAtCursor(e, tooltipEl);
            }
          }, state.tooltipDelayValue);
        } else {
          if (tooltipEl && tooltipEl.style.display === 'block') this.positionTooltipAtCursor(e, tooltipEl);
        }
      } else if (activeTarget) {
        hideTooltip();
      }
    });

    // WCAG 2.1 AA / RGAA 4.1 keyboard focus tooltip support
    document.body.addEventListener('focusin', (e) => {
      const target = e.target?.closest?.('[data-tooltip]');
      if (!target || !tooltipEl) return;
      activeTarget = target;
      if (tooltipTimeout) clearTimeout(tooltipTimeout);
      tooltipTimeout = setTimeout(() => {
        if (tooltipEl && activeTarget === target) {
          tooltipEl.innerHTML = sanitizeInlineMarkup(target.getAttribute('data-tooltip') || '');
          tooltipEl.style.display = 'block';
          this.positionTooltipNearElement(target, tooltipEl);
        }
      }, Math.min(state.tooltipDelayValue, 300));
    });

    document.body.addEventListener('focusout', () => {
      hideTooltip();
    });
  },

  positionTooltipAtCursor(e, tooltipEl) {
    const mouseX = e.clientX;
    const mouseY = e.clientY;
    const offset = 15;
    const rect = tooltipEl.getBoundingClientRect();
    let targetTop = mouseY - (rect.height / 2);
    if (targetTop < 5) targetTop = 5;
    if (targetTop + rect.height > window.innerHeight - 5) targetTop = window.innerHeight - rect.height - 5;
    tooltipEl.style.top = `${targetTop}px`;
    if (mouseX + offset + rect.width > window.innerWidth) tooltipEl.style.left = `${mouseX - rect.width - offset}px`;
    else tooltipEl.style.left = `${mouseX + offset}px`;
  },

  openNotebook() {
    bridge.postMessage('openNotebook', { data: this.getExportFormData() });
  },

  getExportFormData(paths = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p)) {
    return {
      paths,
      destDir: document.getElementById('destDir')?.value || '',
      baseFilename: document.getElementById('baseFilename')?.value?.trim() || '',
      baseFilenameIcon: document.getElementById('baseFilenameIcon')?.value?.trim() || '',
      enableToggledConfigInWorkspace: !!document.getElementById('enableToggledConfigInWorkspace')?.checked,
      format: document.getElementById('format')?.value || 'yaml',
      maxFile: document.getElementById('maxFile')?.value || '50',
      maxChunk: document.getElementById('maxChunk')?.value || '0',
      groupByExt: !!document.getElementById('splitChunkByFileExtension')?.checked,
      copyGeneratedFilesToClipboard: !!document.getElementById('copyGeneratedFilesToClipboard')?.checked,
      logConsole: !!document.getElementById('generateLogConsole')?.checked,
      logFile: !!document.getElementById('generateLogFile')?.checked,
      generateTreeView: !!document.getElementById('generateTreeView')?.checked,
      incPaths: document.getElementById('incPaths')?.value || '',
      excPaths: document.getElementById('excPaths')?.value || '',
      incExts: document.getElementById('incExts')?.value || '',
      excExts: document.getElementById('excExts')?.value || '',
      useGitignore: !!document.getElementById('useGitignore')?.checked,
      minify: !!document.getElementById('minify')?.checked,
      lineNumbers: !!document.getElementById('lineNumbers')?.checked,
      asciiTree: !!document.getElementById('asciiTree')?.checked,
      compressContent: !!document.getElementById('compressContent')?.checked,
      headerText: document.getElementById('headerText')?.value || '',
      instructionFile: document.getElementById('instructionFile')?.value || '',
      stdoutMode: !!document.getElementById('stdoutMode')?.checked,
      overrideExistingExport: !!document.getElementById('overrideExistingExport')?.checked,
      notebook: !!document.getElementById('notebook')?.checked,
      notebookId: document.getElementById('notebookId')?.value || '',
      notebookAutoSync: !!document.getElementById('notebookAutoSync')?.checked,
      notebookAutoSyncHeadless: !!document.getElementById('notebookHeadlessSync')?.checked,
      includeTimestampInFilename: document.getElementById('includeTimestampInFilename')?.checked !== false,
      anonymizeRules: AnonymizationManager.getRules(),
      splitFileMaxLines: document.getElementById('splitFileMaxLines')?.value || '0',
      splitFileMaxKb: document.getElementById('splitFileMaxKb')?.value || '0',
      splitFilePattern: document.getElementById('splitFilePattern')?.value || '',
      BlocLayout: normalizeBlocLayout(state.blocLayout)
    };
  },

  requestOverrideCheck() {
    if (overrideCheckTimer) clearTimeout(overrideCheckTimer);
    const overrideChecked = !!document.getElementById('overrideExistingExport')?.checked;

    if (!overrideChecked) {
      state.overrideMatch = { exists: false, folderName: null, configMd5: '' };
      this.refreshRunButtonState();
      return;
    }

    overrideCheckTimer = setTimeout(() => {
      bridge.postMessage('checkOverrideStatus', { data: this.getExportFormData() });
    }, 150);
  },

  applyOverrideStatus(result) {
    state.overrideMatch = {
      exists: Boolean(result?.exists),
      folderName: result?.folderName || null,
      configMd5: result?.configMd5 || ''
    };
    this.refreshRunButtonState();
  },

  refreshRunButtonState(isSyncOverride = null, isFrozenOverride = null) {
    const runBtn = document.getElementById('btn-run');
    if (!runBtn || runBtn.classList.contains('loading')) return;

    const isSync = isSyncOverride !== null ? isSyncOverride : (runBtn.getAttribute('data-last-sync') !== 'false');
    const isFrozen = isFrozenOverride !== null ? isFrozenOverride : (runBtn.getAttribute('data-last-frozen') === 'true');
    const overrideChecked = !!document.getElementById('overrideExistingExport')?.checked;
    const isOverrideActive = overrideChecked && Boolean(state.overrideMatch?.exists);
    const folderName = state.overrideMatch?.folderName || '';

    const stateSignature = `${isSync}|${isFrozen}|${isOverrideActive}|${folderName}`;
    if (runBtn.getAttribute('data-run-signature') === stateSignature) return;
    runBtn.setAttribute('data-run-signature', stateSignature);
    runBtn.setAttribute('data-last-sync', String(isSync));
    runBtn.setAttribute('data-last-frozen', String(isFrozen));

    let mainIconHtml = isOverrideActive
      ? '<span class="codicon codicon-sync" style="font-size: 16px;"></span>'
      : '<span class="codicon codicon-play" style="font-size: 16px;"></span>';

    if (!isSync) {
      if (!isFrozen) {
        mainIconHtml = '<span class="codicon codicon-save" data-tooltip="Configuration is modified and will be auto-saved on run." style="margin-right: 6px; cursor: help;"></span>' + mainIconHtml;
      } else {
        mainIconHtml = '<span class="codicon codicon-beaker" data-tooltip="Profile is locked. Modifications will not be saved (Test/Tuning mode)." style="margin-right: 6px; cursor: help;"></span>' + mainIconHtml;
      }
    }

    if (isOverrideActive) {
      runBtn.classList.add('btn-run-override');
      runBtn.setAttribute(
        'data-tooltip',
        `⚠️ Existing export detected (${folderName}).<br/>Override mode is active: running export will overwrite this existing configuration folder.`
      );
    } else {
      runBtn.classList.remove('btn-run-override');
      runBtn.removeAttribute('data-tooltip');
    }

    runBtn.innerHTML = mainIconHtml + '<div style="display: flex; flex-direction: column; align-items: center; gap: 2px;"><span>RUN</span><span>EXPORT</span></div>';
  },

  checkSyncStatus() {
    if (state.isInitializing) return true;
    const combo = document.getElementById('historyCombo');
    const resetBtn = document.getElementById('btn-reset-config');
    if (!combo) return true;

    let currentConfig = state.defaultSettings;
    let isFrozen = false;

    if (state.currentSelectedId !== 'default') {
      const selected = state.historyList.find(h => h.id === state.currentSelectedId);
      if (selected) {
        currentConfig = selected.config;
        isFrozen = !!selected.frozen;
      }
    }

    const getVal = (id) => document.getElementById(id)?.value || '';
    const getCheck = (id) => !!document.getElementById(id)?.checked;
    const pathsStr = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p).join(', ');

    const screenConfig = {
      src: pathsStr, dest: getVal('destDir'), format: getVal('format'),
      base_filename: getVal('baseFilename'),
      base_filename_icon: getVal('baseFilenameIcon'),
      enableToggledConfigInWorkspace: getCheck('enableToggledConfigInWorkspace'),
      max_file: getVal('maxFile'), max_chunk: getVal('maxChunk'),
      groupByExt: getCheck('splitChunkByFileExtension'),
      copyGeneratedFilesToClipboard: getCheck('copyGeneratedFilesToClipboard'),
      generateTreeView: getCheck('generateTreeView'),
      logConsole: getCheck('generateLogConsole'), logFile: getCheck('generateLogFile'),
      inc_paths: getVal('incPaths'), exc_paths: getVal('excPaths'),
      inc_ext: getVal('incExts'), exc_ext: getVal('excExts'),
      useGitignore: getCheck('useGitignore'),
      minify: getCheck('minify'),
      lineNumbers: getCheck('lineNumbers'),
      asciiTree: getCheck('asciiTree'),
      compressContent: getCheck('compressContent'),
      headerText: getVal('headerText'),
      instructionFile: getVal('instructionFile'),
      stdoutMode: getCheck('stdoutMode'),
      overrideExistingExport: getCheck('overrideExistingExport'),
      notebook: getCheck('notebook'),
      notebookId: getVal('notebookId'),
      notebookAutoSync: getCheck('notebookAutoSync'),
      notebookAutoSyncHeadless: getCheck('notebookHeadlessSync'),
      includeTimestampInFilename: getCheck('includeTimestampInFilename'),
      anonymizeRules: JSON.stringify(AnonymizationManager.getRules()),
      splitFileMaxLines: getVal('splitFileMaxLines') || '0',
      splitFileMaxKb: getVal('splitFileMaxKb') || '0',
      splitFilePattern: getVal('splitFilePattern')
    };

    const targetConfig = {
      src: currentConfig.src || '', dest: currentConfig.dest || '',
      format: currentConfig.format || 'yaml', max_file: currentConfig.max_file || '50',
      base_filename: currentConfig.base_filename || '',
      base_filename_icon: currentConfig.base_filename_icon || '',
      enableToggledConfigInWorkspace: !!currentConfig.enableToggledConfigInWorkspace,
      max_chunk: currentConfig.max_chunk || '0', groupByExt: !!currentConfig.groupByExt,
      copyGeneratedFilesToClipboard: !!currentConfig.copyGeneratedFilesToClipboard,
      generateTreeView: currentConfig.generateTreeView !== false,
      logConsole: currentConfig.logConsole !== false, logFile: !!currentConfig.logFile,
      inc_paths: currentConfig.inc_paths || '', exc_paths: currentConfig.exc_paths || '',
      inc_ext: currentConfig.inc_ext || '', exc_ext: currentConfig.exc_ext || '',
      useGitignore: !!currentConfig.useGitignore,
      minify: !!currentConfig.minify,
      lineNumbers: !!currentConfig.lineNumbers,
      asciiTree: !!currentConfig.asciiTree,
      compressContent: !!currentConfig.compressContent,
      headerText: currentConfig.headerText || '',
      instructionFile: currentConfig.instructionFile || '',
      stdoutMode: !!currentConfig.stdoutMode,
      overrideExistingExport: !!currentConfig.overrideExistingExport,
      notebook: !!currentConfig.notebook,
      notebookId: currentConfig.notebookId || '',
      notebookAutoSync: !!currentConfig.notebookAutoSync,
      notebookAutoSyncHeadless: !!currentConfig.notebookAutoSyncHeadless,
      includeTimestampInFilename: currentConfig.includeTimestampInFilename !== false,
      anonymizeRules: JSON.stringify(currentConfig.anonymizeRules || []),
      splitFileMaxLines: currentConfig.splitFileMaxLines || '0',
      splitFileMaxKb: currentConfig.splitFileMaxKb || '0',
      splitFilePattern: currentConfig.splitFilePattern || ''
    };

    let isSync = true;
    for (const key in screenConfig) {
      if (String(screenConfig[key]) !== String(targetConfig[key])) {
        isSync = false;
        break;
      }
    }

    if (!isSync) {
      combo.classList.add('combo-warning');
      combo.setAttribute('data-tooltip', 'Config file and screen fields are not synchronized.');
    } else {
      combo.classList.remove('combo-warning');
      combo.removeAttribute('data-tooltip');
    }
    ValidatorService.setFieldWarningIcon(combo, !isSync);

    if (resetBtn) resetBtn.disabled = isSync;

    setTimeout(() => {
      this.refreshRunButtonState(isSync, isFrozen);
    }, 150);

    this.requestOverrideCheck();

    return isSync;
  },

  syncButtonsState(val) {
    const btnFreeze = document.getElementById('btn-freeze-history');
    const btnEdit = document.getElementById('btn-edit-history');
    const btnDup = document.getElementById('btn-duplicate-history');

    if (btnDup) btnDup.disabled = false;

    if (!val || val === 'default') {
      btnFreeze.disabled = true;
      btnFreeze.innerHTML = '<span class="codicon codicon-lock" style="cursor: not-allowed;"></span>';
      btnFreeze.setAttribute('data-tooltip', 'Default config can only be modified from settings!<br/>You can create a new configuration:<br/> - From settings with <span class="codicon codicon-add"></span><br/> - Adapt any config and duplicate it with <span class="codicon codicon-files"></span>');
      btnFreeze.style.cursor = 'not-allowed';

      if (btnEdit) btnEdit.disabled = true;
    } else {
      if (btnFreeze) {
        btnFreeze.disabled = false;
        btnFreeze.setAttribute('data-tooltip', 'Freeze or unfreeze profile. Unfreezing allows overwriting and re-naming configurations');
        btnFreeze.style.cursor = '';
      }
      const entry = state.historyList.find(h => h.id === val);
      if (entry) {
        if (btnFreeze) btnFreeze.innerHTML = entry.frozen ? '<span class="codicon codicon-lock"></span>' : '<span class="codicon codicon-unlock"></span>';
        if (btnEdit) btnEdit.disabled = entry.frozen;
      }
    }
  },

  injectShadowDomStyles() {
    if (document.getElementById('qa-validation-styles')) return;
    const style = document.createElement('style');
    style.id = 'qa-validation-styles';
    style.innerHTML = `
      .field-invalid {
        outline: none !important;
        background-color: transparent !important;
        --input-background: transparent !important;
        --background-color: transparent !important;
        --vfe-error-bg: rgba(239, 68, 68, 0.08);
        --vfe-error-border: rgba(220, 38, 38, 0.42);
        --vfe-error-border-focus: rgba(220, 38, 38, 0.62);
        --vfe-error-ring: rgba(239, 68, 68, 0.16);
      }
      vscode-text-field.field-invalid::part(root),
      vscode-text-area.field-invalid::part(control),
      vscode-dropdown.field-invalid::part(control) {
        background-color: var(--vfe-error-bg, rgba(239, 68, 68, 0.08)) !important;
        border: 1px solid var(--vfe-error-border, rgba(220, 38, 38, 0.42)) !important;
        color: var(--vscode-input-foreground, var(--vscode-foreground)) !important;
      }
      vscode-text-field.field-invalid::part(root) {
        overflow: hidden;
      }
      vscode-text-field.field-invalid::part(control) {
        background-color: transparent !important;
        color: var(--vscode-input-foreground, var(--vscode-foreground)) !important;
      }
      vscode-text-field.field-invalid:focus-within::part(root),
      vscode-text-area.field-invalid:focus-within::part(control),
      vscode-dropdown.field-invalid:focus-within::part(control) {
        border-color: var(--vfe-error-border-focus, rgba(220, 38, 38, 0.62)) !important;
        box-shadow: 0 0 0 2px var(--vfe-error-ring, rgba(239, 68, 68, 0.16)) !important;
      }
      input.field-invalid,
      textarea.field-invalid,
      select.field-invalid {
        outline: none !important;
        background: var(--vfe-error-bg, rgba(239, 68, 68, 0.08)) !important;
        border: 1px solid var(--vfe-error-border, rgba(220, 38, 38, 0.42)) !important;
        color: var(--vscode-input-foreground, var(--vscode-foreground)) !important;
      }
      input.field-invalid:focus,
      textarea.field-invalid:focus,
      select.field-invalid:focus {
        border-color: var(--vfe-error-border-focus, rgba(220, 38, 38, 0.62)) !important;
        box-shadow: 0 0 0 2px var(--vfe-error-ring, rgba(239, 68, 68, 0.16)) !important;
      }
      .combo-warning {
        border: none !important;
        --dropdown-background: var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14)) !important;
        --dropdown-border: var(--vscode-inputValidation-warningBorder, #d97706) !important;
        --background-color: var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14)) !important;
      }
      .combo-warning::part(control) {
        background-color: var(--dropdown-background, var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14))) !important;
        border: 1px solid var(--dropdown-border, var(--vscode-inputValidation-warningBorder, #d97706)) !important;
        color: var(--vscode-foreground) !important;
      }
      .combo-warning::part(selected-value) {
        padding-right: 22px !important;
      }
      .combo-warning::part(indicator) {
        background-color: transparent !important;
        color: var(--vscode-foreground) !important;
      }
      .field-warning {
        --input-background: var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14)) !important;
        --dropdown-border: var(--vscode-inputValidation-warningBorder, #d97706) !important;
        --background-color: var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14)) !important;
      }
      vscode-text-field.field-warning::part(root),
      vscode-text-area.field-warning::part(control) {
        background-color: var(--input-background, var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14))) !important;
        border: 1px solid var(--dropdown-border, var(--vscode-inputValidation-warningBorder, #d97706)) !important;
      }
      vscode-text-field.field-warning::part(control) {
        padding-right: 26px !important;
        background-color: transparent !important;
      }
      vscode-text-area.field-warning::part(control) {
        padding-right: 28px !important;
      }
      input.field-warning,
      textarea.field-warning,
      select.field-warning {
        background: var(--input-background, var(--vscode-inputValidation-warningBackground, rgba(245, 158, 11, 0.14))) !important;
        border-color: var(--dropdown-border, var(--vscode-inputValidation-warningBorder, #d97706)) !important;
        padding-right: 26px !important;
      }

      .btn-run-override {
        background: var(--vscode-inputValidation-warningBackground) !important;
        color: var(--vscode-inputValidation-warningForeground, var(--vscode-foreground)) !important;
        border: 1px solid var(--vscode-inputValidation-warningBorder, #b89500) !important;
      }
      .btn-run-override:hover {
        filter: brightness(1.08);
      }

      /* Rich Notification Toast Styles (VS Code Theme Compliant) */
      .rich-toast { position: fixed; z-index: 9999999; padding: 14px 18px; border-radius: 5px; color: var(--vscode-editorWidget-foreground, var(--vscode-foreground)); font-family: var(--vscode-font-family); font-size: 13px; box-shadow: 0 4px 16px var(--vscode-widget-shadow, rgba(0,0,0,0.4)); opacity: 0; transition: opacity 0.3s ease; display: flex; flex-direction: column; gap: 8px; background: var(--vscode-editorWidget-background, var(--vscode-editor-background)); border: 1px solid var(--vscode-widget-border, var(--vscode-panel-border)); min-width: 320px; max-width: 450px; pointer-events: auto; }
      .toast-info { border-left: 4px solid var(--vscode-notificationsInfoIcon-foreground, #3794ff); }
      .toast-success { border-left: 4px solid var(--vscode-testing-iconPassed, #28a745); }
      .toast-warn { border-left: 4px solid var(--vscode-notificationsWarningIcon-foreground, #cca700); }
      .toast-error { border-left: 4px solid var(--vscode-notificationsErrorIcon-foreground, #f14c4c); }

      .toast-header { display: flex; align-items: center; gap: 8px; font-weight: 600; font-size: 14px; color: var(--vscode-editorWidget-foreground, var(--vscode-foreground)); }
      .toast-body { font-size: 12px; line-height: 1.5; color: var(--vscode-descriptionForeground); }
      .toast-body b { color: var(--vscode-foreground); }
      .toast-body code { background: var(--vscode-textCodeBlock-background); padding: 2px 5px; border-radius: 3px; font-family: var(--vscode-editor-font-family); word-break: break-all; border: 1px solid var(--vscode-panel-border); }
      .toast-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 6px; }

      /* Positions */
      .toast-top-left { top: 20px; left: 20px; }
      .toast-top-center { top: 20px; left: 50%; transform: translateX(-50%); }
      .toast-top-right { top: 20px; right: 20px; }
      .toast-center { top: 50%; left: 50%; transform: translate(-50%, -50%); }
      .toast-bottom-left { bottom: 20px; left: 20px; }
      .toast-bottom-center { bottom: 20px; left: 50%; transform: translateX(-50%); }
      .toast-bottom-right { bottom: 20px; right: 20px; }
    `;
    document.body.appendChild(style);
    ['historyCombo', 'pathList', 'destDir'].forEach((id) => {
      const fieldEl = document.getElementById(id);
      if (fieldEl) ValidatorService.ensureFieldWarnWrapper(fieldEl);
    });
  }
};