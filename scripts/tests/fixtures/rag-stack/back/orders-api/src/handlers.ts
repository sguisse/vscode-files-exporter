import { formatPrice } from '@acme/shared';
import { db } from './db';

export async function getOrder(request: { id: string }) {
    const rows = await db.query('SELECT id, total FROM orders WHERE id = $1', [request.id]);
    return formatPrice(rows[0].total);
}

export async function createOrder(request: { id: string; total: number }) {
    await db.query('INSERT INTO orders (id, total) VALUES ($1, $2)', [request.id, request.total]);
}
