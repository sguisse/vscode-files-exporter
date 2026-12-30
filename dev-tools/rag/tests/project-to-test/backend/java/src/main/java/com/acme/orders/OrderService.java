package com.acme.orders;

import java.math.BigDecimal;
import java.util.UUID;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.stereotype.Service;

@Service
public class OrderService {
    private final PricingClient pricing;
    private final OrderValidator validator;
    private final OrderRepository repository;
    private final KafkaTemplate<String, String> kafkaTemplate;

    public OrderService(PricingClient pricing, OrderValidator validator, OrderRepository repository,
            KafkaTemplate<String, String> kafkaTemplate) {
        this.pricing = pricing;
        this.validator = validator;
        this.repository = repository;
        this.kafkaTemplate = kafkaTemplate;
    }

    /** Prices and reserves every line, saves the order, then announces it. */
    public Order place(Order request) {
        validator.check(request);
        BigDecimal total = BigDecimal.ZERO;
        for (Order.Line line : request.lines()) {
            total = total.add(pricing.price(line.sku()).multiply(BigDecimal.valueOf(line.quantity())));
            pricing.reserve(line);
        }
        Order order = new Order(UUID.randomUUID().toString(), request.customerId(), request.lines(), total, "CREATED");
        repository.save(order);
        kafkaTemplate.send("orders.created", order.id());
        return order;
    }

    public Order byId(String id) {
        return repository.load(id);
    }
}
