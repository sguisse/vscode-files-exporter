import { ReportTableView } from './report-table.js';
import { ReportChartView } from './report-chart.js';
import { ReportCostEstimationView } from './report-cost-estimation.js';

export class ReportTab {
    constructor() {
        this.currentData = null;
        this.tableView = new ReportTableView();
        this.chartView = new ReportChartView();
        this.costView = new ReportCostEstimationView();
    }

    render(data, onFileClick) {
        this.currentData = data;
        try { this.tableView.render(data); } catch (e) { console.error(e); }
        try {
            this.chartView.render(data);
            this.costView.render(data);
        } catch (e) { console.error(e); }

        if (data.generated_files && typeof this.renderFiles === 'function') {
            this.renderFiles(data.generated_files, onFileClick);
        }
    }

    clear() {
        this.costView.clear();
        this.chartView.clear();
        this.tableView.clear();
    }
}