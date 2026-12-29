package com.acme.orders;

import com.acme.money.Money;

public class OrderService {
    private final OrderRepository repository;

    public OrderService(OrderRepository repository) {
        this.repository = repository;
    }

    public String describe(String id) {
        Money total = Money.of(1);
        return this.repository.find(id) + total.format();
    }
}
