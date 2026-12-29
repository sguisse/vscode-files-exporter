import { Cart } from './Cart';

export class CartService {
    render() {
        return this.build();
    }

    build() {
        return Cart;
    }
}
