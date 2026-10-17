import { eq } from "drizzle-orm";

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
 * Record a webhook delivery. Returns the event id the *first* time a given
 * X-Shopify-Webhook-Id is seen, and `null` on duplicate delivery — the unique
 * constraint on shopify_webhook_id is the dedupe (task 11 / risk table).
 */
export async function claimWebhook(
  input: IncomingWebhook,
): Promise<{ id: string } | null> {
  const rows = await db
    .insert(webhookEvents)
    .values({
      shopifyWebhookId: input.webhookId,
      topic: input.topic,
      shopDomain: input.shopDomain,
      apiVersion: input.apiVersion,
    })
    .onConflictDoNothing({ target: webhookEvents.shopifyWebhookId })
    .returning({ id: webhookEvents.id });

  return rows[0] ?? null;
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
