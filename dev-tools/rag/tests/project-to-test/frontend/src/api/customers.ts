import { api } from './http';

export interface Customer {
    id: string;
    firstName: string;
}

export async function fetchCustomer(customerId: string): Promise<Customer> {
    const response = await api.get(`/api/customers/${customerId}`);
    return response.data;
}
