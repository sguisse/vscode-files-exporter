from app.config import warehouse_code
from app.db import execute


def reserve(sku: str, quantity: int) -> bool:
    """Takes the units out of the warehouse, only when enough are left."""
    updated = execute(
        "update stock set available = available - %s where sku = %s and warehouse = %s and available >= %s",
        (quantity, sku, warehouse_code(), quantity),
    )
    return updated == 1
