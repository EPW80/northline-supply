import { gte, sql } from "drizzle-orm";

import { db } from "../client";
import { attributions, lineItems, orders, referralCodes } from "../schema";

/**
 * SQL analytics for the Polaris dashboard (task 13).
 * Each query is written to be EXPLAIN ANALYZE friendly — capture plans in
 * docs/ when the seed orders exist.
 */

export async function averageOrderValue(sinceDays = 30) {
  const rows = await db
    .select({
      orderCount: sql<number>`COUNT(*)::int`,
      revenueMinor: sql<number>`COALESCE(SUM(${orders.totalMinor} - ${orders.refundedMinor}), 0)::bigint`,
      aovMinor: sql<number>`COALESCE(AVG(${orders.totalMinor} - ${orders.refundedMinor}), 0)::bigint`,
    })
    .from(orders)
    .where(gte(orders.placedAt, sql`NOW() - ${`${sinceDays} days`}::interval`));
  return rows[0] ?? { orderCount: 0, revenueMinor: 0, aovMinor: 0 };
}

export async function topSkus(sinceDays = 30, limit = 10) {
  return db
    .select({
      sku: lineItems.sku,
      title: lineItems.title,
      unitsSold: sql<number>`SUM(${lineItems.quantity} - ${lineItems.refundedQuantity})::int`,
      revenueMinor: sql<number>`SUM(${lineItems.totalMinor} - ${lineItems.refundedMinor})::bigint`,
    })
    .from(lineItems)
    .innerJoin(orders, sql`${orders.id} = ${lineItems.orderId}`)
    .where(gte(orders.placedAt, sql`NOW() - ${`${sinceDays} days`}::interval`))
    .groupBy(lineItems.sku, lineItems.title)
    .orderBy(sql`SUM(${lineItems.totalMinor} - ${lineItems.refundedMinor}) DESC`)
    .limit(limit);
}

/** Partner (referral) revenue, net of reversals (task 13). */
export async function partnerRevenue(sinceDays = 30) {
  return db
    .select({
      code: referralCodes.code,
      partnerName: referralCodes.partnerName,
      netMinor: sql<number>`SUM(${attributions.attributedMinor} - ${attributions.reversedMinor})::bigint`,
    })
    .from(attributions)
    .innerJoin(referralCodes, sql`${referralCodes.id} = ${attributions.referralCodeId}`)
    .innerJoin(lineItems, sql`${lineItems.id} = ${attributions.lineItemId}`)
    .innerJoin(orders, sql`${orders.id} = ${lineItems.orderId}`)
    .where(gte(orders.placedAt, sql`NOW() - ${`${sinceDays} days`}::interval`))
    .groupBy(referralCodes.code, referralCodes.partnerName)
    .orderBy(
      sql`SUM(${attributions.attributedMinor} - ${attributions.reversedMinor}) DESC`,
    );
}

/** Sell-through: units sold vs. units sold + latest stock on hand. */
export async function sellThrough(sinceDays = 30, limit = 10) {
  return db.execute(sql`
    WITH sold AS (
      SELECT li.sku, SUM(li.quantity - li.refunded_quantity) AS units
      FROM line_items li
      JOIN orders o ON o.id = li.order_id
      WHERE o.placed_at >= NOW() - ${`${sinceDays} days`}::interval
      GROUP BY li.sku
    ), stock AS (
      SELECT DISTINCT ON (sku) sku, available
      FROM inventory_snapshots
      ORDER BY sku, captured_at DESC
    )
    SELECT sold.sku,
           sold.units,
           COALESCE(stock.available, 0) AS available,
           ROUND(100.0 * sold.units / NULLIF(sold.units + COALESCE(stock.available, 0), 0), 1) AS sell_through_pct
    FROM sold LEFT JOIN stock USING (sku)
    ORDER BY sell_through_pct DESC NULLS LAST
    LIMIT ${limit}
  `);
}
