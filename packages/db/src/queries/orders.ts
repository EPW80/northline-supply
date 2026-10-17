import { and, eq, sql } from "drizzle-orm";

import { db } from "../client";
import { lineItems, orders } from "../schema";
import type { NewLineItem, NewOrder } from "../schema";

export interface OrderIngest extends Omit<NewOrder, "id"> {
  lineItems: Array<Omit<NewLineItem, "id" | "orderId">>;
}

/**
 * Upsert an order keyed by its Shopify GID. Stale payloads (older
 * shopify_updated_at than what we already stored) never overwrite fresher
 * rows — `setWhere` compares against the incoming value (task 11).
 */
export async function upsertOrder(order: OrderIngest): Promise<{ id: string }> {
  const { lineItems: items, ...orderRow } = order;

  const rows = await db
    .insert(orders)
    .values(orderRow)
    .onConflictDoUpdate({
      target: orders.shopifyGid,
      set: {
        orderNumber: orderRow.orderNumber,
        shopDomain: orderRow.shopDomain,
        placedAt: orderRow.placedAt,
        shopifyUpdatedAt: orderRow.shopifyUpdatedAt,
        financialStatus: orderRow.financialStatus,
        currency: orderRow.currency,
        subtotalMinor: orderRow.subtotalMinor,
        totalMinor: orderRow.totalMinor,
        totalTaxMinor: orderRow.totalTaxMinor,
        customerEmail: orderRow.customerEmail,
        attributes: orderRow.attributes,
        isTest: orderRow.isTest,
        raw: orderRow.raw,
      },
      setWhere: sql`${orders.shopifyUpdatedAt} <= excluded.shopify_updated_at`,
    })
    .returning({ id: orders.id });

  const orderId = rows[0]!.id;

  for (const item of items) {
    await db
      .insert(lineItems)
      .values({ ...item, orderId })
      .onConflictDoUpdate({
        target: lineItems.shopifyGid,
        set: {
          sku: item.sku,
          title: item.title,
          variantTitle: item.variantTitle,
          quantity: item.quantity,
          unitPriceMinor: item.unitPriceMinor,
          totalMinor: item.totalMinor,
        },
      });
  }

  return { id: orderId };
}

/** Add refund totals to an order and its line items (task 12). */
export async function applyRefundToOrder(
  orderShopifyGid: string,
  refund: {
    refundedMinor: number;
    lineItems?: Array<{
      shopifyGid: string;
      refundedQuantity?: number;
      refundedMinor: number;
    }>;
  },
): Promise<void> {
  const order = await db
    .select({ id: orders.id, currency: orders.currency })
    .from(orders)
    .where(eq(orders.shopifyGid, orderShopifyGid))
    .limit(1);
  const found = order[0];
  if (!found) return;

  await db
    .update(orders)
    .set({
      refundedMinor: sql`${orders.refundedMinor} + ${refund.refundedMinor}`,
    })
    .where(eq(orders.id, found.id));

  for (const item of refund.lineItems ?? []) {
    await db
      .update(lineItems)
      .set({
        refundedQuantity: sql`${lineItems.refundedQuantity} + ${item.refundedQuantity ?? 0}`,
        refundedMinor: sql`${lineItems.refundedMinor} + ${item.refundedMinor}`,
      })
      .where(
        and(
          eq(lineItems.orderId, found.id),
          eq(lineItems.shopifyGid, item.shopifyGid),
        ),
      );
  }
}
