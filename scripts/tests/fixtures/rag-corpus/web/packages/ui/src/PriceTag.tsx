import { formatPrice } from '@acme/shared';

export function PriceTag({ value }: { value: number }) {
    return <span className="price">{formatPrice(value)}</span>;
}
