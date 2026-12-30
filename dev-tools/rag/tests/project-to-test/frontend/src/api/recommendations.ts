export interface Product {
    sku: string;
    name: string;
}

export async function fetchRecommendations(customerId: string): Promise<Product[]> {
    const response = await fetch(`/api/recommendations/${customerId}`);
    return response.json();
}
