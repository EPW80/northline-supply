/**
 * Integration tests for webhook dedupe and order ingest against a real
 * Postgres. They run only when TEST_DATABASE_URL is set, and they wipe the
 * tables in that database, so never point it at real data:
 *
 *   TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/northline_test pnpm --filter @northline/db test
 */
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

type DbModule = typeof import("../src/index");
let m: DbModule;

const SHOP = "test-shop.myshopify.com";

function orderIngest(overrides: {
  gid?: string;
  updatedAt?: Date;
  totalMinor?: number;
  lines?: Array<{ gid: string; sku: string; quantity: number; unitMinor: number }>;
} = {}) {
  const lines = overrides.lines ?? [
    { gid: "gid://shopify/LineItem/1", sku: "SKU-A", quantity: 2, unitMinor: 1000 },
    { gid: "gid://shopify/LineItem/2", sku: "SKU-B", quantity: 1, unitMinor: 500 },
  ];
  return {
    shopifyGid: overrides.gid ?? "gid://shopify/Order/1",
    orderNumber: 1001,
    shopDomain: SHOP,
    placedAt: new Date("2026-11-01T00:00:00Z"),
    shopifyUpdatedAt: overrides.updatedAt ?? new Date("2026-11-01T00:00:00Z"),
    financialStatus: "paid",
    currency: "USD",
    subtotalMinor: 2500,
    totalMinor: overrides.totalMinor ?? 2500,
    totalTaxMinor: 0,
    customerEmail: "buyer@example.com",
    attributes: [],
    isTest: true,
    raw: {},
    lineItems: lines.map((line) => ({
      shopifyGid: line.gid,
      sku: line.sku,
      title: line.sku,
      variantTitle: null,
      quantity: line.quantity,
      unitPriceMinor: line.unitMinor,
      totalMinor: line.unitMinor * line.quantity,
    })),
  };
}

describe.skipIf(!TEST_DATABASE_URL)("webhook dedupe and order ingest", () => {
  beforeAll(async () => {
    // The client reads DATABASE_URL at import time, so set it first.
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    m = await import("../src/index");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(m.db, {
      migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
    });
  });

  beforeEach(async () => {
    await m.db.execute(
      sql`TRUNCATE webhook_events, attributions, payouts, line_items, orders, referral_codes`,
    );
  });

  afterAll(async () => {
    await m?.client.end();
  });

  const delivery = { webhookId: "wh-1", topic: "orders/create", shopDomain: SHOP };

  describe("claimWebhook", () => {
    it("claims a new delivery", async () => {
      expect((await m.claimWebhook(delivery)).status).toBe("claimed");
    });

    it("acknowledges a replay of a processed delivery", async () => {
      const first = await m.claimWebhook(delivery);
      if (first.status !== "claimed") throw new Error("expected claim");
      await m.markWebhookProcessed(first.id);

      expect(await m.claimWebhook(delivery)).toEqual({ status: "processed" });
    });

    it("lets a retry take over a failed delivery", async () => {
      const first = await m.claimWebhook(delivery);
      if (first.status !== "claimed") throw new Error("expected claim");
      await m.markWebhookFailed(first.id, "boom");

      const retry = await m.claimWebhook(delivery);
      expect(retry).toEqual({ status: "claimed", id: first.id });

      const [row] = await m.db.select().from(m.webhookEvents);
      expect(row).toMatchObject({ status: "received", error: null });
    });

    it("reports a fresh in-flight delivery as in progress", async () => {
      await m.claimWebhook(delivery);
      expect(await m.claimWebhook(delivery)).toEqual({ status: "in-progress" });
    });

    it("lets a retry take over a stale in-flight delivery", async () => {
      const first = await m.claimWebhook(delivery);
      if (first.status !== "claimed") throw new Error("expected claim");
      await m.db.execute(
        sql`UPDATE webhook_events SET received_at = NOW() - INTERVAL '10 minutes'`,
      );

      expect(await m.claimWebhook(delivery)).toEqual({
        status: "claimed",
        id: first.id,
      });
    });

    it("gives the claim to exactly one of two concurrent retries", async () => {
      const first = await m.claimWebhook(delivery);
      if (first.status !== "claimed") throw new Error("expected claim");
      await m.markWebhookFailed(first.id, "boom");

      const results = await Promise.all([
        m.claimWebhook(delivery),
        m.claimWebhook(delivery),
      ]);
      expect(results.filter((r) => r.status === "claimed")).toHaveLength(1);
      expect(results.filter((r) => r.status === "in-progress")).toHaveLength(1);
    });
  });

  describe("upsertOrder", () => {
    it("writes the order and all line items", async () => {
      const result = await m.upsertOrder(orderIngest());
      expect(result.written).toBe(true);

      const lines = await m.db.select().from(m.lineItems);
      expect(lines.map((line) => line.sku).sort()).toEqual(["SKU-A", "SKU-B"]);
      expect(lines.every((line) => line.orderId === result.id)).toBe(true);
    });

    it("is idempotent when the same payload is replayed", async () => {
      const first = await m.upsertOrder(orderIngest());
      const second = await m.upsertOrder(orderIngest());

      expect(second.id).toBe(first.id);
      expect(await m.db.select().from(m.orders)).toHaveLength(1);
      expect(await m.db.select().from(m.lineItems)).toHaveLength(2);
    });

    it("ignores a stale payload without throwing", async () => {
      const fresh = await m.upsertOrder(
        orderIngest({ updatedAt: new Date("2026-11-02T00:00:00Z"), totalMinor: 9999 }),
      );
      const stale = await m.upsertOrder(
        orderIngest({
          updatedAt: new Date("2026-11-01T00:00:00Z"),
          totalMinor: 1,
          lines: [{ gid: "gid://shopify/LineItem/1", sku: "SKU-A", quantity: 99, unitMinor: 1 }],
        }),
      );

      expect(stale).toEqual({ id: fresh.id, written: false });
      const [order] = await m.db.select().from(m.orders);
      expect(order?.totalMinor).toBe(9999);
      const lineA = (await m.db.select().from(m.lineItems)).find(
        (line) => line.shopifyGid === "gid://shopify/LineItem/1",
      );
      expect(lineA?.quantity).toBe(2);
    });

    it("applies a newer payload to the order and its lines", async () => {
      await m.upsertOrder(orderIngest());
      await m.upsertOrder(
        orderIngest({
          updatedAt: new Date("2026-11-03T00:00:00Z"),
          lines: [{ gid: "gid://shopify/LineItem/1", sku: "SKU-A", quantity: 5, unitMinor: 1000 }],
        }),
      );

      const lineA = (await m.db.select().from(m.lineItems)).find(
        (line) => line.shopifyGid === "gid://shopify/LineItem/1",
      );
      expect(lineA).toMatchObject({ quantity: 5, totalMinor: 5000 });
    });

    it("rolls back the order when a line item insert fails", async () => {
      const bad = orderIngest();
      // Violates NOT NULL on line_items.sku.
      (bad.lineItems[1] as { sku: string | null }).sku = null;

      await expect(m.upsertOrder(bad)).rejects.toThrow();
      expect(await m.db.select().from(m.orders)).toHaveLength(0);
      expect(await m.db.select().from(m.lineItems)).toHaveLength(0);
    });

    it("accepts duplicate line item GIDs in one payload", async () => {
      const ingest = orderIngest({
        lines: [
          { gid: "gid://shopify/LineItem/1", sku: "SKU-A", quantity: 1, unitMinor: 100 },
          { gid: "gid://shopify/LineItem/1", sku: "SKU-A", quantity: 1, unitMinor: 100 },
        ],
      });
      await m.upsertOrder(ingest);
      expect(await m.db.select().from(m.lineItems)).toHaveLength(1);
    });
  });

  it("replaying ingest + attribution creates no extra attribution rows", async () => {
    await m.ensureReferralCode({ code: "northline-mark", partnerName: "Mark" });

    for (let i = 0; i < 2; i++) {
      const { id } = await m.upsertOrder(orderIngest());
      await m.attributeOrderToReferral(id, "NORTHLINE-MARK");
    }

    expect(await m.db.select().from(m.attributions)).toHaveLength(2);
  });
});
