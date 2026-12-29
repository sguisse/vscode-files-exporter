import axios from 'axios';

export async function loadOrder(id: string) {
    const response = await fetch(`/orders/${id}`);
    return response.json();
}

export function createOrder(total: number) {
    return axios.post('/orders', { total });
}

export function loadReport(reportId: string) {
    return fetch(`/reports/${reportId}`);
}
