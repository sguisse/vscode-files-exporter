package com.acme.orders;

import java.math.BigDecimal;
import org.springframework.cloud.openfeign.FeignClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;

/** The Python service owns prices and stock. */
@FeignClient(name = "python", url = "${pricing.url}")
public interface PricingClient {
    @GetMapping("/prices/{sku}")
    BigDecimal price(@PathVariable String sku);

    @PostMapping("/stock/reservations")
    void reserve(@RequestBody Order.Line line);
}
