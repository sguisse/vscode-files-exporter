CATALOGUE = {"SKU-1": 19.9, "SKU-2": 45.0, "SKU-3": 7.5}
SALE = {"SKU-2": 0.2}


def price_for(sku: str) -> float:
    """List price, minus the current sale discount."""
    price = CATALOGUE[sku]
    return round(price * (1 - SALE.get(sku, 0.0)), 2)
