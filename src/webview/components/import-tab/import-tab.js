import { bridge } from '../../js/core/vscode.bridge.js';
import { ImportReportsSidebar } from './import-reports-sidebar.js';
import { ImportLazyTree } from './import-lazy-tree.js';
import { ImportReportDetailView } from './import-report-detail.js';
import { applyImportBlocLayout } from './import-layout-helper.js';

export class ImportTab {
    constructor() {
        this.pageSize = 50;
        this.treeViewMode = 'standard';
        this.sidebar = new ImportReportsSidebar((filePath) => this.loadReport(filePath));
        this.lazyTree = new ImportLazyTree(this.pageSize);
        this.detailView = new ImportReportDetailView();
    }

    init() {
        this.sidebar.init();
    }

    onTabActivated() {
        this.sidebar.onTabActivated();
    }

    requestReportsList(destDir = '') {
        this.sidebar.requestReportsList(destDir);
    }

    renderReportsList(payload) {
        this.sidebar.renderReportsList(payload);
    }

    handleReportRemovalResult(payload) {
        this.sidebar.handleRemovalResult(payload);
    }

    loadReport(reportPath) {
        if (!reportPath) {
            this.detailView.showEmpty();
            return;
        }
        this.detailView.showLoading();
        bridge.postMessage('loadExportReport', {
            reportPath,
            pageSize: this.pageSize,
            viewMode: this.treeViewMode
        });
    }

    updateImportCommand(cmdText) {
        this.detailView.updateImportCommand(cmdText, this.treeViewMode);
    }

    showAndAppendImportLog(text, reset = false) {
        this.detailView.showAndAppendImportLog(text, reset, this.treeViewMode);
    }

    applyBlocLayout(blocLayout) {
        applyImportBlocLayout(blocLayout, this.treeViewMode);
    }

    renderReportDetail(payload) {
        if (payload.reportPath && payload.reportPath !== this.sidebar.selectedReportPath) return;
        this.treeViewMode = payload.viewMode === 'extension' ? 'extension' : 'standard';
        this.lazyTree.setTreeViewMode(this.treeViewMode);

        this.detailView.render(payload, {
            selectedReportPath: this.sidebar.selectedReportPath,
            treeViewMode: this.treeViewMode,
            pageSize: this.pageSize,
            onToggleTreeMode: () => {
                this.treeViewMode = this.treeViewMode === 'standard' ? 'extension' : 'standard';
                this.lazyTree.setTreeViewMode(this.treeViewMode);
                return this.treeViewMode;
            },
            onTreeReady: (rootNode) => this.lazyTree.renderRoot(rootNode)
        });
    }

    appendTreeChildren(payload) {
        this.lazyTree.appendChildren(payload);
    }
}