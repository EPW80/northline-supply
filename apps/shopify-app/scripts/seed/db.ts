/**
 * Postgres-side seeding: referral partners, synthetic orders with referral
 * attributes, and inventory snapshots — so the analytics dashboard (tasks
 * 13–14) has data before real webhook traffic exists.
 *
 * Reuses the exact ingest path webhooks use (`upsertOrder` +
 * `attributeOrderToReferral`), so re-running is idempotent by construction.
 */
import {
  attributeOrderToReferral,
  ensureReferralCode,
  recordInventorySnapshot,
  upsertOrder,
} from "@northline/db";

import { PRODUCTS, REFERRAL_PARTNERS } from "./catalog";

/** Deterministic RNG so repeated runs produce the same dataset. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function seedDatabase(options: {
  shopDomain: string;
  orderCount?: number;
}): Promise<void> {
  const orderCount = options.orderCount ?? 200;

  console.log("Seeding referral codes…");
  for (const partner of REFERRAL_PARTNERS) {
    await ensureReferralCode(partner);
    console.log(`  ✓ ${partner.code}`);
  }

  const random = mulberry32(20261019);
  const now = Date.now();

  console.log(`Upserting ${orderCount} synthetic orders…`);
  for (let i = 1; i <= orderCount; i++) {
    const itemCount = 1 + Math.floor(random() * 3); // 1–3 line items
    const picked = new Set<number>();
    const items = [];
    while (items.length < itemCount) {
      const productIndex = Math.floor(random() * PRODUCTS.length);
      if (picked.has(productIndex)) continue;
      picked.add(productIndex);
      const product = PRODUCTS[productIndex]!;
      const variant = product.variants[Math.floor(random() * product.variants.length)]!;
      const quantity = 1 + Math.floor(random() * 6);
      const unitPrice = Number.parseFloat(variant.price);
      items.push({
        product,
        variant,
        quantity,
        unitPriceMinor: Math.round(unitPrice * 100),
        totalMinor: Math.round(unitPrice * quantity * 100),
      });
    }

    const subtotalMinor = items.reduce((sum, item) => sum + item.totalMinor, 0);
    const totalMinor = Math.round(subtotalMinor * 1.08); // ~8% tax
    const daysAgo = Math.floor(random() * 60); // spread over 60 days
    const placedAt = new Date(now - daysAgo * DAY_MS);

    // ~30% of orders carry a referral code (the storefront ?ref= flow).
    const referred = random() < 0.3;
    const partner = REFERRAL_PARTNERS[Math.floor(random() * REFERRAL_PARTNERS.length)]!;
    const attributes = referred
      ? [{ name: "referral_code", value: partner.code }]
      : [];

    const { id: orderId } = await upsertOrder({
      shopifyGid: `gid://shopify/Order/seeded-${i}`,
      orderNumber: 1000 + i,
      shopDomain: options.shopDomain,
      placedAt,
      shopifyUpdatedAt: placedAt,
      financialStatus: "paid",
      currency: "USD",
      subtotalMinor,
      totalMinor,
      totalTaxMinor: totalMinor - subtotalMinor,
      customerEmail: `buyer${i}@example.com`,
      attributes,
      isTest: true,
      raw: { seeded: true, orderNumber: 1000 + i },
      lineItems: items.map((item, index) => ({
        shopifyGid: `gid://shopify/LineItem/seeded-${i}-${index}`,
        sku: item.variant.sku,
        title: item.product.title,
        variantTitle: item.variant.optionValues[0]!.name,
        quantity: item.quantity,
        unitPriceMinor: item.unitPriceMinor,
        totalMinor: item.totalMinor,
      })),
    });

    if (referred) {
      await attributeOrderToReferral(orderId, partner.code);
    }

    if (i % 25 === 0) console.log(`  … ${i}/${orderCount}`);
  }

  console.log("Seeding inventory snapshots…");
  for (const product of PRODUCTS) {
    for (const variant of product.variants) {
      await recordInventorySnapshot({
        sku: variant.sku,
        available: Math.floor(random() * 400),
        inventoryItemGid: `gid://shopify/InventoryItem/seeded-${variant.sku}`,
      });
    }
  }

  console.log("Done. Re-running this script updates rows without duplicating.");
}
