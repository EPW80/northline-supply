import type { OrderIngest } from "@northline/db";
import { findAttribute, toMinorUnits } from "@northline/db";

export interface OrderWebhookLineItem {
  id?: number;
  admin_graphql_api_id?: string;
  sku?: string;
  title?: string;
  variant_title?: string | null;
  quantity?: number;
  price?: string;
}

export interface OrderWebhookPayload {
  id?: number;
  admin_graphql_api_id?: string;
  order_number?: number;
  created_at?: string;
  updated_at?: string;
  financial_status?: string;
  currency?: string;
  subtotal_price?: string;
  total_price?: string;
  total_tax?: string;
  test?: boolean;
  email?: string;
  customer?: { email?: string } | null;
  note_attributes?: Array<{ name?: string; value?: string }>;
  line_items?: OrderWebhookLineItem[];
}

export const REFERRAL_ATTRIBUTE = "referral_code";

/**
 * Map an `orders/create` (REST-format) webhook payload onto the DB ingest
 * shape. Kept pure so it can be unit tested without Shopify (task 12 test:
 * "replaying the same webhook twice produces no extra rows").
 */
export function parseOrderWebhook(
  shopDomain: string,
  payload: OrderWebhookPayload,
): OrderIngest {
  if (!payload.admin_graphql_api_id || !payload.id) {
    throw new Error("Order payload missing GraphQL id");
  }
  if (!payload.currency) {
    throw new Error("Order payload missing currency");
  }
  if (!payload.line_items) {
    throw new Error("Order payload missing line_items");
  }

  const currency = payload.currency;
  const email = payload.email ?? payload.customer?.email ?? null;

  return {
    shopifyGid: payload.admin_graphql_api_id,
    orderNumber: payload.order_number ?? payload.id,
    shopDomain,
    placedAt: new Date(payload.created_at ?? Date.now()),
    shopifyUpdatedAt: new Date(payload.updated_at ?? Date.now()),
    financialStatus: payload.financial_status ?? null,
    currency,
    subtotalMinor: toMinorUnits(payload.subtotal_price ?? "0", currency),
    totalMinor: toMinorUnits(payload.total_price ?? "0", currency),
    totalTaxMinor: payload.total_tax
      ? toMinorUnits(payload.total_tax, currency)
      : null,
    customerEmail: email,
    attributes: payload.note_attributes ?? [],
    isTest: payload.test ?? false,
    raw: payload as unknown as Record<string, unknown>,
    lineItems: payload.line_items.map((item) => {
      if (!item.sku) {
        throw new Error(`Line item ${item.id} missing sku`);
      }
      const unitPriceMinor = toMinorUnits(item.price ?? "0", currency);
      return {
        shopifyGid:
          item.admin_graphql_api_id ?? `gid://shopify/LineItem/${item.id}`,
        sku: item.sku,
        title: item.title ?? item.sku,
        variantTitle: item.variant_title ?? null,
        quantity: item.quantity ?? 1,
        unitPriceMinor,
        totalMinor: unitPriceMinor * (item.quantity ?? 1),
      };
    }),
  };
}

/** Pull the referral code the storefront stored in cart attributes. */
export function referralCodeFromOrder(
  payload: Pick<OrderWebhookPayload, "note_attributes">,
): string | undefined {
  return findAttribute(payload.note_attributes, REFERRAL_ATTRIBUTE);
}

