export class ReportChartView {
    constructor() {
        this.myChart = null;
    }

    render(data) {
        const canvas = document.getElementById('reportChart');
        if (!canvas || !data?.metrics_per_extension) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        if (this.myChart) {
            this.myChart.destroy();
            this.myChart = null;
        }

        const labels = [];
        const values = [];
        for (const [ext, m] of Object.entries(data.metrics_per_extension)) {
            if (m.exported > 0) {
                labels.push(ext === 'no_ext' ? 'None' : ext);
                values.push(m.exported);
            }
        }

        if (typeof Chart !== 'undefined') {
            this.myChart = new Chart(ctx, {
                type: 'pie',
                data: {
                    labels,
                    datasets: [{ data: values, backgroundColor: ['#00bcd4', '#ffc107', '#f44336', '#4caf50', '#9c27b0'] }]
                },
                options: { responsive: true, maintainAspectRatio: false }
            });
        }
    }

    clear() {
        if (this.myChart) {
            this.myChart.destroy();
            this.myChart = null;
        }
    }
}