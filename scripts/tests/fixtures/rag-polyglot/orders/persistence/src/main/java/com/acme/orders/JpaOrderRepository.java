package com.acme.orders;

public class JpaOrderRepository implements OrderRepository {
    @Override
    public String find(String id) {
        return id;
    }
}
