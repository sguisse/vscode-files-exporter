export const PricingClaudeService = {
    computePrice(estimatedTokens) {
        const models = [
            { label: 'Anthropic', model: 'Claude Sonnet 4.5', inputRatePerMillion: 3.00, contextWindow: 200_000 },
            { label: 'Anthropic', model: 'Claude Opus 4.5', inputRatePerMillion: 15.00, contextWindow: 200_000 }
        ];
        return models.map((m) => ({
            label: m.label,
            model: m.model,
            contextWindow: m.contextWindow,
            price: Number(((estimatedTokens / 1_000_000) * m.inputRatePerMillion).toFixed(4))
        }));
    }
};