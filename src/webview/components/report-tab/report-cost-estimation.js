import { PricingService } from '../../js/services/pricing-service.js';
import { escapeHtml } from '../../js/core/dom-safe.js';

export class ReportCostEstimationView {
    render(data) {
        const costSection = document.getElementById('costEstimationSection');
        const costTitle = document.getElementById('costEstimationTitle');
        const thCostTokens = document.getElementById('th-cost-tokens');
        const tbody = document.getElementById('pricingTableBody');

        if (!data || !data.metrics_per_extension) {
            if (costSection) costSection.style.display = 'none';
            return;
        }

        if (costSection) costSection.style.display = 'block';

        const totalTokens = data.estimatedInputTokens || 0;
        const pricingData = PricingService.tokensPriceEstimationByAiModels(totalTokens);

        if (costTitle) {
            costTitle.innerText = `💰 Cost Estimation (${pricingData.estimatedInputTokens.toLocaleString()} tokens)`;
        }

        if (thCostTokens) {
            thCostTokens.innerText = `Input Cost & Context Usage (${pricingData.estimatedInputTokens.toLocaleString()} tokens)`;
        }

        if (tbody) {
            tbody.innerHTML = '';
            pricingData.llms.forEach(item => {
                const pct = item.utilizationPercent ?? 0;
                let badgeColor = '#4caf50';
                if (pct >= 90) badgeColor = '#f44336';
                else if (pct >= 60) badgeColor = '#ffc107';

                const row = document.createElement('tr');
                row.innerHTML = `
                    <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${escapeHtml(item.label)}</td>
                    <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal;">${escapeHtml(item.model)}</td>
                    <td style="padding: 4px 6px; border: 1px solid var(--vscode-panel-border); font-family: inherit; font-size: inherit; font-weight: normal; display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                        <span style="color: #4caf50;">$${item.price.toFixed(4)}</span>
                        <span style="font-size: 10px; padding: 1px 6px; border-radius: 3px; border: 1px solid ${badgeColor}; color: ${badgeColor};" title="Percentage of ${escapeHtml(item.contextWindowLabel)} model context window">${pct}% of ${escapeHtml(item.contextWindowLabel)}</span>
                    </td>
                `;
                tbody.appendChild(row);
            });
        }
    }

    clear() {
        const costSection = document.getElementById('costEstimationSection');
        const costContent = document.getElementById('costEstimationContent');
        const costIcon = document.getElementById('costEstimationIcon');

        if (costSection) costSection.style.display = 'none';
        if (costContent) costContent.style.display = 'none';
        if (costIcon) {
            costIcon.classList.remove('codicon-chevron-down');
            costIcon.classList.add('codicon-chevron-right');
        }
    }
}