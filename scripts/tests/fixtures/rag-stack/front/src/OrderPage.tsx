import { formatPrice } from '@acme/shared';
import { loadOrder } from './api';

export function OrderPage({ id }: { id: string }) {
    const order = loadOrder(id);
    return <b>{formatPrice(1)} {String(order)}</b>;
}
