import { and, eq, sql } from "drizzle-orm";

import { db } from "../client";
import { lineItems, orders } from "../schema";
import type { NewLineItem, NewOrder } from "../schema";

export interface OrderIngest extends Omit<NewOrder, "id"> {
  lineItems: Array<Omit<NewLineItem, "id" | "orderId">>;
}

export interface UpsertOrderResult {
  id: string;
  /** false when the stored row was fresher and the payload was ignored. */
  written: boolean;
}

/**
 * Upsert an order and its line items, keyed by Shopify GIDs, in one
 * transaction (task 11), so a failure never leaves an order with only some of
 * its lines.
 *
 * Stale payloads (older shopify_updated_at than the stored row) never
 * overwrite fresher data: the order upsert's `setWhere` skips the update, and
 * the line items are left alone. The existing order id is still returned so
 * callers can carry on (for example, attribution is idempotent).
 */
export async function upsertOrder(
  order: OrderIngest,
): Promise<UpsertOrderResult> {
  const { lineItems: items, ...orderRow } = order;

  return db.transaction(async (tx) => {
    const rows = await tx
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

    const written = rows[0];
    if (!written) {
      // A fresher version is already stored. ON CONFLICT ... WHERE false
      // returns no row, so look the id up instead of assuming one.
      const existing = await tx
        .select({ id: orders.id })
        .from(orders)
        .where(eq(orders.shopifyGid, orderRow.shopifyGid))
        .limit(1);
      const found = existing[0];
      if (!found) {
        throw new Error(`Order ${orderRow.shopifyGid} vanished during upsert`);
      }
      return { id: found.id, written: false };
    }

    // One statement for all lines. Dedupe by GID first: Postgres rejects an
    // ON CONFLICT DO UPDATE that touches the same row twice.
    const uniqueItems = [
      ...new Map(items.map((item) => [item.shopifyGid, item])).values(),
    ];
    if (uniqueItems.length > 0) {
      await tx
        .insert(lineItems)
        .values(uniqueItems.map((item) => ({ ...item, orderId: written.id })))
        .onConflictDoUpdate({
          target: lineItems.shopifyGid,
          set: {
            sku: sql`excluded.sku`,
            title: sql`excluded.title`,
            variantTitle: sql`excluded.variant_title`,
            quantity: sql`excluded.quantity`,
            unitPriceMinor: sql`excluded.unit_price_minor`,
            totalMinor: sql`excluded.total_minor`,
          },
          // A line item GID belongs to exactly one order; never re-parent it.
          setWhere: sql`${lineItems.orderId} = excluded.order_id`,
        });
    }

    return { id: written.id, written: true };
  });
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
