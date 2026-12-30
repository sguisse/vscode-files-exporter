export interface OrderLine {
    sku: string;
    quantity: number;
}

export interface Order {
    id: string;
    total: number;
    status: 'CREATED' | 'SHIPPED';
}

export async function createOrder(customerId: string, lines: OrderLine[]): Promise<Order> {
    const response = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId, lines })
    });
    if (!response.ok) {
        throw new Error('The order was refused');
    }
    return response.json();
}

export async function fetchOrder(orderId: string): Promise<Order> {
    const response = await fetch(`/api/orders/${orderId}`);
    return response.json();
}
