import { state, DEFAULT_BLOC_LAYOUT, normalizeBlocLayout } from '../state.manager.js';
import { UIController } from '../ui.controller.js';
import { BlockSummaryBuilder } from '../../services/block-summary-builder.js';

export const ALL_COLLAPSIBLE_BLOCKS = [
  'block-history', 'block-sourcepaths', 'block-filters', 'block-destination', 'block-options',
  'block-options-format', 'block-options-anonymization', 'block-options-content',
  'block-options-logging', 'block-options-ai-context',
  'costEstimationSection', 'reportTableSection', 'reportGraphSection',
  'section-exported-files', 'section-manifests-block', 'section-logs-block', 'section-reports-block',
  'section-terminal-cmd', 'section-terminal-logs'
];

export function refreshBlockSummaryUI(blockId, isCollapsed) {
  const summaryElement = document.getElementById(`summary-${blockId}`);
  if (!summaryElement) return;

  if (isCollapsed) {
    summaryElement.innerHTML = BlockSummaryBuilder.computeBlockSummary(blockId);
    summaryElement.style.display = 'inline-block';
  } else {
    summaryElement.innerHTML = '';
    summaryElement.style.display = 'none';
  }
}

export function applyBlockVisualState(blockEl, collapsed) {
  if (!blockEl) return;
  const blockId = blockEl.id;
  const content = blockEl.querySelector(':scope > .collapsible-block-content');
  const icon = (blockId && document.getElementById(`icon-${blockId}`))
    || blockEl.querySelector(':scope > .collapsible-block-header .collapsible-title-group .codicon');
  if (!content || !icon) return;

  const expandedDisplay = content.classList.contains('options-group-content') ? 'flex' : 'block';
  content.style.display = collapsed ? 'none' : expandedDisplay;
  icon.className = collapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
  if (blockId) {
    refreshBlockSummaryUI(blockId, collapsed);
  }
}

export function applyBlocLayout(rawLayout) {
  state.blocLayout = normalizeBlocLayout(rawLayout);
  Object.entries(state.blocLayout).forEach(([blockId, status]) => {
    const blockEl = document.getElementById(blockId);
    if (blockEl) {
      applyBlockVisualState(blockEl, status === 'Collapsed');
    }
  });
}

export function setBlockCollapsed(block, collapsed, persist = true) {
  if (!block) return;
  const content = block.querySelector(':scope > .collapsible-block-content');
  if (!content) return;
  if ((content.style.display === 'none') === collapsed) return;

  applyBlockVisualState(block, collapsed);
  if (block.id) {
    state.blocLayout[block.id] = collapsed ? 'Collapsed' : 'Expanded';
  }
  if (persist) {
    UIController.persistBlocLayout();
  }
}

export function setActiveTabBlocksCollapsed(collapsed, ragTab, aiChatTab) {
  const view = document.querySelector('#main-mode-panels > vscode-panel-view:not([hidden])');
  if (view?.id === 'view-main-rag') {
    ragTab.setAllBlocksCollapsed(collapsed);
    return;
  }
  if (view?.id === 'view-main-ai-chat') {
    aiChatTab?.setAllBlocksCollapsed(collapsed);
    return;
  }
  view?.querySelectorAll('.collapsible-block').forEach(block => setBlockCollapsed(block, collapsed, false));
  if (collapsed && view?.id === 'view-main-export') {
    setBlockCollapsed(document.getElementById('block-history'), false, false);
  }
  UIController.persistBlocLayout();
}

export function expandExportSections() {
  setBlockCollapsed(document.getElementById('reportTableSection'), false, false);
  setBlockCollapsed(document.getElementById('section-terminal-cmd'), false, false);
}

function syncExportStickyTop() {
  const panels = document.getElementById('main-mode-panels');
  if (!panels) return;
  const tablist = panels.shadowRoot?.querySelector('[part="tablist"]');
  const toolbar = document.getElementById('workspace-toggles-toolbar');
  const tabEl = document.getElementById('tab-main-export');
  const height = Math.max(
    tablist?.getBoundingClientRect().height || 0,
    toolbar?.getBoundingClientRect().height || 0,
    tabEl?.getBoundingClientRect().height || 0
  );
  if (height > 0) {
    panels.style.setProperty('--export-sticky-top', `${Math.floor(height)}px`);
  }
}

function initStickyExportHistoryOffset() {
  syncExportStickyTop();
  requestAnimationFrame(syncExportStickyTop);
  window.addEventListener('resize', syncExportStickyTop);

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(syncExportStickyTop);
    const toolbar = document.getElementById('workspace-toggles-toolbar');
    if (toolbar) observer.observe(toolbar);

    const observeTablist = () => {
      const tablist = document.getElementById('main-mode-panels')?.shadowRoot?.querySelector('[part="tablist"]');
      if (tablist) observer.observe(tablist);
      syncExportStickyTop();
    };

    if (typeof customElements?.whenDefined === 'function') {
      customElements.whenDefined('vscode-panels').then(observeTablist);
    } else {
      observeTablist();
    }
  }
}

export function initCollapsibleBlocks() {
  state.blocLayout = normalizeBlocLayout(DEFAULT_BLOC_LAYOUT);
  initStickyExportHistoryOffset();

  ALL_COLLAPSIBLE_BLOCKS.forEach(blockId => {
    const blockEl = document.getElementById(blockId);
    if (!blockEl) return;

    const header = blockEl.querySelector(':scope > .collapsible-block-header');
    const content = blockEl.querySelector(':scope > .collapsible-block-content');

    if (header && content) {
      const shouldCollapse = state.blocLayout[blockId] === 'Collapsed';
      applyBlockVisualState(blockEl, shouldCollapse);

      header.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isClosed = content.style.display === 'none';
        applyBlockVisualState(blockEl, !isClosed);
        state.blocLayout[blockId] = isClosed ? 'Expanded' : 'Collapsed';
        UIController.persistBlocLayout();
      };
    }
  });

  window.forceGlobalSummariesUpdate = () => {
    ALL_COLLAPSIBLE_BLOCKS.forEach(id => {
      const content = document.getElementById(`content-${id}`);
      if (content && content.style.display === 'none') {
        refreshBlockSummaryUI(id, true);
      }
    });
  };
}
