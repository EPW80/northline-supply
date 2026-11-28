# Northline Supply — 4-Hour Improvement Plan

Review date: 27 Nov 2026 (end of Week 6 in `DEVELOPMENT_PLAN.md`). Scope: every tracked file in
`apps/storefront`, `apps/shopify-app`, `packages/db`, and CI. Nothing was run: `node_modules` is not
installed, so the findings below come from reading the code. Each block's "Done when" says how to
confirm the fixes.

> Before starting: the working tree has uncommitted changes to 5 files. They are Prettier
> reformatting only, with no behavior change. Commit or discard them so the fixes below start from a
> clean diff.

---

## 1. How well the project works with Shopify today

| Area | Status | Notes |
|---|---|---|
| Storefront API (Hydrogen 2026.10, Oxygen worker) | **Works** | Private token plus buyer IP; falls back to mock.shop when no token is set |
| Product page: variants, `?variant=` URL state, sold-out handling | **Works** | Uses Hydrogen's product form; covers `encodedVariantAvailability` |
| Collection page: filters, sort, cursor pagination | **Works** | |
| Cart: drawer, optimistic updates, line errors, Shop Pay, `checkoutUrl` hand-off | **Works** | |
| Predictive search and search page | **Works** | |
| Customer Account API: login and order history | **Works (HTTPS only)** | Order links go to Shopify's order status page |
| **Referral capture (`?ref=` → cart attribute `referral_code`)** | **Missing** | Nothing in `apps/storefront` reads `?ref=` or writes cart attributes. The whole attribution pipeline has no input |
| Embedded app: OAuth, Postgres sessions | **Partly configured** | `shopify.app.toml` has `client_id = ""` and placeholder `example.com` URLs |
| `orders/create` webhook → Postgres | **Has data-loss bugs** | See Block 1 |
| `refunds/create`, `inventory_levels/update`, `products/update` webhooks | **Missing** | Commented out in the toml. The DB functions for refunds exist but nothing calls them |
| GDPR compliance webhooks | **Incomplete** | `customers/redact` leaves PII in JSONB columns |
| Admin dashboard (Polaris) | **Missing** | `app._index.tsx` is still the Remix template. Its action creates random "Snowboard" products in the merchant's store |
| Seed script → dev store | **Not idempotent; products not visible on storefront** | See Block 2 |
| Checkout extensions, discount Function, theme block | **Missing** | `extensions/` holds only `.gitkeep`. Too large for these 4 hours; see "After the 4 hours" |
| Oxygen deploy from CI | **Probably broken** | Wrong token env var name (Block 3) |
| App hosting (Docker → Railway) | **Build likely fails** | Block 3 |

---

## 2. The plan

### Block 1 (0:00–1:00): Stop losing orders and connect the app to Shopify

**Goal:** every real `orders/create` delivery ends up as exactly one correct `orders` row,
including after a failure and a retry. The app is linked to a real Shopify app config.

| # | Task | Where | ~min |
|---|---|---|---|
| 1.1 | Run `shopify app config link` to fill in `client_id`, `application_url` and `redirect_urls`. Confirm `dev_store_url` | `apps/shopify-app/shopify.app.toml` | 5 |
| 1.2 | **Fix the retry dead-letter.** `claimWebhook` returns `null` on any existing webhook ID, so a delivery that failed (500) is answered with 200 when Shopify retries it, and the order is never stored. Allow a delivery to be claimed again when `status = 'failed'`, or when it has been stuck in `received` for more than about 60 seconds (`ON CONFLICT … DO UPDATE … WHERE status <> 'processed' RETURNING id`) | `packages/db/src/queries/webhooks.ts` | 15 |
| 1.3 | **Fix the stale-payload crash.** When `setWhere` rejects an older payload, `RETURNING` produces no row and `rows[0]!.id` throws a TypeError. Fall back to `SELECT id … WHERE shopify_gid = ?` and skip updating line items | `packages/db/src/queries/orders.ts:39` | 10 |
| 1.4 | Run the order upsert and line-item upserts in one `db.transaction`, and replace the per-line-item loop with a single multi-row upsert. The plan calls for transactional writes, and a partial failure currently leaves an order with missing lines | `packages/db/src/queries/orders.ts` | 10 |
| 1.5 | Make the parser tolerant of real payloads. A line item with no SKU (custom items, gift cards, many real products) currently throws, which fails the whole order. Use `variant_id` or `"NO-SKU"` instead. The `orderNumber` fallback `payload.id` is a 64-bit ID inserted into an `integer` column, so it overflows; drop that fallback | `apps/shopify-app/app/lib/order-webhook.ts:74,58` | 10 |
| 1.6 | Add Vitest tests for: a replay is a no-op, fail-then-retry gets processed, a stale `updated_at` does not overwrite and does not throw, and a line with no SKU is accepted. The CI matrix has no `test` job for `@northline/shopify-app`, so add one | `apps/shopify-app`, `.github/workflows/ci.yml` | 10 |

**Done when:**
- `pnpm --filter @northline/db test` and the new shopify-app tests pass in CI.
- With `shopify app dev` running, `shopify app webhook trigger --topic orders/create --address <tunnel>/webhooks/orders/create` creates one `orders` row. Sending the same request again creates nothing new.
- Forcing a failure (for example, stopping Postgres), then sending the delivery again, ends with `webhook_events.status = 'processed'`.

---

### Block 2 (1:00–2:00): Complete the store flow from product to order

**Goal:** a shopper can go from `/products/x?ref=CODE` to the cart, through Shopify checkout, to an
order, and see it attributed in Postgres, using products seeded into the dev store.

| # | Task | Where | ~min |
|---|---|---|---|
| 2.1 | **Make seeding idempotent.** `productSet` is called without `identifier: { handle }`, so each run creates a new product (or hits a handle conflict) instead of updating the existing one. Also replace the deprecated `collectionByHandle` lookup with the identifier-based query | `apps/shopify-app/scripts/seed/shopify.ts` | 10 |
| 2.2 | **Publish seeded products to the Hydrogen/Headless sales channel** with `publishablePublish`. Products created through the Admin API are on no channel, so the Storefront API returns nothing for them. Do the same for the collections | same | 10 |
| 2.3 | Fix the variant option mapping. Every option value is assigned to `product.options[0].name`, which breaks any product with two or more options. Set real inventory quantities and use `inventoryPolicy: DENY` so sold-out states and low-stock alerts can be tested. Create metafield definitions with storefront access for `reviews`, `min_qty` and `volume_tiers` | same | 10 |
| 2.4 | **Capture referrals.** In root middleware, read `?ref=`, normalize it the way `normalizeReferralCode` does, and store it in a first-party cookie (for example 30 days). When a cart exists or is created, write cart attribute `referral_code` with Hydrogen's cart attributes update (the `shopify:cart:attributes-update` standard action is already typed). Shopify copies cart attributes into `note_attributes`, which `referralCodeFromOrder` already reads | `apps/storefront/app/root.tsx`, new `app/lib/referral.ts` | 20 |
| 2.5 | Make the storefront environment explicit. The README says `PUBLIC_STOREFRONT_API_TOKEN`, but the code needs `PRIVATE_STOREFRONT_API_TOKEN`. `storefrontConfig.storeDomain` falls back silently to `hydrogen-preview.myshopify.com`; throw in production instead. `PUBLIC_CHECKOUT_DOMAIN` is declared but never used; use it or remove it | `README.md`, `app/lib/shop.ts`, `app/lib/env.ts` | 5 |
| 2.6 | Run the flow by hand on the dev store with the Bogus Gateway | — | 5 |

**Done when:**
- Running `pnpm seed` twice leaves exactly the catalog count in Shopify admin, with no `-1` handles, and every product appears on `/collections/*`.
- `/products/<handle>?ref=northline-mark` → add to cart → the cart has attribute `referral_code=NORTHLINE-MARK` (check with a Storefront API query or the checkout's additional details).
- A test checkout produces an `orders` row plus `attributions` rows for that code.

---

### Block 3 (2:00–3:00): Reliability, error handling, privacy and deploys

**Goal:** a Shopify API problem no longer blanks or crashes the site, customer data is erased on
request, and both deploy paths actually work.

| # | Task | Where | ~min |
|---|---|---|---|
| 3.1 | **Handle Storefront API errors.** `loadRootLayout` throws when the API returns no data, which replaces every page with the root error page. Fall back to the default shop name and currency instead. The home and product loaders ignore `errors`: home renders an empty page with no message, and product turns an upstream failure into a 404. Log `errors`, return 503 for upstream failures, and add a route `ErrorBoundary` with a retry link for product, collection and search | `app/lib/root-layout.ts`, `app/routes/home.tsx`, `product.tsx`, `collection.tsx` | 15 |
| 3.2 | Set cache strategies explicitly. No query passes `cache`, so everything uses the default. Use `CacheLong()` for root layout, home and collections; `CacheShort()` for product and search; `CacheNone()` for account and cart. Defer the related-products query, which is below the fold | storefront loaders | 10 |
| 3.3 | **Fix GDPR erasure.** `customers/redact` nulls `customer_email` but keeps the full payload in `orders.raw`, which includes the email, name, addresses and phone. Remove those keys from `raw` (or stop storing `raw` and keep only the fields used). `customers/data_request` writes customer PII to logs; log IDs only. `shop/redact` leaves `webhook_events` rows for the shop; delete them too | `apps/shopify-app/app/routes/webhooks.*.tsx`, `orders.ts` | 10 |
| 3.4 | Request **protected customer data** access for the app in the Partner Dashboard. Without it, order webhooks and the Admin API remove or block customer fields. Add a toml comment that records this | Partner Dashboard, `shopify.app.toml` | 5 |
| 3.5 | **Fix the Docker build.** `ENV NODE_ENV=production` is set before `pnpm install`, so pnpm skips devDependencies. That removes `@remix-run/dev` (used by `remix vite:build`) and `drizzle-kit` (used by `setup`/migrate). Move the ENV after the build, or run `pnpm install --prod=false`. The lockfile covers workspaces that are not copied (`apps/storefront`), so use `pnpm install --frozen-lockfile --filter @northline/shopify-app...`. Then run `docker build` to confirm | `apps/shopify-app/Dockerfile` | 10 |
| 3.6 | **Fix the Oxygen deploy secret.** `shopify hydrogen deploy` reads `SHOPIFY_HYDROGEN_DEPLOYMENT_TOKEN` (or `--token`), not `SHOPIFY_OXYGEN_DEPLOY_TOKEN`. Pass `--token "$SHOPIFY_OXYGEN_DEPLOY_TOKEN"` or rename the variable. Check the name against the CLI 4.9 docs | `.github/workflows/ci.yml`, `apps/storefront/package.json` | 5 |
| 3.7 | Keep the webhook handler under Shopify's 5-second limit: one transaction (1.4), no per-row loops, and a timing log line | `webhooks.orders.create.tsx` | 5 |

**Done when:**
- With `PRIVATE_STOREFRONT_API_TOKEN` set to an invalid value, the home page still renders the header and footer and shows a friendly error, not a stack trace or a blank page.
- `docker build -f apps/shopify-app/Dockerfile .` succeeds, and the container starts and migrates against a local Postgres.
- After `shopify app webhook trigger --topic customers/redact`, the test customer's email does not appear anywhere in `orders`: `SELECT count(*) FROM orders WHERE raw::text ILIKE '%<email>%'` returns `0`.
- A merge to `main` deploys to Oxygen, or fails with a clear message that the token is missing.

---

### Block 4 (3:00–4:00): Admin dashboard, refunds and storefront polish

**Goal:** the merchant sees referral and sales data inside Shopify admin, refunds reverse
commissions, and storefront pages have proper titles.

| # | Task | Where | ~min |
|---|---|---|---|
| 4.1 | **Replace the template dashboard.** Delete the "Generate a product" action, which writes products into the merchant's store, and delete `app.additional.tsx`. Build `app._index.tsx` from `averageOrderValue`, `topSkus`, `partnerRevenue` and `listReferralPerformance` (Polaris `Card` and `IndexTable`, with a 7/30/90-day selector) | `apps/shopify-app/app/routes/` | 25 |
| 4.2 | Scope the analytics by shop. None of the queries filter on `shopDomain`, they mix currencies in one sum, and they include `is_test` orders. Add a `shopDomain` parameter, group or filter by currency, and add an "include test orders" toggle (seed orders are `is_test = true`) | `packages/db/src/queries/analytics.ts`, `referrals.ts` | 10 |
| 4.3 | **Add the `refunds/create` webhook.** Uncomment the subscription and add a route that uses the same claim/dedupe flow and calls the existing `applyRefundToOrder` and `reverseAttributionForLineItem` | `shopify.app.toml`, new `webhooks.refunds.create.tsx` | 15 |
| 4.4 | Base commission on the discounted amount. Attribution uses `price × quantity` and ignores `discount_allocations`, so discounted orders pay too much commission. Store the net line total at parse time | `order-webhook.ts` | 5 |
| 4.5 | Fix page titles and SEO. Product and collection titles are "Product · Shop" and "Collection · Shop"; use the real product or collection title, `seo.description`, and canonical URLs. The account page is hard-coded to `"Account · CORE"`, a leftover brand name. "More products" shows the store's first 5 products; use `productRecommendations(productHandle:)` | `app/routes/product.tsx`, `collection.tsx`, `account.tsx` | 5 |

**Done when:**
- Opening the app in Shopify admin shows non-empty AOV, top SKUs and partner tables from seeded data, and nothing on the page can write to the store.
- Triggering `refunds/create` for an attributed order increases `attributions.reversed_minor`, and replaying it changes nothing.
- The document title on a PDP is `<Product title> · <Shop name>`.

---

## 3. Other gaps, outside the 4 hours

Highest value first:

1. **Shopify extensions (Weeks 4–5 of the dev plan):** the volume-discount Function (tiers are already seeded as a `volume_tiers` metafield), the thank-you page referral-link extension, and the Liquid reviews block. None of them exist.
2. **`inventory_levels/update` handler and low-stock email.** The DB side (`claimLowStockAlert`) is ready. It needs the `read_inventory` webhook route, an SKU lookup from `inventory_item_id`, and an email provider.
3. **Navigation and content from Shopify.** Header and footer links are hard-coded. Load menus with `menu(handle:)` and add `/pages/:handle`, `/policies/:handle`, `sitemap.xml` and `robots.txt`.
4. **Cart buyer identity.** When a customer is signed in, attach their identity to the cart so checkout is pre-filled. Verify first whether Hydrogen 2026.10 does this automatically.
5. **Localization.** `i18n` is fixed to US/EN. Add a country selector driven by `localization.availableCountries` if the store sells outside the US.
6. **Hardening from the plan's Week 6:** Playwright e2e up to the checkout hand-off, Lighthouse CI budgets, a k6 webhook-burst test, and a gitleaks scan.
7. **Payouts.** The `payouts` table exists, but nothing writes to it.
