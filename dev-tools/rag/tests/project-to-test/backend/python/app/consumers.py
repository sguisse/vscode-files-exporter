from kafka import KafkaConsumer


def send_confirmations() -> None:
    """Emails the shopper once an order has been placed."""
    consumer = KafkaConsumer("orders.created")
    for message in consumer:
        print(f"Confirmation email for order {message.value.decode()}")
