from acme_money.price import format_price


class Invoice:
    def total(self):
        return format_price(10)

    def render(self):
        return self.total()
