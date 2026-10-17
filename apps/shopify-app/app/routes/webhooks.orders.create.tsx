import type { ActionFunctionArgs } from "@remix-run/node";
import {
  attributeOrderToReferral,
  claimWebhook,
  markWebhookFailed,
  markWebhookProcessed,
  upsertOrder,
} from "@northline/db";

import { authenticate } from "../shopify.server";
import {
  parseOrderWebhook,
  referralCodeFromOrder,
  type OrderWebhookPayload,
} from "../lib/order-webhook";

/**
 * orders/create → orders row (+line items) → referral attribution.
 *
 * Safety properties (task 11 / 12):
 * - HMAC is verified by `authenticate.webhook` on the raw body before parsing.
 * - Duplicate deliveries are dropped via the unique X-Shopify-Webhook-Id.
 * - All writes are upserts keyed on Shopify GIDs, so replays are idempotent.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, shop, topic } = await authenticate.webhook(request);

  const webhookId = request.headers.get("X-Shopify-Webhook-Id");
  if (!webhookId) {
    return new Response("Missing X-Shopify-Webhook-Id", { status: 400 });
  }

  // Duplicate delivery? Nothing to do — respond 200 so Shopify stops retrying.
  const claimed = await claimWebhook({
    webhookId,
    topic,
    shopDomain: shop,
  });
  if (!claimed) return new Response();

  try {
    const ingest = parseOrderWebhook(shop, payload as OrderWebhookPayload);
    const { id: orderId } = await upsertOrder(ingest);

    const referralCode = referralCodeFromOrder(
      payload as OrderWebhookPayload,
    );
    if (referralCode) {
      const attributed = await attributeOrderToReferral(
        orderId,
        referralCode,
      );
      console.log(
        `Attributed order ${ingest.orderNumber} to ${referralCode} (${attributed} line items)`,
      );
    }

    await markWebhookProcessed(claimed.id);
  } catch (error) {
    console.error(`Failed to process ${topic} for ${shop}`, error);
    await markWebhookFailed(claimed.id, String(error));
    // 500 → Shopify retries, and dedupe means the retry resumes cleanly.
    return new Response(null, { status: 500 });
  }

  return new Response();
};
