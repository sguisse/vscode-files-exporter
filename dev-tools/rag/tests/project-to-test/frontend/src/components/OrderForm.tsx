import { useActionState } from 'react';
import { createOrder } from '../api/orders';
import { trackClick } from '../legacy/tracking';

export function OrderForm({ customerId, onPlaced }: { customerId: string; onPlaced: (id: string) => void }) {
    const [error, submit, pending] = useActionState(async (_previous: string | null, form: FormData) => {
        trackClick('order-submit');
        try {
            const line = { sku: String(form.get('sku')), quantity: Number(form.get('quantity')) };
            const order = await createOrder(customerId, [line]);
            onPlaced(order.id);
            return null;
        } catch (cause) {
            return (cause as Error).message;
        }
    }, null);
    return (
        <form action={submit}>
            <input name="sku" placeholder="Product reference" />
            <input name="quantity" type="number" defaultValue={1} />
            <button disabled={pending}>Buy</button>
            {error && <p role="alert">{error}</p>}
        </form>
    );
}
