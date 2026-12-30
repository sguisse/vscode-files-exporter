import sqlite3

connection = sqlite3.connect("shop.db", check_same_thread=False)


def execute(statement: str, parameters: tuple) -> int:
    with connection:
        return connection.execute(statement.replace("%s", "?"), parameters).rowcount
