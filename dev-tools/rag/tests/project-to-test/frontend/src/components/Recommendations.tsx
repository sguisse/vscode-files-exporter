import { use, useMemo } from 'react';
import { fetchRecommendations } from '../api/recommendations';

export function Recommendations({ customerId }: { customerId: string }) {
    const products = use(useMemo(() => fetchRecommendations(customerId), [customerId]));
    return (
        <ul>
            {products.map((product) => <li key={product.sku}>{product.name}</li>)}
        </ul>
    );
}
