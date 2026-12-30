package com.acme.orders;

import java.math.BigDecimal;
import java.util.List;

public record Order(String id, String customerId, List<Line> lines, BigDecimal total, String status) {
    public record Line(String sku, int quantity) {
    }
}
