import { PriceTag } from '@acme/ui';

export const Cart = ({ prices }: { prices: number[] }) => (
    <ul>{prices.map((price) => <li key={price}><PriceTag value={price} /></li>)}</ul>
);
