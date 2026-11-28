import { describe, expect, it } from "vitest";

import {
  lineItemSku,
  parseOrderWebhook,
  referralCodeFromOrder,
  type OrderWebhookPayload,
} from "../order-webhook";

const SHOP = "test-shop.myshopify.com";

function payload(overrides: Partial<OrderWebhookPayload> = {}): OrderWebhookPayload {
  return {
    id: 5_678_901_234_567,
    admin_graphql_api_id: "gid://shopify/Order/5678901234567",
    order_number: 1042,
    created_at: "2026-11-20T10:00:00Z",
    updated_at: "2026-11-20T10:05:00Z",
    financial_status: "paid",
    currency: "USD",
    subtotal_price: "45.00",
    total_price: "48.60",
    total_tax: "3.60",
    email: "buyer@example.com",
    note_attributes: [{ name: "referral_code", value: "NORTHLINE-MARK" }],
    line_items: [
      {
        id: 111,
        admin_graphql_api_id: "gid://shopify/LineItem/111",
        variant_id: 222,
        sku: "NL-MUG-01",
        title: "Camp Mug",
        quantity: 3,
        price: "15.00",
      },
    ],
    ...overrides,
  };
}

describe("parseOrderWebhook", () => {
  it("maps a REST order payload to minor units", () => {
    const ingest = parseOrderWebhook(SHOP, payload());
    expect(ingest).toMatchObject({
      shopifyGid: "gid://shopify/Order/5678901234567",
      orderNumber: 1042,
      shopDomain: SHOP,
      currency: "USD",
      subtotalMinor: 4500,
      totalMinor: 4860,
      totalTaxMinor: 360,
      customerEmail: "buyer@example.com",
    });
    expect(ingest.lineItems).toEqual([
      expect.objectContaining({
        shopifyGid: "gid://shopify/LineItem/111",
        sku: "NL-MUG-01",
        quantity: 3,
        unitPriceMinor: 1500,
        totalMinor: 4500,
      }),
    ]);
  });

  it("accepts line items without a SKU instead of failing the order", () => {
    const ingest = parseOrderWebhook(
      SHOP,
      payload({
        line_items: [
          { id: 1, variant_id: 99, sku: null, title: "Gift card", quantity: 1, price: "25.00" },
          { id: 2, variant_id: null, sku: "", title: "Custom item", quantity: 1, price: "5.00" },
        ],
      }),
    );
    expect(ingest.lineItems.map((item) => item.sku)).toEqual([
      "NO-SKU-variant-99",
      "NO-SKU-line-2",
    ]);
  });

  it("never uses the 64-bit order id as the order number", () => {
    expect(() =>
      parseOrderWebhook(SHOP, payload({ order_number: undefined })),
    ).toThrow(/order_number/);
  });

  it("rejects payloads without a GraphQL id or currency", () => {
    expect(() =>
      parseOrderWebhook(SHOP, payload({ admin_graphql_api_id: undefined })),
    ).toThrow(/GraphQL id/);
    expect(() => parseOrderWebhook(SHOP, payload({ currency: undefined }))).toThrow(
      /currency/,
    );
  });
});

describe("lineItemSku", () => {
  it("trims real SKUs", () => {
    expect(lineItemSku({ sku: "  NL-1  ", variant_id: 1, id: 1 })).toBe("NL-1");
  });
});

describe("referralCodeFromOrder", () => {
  it("reads the referral_code cart attribute", () => {
    expect(referralCodeFromOrder(payload())).toBe("NORTHLINE-MARK");
  });

  it("returns undefined when there is none", () => {
    expect(referralCodeFromOrder(payload({ note_attributes: [] }))).toBeUndefined();
  });
});
