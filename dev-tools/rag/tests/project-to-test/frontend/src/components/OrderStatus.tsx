import { use, useMemo } from 'react';
import { fetchOrder } from '../api/orders';
import { formatMoney } from '../format';

/** Tells the shopper where the delivery stands. */
export function OrderStatus({ orderId }: { orderId: string }) {
    const order = use(useMemo(() => fetchOrder(orderId), [orderId]));
    return (
        <section>
            <h2>{order.status === 'SHIPPED' ? 'On its way' : 'Being prepared'}</h2>
            <p>{formatMoney(order.total)}</p>
        </section>
    );
}
