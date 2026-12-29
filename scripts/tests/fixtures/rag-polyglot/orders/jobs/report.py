from billing.invoice import Invoice


def report():
    return Invoice().render()
