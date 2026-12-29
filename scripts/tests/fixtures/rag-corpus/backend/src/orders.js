const { formatPrice } = require('@acme/shared');

function describeOrder(order) {
    return `Order ${order.id}: ${formatPrice(order.total)}`;
}

module.exports = { describeOrder };
