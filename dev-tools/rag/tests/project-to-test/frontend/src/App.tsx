import { Suspense, useState } from 'react';
import { CustomerBadge } from './components/CustomerBadge';
import { OrderForm } from './components/OrderForm';
import { OrderStatus } from './components/OrderStatus';
import { Recommendations } from './components/Recommendations';

/** Shop page: who is shopping, what they may like, and the order they place. */
export function App({ customerId }: { customerId: string }) {
    const [orderId, setOrderId] = useState<string | null>(null);
    return (
        <Suspense fallback={<p>Loading…</p>}>
            <CustomerBadge customerId={customerId} />
            <Recommendations customerId={customerId} />
            <OrderForm customerId={customerId} onPlaced={setOrderId} />
            {orderId && <OrderStatus orderId={orderId} />}
        </Suspense>
    );
}
