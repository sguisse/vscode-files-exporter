const { Formatter } = require('@acme/money');

const shared = new Formatter();

function label(value) {
    return shared.format(value);
}

module.exports = { label };
