package com.acme.money;

public class Money {
    private final double value;

    public Money(double value) {
        this.value = value;
    }

    public static Money of(double value) {
        return new Money(value);
    }

    public String format() {
        return value + " EUR";
    }
}
