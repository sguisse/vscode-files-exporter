from fastapi import FastAPI, HTTPException

from app.analytics import store_event
from app.pricing import price_for
from app.recommendations import recommend
from app.stock import reserve

app = FastAPI()


@app.get("/prices/{sku}")
def get_price(sku: str) -> float:
    return price_for(sku)


@app.post("/stock/reservations")
def reserve_stock(line: dict) -> None:
    if not reserve(line["sku"], line["quantity"]):
        raise HTTPException(status_code=409, detail="Out of stock")


@app.get("/api/recommendations/{customer_id}")
def recommendations(customer_id: str) -> list:
    return recommend(customer_id)


@app.post("/api/events")
def record_event(event: dict) -> None:
    store_event(event["name"], event["at"])
