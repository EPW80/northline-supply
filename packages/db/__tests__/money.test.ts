import { describe, expect, it } from "vitest";

import {
  currencyMinorUnitFactor,
  findAttribute,
  fromMinorUnits,
  toMinorUnits,
} from "../src/money";

describe("toMinorUnits", () => {
  it("converts decimal strings to minor units", () => {
    expect(toMinorUnits("12.34", "USD")).toBe(1234);
    expect(toMinorUnits("0.99", "USD")).toBe(99);
    expect(toMinorUnits("1000", "USD")).toBe(100000);
  });

  it("handles zero-decimal currencies", () => {
    expect(toMinorUnits("1200", "JPY")).toBe(1200);
    expect(toMinorUnits("55000", "KRW")).toBe(55000);
    expect(currencyMinorUnitFactor("jpy")).toBe(1);
    expect(currencyMinorUnitFactor("usd")).toBe(100);
  });

  it("rounds half-up beyond two decimals", () => {
    expect(toMinorUnits("12.345", "USD")).toBe(1235);
    expect(toMinorUnits("12.344", "USD")).toBe(1234);
  });

  it("rejects invalid amounts", () => {
    expect(() => toMinorUnits("abc", "USD")).toThrow();
    expect(() => toMinorUnits("-1", "USD")).toThrow();
    expect(() => toMinorUnits(Number.NaN, "USD")).toThrow();
  });
});

describe("fromMinorUnits", () => {
  it("formats minor units back to decimal strings", () => {
    expect(fromMinorUnits(1234, "USD")).toBe("12.34");
    expect(fromMinorUnits(1200, "JPY")).toBe("1200");
  });
});

describe("findAttribute", () => {
  const attributes = [
    { name: "referral_code", value: "northline-mark" },
    { name: "source", value: "" },
  ];

  it("finds an attribute by name", () => {
    expect(findAttribute(attributes, "referral_code")).toBe("northline-mark");
  });

  it("ignores empty values and missing attributes", () => {
    expect(findAttribute(attributes, "source")).toBeUndefined();
    expect(findAttribute(attributes, "nope")).toBeUndefined();
    expect(findAttribute(null, "referral_code")).toBeUndefined();
  });
});
