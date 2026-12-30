package com.acme.orders;

import java.math.BigDecimal;
import java.util.List;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class OrderRepository {
    private final JdbcTemplate jdbc;

    public OrderRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void save(Order order) {
        jdbc.update("insert into orders (id, customer_id, total, status) values (?, ?, ?, ?)",
                order.id(), order.customerId(), order.total(), order.status());
    }

    public Order load(String id) {
        return jdbc.queryForObject("select id, customer_id, total, status from orders where id = ?",
                (row, index) -> new Order(row.getString("id"), row.getString("customer_id"), List.of(),
                        row.getBigDecimal("total"), row.getString("status")), id);
    }
}
