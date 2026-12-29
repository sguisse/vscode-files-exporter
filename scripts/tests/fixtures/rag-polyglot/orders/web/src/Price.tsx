import { Formatter } from '@acme/money';

export function Price({ value }: { value: number }) {
    return <b>{new Formatter().format(value)}</b>;
}
