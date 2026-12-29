import os

from fastapi import FastAPI
from kafka import KafkaConsumer

app = FastAPI()


def consume_invoices():
    for message in KafkaConsumer("invoices"):
        print(message, os.getenv("REPORT_DIR"))


@app.get("/reports/{report_id}")
def report(report_id):
    return consume_invoices()
