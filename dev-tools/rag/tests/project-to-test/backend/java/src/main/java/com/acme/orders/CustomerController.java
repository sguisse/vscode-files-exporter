package com.acme.orders;

import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class CustomerController {
    @GetMapping("/api/customers/{id}")
    public Map<String, String> find(@PathVariable String id) {
        return Map.of("id", id, "firstName", "Camille");
    }
}
