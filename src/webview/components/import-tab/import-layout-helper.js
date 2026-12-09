import { state } from '../../js/core/state.manager.js';
import { escapeHtml } from '../../js/core/dom-safe.js';

export function computeImportBlockSummary(blockId, treeViewMode) {
    switch (blockId) {
        case 'import-block-cmd': {
            const len = (document.getElementById('import-terminal-cmd')?.innerText || '').length;
            return `<strong>CmdSize: </strong>${len} chars`;
        }
        case 'import-block-tree': {
            const modeLabel = treeViewMode === 'extension' ? 'By Extension' : 'Folder Hierarchy';
            return `<strong>Mode: </strong>${escapeHtml(modeLabel)}`;
        }
        case 'import-block-files': {
            const count = document.querySelectorAll('#import-block-files .import-open-file').length;
            return `<strong>Files: </strong>${count} item(s)`;
        }
        case 'import-block-metrics': {
            const rows = document.querySelectorAll('#import-block-metrics tbody tr').length;
            return `<strong>Rows: </strong>${rows}`;
        }
        case 'import-block-python-logs': {
            const lines = (document.getElementById('import-terminal-logs')?.innerText || '')
                .split('\n')
                .filter((l) => l.trim()).length;
            return `<strong>Lines: </strong>${lines} log rows`;
        }
        default:
            return '';
    }
}

export function refreshImportBlockSummary(block, isCollapsed, treeViewMode) {
    if (!block?.id) return;
    const summaryEl = document.getElementById(`summary-${block.id}`);
    if (!summaryEl) return;
    if (isCollapsed) {
        summaryEl.innerHTML = computeImportBlockSummary(block.id, treeViewMode);
        summaryEl.style.display = 'inline-block';
    } else {
        summaryEl.innerHTML = '';
        summaryEl.style.display = 'none';
    }
}

export function applyImportBlockState(block, status, treeViewMode) {
    if (!block) return;
    const content = block.querySelector(':scope > .collapsible-block-content');
    const icon = block.querySelector(':scope > .collapsible-block-header .collapsible-title-group .codicon');
    if (!content || !icon) return;

    const isCollapsed = status === 'Collapsed';
    content.style.display = isCollapsed ? 'none' : 'block';
    icon.className = isCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    refreshImportBlockSummary(block, isCollapsed, treeViewMode);

    if (block.id) {
        if (!state.blocLayout || typeof state.blocLayout !== 'object') {
            state.blocLayout = {};
        }
        state.blocLayout[block.id] = isCollapsed ? 'Collapsed' : 'Expanded';
    }
}

export function applyImportBlocLayout(blocLayout, treeViewMode) {
    const detailEl = document.getElementById('import-report-detail');
    if (!detailEl) return;
    const layout = blocLayout && typeof blocLayout === 'object' ? blocLayout : {};
    detailEl.querySelectorAll('.import-collapsible').forEach((block) => {
        if (!block.id) return;
        const desired = layout[block.id] === 'Collapsed' ? 'Collapsed' : 'Expanded';
        applyImportBlockState(block, desired, treeViewMode);
    });
}