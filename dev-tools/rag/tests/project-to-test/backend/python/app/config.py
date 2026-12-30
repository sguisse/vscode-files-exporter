import os


def warehouse_code() -> str:
    return os.getenv("WAREHOUSE_CODE", "LILLE")
