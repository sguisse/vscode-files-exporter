const orders = require('./orders');

function handle(request, response) {
    response.end(orders.describeOrder(request.order));
}

module.exports = handle;
