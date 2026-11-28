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
 * - Deliveries are deduped on X-Shopify-Webhook-Id. A delivery that already
 *   succeeded is acknowledged; one that failed is processed again when Shopify
 *   retries it; one still being processed gets a 503 so Shopify retries later.
 * - The order and its line items are written in one transaction, keyed on
 *   Shopify GIDs, and attribution is idempotent, so a retry resumes cleanly.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const startedAt = Date.now();
  const { payload, shop, topic, apiVersion } =
    await authenticate.webhook(request);

  const webhookId = request.headers.get("X-Shopify-Webhook-Id");
  if (!webhookId) {
    return new Response("Missing X-Shopify-Webhook-Id", { status: 400 });
  }

  const claim = await claimWebhook({
    webhookId,
    topic,
    shopDomain: shop,
    apiVersion,
  });
  if (claim.status === "processed") return new Response();
  if (claim.status === "in-progress") {
    return new Response("Delivery is already being processed", {
      status: 503,
    });
  }

  try {
    const ingest = parseOrderWebhook(shop, payload as OrderWebhookPayload);
    const { id: orderId, written } = await upsertOrder(ingest);
    if (!written) {
      console.log(
        `Skipped stale ${topic} payload for order ${ingest.orderNumber}`,
      );
    }

    const referralCode = referralCodeFromOrder(payload as OrderWebhookPayload);
    if (referralCode) {
      const attributed = await attributeOrderToReferral(orderId, referralCode);
      console.log(
        `Attributed order ${ingest.orderNumber} to ${referralCode} (${attributed} line items)`,
      );
    }

    await markWebhookProcessed(claim.id);
  } catch (error) {
    console.error(`Failed to process ${topic} for ${shop}`, error);
    await markWebhookFailed(claim.id, String(error));
    // 500 → Shopify retries; claimWebhook lets the retry take the claim over.
    return new Response(null, { status: 500 });
  }

  console.log(
    `Processed ${topic} ${webhookId} for ${shop} in ${Date.now() - startedAt} ms`,
  );
  return new Response();
};
