from acme_money import format_price
from .invoice import Invoice


def main():
    invoice = Invoice()
    return invoice.render() + format_price(1)
