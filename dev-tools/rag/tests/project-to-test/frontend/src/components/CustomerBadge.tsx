import { use, useMemo } from 'react';
import { fetchCustomer } from '../api/customers';

/** Greets the shopper by name. */
export function CustomerBadge({ customerId }: { customerId: string }) {
    const customer = use(useMemo(() => fetchCustomer(customerId), [customerId]));
    return <strong>Welcome back, {customer.firstName}</strong>;
}
