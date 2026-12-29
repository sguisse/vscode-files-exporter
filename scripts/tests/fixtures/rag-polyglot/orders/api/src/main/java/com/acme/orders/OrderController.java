package com.acme.orders;

public class OrderController {
    public String get(OrderService service, String id) {
        return service.describe(id);
    }
}
