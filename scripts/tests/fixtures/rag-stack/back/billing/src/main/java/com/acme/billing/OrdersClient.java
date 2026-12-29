package com.acme.billing;

@FeignClient(name = "orders-api")
public interface OrdersClient {
    @GetMapping("/orders/{id}")
    String order(String id);
}
