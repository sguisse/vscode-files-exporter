from app.pricing import CATALOGUE

BOUGHT = {"42": {"SKU-1"}}


def recommend(customer_id: str) -> list:
    """Products the customer has not bought yet."""
    owned = BOUGHT.get(customer_id, set())
    return [{"sku": sku, "name": f"Product {sku}"} for sku in CATALOGUE if sku not in owned]
