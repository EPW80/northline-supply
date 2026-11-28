import { eq, sql } from "drizzle-orm";

import { db } from "../client";
import { webhookEvents } from "../schema";

export interface IncomingWebhook {
  /** X-Shopify-Webhook-Id header. */
  webhookId: string;
  topic: string;
  shopDomain: string;
  apiVersion?: string;
}

/**
 * A `received` claim older than this is treated as abandoned (the process
 * died or timed out mid-handler) and may be claimed again. Shopify waits 5 s
 * for a response, so a live handler never legitimately holds a claim this long.
 */
export const STALE_CLAIM_SECONDS = 60;

/**
 * Result of trying to claim a delivery:
 * - `claimed`: this request owns the delivery and must process it.
 * - `processed`: an earlier delivery with this ID already succeeded. Respond
 *   200 so Shopify stops retrying.
 * - `in-progress`: another request is processing it right now. Respond with a
 *   non-2xx status so Shopify retries later, in case that request fails.
 */
export type WebhookClaim =
  | { status: "claimed"; id: string }
  | { status: "processed" }
  | { status: "in-progress" };

/**
 * Record a webhook delivery, deduped on X-Shopify-Webhook-Id (task 11).
 *
 * The first delivery inserts a `received` row. A redelivery of the same ID
 * takes the claim over only if the earlier attempt `failed` or went stale, so
 * a failed delivery is processed again when Shopify retries it instead of
 * being acknowledged and dropped.
 */
export async function claimWebhook(
  input: IncomingWebhook,
): Promise<WebhookClaim> {
  const rows = await db
    .insert(webhookEvents)
    .values({
      shopifyWebhookId: input.webhookId,
      topic: input.topic,
      shopDomain: input.shopDomain,
      apiVersion: input.apiVersion,
    })
    .onConflictDoUpdate({
      target: webhookEvents.shopifyWebhookId,
      set: {
        status: "received",
        error: null,
        receivedAt: sql`NOW()`,
        processedAt: null,
      },
      setWhere: sql`${webhookEvents.status} = 'failed' OR (
        ${webhookEvents.status} = 'received'
        AND ${webhookEvents.receivedAt} < NOW() - make_interval(secs => ${STALE_CLAIM_SECONDS})
      )`,
    })
    .returning({ id: webhookEvents.id });

  const claimed = rows[0];
  if (claimed) return { status: "claimed", id: claimed.id };

  const existing = await db
    .select({ status: webhookEvents.status })
    .from(webhookEvents)
    .where(eq(webhookEvents.shopifyWebhookId, input.webhookId))
    .limit(1);

  return existing[0]?.status === "processed"
    ? { status: "processed" }
    : { status: "in-progress" };
}

export async function markWebhookProcessed(id: string): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ status: "processed", processedAt: new Date(), error: null })
    .where(eq(webhookEvents.id, id));
}

export async function markWebhookFailed(
  id: string,
  error: string,
): Promise<void> {
  await db
    .update(webhookEvents)
    .set({ status: "failed", processedAt: new Date(), error })
    .where(eq(webhookEvents.id, id));
}
