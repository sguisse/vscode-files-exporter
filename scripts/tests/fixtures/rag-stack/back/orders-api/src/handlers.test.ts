import { getOrder } from './handlers';

test('reads an order', async () => {
    await getOrder({ id: '1' });
});
