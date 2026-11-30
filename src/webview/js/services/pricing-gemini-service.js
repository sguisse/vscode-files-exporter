export const PricingGeminiService = {
    computePrice(estimatedTokens) {
        const models = [
            { label: 'Google', model: 'Gemini 2.5 Pro', inputRatePerMillion: 1.25, contextWindow: 1_000_000 },
            { label: 'Google', model: 'Gemini 2.5 Flash', inputRatePerMillion: 0.15, contextWindow: 1_000_000 }
        ];
        return models.map((m) => ({
            label: m.label,
            model: m.model,
            contextWindow: m.contextWindow,
            price: Number(((estimatedTokens / 1_000_000) * m.inputRatePerMillion).toFixed(4))
        }));
    }
};