import { Formatter } from '@acme/money';

export class PriceView {
    private readonly formatter = new Formatter();

    render(value: number): string {
        return this.formatter.format(value);
    }
}
