import { and, eq, notInArray, sql } from "drizzle-orm";

import { db } from "../client";
import { attributions, lineItems, referralCodes } from "../schema";
import type { ReferralCode } from "../schema";

/** Normalize a referral code the same way the storefront will (?ref=...). */
export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export async function ensureReferralCode(input: {
  code: string;
  partnerName: string;
  partnerEmail?: string;
  commissionBps?: number;
}): Promise<ReferralCode> {
  const rows = await db
    .insert(referralCodes)
    .values({
      code: normalizeReferralCode(input.code),
      partnerName: input.partnerName,
      partnerEmail: input.partnerEmail,
      commissionBps: input.commissionBps ?? 500,
    })
    .onConflictDoUpdate({
      target: referralCodes.code,
      set: {
        partnerName: input.partnerName,
        partnerEmail: input.partnerEmail,
        commissionBps: input.commissionBps ?? 500,
      },
    })
    .returning();

  return rows[0]!;
}

/**
 * Attribute every line item of an order to a referral code (task 12).
 * Idempotent: the (line_item_id, referral_code_id) unique constraint means
 * replaying the same webhook creates no extra rows. Returns the number of
 * attribution rows created on *this* call.
 */
export async function attributeOrderToReferral(
  orderId: string,
  rawCode: string,
): Promise<number> {
  const code = normalizeReferralCode(rawCode);
  const referral = await db
    .select()
    .from(referralCodes)
    .where(eq(referralCodes.code, code))
    .limit(1);
  const found = referral[0];
  if (!found || !found.active) return 0;

  // Line items that don't already have an attribution for this code.
  const existing = db
    .select({ lineItemId: attributions.lineItemId })
    .from(attributions)
    .where(eq(attributions.referralCodeId, found.id));

  const targets = await db
    .select({ id: lineItems.id, totalMinor: lineItems.totalMinor })
    .from(lineItems)
    .where(
      and(eq(lineItems.orderId, orderId), notInArray(lineItems.id, existing)),
    );

  if (targets.length === 0) return 0;

  const rows = await db
    .insert(attributions)
    .values(
      targets.map((item) => ({
        lineItemId: item.id,
        referralCodeId: found.id,
        commissionBps: found.commissionBps,
        attributedMinor: Math.round(
          (item.totalMinor * found.commissionBps) / 10_000,
        ),
      })),
    )
    .onConflictDoNothing()
    .returning({ id: attributions.id });

  return rows.length;
}

/**
 * Reverse attribution for refunded line items, proportionally to the refund
 * (task 12: recompute from refund line items, not order totals).
 */
export async function reverseAttributionForLineItem(
  lineItemShopifyGid: string,
  refundedMinor: number,
): Promise<void> {
  await db.execute(sql`
    UPDATE attributions AS a
    SET reversed_minor = LEAST(
      a.attributed_minor,
      a.reversed_minor + ROUND(${refundedMinor} * a.commission_bps / 10000.0)
    )
    FROM line_items AS li
    WHERE a.line_item_id = li.id
      AND li.shopify_gid = ${lineItemShopifyGid}
  `);
}

/** List referral codes with net attributed revenue (dashboard, task 14). */
export async function listReferralPerformance() {
  return db
    .select({
      code: referralCodes.code,
      partnerName: referralCodes.partnerName,
      partnerEmail: referralCodes.partnerEmail,
      active: referralCodes.active,
      commissionBps: referralCodes.commissionBps,
      attributedMinor: sql<number>`COALESCE(SUM(${attributions.attributedMinor}), 0)::int`,
      reversedMinor: sql<number>`COALESCE(SUM(${attributions.reversedMinor}), 0)::int`,
      netMinor: sql<number>`COALESCE(SUM(${attributions.attributedMinor} - ${attributions.reversedMinor}), 0)::int`,
      orders: sql<number>`COUNT(DISTINCT li.order_id)::int`,
    })
    .from(referralCodes)
    .leftJoin(attributions, eq(attributions.referralCodeId, referralCodes.id))
    .leftJoin(lineItems, eq(lineItems.id, attributions.lineItemId))
    .groupBy(
      referralCodes.id,
      referralCodes.code,
      referralCodes.partnerName,
      referralCodes.partnerEmail,
      referralCodes.active,
      referralCodes.commissionBps,
    )
    .orderBy(sql`COALESCE(SUM(${attributions.attributedMinor} - ${attributions.reversedMinor}), 0) DESC`);
}
