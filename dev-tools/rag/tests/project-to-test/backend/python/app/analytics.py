from app.db import execute


def store_event(name: str, at: int) -> None:
    execute("insert into events (name, at) values (%s, %s)", (name, at))
