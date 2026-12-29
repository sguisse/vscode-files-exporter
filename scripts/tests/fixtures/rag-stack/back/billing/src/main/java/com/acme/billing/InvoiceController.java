package com.acme.billing;

@RestController
@RequestMapping("/invoices")
public class InvoiceController {
    @Value("${billing.rate}")
    private double rate;

    @Value("${server.port:8080}")
    private int port;

    private final OrdersClient orders;
    private final KafkaTemplate<String, String> kafka;

    public InvoiceController(OrdersClient orders, KafkaTemplate<String, String> kafka) {
        this.orders = orders;
        this.kafka = kafka;
    }

    @GetMapping("/{id}")
    public String invoice(String id) {
        this.kafka.send("invoices", id);
        return this.orders.order(id) + this.rate;
    }

    public int port() {
        return this.port;
    }
}
