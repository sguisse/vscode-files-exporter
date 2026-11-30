import { PricingGeminiService } from './pricing-gemini-service.js';
import { PricingGptService } from './pricing-gpt-service.js';
import { PricingClaudeService } from './pricing-claude-service.js';

function formatContextWindow(tokens) {
    if (!tokens || tokens <= 0) return '';
    if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
    return `${Math.round(tokens / 1000)}k`;
}

export const PricingService = {
    tokensPriceEstimationByAiModels(estimatedInputTokens) {
        const rawModels = [];

        if (estimatedInputTokens > 0) {
            rawModels.push(...PricingGeminiService.computePrice(estimatedInputTokens));
            rawModels.push(...PricingGptService.computePrice(estimatedInputTokens));
            rawModels.push(...PricingClaudeService.computePrice(estimatedInputTokens));
        }

        const llms = rawModels.map((item) => {
            const ctx = Number(item.contextWindow) || 128_000;
            const utilizationPercent = Number(((estimatedInputTokens / ctx) * 100).toFixed(1));
            return {
                ...item,
                contextWindow: ctx,
                contextWindowLabel: formatContextWindow(ctx),
                utilizationPercent
            };
        });

        return {
            estimatedInputTokens,
            llms
        };
    }
};