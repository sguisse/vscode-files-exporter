package com.acme.orders;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class OrderValidator {
    private final int maxLines;

    public OrderValidator(@Value("${orders.max-lines}") int maxLines) {
        this.maxLines = maxLines;
    }

    public void check(Order order) {
        if (order.lines().isEmpty() || order.lines().size() > maxLines) {
            throw new IllegalArgumentException("An order needs between 1 and " + maxLines + " lines");
        }
    }
}
