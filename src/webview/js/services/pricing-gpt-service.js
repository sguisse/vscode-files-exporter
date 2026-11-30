export const PricingGptService = {
    computePrice(estimatedTokens) {
        const models = [
            { label: 'OpenAI', model: 'GPT-4.1', inputRatePerMillion: 2.00, contextWindow: 1_000_000 },
            { label: 'OpenAI', model: 'o3', inputRatePerMillion: 2.00, contextWindow: 200_000 }
        ];
        return models.map((m) => ({
            label: m.label,
            model: m.model,
            contextWindow: m.contextWindow,
            price: Number(((estimatedTokens / 1_000_000) * m.inputRatePerMillion).toFixed(4))
        }));
    }
};