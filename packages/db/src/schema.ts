/**
 * Northline Supply — Postgres schema.
 *
 * Conventions (see DEVELOPMENT_PLAN.md, task 10):
 * - Money is stored as integer minor units (cents) plus a 3-char currency code.
 * - Shopify resources are keyed by their global IDs (GID) with unique constraints,
 *   so webhook replays and out-of-order delivery can be handled with upserts.
 * - `session` matches the table shape required by
 *   @shopify/shopify-app-session-storage-drizzle.
 */
import {
  bigint,
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

/* ------------------------------------------------------------------ */
/* Shopify embedded app sessions (drizzle session-storage adapter)     */
/* ------------------------------------------------------------------ */

/**
 * NOTE: column names are camelCase (not our usual snake_case) because
 * DrizzleSessionStoragePostgres requires this exact table shape.
 */
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  shop: text("shop").notNull(),
  state: text("state").notNull(),
  isOnline: boolean("isOnline").default(false).notNull(),
  scope: text("scope"),
  expires: timestamp("expires", { mode: "date" }),
  accessToken: text("accessToken").notNull(),
  userId: bigint("userId", { mode: "number" }),
  firstName: text("firstName"),
  lastName: text("lastName"),
  email: text("email"),
  accountOwner: boolean("accountOwner"),
  locale: text("locale"),
  collaborator: boolean("collaborator"),
  emailVerified: boolean("emailVerified"),
  refreshToken: text("refreshToken"),
  refreshTokenExpires: timestamp("refreshTokenExpires", {
    mode: "date",
  }),
});



/* ------------------------------------------------------------------ */
/* Webhook dedupe ledger (task 11)                                     */
/* ------------------------------------------------------------------ */

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** X-Shopify-Webhook-Id — unique, duplicates are dropped by the DB. */
    shopifyWebhookId: text("shopify_webhook_id").notNull().unique(),
    topic: text("topic").notNull(),
    shopDomain: text("shop_domain").notNull(),
    apiVersion: text("api_version"),
    /** received | processed | failed */
    status: text("status").default("received").notNull(),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (table) => [
    index("webhook_events_topic_received_idx").on(
      table.topic,
      table.receivedAt,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Referral program (tasks 12, 14, 17)                                 */
/* ------------------------------------------------------------------ */

export const referralCodes = pgTable("referral_codes", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** Shareable code, e.g. NORTHLINE-MARK. Stored uppercase; URLs are case-insensitive. */
  code: text("code").notNull().unique(),
  partnerName: text("partner_name").notNull(),
  partnerEmail: text("partner_email"),
  /** Commission in basis points (500 = 5%). */
  commissionBps: integer("commission_bps").default(500).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

/* ------------------------------------------------------------------ */
/* Orders + line items (tasks 11–13)                                   */
/* ------------------------------------------------------------------ */

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopifyGid: text("shopify_gid").notNull().unique(),
    orderNumber: integer("order_number").notNull(),
    shopDomain: text("shop_domain").notNull(),
    placedAt: timestamp("placed_at", { withTimezone: true }).notNull(),
    /** Shopify updated_at — stale payloads must never overwrite fresher rows. */
    shopifyUpdatedAt: timestamp("shopify_updated_at", {
      withTimezone: true,
    }).notNull(),
    financialStatus: text("financial_status"),
    currency: char("currency", { length: 3 }).notNull(),
    subtotalMinor: bigint("subtotal_minor", { mode: "number" }).notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    totalTaxMinor: bigint("total_tax_minor", { mode: "number" }),
    refundedMinor: bigint("refunded_minor", { mode: "number" })
      .default(0)
      .notNull(),
    customerEmail: text("customer_email"),
    /** Cart/note attributes, including the `referral_code` attribute. */
    attributes: jsonb("attributes"),
    isTest: boolean("is_test").default(false).notNull(),
    raw: jsonb("raw"),
  },
  (table) => [
    index("orders_placed_at_idx").on(table.placedAt),
    index("orders_shop_domain_idx").on(table.shopDomain),
  ],
);

export const lineItems = pgTable(
  "line_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    shopifyGid: text("shopify_gid").notNull().unique(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    sku: text("sku").notNull(),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    quantity: integer("quantity").notNull(),
    refundedQuantity: integer("refunded_quantity").default(0).notNull(),
    unitPriceMinor: bigint("unit_price_minor", { mode: "number" }).notNull(),
    totalMinor: bigint("total_minor", { mode: "number" }).notNull(),
    refundedMinor: bigint("refunded_minor", { mode: "number" })
      .default(0)
      .notNull(),
  },
  (table) => [
    index("line_items_order_idx").on(table.orderId),
    index("line_items_sku_idx").on(table.sku),
  ],
);

/* ------------------------------------------------------------------ */
/* Attribution (task 12) — one row per (line item, referral code)      */
/* ------------------------------------------------------------------ */

export const attributions = pgTable(
  "attributions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    lineItemId: uuid("line_item_id")
      .notNull()
      .references(() => lineItems.id, { onDelete: "cascade" }),
    referralCodeId: uuid("referral_code_id")
      .notNull()
      .references(() => referralCodes.id, { onDelete: "restrict" }),
    commissionBps: integer("commission_bps").notNull(),
    attributedMinor: bigint("attributed_minor", { mode: "number" }).notNull(),
    /** Amount reversed by later refunds (never exceeds attributedMinor). */
    reversedMinor: bigint("reversed_minor", { mode: "number" })
      .default(0)
      .notNull(),
    attributedAt: timestamp("attributed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("attributions_line_item_code_uq").on(
      table.lineItemId,
      table.referralCodeId,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Payouts (tasks 12, 14)                                              */
/* ------------------------------------------------------------------ */

export const payouts = pgTable(
  "payouts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    referralCodeId: uuid("referral_code_id")
      .notNull()
      .references(() => referralCodes.id, { onDelete: "cascade" }),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "number" }).notNull(),
    /** pending | paid */
    status: text("status").default("pending").notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
  },
  (table) => [
    unique("payouts_code_period_uq").on(
      table.referralCodeId,
      table.periodStart,
    ),
  ],
);

/* ------------------------------------------------------------------ */
/* Inventory + low-stock alerts (tasks 15, 22)                         */
/* ------------------------------------------------------------------ */

export const inventorySnapshots = pgTable(
  "inventory_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    inventoryItemGid: text("inventory_item_gid"),
    sku: text("sku").notNull(),
    locationGid: text("location_gid"),
    available: integer("available").notNull(),
    capturedAt: timestamp("captured_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("inventory_snapshots_sku_captured_idx").on(
      table.sku,
      table.capturedAt,
    ),
  ],
);

/** One alert per SKU per day — the unique key is the dedupe. */
export const lowStockAlerts = pgTable(
  "low_stock_alerts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sku: text("sku").notNull(),
    alertDate: date("alert_date").notNull(),
    available: integer("available").notNull(),
    threshold: integer("threshold").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("low_stock_alerts_sku_date_uq").on(table.sku, table.alertDate),
  ],
);

export type Session = typeof session.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type LineItem = typeof lineItems.$inferSelect;
export type NewLineItem = typeof lineItems.$inferInsert;
export type ReferralCode = typeof referralCodes.$inferSelect;
export type Attribution = typeof attributions.$inferSelect;
export type WebhookEvent = typeof webhookEvents.$inferSelect;
